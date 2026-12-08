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
import sys
import threading

EXIT_OLD_INSTALL = 10   # 구버전 설치본 (409 가드 없음)
EXIT_UNSAFE = 20        # sandbox 안전장치 실패 (② 또는 ⑤)
EXIT_USAGE = 21         # 모드 인자 없음·인자 오류 (main의 버그)

SANDBOX_USER = "jazzdev"                       # ADR-0002 9절 (Q9)
SANDBOX_PREFIX = "com.%s.jazz." % SANDBOX_USER
FAKE_COMMANDS = ("launchctl", "pmset", "osascript")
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
    if not os.path.isdir(values["--base"]):
        raise UsageError("--base 폴더가 없습니다")
    mode = "sandbox" if flags["--sandbox"] else "live"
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


def preflight(args, environ, home):
    """sandbox import 전 검사 (ADR-0002 4절 1~4). 실패 이유 목록을 돌려줍니다(빈 목록 = 통과).
    environ·home을 인자로 받는 순수 함수라, 실제 홈이 걸린 경우도 임시 폴더로 단위 테스트합니다.
    비교 기준 (대칭이 아님에 주의):
    - HOME·--fakebin·찾은 명령·--base: realpath 기준 (심볼릭 링크·끝의 '/'로 빠져나가지 않게)
    - 실제 ~/scripts: **경로 문자열로만** 만듭니다(실제 홈의 realpath + "/scripts", 그리고 pw_dir + "/scripts").
      ~/scripts 자체는 stat·lstat·realpath하지 않습니다(사용자 규칙: 실제 ~/scripts를 건드리지 않음).
      한계: 실제 ~/scripts가 다른 폴더 X를 가리키는 심볼릭 링크이면 --base=X는 이 검사를 통과합니다.
      이 경우에도 HOME·PATH·LOGNAME 검사가 launchd·pmset·실제 라벨은 막습니다. 하지만 X의 파일은 바뀔 수
      있습니다. 저장은 X/alarms.json을, 확인 후 적용(409 → confirm_copy)은 X/alarms/<id>.conf를 다시 쓰거나
      지웁니다. 실제 예약은 여전히 X/jazz.sh를 실행하고 jazz.sh가 그 conf를 읽으므로(jazz.sh:29), **실제 알람의
      검색어·볼륨·종료·켜짐이 바뀌거나 conf가 없어 실패**할 수 있습니다. /api/test는 X/jazz.sh를 sandbox env로
      실행합니다. 닫는 방법(실제 ~/scripts 런타임 realpath 또는 --base = $HOME/scripts 강제)은 결정 사항(리뷰 #1·#3)."""
    problems = []
    real_home_rp = _real(home)

    # 2. HOME ≠ 실제 홈
    env_home = environ.get("HOME", "")
    if not env_home:
        problems.append("HOME이 비어 있습니다")
    elif not os.path.isabs(env_home) or not os.path.isdir(env_home):
        problems.append("HOME이 있는 절대경로 폴더가 아닙니다")
    elif _real(env_home) == real_home_rp:
        problems.append("HOME이 실제 홈입니다")

    # 1. launchctl·pmset·osascript가 모두 --fakebin 안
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

    # 3. --base ≠ 실제 ~/scripts. --base만 realpath, 실제 ~/scripts는 경로 문자열(그 폴더를 stat하지 않음).
    #    ~/scripts가 심볼릭 링크인 경우의 한계는 위 독스트링 참고
    base_rp = _real(args["base"])
    if base_rp in (os.path.join(real_home_rp, "scripts"), os.path.join(os.path.abspath(home), "scripts")):
        problems.append("--base가 실제 ~/scripts입니다")

    # 4. LOGNAME·USER = jazzdev (getpass.getuser()가 LOGNAME → USER 순으로 읽음)
    for key in ("LOGNAME", "USER"):
        if environ.get(key) != SANDBOX_USER:
            problems.append("%s가 %s가 아닙니다" % (key, SANDBOX_USER))
    return problems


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
