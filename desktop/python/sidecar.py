#!/usr/bin/env python3
"""Autoplay Jazz 사이드카 — 기존 jazz_settings.py를 고치지 않고 임의 포트로 띄웁니다 (ADR-0001).

실행 (main의 SidecarManager가 spawnChild()로 띄움, ADR-0002 3절 env 표):
  /usr/bin/python3 -I -B sidecar.py --sandbox --fakebin <desktop/dev/fakebin> --base <desktop/.dev-home/scripts>
  /usr/bin/python3 -I -B sidecar.py --live [--readonly] --base <실제 설치 위치>

실행 순서 (ADR-0001 2절, 순서 자체가 결정의 일부):
  ① 인자·모드 검사                       → 실패 시 종료 21
  ② import 전 안전장치 (sandbox만)        → 실패 시 종료 20
  ③ --base를 sys.path 앞에 넣고 import
  ④ 호환성 검사 (hasattr)                 → 실패 시 종료 10
  ⑤ import 후 재확인 (sandbox만)          → 실패 시 종료 20
  ⑥ 127.0.0.1:0 서버 → j.PORT 덮어쓰기(유일한 예외 R2) → stdout 핸드셰이크 한 줄 → serve_forever
     stdin이 EOF가 되면(부모가 죽음) 서버를 끄고 종료 0

- Python 3.9 표준 라이브러리만 씁니다.
- 토큰은 stdout 핸드셰이크 한 줄에만 나갑니다. stderr·로그에는 쓰지 않습니다(S21).
- 8765를 쓰지 않습니다. j.open_server()·is_running()·location_notice()는 부르지 않습니다.
- 안전장치는 "설치본이 악의적인 경우"가 아니라 "개발 중 실수로 실제 예약을 건드리는 경우"를 막습니다(ADR-0001 7절).
"""
import json
import os
import pwd
import shutil
import stat
import sys
import threading

EXIT_OLD_INSTALL = 10   # 구버전 설치본 (409 가드 없음)
EXIT_UNSAFE = 20        # sandbox 안전장치 실패 (② 또는 ⑤)
EXIT_USAGE = 21         # 모드 인자 없음·인자 오류 (main의 버그)

SANDBOX_USER = "jazzdev"                       # ADR-0002 9절 (Q9)
SANDBOX_PREFIX = "com.%s.jazz." % SANDBOX_USER
# caffeinate: jazz.sh 재생이 부름(실제 명령이면 잠자기 방지가 실제로 걸림). M6 D8로 fakebin에 두고 검사에도 넣음
FAKE_COMMANDS = ("launchctl", "pmset", "osascript", "caffeinate")
# ④ 호환성 검사. ADR-0001의 세 가지에 사이드카가 직접 읽는 변수를 더함(없으면 사이드카가 동작할 수 없음)
REQUIRED_ATTRS = ("location", "apply_confirmed", "H", "TOKEN", "PORT", "BASE", "AGENTS", "PREFIX")

USAGE = ("usage: sidecar.py (--sandbox --fakebin DIR | --live) --base DIR [--readonly]\n"
         "  --sandbox와 --live 중 정확히 하나가 필요합니다.")


class UsageError(Exception):
    pass


def err(msg):
    """stderr 한 줄. 토큰을 절대 넘기지 않습니다."""
    sys.stderr.write("sidecar: %s\n" % msg)
    sys.stderr.flush()


# ---------- ① 인자 ----------
def parse_args(argv):
    """dict(mode, base, fakebin, readonly). 오류면 UsageError.
    argparse는 오류 시 종료 2를 쓰므로 직접 파싱합니다(종료 코드는 21로 통일)."""
    flags = {"--sandbox": False, "--live": False, "--readonly": False}
    values = {"--base": None, "--fakebin": None}
    i = 0
    while i < len(argv):
        a = argv[i]
        if a in flags:
            if flags[a]:
                raise UsageError("%s를 두 번 줬습니다" % a)
            flags[a] = True
            i += 1
        elif a in values:
            if values[a] is not None:
                raise UsageError("%s를 두 번 줬습니다" % a)
            if i + 1 >= len(argv) or argv[i + 1].startswith("--") or not argv[i + 1]:
                raise UsageError("%s에 값이 없습니다" % a)
            values[a] = argv[i + 1]
            i += 2
        else:
            raise UsageError("알 수 없는 인자: %s" % a)
    if flags["--sandbox"] and flags["--live"]:
        raise UsageError("--sandbox와 --live를 함께 줄 수 없습니다")
    if not (flags["--sandbox"] or flags["--live"]):
        raise UsageError("--sandbox 또는 --live가 필요합니다")
    if values["--base"] is None:
        raise UsageError("--base가 필요합니다")
    mode = "sandbox" if flags["--sandbox"] else "live"
    # sandbox의 --base는 여기서 stat하지 않습니다. --base가 실제 ~/scripts여도 그 폴더에 접근하지 않도록,
    # 폴더인지는 preflight() 검사 3이 문자열 비교를 통과한 뒤(= $HOME/scripts일 때만) lstat으로 봅니다(종료 20).
    if mode == "live" and not os.path.isdir(values["--base"]):
        raise UsageError("--base 폴더가 없습니다")
    if mode == "sandbox" and values["--fakebin"] is None:
        raise UsageError("--sandbox에는 --fakebin이 필요합니다")
    if mode == "live" and values["--fakebin"] is not None:
        raise UsageError("--fakebin은 --sandbox에서만 씁니다")
    return {"mode": mode, "base": values["--base"], "fakebin": values["--fakebin"],
            "readonly": flags["--readonly"]}


# ---------- ② import 전 안전장치 ----------
def real_home():
    """환경변수가 아니라 계정 DB의 홈. 테스트용으로 바꾸는 훅을 두지 않습니다(훅 자체가 우회로가 되므로)."""
    return pwd.getpwuid(os.getuid()).pw_dir


def _real(p):
    return os.path.realpath(os.path.abspath(p))


def _has_dotdot(p):
    return ".." in p.split(os.sep)


def _same_any(p, roots):
    """p가 roots 중 하나와 같은지 (문자열, 대소문자 무시). realpath는 대소문자를 정규화하지 않으므로
    HOME=/Users/AnnKim 같은 변형이 macOS 기본 볼륨에서 실제 홈을 가리켜도 대소문자 구분 비교로는 통과합니다."""
    p = p.casefold()
    return any(p == r.casefold() for r in roots)


def _within_any(p, roots):
    """p가 roots 중 하나와 같거나 그 아래인지 (문자열만). 거부 쪽 비교라 대소문자를 무시합니다:
    macOS 기본 볼륨에서 ~/Scripts/x도 실제 ~/scripts 안이므로, 무시해야 fail-closed입니다."""
    p = p.casefold()
    return any(p == r.casefold() or p.startswith(r.casefold().rstrip(os.sep) + os.sep) for r in roots)


def _lstat_plain_dir(p):
    """p 자체(마지막 구성요소)가 링크가 아닌 폴더인지 lstat으로만 봅니다. 문제면 이유 문자열, 아니면 None."""
    try:
        st = os.lstat(p)
    except OSError:
        return "없습니다"
    if stat.S_ISLNK(st.st_mode):
        return "심볼릭 링크입니다"
    if not stat.S_ISDIR(st.st_mode):
        return "폴더가 아닙니다"
    return None


def preflight(args, environ, home):
    """sandbox import 전 검사 (ADR-0002 4절 1~4). 실패 이유 목록을 돌려줍니다(빈 목록 = 통과).
    environ·home을 인자로 받는 순수 함수라, 실제 홈이 걸린 경우도 임시 폴더로 단위 테스트합니다.

    검사 2 (HOME ≠ 실제 홈): stat 전 경로 문자열로 한 번, realpath로 한 번 봅니다. 둘 다 **대소문자 무시**입니다
    (거부 쪽 비교라 fail-closed. realpath가 대소문자를 정규화하지 않아 /Users/AnnKim이 실제 홈을 우회할 수 있었음).
    HOME에 '..' 구성요소가 있으면 거부합니다. abspath는 '..'를
    문자열로 접지만 커널·pathlib(j.AGENTS = Path.home()/…)은 링크를 먼저 따라가므로, 둘이 다른 곳을 볼 수 있습니다.
    HOME이 실제 ~/scripts와 같거나 그 안이면 거부합니다. 먼저 **경로 문자열로만**(stat 전, 대소문자 무시) 보고,
    다음으로 HOME의 realpath로 봅니다(링크를 거쳐 그쪽을 가리키는 경우. 이때 HOME의 realpath 자체는 피할 수 없지만
    검사 3의 lstat·트리 검사는 건너뜁니다). 그래야 검사 3이 실제 ~/scripts 안을 lstat·scandir하지 않습니다.

    검사 3 (옵션 B, 남경 님 결정 2026-12-08 · 리뷰 #1·#3): **--base는 sandbox HOME의 $HOME/scripts와 같고
    링크가 아니어야** 합니다. 실제 ~/scripts(실제 홈 아래)에는 stat·lstat·realpath를 하지 않습니다.
    - 검사 2가 실패하면 검사 3은 건너뜁니다. 그때의 $HOME/scripts는 실제 ~/scripts일 수 있기 때문입니다.
    - 먼저 **문자열로만** 비교합니다: normpath(abspath(--base)) == normpath(abspath(HOME)) + "/scripts".
      끝의 '/'와 '.'은 접히므로 통과하고, '..' 구성요소는 거부합니다(위와 같은 이유. --base=$HOME/l/../scripts에서
      l이 링크면 ③의 realpath는 l의 대상 쪽으로 갑니다). 다르면 --base를 전혀 건드리지 않고 거부합니다.
    - 문자열이 같을 때만 sandbox HOME과 $HOME/scripts(= --base)를 **lstat**합니다. 둘 중 하나라도 링크·폴더 아님·없음이면
      거부합니다. 원래 --base 문자열이 아니라 정규화한 경로를 lstat합니다('link/'처럼 끝에 '/'가 있으면 lstat도 링크를 따라감).
    - 둘 다 통과하면 $HOME/scripts 아래 **트리 전체**에서 심볼릭 링크를 찾아, 하나라도 있으면 거부합니다(링크는 따라가지 않음).
      jazz_settings.py 링크면 BASE가 대상 폴더가 되고, alarms/·state/·X.tmp 링크면 쓰기가 대상 쪽으로 가기 때문입니다.
      jazz.sh·jazz_settings.py는 링크를 만들지 않으므로(잠금은 폴더) 정상 사용 뒤에도 오탐이 없습니다.
    - 열린 한계: ① 검사와 import 사이(및 그 뒤)에 누가 트리를 링크로 바꾸는 TOCTOU는 막지 않습니다. import 직전에
      다시 검사해도 창이 좁아질 뿐이라 넣지 않았습니다. 위협 모델은 "개발 중 실수"이고 .dev-home은 main 소유입니다.
      ② 하드 링크는 보지 않습니다(실제 설치본에 실수로 하드 링크를 걸 현실적 경로가 없음).
    - 대소문자: 정확히 같은 문자열만 통과합니다(fail-closed). macOS 기본 볼륨은 대소문자를 구분하지 않아 $HOME/Scripts도
      같은 폴더지만 거부됩니다. main(M2b SidecarManager)은 HOME과 --base를 **같은 dev-home 문자열**에서 만들므로
      (ADR-0002 3절 env 표) 정상 sandbox는 영향이 없습니다. 대소문자를 무시하면 대소문자를 구분하는 볼륨에서
      다른 항목을 lstat하게 되어 비교와 검사 대상이 엇갈립니다.
    - sandbox HOME **위쪽** 조상 경로의 링크(macOS의 /var → /private/var, /tmp → /private/tmp)는 검사하지 않습니다.
      그러면 정상 임시 폴더까지 막힙니다. 그래도 안전한 이유: $HOME/scripts의 realpath가 실제 ~/scripts가 되려면
      ① realpath(HOME)이 실제 홈이거나(검사 2가 막음) ② HOME 자체나 $HOME/scripts가 링크여야(lstat이 막음) 합니다.
    - live 모드(--live)에는 이 검사가 없습니다(preflight 자체를 부르지 않음).
    그 밖의 비교: --fakebin·찾은 명령은 realpath 기준(링크·끝의 '/'로 빠져나가지 않게)."""
    problems = []
    real_home_rp = _real(home)

    # 2. HOME ≠ 실제 홈, 그리고 HOME이 실제 ~/scripts 안이 아님
    #    (안이면 검사 3의 lstat·트리 검사가 실제 ~/scripts 안을 보게 됨). 문자열 비교를 stat보다 먼저 합니다.
    env_home = environ.get("HOME", "")
    real_homes = (os.path.normpath(os.path.abspath(home)), real_home_rp)
    real_scripts = tuple(os.path.join(h, "scripts") for h in real_homes)
    home_ok = False
    if not env_home:
        problems.append("HOME이 비어 있습니다")
    elif not os.path.isabs(env_home) or _has_dotdot(env_home):
        problems.append("HOME이 있는 절대경로 폴더가 아니거나 '..'가 있습니다")
    elif _same_any(os.path.normpath(env_home), real_homes):
        problems.append("HOME이 실제 홈입니다")                      # 경로 문자열만 봄 (대소문자 무시)
    elif _within_any(os.path.normpath(env_home), real_scripts):
        problems.append("HOME이 실제 ~/scripts 안입니다")          # 경로 문자열만 봄
    elif not os.path.isdir(env_home):
        problems.append("HOME이 있는 절대경로 폴더가 아니거나 '..'가 있습니다")
    elif _same_any(_real(env_home), real_homes):
        problems.append("HOME이 실제 홈입니다")
    elif _within_any(_real(env_home), real_scripts):
        problems.append("HOME이 실제 ~/scripts 안입니다 (링크를 거쳐)")   # 검사 3의 lstat·scandir는 건너뜀
    else:
        home_ok = True

    # 1. launchctl·pmset·osascript·caffeinate가 모두 --fakebin 안(FAKE_COMMANDS)
    fakebin_rp = _real(args["fakebin"])
    if not os.path.isdir(fakebin_rp):
        problems.append("--fakebin 폴더가 없습니다")
    path = environ.get("PATH", "")
    for name in FAKE_COMMANDS:
        found = shutil.which(name, path=path) if path else None
        if found is None:
            problems.append("PATH에서 %s를 찾지 못했습니다" % name)
        elif os.path.dirname(_real(found)) != fakebin_rp:
            problems.append("%s가 --fakebin 밖에 있습니다: %s" % (name, found))

    # 3. --base = $HOME/scripts, 링크 아님 (옵션 B). 순서가 안전성을 정합니다: 검사 2 통과 → 문자열 비교 → lstat
    problems.extend(check_base(args["base"], env_home) if home_ok else
                    ["검사 3 생략: HOME이 검사 2를 통과하지 못했습니다"])

    # 4. LOGNAME·USER = jazzdev (getpass.getuser()가 LOGNAME → USER 순으로 읽음)
    for key in ("LOGNAME", "USER"):
        if environ.get(key) != SANDBOX_USER:
            problems.append("%s가 %s가 아닙니다" % (key, SANDBOX_USER))
    return problems


def check_base(base, env_home):
    """검사 3 (preflight 독스트링 참고). env_home은 검사 2를 통과한 값이어야 합니다."""
    if _has_dotdot(base):
        return ["--base에 '..'가 있습니다"]
    home_n = os.path.normpath(os.path.abspath(env_home))
    want = os.path.join(home_n, "scripts")
    if os.path.normpath(os.path.abspath(base)) != want:
        return ["--base가 sandbox HOME의 $HOME/scripts가 아닙니다"]   # 문자열만 봄. --base에 접근하지 않음
    problems = []
    for label, p in (("sandbox HOME", home_n), ("--base($HOME/scripts)", want)):
        why = _lstat_plain_dir(p)
        if why:
            problems.append("%s: %s" % (label, why))
    if problems:
        return problems
    # 폴더 자체가 링크가 아니어도 안의 항목이 링크면 빠져나갑니다(옵션 B 리뷰 #1):
    # jazz_settings.py → BASE = Path(__file__).resolve().parent가 링크 대상 폴더가 됨,
    # alarms/·state/ → conf·상태 쓰기가 대상 쪽으로 감, X.tmp → atomic_write의 write_bytes가 링크를 따라가 대상에 씀.
    links = _symlinks_in(want)
    if links:
        shown = ", ".join(links[:5]) + (" 외 %d개" % (len(links) - 5) if len(links) > 5 else "")
        problems.append("--base($HOME/scripts) 안에 심볼릭 링크: %s" % shown)
    return problems


def _symlinks_in(top):
    """top 아래 모든 심볼릭 링크의 상대 경로(정렬). 링크는 따라가지 않습니다:
    os.walk는 entry.is_dir()로 링크 대상을 stat하므로 쓰지 않고, scandir + follow_symlinks=False로만 봅니다.
    읽지 못하는 폴더가 있으면 그 경로를 문제로 돌려줍니다(fail-closed)."""
    found, stack = [], [top]
    while stack:
        d = stack.pop()
        try:
            with os.scandir(d) as it:
                entries = list(it)
        except OSError:
            found.append("%s (읽지 못함)" % (os.path.relpath(d, top)))
            continue
        for e in entries:
            if e.is_symlink():
                found.append(os.path.relpath(e.path, top))
            elif e.is_dir(follow_symlinks=False):
                stack.append(e.path)
    return sorted(found)


# ---------- ④ ⑤ import 후 ----------
def missing_attrs(j):
    return [a for a in REQUIRED_ATTRS if not hasattr(j, a)]


def postflight(j, environ):
    """sandbox import 후 재확인 (ADR-0002 4절 5~6). AGENTS·PREFIX는 import 시점에 정해지므로 다시 봅니다."""
    problems = []
    home_rp = _real(environ.get("HOME", "/"))
    agents_rp = _real(str(j.AGENTS))
    if os.path.commonpath([home_rp, agents_rp]) != home_rp or agents_rp == home_rp:
        problems.append("j.AGENTS가 sandbox HOME 아래가 아닙니다")
    if j.PREFIX != SANDBOX_PREFIX:
        problems.append("j.PREFIX가 %s가 아닙니다" % SANDBOX_PREFIX)
    return problems


# ---------- ⑥ 서버 ----------
def make_readonly_handler(base_handler):
    """live-readonly의 두 번째 겹(S19②). 경로와 상관없이 모든 POST를 403으로 거부합니다.
    모듈 상태를 바꾸지 않는 새 하위 클래스라 R2(유일한 예외)에 들어가지 않습니다. GET은 그대로."""

    class ReadOnlyH(base_handler):
        def do_POST(self):
            return self.fail(403, "읽기 전용 모드입니다 (--readonly). 저장·적용·테스트를 할 수 없습니다.")

    return ReadOnlyH


def watch_stdin(srv, stream):
    """부모(main)가 죽으면 stdin이 EOF가 됩니다 → 서버를 끕니다(고아 방지)."""
    def run():
        try:
            while stream.read(4096):
                pass
        except Exception:
            pass
        srv.shutdown()
    t = threading.Thread(target=run, name="stdin-watch", daemon=True)
    t.start()
    return t


def main(argv=None):
    argv = sys.argv[1:] if argv is None else argv
    sys.dont_write_bytecode = True   # -B를 빠뜨려도 설치본 폴더에 __pycache__를 만들지 않음

    # ①
    try:
        args = parse_args(argv)
    except UsageError as e:
        err("인자 오류: %s" % e)
        sys.stderr.write(USAGE + "\n")
        return EXIT_USAGE

    # ②
    if args["mode"] == "sandbox":
        problems = preflight(args, os.environ, real_home())
        if problems:
            for p in problems:
                err("안전장치(import 전) 실패: %s" % p)
            return EXIT_UNSAFE

    # ③
    sys.path.insert(0, _real(args["base"]))
    import jazz_settings as j  # noqa: E402  (안전장치 뒤에 import하는 것이 설계)

    # ④
    missing = missing_attrs(j)
    if missing:
        err("설치본이 구버전입니다 (없는 항목: %s)" % ", ".join(missing))
        return EXIT_OLD_INSTALL

    # ⑤
    if args["mode"] == "sandbox":
        problems = postflight(j, os.environ)
        if problems:
            for p in problems:
                err("안전장치(import 후) 실패: %s" % p)
            return EXIT_UNSAFE

    # ⑥ 항상 port 0으로 새로 바인드. 기존 8765 서버에는 붙지 않습니다.
    import http.server
    handler = make_readonly_handler(j.H) if args["readonly"] else j.H
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
    port = srv.server_address[1]
    j.PORT = port   # 유일한 예외 R2: host_ok()가 호출 때마다 PORT를 읽음 (ADR-0001 4절)

    watch_stdin(srv, sys.stdin.buffer)
    handshake = {
        "port": port,
        "token": j.TOKEN,
        "base": str(j.BASE.resolve()),
        "pid": os.getpid(),
        "location": j.location(),
        "mode": args["mode"],
        "readonly": args["readonly"],
    }
    sys.stdout.write(json.dumps(handshake, ensure_ascii=False) + "\n")
    sys.stdout.flush()
    # 이 뒤로 stdout에는 아무것도 쓰지 않습니다(main은 첫 줄만 읽음).
    try:
        srv.serve_forever(poll_interval=0.2)
    except KeyboardInterrupt:
        pass
    finally:
        srv.server_close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
