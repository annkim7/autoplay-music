"""desktop/python/sidecar.py 테스트 (M2a, 안전 규칙 S4·S10·S11·S13·S19②).

실행 (저장소 루트):  /usr/bin/python3 -m unittest -v desktop/python/tests/test_sidecar.py
pytest로도 돌아갑니다(unittest.TestCase만 씀).

안전 원칙
- 사이드카는 항상 env를 처음부터 만들어 띄웁니다(상속 없음): 임시 HOME, PATH=<desktop/dev/fakebin>:/usr/bin:/bin,
  LOGNAME=USER=jazzdev, 임시 JAZZ_FAKE_LOG. 실제 launchctl·pmset·osascript는 실행하지 않습니다.
- 실제 HOME·PATH·사용자 이름을 흉내 내는 우회 시도는 --base를 **canary 스텁**으로 줍니다. 가드가 고장 나
  import까지 가더라도 스텁이 마커만 남기고 곧바로 종료 99로 끝나, 실제 LaunchAgents를 읽지 않습니다.
- sandbox --base는 $HOME/scripts(임시)만 허용됩니다(검사 3, 옵션 B). canary·스텁도 그 자리에 둡니다.
- --base = 실제 ~/scripts 경우는 서브프로세스로 돌리지 않고 preflight()를 임시 "실제 홈"으로 단위 테스트하고,
  그 경로를 stat·lstat하지 않았는지 os 함수를 감싸 확인합니다.
- 409 복사본은 다른 base가 아니라, sandbox LaunchAgents에 다른 임시 폴더의 jazz.sh를 가리키는 plist를 둬서 만듭니다.
- readonly가 아닌 사이드카에는 /api/test·/api/stop을 보내지 않습니다(jazz.sh를 띄우므로).
- live 경로는 임시 폴더의 가짜 설치본 + 가짜 HOME·fakebin으로만, 적용(POST) 없이 확인합니다.
"""
import ast
import getpass
import http.client
import importlib.util
import json
import os
import pwd
import select
import shutil
import stat
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

HERE = Path(__file__).resolve().parent
PYDIR = HERE.parent                      # desktop/python
DESKTOP = PYDIR.parent
REPO = DESKTOP.parent
SIDECAR = PYDIR / "sidecar.py"
FAKEBIN = DESKTOP / "dev" / "fakebin"
DEV_DIR = DESKTOP / "dev"

sys.dont_write_bytecode = True   # 저장소(레거시 파일 옆 포함)에 __pycache__를 만들지 않음
for p in (str(PYDIR), str(DEV_DIR)):
    if p not in sys.path:
        sys.path.insert(0, p)
import prepare_dev_home  # noqa: E402
import sidecar  # noqa: E402

# 사이드카를 띄울 인터프리터: 앱과 같은 /usr/bin/python3 (ADR-0001 5절). CI의 python3가 3.12여도 3.9 호환을 검증
PY = "/usr/bin/python3" if os.access("/usr/bin/python3", os.X_OK) else sys.executable
_PW = pwd.getpwuid(os.getuid())
REAL_HOME, REAL_USER = _PW.pw_dir, _PW.pw_name
REAL_PATH = "/usr/bin:/bin:/usr/sbin:/sbin"   # 실제 명령이 있는 PATH (찾기만 하고 실행하지 않음)
COMMANDS = ("launchctl", "pmset", "osascript", "caffeinate")   # sidecar.FAKE_COMMANDS와 같아야 함(M6 D8: caffeinate)
# fakebin 폴더의 파일 전부
FAKEBIN_FILES = COMMANDS
HANDSHAKE_KEYS = {"port", "token", "base", "pid", "location", "mode", "readonly"}

STUB_OK = '''
import pathlib
pathlib.Path(__file__).with_name("IMPORTED").write_text("x")
def location(): return {"base": "", "live": [], "is_live": False}
def apply_confirmed(d, l): return False
class H: pass
TOKEN = "stub"; PORT = 8765; BASE = pathlib.Path(__file__).resolve().parent
AGENTS = pathlib.Path.home() / "Library" / "LaunchAgents"
PREFIX = "com.jazzdev.jazz."
'''
# 가드가 고장 나 import까지 가면 마커만 남기고 곧바로 종료 (실제 시스템을 읽거나 쓰지 않음)
STUB_CANARY = '''
import pathlib, sys
pathlib.Path(__file__).with_name("IMPORTED").write_text("x")
sys.exit(99)
'''


def load_jazz_settings(path):
    """parse_repeat_wake·validate 같은 순수 함수만 쓰려고 import. HOME·LOGNAME은 임시값으로 바꿔 둠."""
    with mock.patch.dict(os.environ, {"HOME": tempfile.gettempdir(), "LOGNAME": "jazzdev", "USER": "jazzdev"}):
        spec = importlib.util.spec_from_file_location("jazz_settings_under_test_%d" % id(path), str(path))
        mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mod)
    return mod


class Base(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(os.path.realpath(tempfile.mkdtemp(prefix="sidecar-test-")))
        self.addCleanup(shutil.rmtree, str(self.tmp), True)
        self.home = self.tmp / "home"
        self.home.mkdir()
        self.log = self.tmp / "fakelog" / "calls.log"

    # ---- env·설치본 ----
    def env(self, **over):
        e = {"HOME": str(self.home), "PATH": "%s:/usr/bin:/bin" % FAKEBIN, "LOGNAME": "jazzdev",
             "USER": "jazzdev", "LANG": "en_US.UTF-8", "JAZZ_FAKE_LOG": str(self.log)}
        e.update(over)
        return {k: v for k, v in e.items() if v is not None}

    def install(self, dev_home=None):
        """prepare_dev_home으로 실제 jazz_settings 복사본을 만듦 (기본: sandbox HOME/scripts)."""
        return prepare_dev_home.prepare(repo=REPO, dev_home=dev_home or self.home)

    def stub(self, source, name="stub", home=False):
        """home=True면 sandbox HOME의 $HOME/scripts에 만듦 (옵션 B: sandbox --base는 여기만 허용)."""
        d = self.home / "scripts" if home else self.tmp / name
        d.mkdir()
        (d / "jazz_settings.py").write_text(source)
        return d

    def sandbox_args(self, base, fakebin=FAKEBIN, *extra):
        return ["--sandbox", "--fakebin", str(fakebin), "--base", str(base)] + list(extra)

    # ---- 실행 ----
    def run_sidecar(self, args, env):
        """끝날 때까지 실행 (stdin은 바로 EOF). 서버가 떠 버려도 EOF로 곧 꺼짐."""
        return subprocess.run([PY, "-I", "-B", str(SIDECAR)] + args, env=env, input=b"",
                              stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=30)

    def start(self, args, env):
        p = subprocess.Popen([PY, "-I", "-B", str(SIDECAR)] + args, env=env, stdin=subprocess.PIPE,
                             stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        self.addCleanup(self._kill, p)
        ready, _, _ = select.select([p.stdout], [], [], 15)
        if not ready:
            p.kill()
            self.fail("핸드셰이크가 15초 안에 오지 않음")
        line = p.stdout.readline()
        if not line:
            p.wait(5)
            self.fail("핸드셰이크 없이 종료: rc=%s stderr=%s" % (p.returncode, p.stderr.read().decode()))
        return p, json.loads(line)

    @staticmethod
    def _kill(p):
        if p.poll() is None:
            p.kill()
            p.wait(5)
        for s in (p.stdin, p.stdout, p.stderr):
            if s and not s.closed:
                s.close()

    @staticmethod
    def stop(p):
        """stdin을 닫아 정상 종료시키고 (rc, 남은 stdout, stderr)를 돌려줌."""
        p.stdin.close()
        rc = p.wait(10)
        return rc, p.stdout.read(), p.stderr.read()

    @staticmethod
    def req(port, method, path, body=None, token=None, host=None):
        c = http.client.HTTPConnection("127.0.0.1", port, timeout=15)
        h = {"Host": host or "127.0.0.1:%d" % port}
        data = None
        if body is not None:
            data = json.dumps(body).encode()
            h["Content-Type"] = "application/json"
        if token is not None:
            h["X-Token"] = token
        c.request(method, path, body=data, headers=h)
        r = c.getresponse()
        raw = r.read()
        c.close()
        try:
            return r.status, json.loads(raw)
        except ValueError:
            return r.status, raw

    def calls(self):
        return self.log.read_text().splitlines() if self.log.exists() else []

    def assert_blocked(self, r, code, base, imported=False):
        self.assertEqual(r.returncode, code, r.stderr.decode())
        self.assertEqual(r.stdout, b"", "핸드셰이크가 나가면 안 됨")
        self.assertEqual((Path(base) / "IMPORTED").exists(), imported, "import 여부")


# ---------- ① 종료 21 (S11) ----------
class TestArgs(Base):
    def setUp(self):
        super().setUp()
        self.base = self.stub(STUB_CANARY)

    def check21(self, args):
        r = self.run_sidecar(args, self.env())
        self.assert_blocked(r, 21, self.base)

    def test_missing_mode_exits_21(self):
        self.check21(["--fakebin", str(FAKEBIN), "--base", str(self.base)])

    def test_no_args_exits_21(self):
        self.check21([])

    def test_both_modes_exits_21(self):
        """--sandbox와 --live를 함께 주면 21 (ADR-0001 3절에서 M2a로 미룬 결정)."""
        self.check21(["--sandbox", "--live", "--fakebin", str(FAKEBIN), "--base", str(self.base)])

    def test_sandbox_without_fakebin_exits_21(self):
        self.check21(["--sandbox", "--base", str(self.base)])

    def test_missing_base_exits_21(self):
        self.check21(["--sandbox", "--fakebin", str(FAKEBIN)])
        self.check21(["--sandbox", "--fakebin", str(FAKEBIN), "--base"])

    def test_base_not_dir_exits_21_in_live(self):
        """live만 ①에서 폴더인지 봄. sandbox는 --base를 ①에서 stat하지 않고 검사 3이 20으로 막음(아래)."""
        self.check21(["--live", "--base", str(self.tmp / "nope")])

    def test_base_not_dir_in_sandbox_exits_20(self):
        """케이스별 메시지 (옵션 B 리뷰 #4): 다른 곳의 없는 폴더는 문자열 비교에서, $HOME/scripts 없음은 lstat에서."""
        cases = ((self.tmp / "nope", "--base가 sandbox HOME의 $HOME/scripts가 아닙니다"),
                 (self.home / "scripts", "--base($HOME/scripts): 없습니다"))
        for base, want in cases:
            r = self.run_sidecar(self.sandbox_args(base), self.env())
            self.assert_blocked(r, 20, self.base)
            self.assertIn(want, r.stderr.decode(), base)

    def test_unknown_or_duplicate_arg_exits_21(self):
        self.check21(self.sandbox_args(self.base, FAKEBIN, "--port", "8765"))
        self.check21(self.sandbox_args(self.base, FAKEBIN, "--sandbox"))

    def test_live_with_fakebin_exits_21(self):
        self.check21(["--live", "--fakebin", str(FAKEBIN), "--base", str(self.base)])

    def test_parse_args_unit(self):
        ok = sidecar.parse_args(["--live", "--readonly", "--base", str(self.base)])
        self.assertEqual(ok, {"mode": "live", "base": str(self.base), "fakebin": None, "readonly": True})
        for bad in (["--sandbox", "--live", "--base", str(self.base)], ["--base", str(self.base)],
                    ["--live", "--base", "--readonly"]):
            with self.assertRaises(sidecar.UsageError):
                sidecar.parse_args(bad)


# ---------- ② ⑤ 종료 20 (S10) ----------
class TestTripwire(Base):
    """ADR-0002 위험 시나리오 표의 우회 시도 4종 + 경계 사례. 모두 import 전에 20, 서버 미기동."""

    def setUp(self):
        super().setUp()
        # canary는 sandbox HOME의 $HOME/scripts(임시 폴더)에. 그래야 의도한 검사 하나만 걸림(검사 3은 통과)
        self.base = self.stub(STUB_CANARY, home=True)

    def blocked(self, env, fakebin=FAKEBIN, base=None, canary=None):
        default_base = base is None
        base = self.base if default_base else base
        r = self.run_sidecar(self.sandbox_args(base, fakebin), env)
        self.assert_blocked(r, 20, canary or self.base)
        self.assertEqual(self.calls(), [])
        err = r.stderr.decode()
        if env.get("HOME") == str(self.home) and default_base:
            self.assertNotIn("--base", err, "의도한 검사만 걸려야 함")
        return err

    def test_real_home_real_path(self):
        """표 1행: 실제 HOME·PATH·사용자 (12/4와 같음)."""
        self.blocked(self.env(HOME=REAL_HOME, PATH=REAL_PATH, LOGNAME=REAL_USER, USER=REAL_USER))

    def test_fake_home_real_path(self):
        """표 2행: 가짜 HOME + 실제 PATH·사용자."""
        err = self.blocked(self.env(PATH=REAL_PATH, LOGNAME=REAL_USER, USER=REAL_USER))
        self.assertIn("fakebin 밖", err)

    def test_real_home_fake_path(self):
        """표 3행: 실제 HOME + 가짜 PATH."""
        err = self.blocked(self.env(HOME=REAL_HOME, LOGNAME=REAL_USER, USER=REAL_USER))
        self.assertIn("HOME이 실제 홈", err)

    def test_real_logname(self):
        """HOME·PATH는 가짜지만 LOGNAME·USER가 실제 → 라벨이 실제 com.<user>.jazz.와 겹침."""
        err = self.blocked(self.env(LOGNAME=REAL_USER, USER=REAL_USER))
        self.assertIn("LOGNAME", err)

    def test_fake_home_and_logname_real_path(self):
        """표 밖 조합: HOME·LOGNAME만 바꾸고 PATH가 실제 (본문 39행)."""
        self.blocked(self.env(PATH=REAL_PATH))

    def test_user_must_also_be_jazzdev(self):
        self.blocked(self.env(USER=REAL_USER))
        self.blocked(self.env(LOGNAME=None))

    def test_home_symlink_to_real_home(self):
        link = self.tmp / "homelink"
        link.symlink_to(REAL_HOME)
        self.blocked(self.env(HOME=str(link)))

    def test_home_trailing_slash(self):
        self.blocked(self.env(HOME=REAL_HOME.rstrip("/") + "/"))

    def test_home_missing(self):
        self.blocked(self.env(HOME=None))
        self.blocked(self.env(HOME=str(self.tmp / "no-such-home")))

    def test_command_missing_from_path(self):
        self.blocked(self.env(PATH=str(self.tmp / "empty")))

    def test_fake_commands_match_this_list(self):
        """M6 D8: 사이드카 검사 목록에 caffeinate가 들어 있고, 이 파일의 COMMANDS와 같음."""
        self.assertEqual(sidecar.FAKE_COMMANDS, COMMANDS)
        self.assertIn("caffeinate", sidecar.FAKE_COMMANDS)

    def _fakebin_without_caffeinate(self):
        fb = self.tmp / "fb-no-caff"
        fb.mkdir()
        for n in COMMANDS:
            if n != "caffeinate":
                shutil.copy2(str(FAKEBIN / n), str(fb / n))
        return fb

    def test_fakebin_without_caffeinate_real_one_on_path(self):
        """M6 D8: fakebin에 caffeinate가 없어 PATH 뒤쪽의 실제 /usr/bin/caffeinate가 잡히면 거부(실행은 안 함)."""
        fb = self._fakebin_without_caffeinate()
        if shutil.which("caffeinate", path="/usr/bin:/bin") is None:
            self.skipTest("/usr/bin/caffeinate 없음(macOS 아님)")
        err = self.blocked(self.env(PATH="%s:/usr/bin:/bin" % fb), fakebin=fb)
        self.assertIn("caffeinate가 --fakebin 밖", err)

    def test_fakebin_without_caffeinate_not_on_path(self):
        """M6 D8: PATH 어디에도 caffeinate가 없어도 거부."""
        fb = self._fakebin_without_caffeinate()
        err = self.blocked(self.env(PATH=str(fb)), fakebin=fb)
        self.assertIn("PATH에서 caffeinate를 찾지 못했습니다", err)

    def test_fakebin_name_prefix_is_not_enough(self):
        """--fakebin=…/fb인데 실제 명령은 …/fb-evil에 있음 (문자열 prefix 비교면 통과했을 경우)."""
        fb, evil = self.tmp / "fb", self.tmp / "fb-evil"
        fb.mkdir()
        evil.mkdir()
        for n in COMMANDS:
            (evil / n).write_text("#!/bin/sh\nexit 0\n")
            (evil / n).chmod(0o755)
        self.blocked(self.env(PATH="%s:/usr/bin:/bin" % evil), fakebin=fb)

    def test_fakebin_entry_resolving_outside(self):
        """fakebin 안의 이름이 밖의 실행 파일을 가리키는 링크면 거부 (realpath 기준)."""
        fb, other = self.tmp / "fb2", self.tmp / "other"
        fb.mkdir()
        other.mkdir()
        for n in COMMANDS:
            (other / n).write_text("#!/bin/sh\nexit 0\n")
            (other / n).chmod(0o755)
            (fb / n).symlink_to(other / n)
        self.blocked(self.env(PATH="%s:/usr/bin:/bin" % fb), fakebin=fb)

    # --- 검사 3 (옵션 B, 2026-12-08): --base = $HOME/scripts, 링크 아님 ---
    NOT_HOME_SCRIPTS = "--base가 sandbox HOME의 $HOME/scripts가 아닙니다"

    def preflight(self, base, real_home=REAL_HOME, **env_over):
        args = {"mode": "sandbox", "base": str(base), "fakebin": str(FAKEBIN), "readonly": False}
        return sidecar.preflight(args, self.env(**env_over), str(real_home))

    def preflight_traced(self, base, real_home):
        """preflight가 건드린 경로를 기록 (stat·lstat·access·listdir). realpath·isdir·which도 결국 이 함수들을 부름."""
        seen = []

        def spy(name):
            orig = getattr(os, name)

            def f(p, *a, **k):
                seen.append(os.fspath(p) if not isinstance(p, int) else p)
                return orig(p, *a, **k)
            return mock.patch.object(os, name, f)
        with spy("stat"), spy("lstat"), spy("access"), spy("listdir"), spy("scandir"):
            probs = self.preflight(base, real_home)
        seen = [s for s in seen if isinstance(s, str)]
        self.assertIn(str(self.home), seen, "감시가 동작함 (HOME은 stat됨)")
        return probs, seen

    def assert_untouched(self, seen, *roots):
        for root in roots:
            root = str(root).rstrip("/")
            hits = [s for s in seen if s == root or s.startswith(root + "/")]
            self.assertEqual(hits, [], "접근하면 안 되는 경로: %s" % root)

    def test_base_is_real_scripts_rejected_without_touching_it(self):
        """--base = (임시 가짜) 실제 ~/scripts → 거부. 그 폴더는 stat·lstat·realpath하지 않음."""
        fake_real = self.tmp / "realhome"
        (fake_real / "scripts").mkdir(parents=True)
        link = self.tmp / "scripts-link"
        link.symlink_to(fake_real / "scripts")
        for base in (fake_real / "scripts", str(fake_real / "scripts") + "/", link):
            probs, seen = self.preflight_traced(base, fake_real)
            self.assertEqual(probs, [self.NOT_HOME_SCRIPTS], base)
            self.assert_untouched(seen, fake_real / "scripts", link)

    def test_symlinked_real_scripts_closed(self):
        """리뷰 #1 닫힘: 실제 ~/scripts가 X를 가리키는 링크여도 --base=X는 $HOME/scripts가 아니므로 거부.
        (옵션 B 전에는 통과하던 경우.) 실제 ~/scripts와 X 모두 접근하지 않음."""
        fake_real = self.tmp / "realhome"
        fake_real.mkdir()
        target = self.tmp / "install-x"
        target.mkdir()
        (fake_real / "scripts").symlink_to(target)
        probs, seen = self.preflight_traced(target, fake_real)
        self.assertEqual(probs, [self.NOT_HOME_SCRIPTS])
        self.assert_untouched(seen, fake_real / "scripts", target)

    def test_other_install_dir_blocked_before_import(self):
        """리뷰 #3 닫힘: sandbox에서 $HOME/scripts가 아닌 다른 설치 폴더 → import 전 20."""
        other = self.stub(STUB_CANARY, "other-install")
        err = self.blocked(self.env(), base=other, canary=other)
        self.assertIn(self.NOT_HOME_SCRIPTS, err)

    def test_preflight_passes_clean_sandbox(self):
        base = self.install()
        self.assertEqual(str(base), str(self.home / "scripts"))
        self.assertEqual(self.preflight(base), [])
        self.assertEqual(self.preflight(str(base) + "/"), [], "끝의 '/'")
        self.assertEqual(self.preflight("%s/./scripts" % self.home), [], "'.'")
        self.assertEqual(self.preflight(base, HOME=str(self.home) + "/"), [], "HOME 끝의 '/'")

    def test_ancestor_symlink_of_home_is_allowed(self):
        """sandbox HOME 위쪽 조상의 링크(/var → /private/var 같은 경우)는 검사하지 않음 → 정상 통과."""
        self.install()
        anc = self.tmp / "anc-link"
        anc.symlink_to(self.tmp)
        home = anc / "home"
        self.assertEqual(self.preflight(home / "scripts", HOME=str(home)), [])

    def test_base_case_mismatch_rejected(self):
        """대소문자: 정확히 같은 문자열만 통과 (macOS 기본 볼륨에서는 같은 폴더여도 거부, fail-closed)."""
        self.install()
        self.assertEqual(self.preflight(self.home / "Scripts"), [self.NOT_HOME_SCRIPTS])

    def test_base_dotdot_escape_blocked(self):
        """--base=$HOME/evil/../scripts, evil → 바깥 링크. 문자열로는 $HOME/scripts지만 커널은 바깥/scripts로 감."""
        self.base.rename(self.tmp / "unused")
        outside = self.tmp / "outside"
        (outside / "sub").mkdir(parents=True)
        (outside / "scripts").mkdir()
        (outside / "scripts" / "jazz_settings.py").write_text(STUB_CANARY)
        (self.home / "scripts").mkdir()
        (self.home / "evil").symlink_to(outside / "sub")
        base = "%s/evil/../scripts" % self.home
        err = self.blocked(self.env(), base=base, canary=outside / "scripts")
        self.assertIn("'..'", err)

    def test_home_dotdot_blocked(self):
        (self.home / "evil").symlink_to(self.tmp)
        err = self.blocked(self.env(HOME="%s/evil/../home" % self.home), base=self.base)
        self.assertIn("'..'", err)

    def test_base_is_symlink_blocked(self):
        """$HOME/scripts(= --base) 자체가 링크 → 20. 링크 대상의 canary는 import되지 않음."""
        target = self.tmp / "link-target"
        self.base.rename(target)
        (self.home / "scripts").symlink_to(target)
        for base in (self.home / "scripts", str(self.home / "scripts") + "/"):
            err = self.blocked(self.env(), base=base, canary=target)
            self.assertIn("심볼릭 링크", err)

    def test_sandbox_home_is_symlink_blocked(self):
        """sandbox HOME 자체가 링크 → 20 (실제 홈이 아닌 곳을 가리켜도)."""
        link = self.tmp / "home-link"
        link.symlink_to(self.home)
        err = self.blocked(self.env(HOME=str(link)), base=link / "scripts")
        self.assertIn("sandbox HOME: 심볼릭 링크", err)

    # --- $HOME/scripts 안의 링크 (옵션 B 리뷰 #1) ---
    def locked_vault(self):
        """링크 대상을 둘 폴더. 권한 0o000으로 잠가, 사이드카가 링크를 따라가면 EACCES로 드러나게 함."""
        if os.geteuid() == 0:
            self.skipTest("root는 권한 0o000을 무시함")
        vault = self.tmp / "vault"
        (vault / "dir").mkdir(parents=True)
        (vault / "jazz_settings.py").write_text(STUB_CANARY)
        (vault / "file").write_text("x")
        vault.chmod(0)
        self.addCleanup(vault.chmod, 0o700)   # rmtree(setUp에서 먼저 등록)보다 먼저 실행됨
        return vault

    def test_file_symlink_inside_base_blocked(self):
        """$HOME/scripts/jazz_settings.py가 링크 → BASE.resolve()가 대상 폴더가 되므로 import 전 20."""
        vault = self.locked_vault()
        (self.base / "jazz_settings.py").unlink()
        (self.base / "jazz_settings.py").symlink_to(vault / "jazz_settings.py")
        err = self.blocked(self.env(), base=str(self.base))
        self.assertIn("--base($HOME/scripts) 안에 심볼릭 링크: jazz_settings.py", err)

    def test_inner_symlinks_rejected_without_following(self):
        """폴더 링크(alarms/)·하위 폴더의 .tmp 링크(atomic_write가 따라가 씀) 모두 거부. 링크 경로·대상은 열지 않음."""
        vault = self.locked_vault()
        (self.base / "state" / "sub").mkdir(parents=True)
        cases = (("alarms", vault / "dir"), ("state/sub/alarms.json.tmp", vault / "file"))
        for rel, target in cases:
            link = self.base / rel
            link.symlink_to(target)
            probs, seen = self.preflight_traced(self.base, REAL_HOME)
            self.assertEqual(probs, ["--base($HOME/scripts) 안에 심볼릭 링크: %s" % rel])
            self.assertIn(str(self.base), seen, "트리 검사가 실행됨")
            self.assert_untouched(seen, link, vault)
            link.unlink()
        self.assertEqual(self.preflight(self.base), [], "링크를 지우면 통과")

    def test_many_inner_symlinks_listed_briefly(self):
        for i in range(7):
            (self.base / ("l%d" % i)).symlink_to(self.tmp / "nowhere")
        self.assertEqual(self.preflight(self.base),
                         ["--base($HOME/scripts) 안에 심볼릭 링크: l0, l1, l2, l3, l4 외 2개"])

    def test_base_not_a_dir_blocked(self):
        self.base.rename(self.tmp / "moved")
        (self.home / "scripts").write_text("x")
        self.assertEqual(self.preflight(self.home / "scripts"), ["--base($HOME/scripts): 폴더가 아닙니다"])

    def test_home_inside_real_scripts_rejected(self):
        """HOME이 (임시 가짜) 실제 ~/scripts 안이면 검사 2에서 거부 → 검사 3의 lstat·scandir가 그 안을 보지 않음.
        경로 그대로·대소문자 차이는 stat 전에 문자열로, 링크를 거친 경우는 HOME의 realpath로 잡음."""
        fake_real = self.tmp / "realhome"
        inner = fake_real / "scripts" / "x"
        (inner / "scripts").mkdir(parents=True)
        hl = self.tmp / "home-to-real-scripts"
        hl.symlink_to(inner)
        cases = ((inner, "HOME이 실제 ~/scripts 안입니다", False),
                 (fake_real / "scripts", "HOME이 실제 ~/scripts 안입니다", False),
                 (fake_real / "Scripts" / "x", "HOME이 실제 ~/scripts 안입니다", False),
                 (hl, "HOME이 실제 ~/scripts 안입니다 (링크를 거쳐)", True))
        for home, want, via_link in cases:
            seen = {}

            def spy(name):
                orig = getattr(os, name)

                def f(p, *a, **k):
                    if not isinstance(p, int):
                        seen.setdefault(name, []).append(os.fspath(p))
                    return orig(p, *a, **k)
                return mock.patch.object(os, name, f)
            args = {"mode": "sandbox", "base": str(Path(home) / "scripts"), "fakebin": str(FAKEBIN),
                    "readonly": False}
            with spy("stat"), spy("lstat"), spy("access"), spy("listdir"), spy("scandir"):
                probs = sidecar.preflight(args, self.env(HOME=str(home)), str(fake_real))
            self.assertIn(want, probs, home)
            self.assertIn("검사 3 생략: HOME이 검사 2를 통과하지 못했습니다", probs)
            # 링크를 거친 경우의 HOME realpath(lstat)만 예외. scandir·stat·listdir는 어느 경우에도 없음
            names = ("stat", "access", "listdir", "scandir") if via_link else ("stat", "lstat", "access", "listdir",
                                                                                "scandir")
            for n in names:
                self.assert_untouched(seen.get(n, []), fake_real / "scripts", fake_real / "Scripts")
            self.assert_untouched(seen.get("lstat", []), inner / "scripts")

    def test_home_case_variant_of_real_home_rejected(self):
        """HOME이 실제 홈과 대소문자만 다름(macOS 기본 볼륨에선 같은 폴더) → 거부, 검사 3 생략, 실제 ~/scripts 미접근.
        realpath는 대소문자를 정규화하지 않으므로 거부 쪽 비교를 대소문자 무시로 함. (임시 가짜 실제 홈만 사용)"""
        fake_real = self.tmp / "realhome"
        (fake_real / "scripts").mkdir(parents=True)
        variant = self.tmp / "RealHome"
        args = {"mode": "sandbox", "base": str(variant / "scripts"), "fakebin": str(FAKEBIN), "readonly": False}
        seen = []
        origs = {n: getattr(os, n) for n in ("stat", "lstat", "scandir", "listdir", "access")}

        def wrap(n):
            return lambda p, *a, **k: (seen.append(os.fspath(p)), origs[n](p, *a, **k))[1]
        with mock.patch.multiple(os, **{n: wrap(n) for n in origs}):
            probs = sidecar.preflight(args, self.env(HOME=str(variant)), str(fake_real))
        self.assertIn("HOME이 실제 홈입니다", probs)
        self.assertIn("검사 3 생략: HOME이 검사 2를 통과하지 못했습니다", probs)
        self.assert_untouched(seen, fake_real / "scripts", variant / "scripts", variant)

    def test_check3_skipped_when_home_is_real(self):
        """검사 2 실패(HOME = 실제 홈) 시 검사 3은 건너뜀 → 그때의 $HOME/scripts(= 실제 ~/scripts)를 lstat하지 않음.
        (실제 홈은 임시 가짜로 대체해 확인)"""
        fake_real = self.tmp / "realhome"
        (fake_real / "scripts").mkdir(parents=True)
        args = {"mode": "sandbox", "base": str(fake_real / "scripts"), "fakebin": str(FAKEBIN), "readonly": False}
        seen = []
        orig = os.lstat
        with mock.patch.object(os, "lstat", lambda p, *a, **k: (seen.append(os.fspath(p)), orig(p, *a, **k))[1]):
            probs = sidecar.preflight(args, self.env(HOME=str(fake_real)), str(fake_real))
        self.assertIn("HOME이 실제 홈입니다", probs)
        self.assertIn("검사 3 생략: HOME이 검사 2를 통과하지 못했습니다", probs)
        self.assert_untouched(seen, fake_real / "scripts")

    def test_preflight_has_no_override_hook(self):
        """실제 홈은 pwd에서만 읽음 (env로 바꾸는 훅이 있으면 그 자체가 우회로)."""
        with mock.patch.dict(os.environ, {"HOME": str(self.home)}):
            self.assertEqual(sidecar.real_home(), REAL_HOME)

    # --- ⑤ import 후 재확인 ---
    def test_prefix_recheck_after_import(self):
        self.base.rename(self.tmp / "unused")
        base = self.stub(STUB_OK.replace('PREFIX = "com.jazzdev.jazz."', 'PREFIX = "com.other.jazz."'), home=True)
        r = self.run_sidecar(self.sandbox_args(base), self.env())
        self.assert_blocked(r, 20, base, imported=True)
        self.assertIn("PREFIX", r.stderr.decode())

    def test_agents_recheck_after_import(self):
        src = STUB_OK.replace('AGENTS = pathlib.Path.home() / "Library" / "LaunchAgents"',
                              'AGENTS = pathlib.Path("/tmp/elsewhere/LaunchAgents")')
        self.base.rename(self.tmp / "unused")
        base = self.stub(src, home=True)
        r = self.run_sidecar(self.sandbox_args(base), self.env())
        self.assert_blocked(r, 20, base, imported=True)
        self.assertIn("AGENTS", r.stderr.decode())


# ---------- ④ 종료 10 (S11) ----------
class TestCompat(Base):
    def test_old_install_exits_10(self):
        """409 가드가 없는 v4.0 미만 (location·apply_confirmed 없음)."""
        src = STUB_OK.replace("def location():", "def _location():").replace("def apply_confirmed", "def _ac")
        base = self.stub(src, home=True)
        r = self.run_sidecar(self.sandbox_args(base), self.env())
        self.assert_blocked(r, 10, base, imported=True)
        self.assertIn("구버전", r.stderr.decode())

    def test_missing_handler_exits_10(self):
        base = self.stub(STUB_OK.replace("class H: pass", ""), home=True)
        r = self.run_sidecar(self.sandbox_args(base), self.env())
        self.assert_blocked(r, 10, base, imported=True)

    def test_current_install_passes(self):
        j = load_jazz_settings(REPO / "jazz_settings.py")
        self.assertEqual(sidecar.missing_attrs(j), [])


# ---------- ⑥ 서버: 핸드셰이크·Host·토큰·stdin (sandbox, 실제 jazz_settings 복사본) ----------
class TestServer(Base):
    def setUp(self):
        super().setUp()
        self.base = self.install()
        self.p, self.hs = self.start(self.sandbox_args(self.base), self.env())
        self.port, self.token = self.hs["port"], self.hs["token"]

    def test_handshake_format(self):
        hs = self.hs
        self.assertEqual(set(hs), HANDSHAKE_KEYS)
        self.assertIsInstance(hs["port"], int)
        self.assertGreater(hs["port"], 0)
        self.assertRegex(hs["token"], r"^[0-9a-f]{32}$")
        self.assertEqual(hs["base"], os.path.realpath(str(self.base)))
        self.assertEqual(hs["pid"], self.p.pid)
        self.assertEqual(hs["mode"], "sandbox")
        self.assertIs(hs["readonly"], False)
        self.assertEqual(hs["location"], {"base": hs["base"], "live": [hs["base"]], "is_live": True})
        rc, rest, _ = self.stop(self.p)
        self.assertEqual(rc, 0)
        self.assertEqual(rest, b"", "핸드셰이크 뒤 stdout에는 아무것도 없음")

    def test_host_check_on_random_port(self):
        """R2: j.PORT를 새 포트로 덮어써 Host 검사가 그대로 동작."""
        st, body = self.req(self.port, "GET", "/api/ping")
        self.assertEqual((st, body["base"]), (200, self.hs["base"]))
        self.assertEqual(self.req(self.port, "GET", "/api/ping", host="localhost:%d" % self.port)[0], 200)
        self.assertEqual(self.req(self.port, "GET", "/api/ping", host="127.0.0.1:8765")[0], 403)
        self.assertEqual(self.req(self.port, "GET", "/api/ping", host="evil.example:%d" % self.port)[0], 403)
        self.assertEqual(self.req(self.port, "POST", "/api/save", {}, self.token, host="evil.example")[0], 403)

    def test_token_required_for_post(self):
        data = json.loads((self.base / "alarms.json").read_text())
        data["alarms"][0]["start"] = "07:30"
        self.assertEqual(self.req(self.port, "POST", "/api/save", data)[0], 403)
        self.assertEqual(self.req(self.port, "POST", "/api/save", data, "0" * 32)[0], 403)
        self.assertEqual(json.loads((self.base / "alarms.json").read_text())["alarms"][0]["start"], "08:00")
        st, body = self.req(self.port, "POST", "/api/save", data, self.token)
        self.assertEqual(st, 200, body)
        self.assertEqual(json.loads((self.base / "alarms.json").read_text())["alarms"][0]["start"], "07:30")
        self.assertEqual(self.calls(), [], "save는 launchctl·pmset을 부르지 않음")

    def test_token_not_in_stderr(self):
        self.req(self.port, "POST", "/api/save", {}, "bad")
        self.req(self.port, "GET", "/api/config")
        self.req(self.port, "GET", "/nope")
        rc, rest, err = self.stop(self.p)
        self.assertEqual(rc, 0)
        self.assertNotIn(self.token.encode(), err)
        self.assertNotIn(self.token.encode(), rest)

    def test_stdin_eof_exits(self):
        self.p.stdin.close()
        self.assertEqual(self.p.wait(10), 0)
        with self.assertRaises(OSError):
            self.req(self.port, "GET", "/api/ping")

    def test_never_uses_8765(self):
        """8765 재사용 금지: 항상 port 0으로 새로 바인드, 기존 서버 탐지·연결 함수를 부르지 않음."""
        self.assertNotEqual(self.port, 8765)
        _, hs2 = self.start(self.sandbox_args(self.base), self.env())
        self.assertNotIn(hs2["port"], (8765, self.port))
        tree = ast.parse(SIDECAR.read_text(encoding="utf-8"))
        called = {n.func.attr for n in ast.walk(tree) if isinstance(n, ast.Call) and isinstance(n.func, ast.Attribute)}
        self.assertFalse(called & {"open_server", "is_running", "server_url", "location_notice"})
        nums = {n.value for n in ast.walk(tree) if isinstance(n, ast.Constant) and isinstance(n.value, int)}
        self.assertNotIn(8765, nums)

    def test_restart_after_apply_passes_tree_check(self):
        """적용으로 alarms/·state/가 생긴 뒤에도 링크 검사(옵션 B 리뷰 #1)에 걸리지 않고 다시 뜸."""
        data = json.loads((self.base / "alarms.json").read_text())
        self.assertEqual(self.req(self.port, "POST", "/api/apply", data, self.token)[0], 200)
        self.assertTrue((self.base / "alarms").is_dir() and (self.base / "state").is_dir())
        self.assertEqual(self.stop(self.p)[0], 0)
        p2, hs2 = self.start(self.sandbox_args(self.base), self.env())
        self.assertEqual(hs2["base"], self.hs["base"])
        self.assertEqual(self.stop(p2)[0], 0)

    def test_apply_in_sandbox_records_only_to_calls_log(self):
        data = json.loads((self.base / "alarms.json").read_text())
        st, body = self.req(self.port, "POST", "/api/apply", data, self.token)
        self.assertEqual(st, 200, body)
        self.assertTrue(body["ok"], body)
        calls = self.calls()
        self.assertTrue(any(c.startswith("launchctl bootstrap gui/") and "com.jazzdev.jazz.morning.start" in c
                            for c in calls), calls)
        self.assertFalse([c for c in calls if ("com.%s.jazz." % REAL_USER) in c and REAL_USER != "jazzdev"])
        self.assertTrue(any(c.startswith("osascript ") and "pmset repeat wakeorpoweron MTWRFSU 07:55:00" in c
                            for c in calls), calls)
        agents = self.home / "Library" / "LaunchAgents"
        names = sorted(p.name for p in agents.iterdir())
        self.assertEqual(names, ["com.jazzdev.jazz.morning.start.plist", "com.jazzdev.jazz.morning.stop.plist",
                                 "com.jazzdev.jazz.sleep.start.plist", "com.jazzdev.jazz.sleep.stop.plist"])
        self.assertEqual((self.log.parent / "fake_pmset_repeat.txt").read_text(), "MTWRFSU 07:55:00\n")
        # 다시 적용: 가짜 pmset -g sched가 마지막 기록값을 돌려주므로 암호 창(osascript)을 다시 띄우지 않음
        n_osa = sum(1 for c in calls if c.startswith("osascript "))
        st, body = self.req(self.port, "POST", "/api/apply", data, self.token)
        self.assertEqual(st, 200, body)
        self.assertIn("pmset 변경 없음 (암호 입력 생략)", body["messages"])
        self.assertEqual(sum(1 for c in self.calls() if c.startswith("osascript ")), n_osa)


# ---------- 409 복사본 가드를 그대로 통과 (사이드카에 새 판정 없음) ----------
class TestCopyGuard409(Base):
    """옵션 B 뒤에는 sandbox --base가 항상 $HOME/scripts라 "다른 base"로 복사본을 만들 수 없음.
    대신 sandbox HOME의 LaunchAgents에 **다른 임시 폴더의 jazz.sh**를 실행하는 plist를 둬서 live_dirs()가
    그 폴더를 돌려주게 함 → location().is_live = False. plist·jazz.sh 모두 임시 폴더 안, launchctl은 가짜만."""
    LEGACY = "com.jazzdev.jazz.legacy.start"

    def setUp(self):
        super().setUp()
        import plistlib
        self.base = self.install()                                  # $HOME/scripts
        self.other = self.tmp / "other-install"
        self.other.mkdir()
        (self.other / "jazz.sh").write_text("#!/bin/bash\nexit 0\n")   # 실행하지 않음 (경로만 쓰임)
        self.agents = self.home / "Library" / "LaunchAgents"
        self.agents.mkdir(parents=True)
        with open(str(self.agents / (self.LEGACY + ".plist")), "wb") as f:
            plistlib.dump({"Label": self.LEGACY,
                           "ProgramArguments": ["/bin/bash", str(self.other / "jazz.sh"), "start", "legacy"]}, f)
        self.p, self.hs = self.start(self.sandbox_args(self.base), self.env())
        self.port, self.token = self.hs["port"], self.hs["token"]
        self.data = json.loads((self.base / "alarms.json").read_text())

    def snapshot(self):
        return {p.name: p.read_bytes() for p in self.agents.iterdir()}

    def test_copy_apply_returns_409_and_changes_nothing(self):
        self.assertEqual(self.hs["location"],
                         {"base": os.path.realpath(str(self.base)), "live": [os.path.realpath(str(self.other))],
                          "is_live": False})
        before_agents = self.snapshot()
        before = (self.base / "alarms.json").read_bytes()
        st, body = self.req(self.port, "POST", "/api/apply", self.data, self.token)
        self.assertEqual(st, 409, body)
        self.assertTrue(body["needs_confirm"])
        self.assertEqual(body["location"], self.hs["location"])
        self.assertEqual([c for c in self.calls() if c.startswith("launchctl")], [])
        self.assertEqual(self.snapshot(), before_agents, "LaunchAgents 목록·내용 그대로")
        self.assertEqual((self.base / "alarms.json").read_bytes(), before)
        wrong = dict(self.data, confirm_copy={"base": self.hs["base"], "live": ["/somewhere/else"]})
        self.assertEqual(self.req(self.port, "POST", "/api/apply", wrong, self.token)[0], 409)
        self.assertEqual(self.snapshot(), before_agents)
        self.assertEqual(sorted(p.name for p in self.other.iterdir()), ["jazz.sh"], "다른 폴더는 그대로")

    def test_confirmed_copy_apply_goes_to_sandbox_only(self):
        import plistlib
        _, body = self.req(self.port, "POST", "/api/apply", self.data, self.token)
        loc = body["location"]
        ok = dict(self.data, confirm_copy={"base": loc["base"], "live": loc["live"]})
        st, body = self.req(self.port, "POST", "/api/apply", ok, self.token)
        self.assertEqual(st, 200, body)
        names = sorted(p.name for p in self.agents.iterdir())
        self.assertNotIn(self.LEGACY + ".plist", names, "설정에 없는 jazzdev 라벨은 정리됨")
        self.assertTrue(names and all(n.startswith("com.jazzdev.jazz.") for n in names), names)
        with open(str(self.agents / "com.jazzdev.jazz.morning.start.plist"), "rb") as f:
            pl = plistlib.load(f)
        self.assertEqual(pl["ProgramArguments"][1], str(Path(self.hs["base"]) / "jazz.sh"))
        calls = self.calls()
        self.assertTrue(any("bootstrap" in c for c in calls))
        self.assertTrue(any(c.startswith("launchctl bootout") and self.LEGACY in c for c in calls), calls)
        self.assertEqual(sorted(p.name for p in self.other.iterdir()), ["jazz.sh"], "다른 폴더는 그대로")


# ---------- --readonly (S19②) ----------
class TestReadOnly(Base):
    POST_PATHS = ("/api/save", "/api/apply", "/api/test", "/api/stop", "/api/nope", "/")

    def assert_all_post_403(self, port, token, base):
        data = json.loads((base / "alarms.json").read_text())
        before = sorted(str(p.relative_to(base)) for p in base.rglob("*"))
        for path in self.POST_PATHS:
            for tok in (token, None):
                st, body = self.req(port, "POST", path, dict(data, alarm=data["alarms"][0]), tok)
                self.assertEqual(st, 403, (path, body))
        self.assertEqual(sorted(str(p.relative_to(base)) for p in base.rglob("*")), before)
        self.assertEqual(self.calls(), [])

    def test_readonly_rejects_post(self):
        base = self.install()
        p, hs = self.start(self.sandbox_args(base, FAKEBIN, "--readonly"), self.env())
        self.assertIs(hs["readonly"], True)
        self.assert_all_post_403(hs["port"], hs["token"], base)
        self.assertEqual(self.req(hs["port"], "GET", "/api/config")[0], 200)
        self.assertEqual(self.stop(p)[0], 0)

    def test_live_readonly_with_fake_install(self):
        """live 경로는 임시 가짜 설치본으로만. ②⑤를 건너뛰므로 LOGNAME이 jazzdev가 아니어도 뜸."""
        base = self.install(self.tmp / "install-home")
        env = self.env(LOGNAME="jazzlivetest", USER="jazzlivetest")
        p, hs = self.start(["--live", "--readonly", "--base", str(base)], env)
        self.assertEqual((hs["mode"], hs["readonly"]), ("live", True))
        self.assertEqual(hs["base"], os.path.realpath(str(base)))
        self.assertFalse(hs["location"]["is_live"])
        self.assert_all_post_403(hs["port"], hs["token"], base)
        self.assertEqual(self.stop(p)[0], 0)

    def test_live_starts_without_sandbox_checks(self):
        base = self.install(self.tmp / "install-home")
        p, hs = self.start(["--live", "--base", str(base)], self.env(LOGNAME="jazzlivetest", USER="jazzlivetest"))
        self.assertEqual((hs["mode"], hs["readonly"]), ("live", False))
        self.assertEqual(self.req(hs["port"], "GET", "/api/ping")[0], 200)
        self.assertEqual(self.stop(p)[0], 0)


# ---------- getpass 환경변수 우선 (ADR-0002 4절, PREFIX 분리의 전제) ----------
class TestGetpass(Base):
    def test_getpass_prefers_env_in_process(self):
        cases = [({"LOGNAME": "jazzdev", "USER": REAL_USER}, "jazzdev"),
                 ({"LOGNAME": "", "USER": "jazzdev"}, "jazzdev"),
                 ({"USER": "jazzdev"}, "jazzdev")]
        for env, want in cases:
            clean = {k: v for k, v in os.environ.items() if k not in ("LOGNAME", "USER", "LNAME", "USERNAME")}
            clean.update(env)
            with mock.patch.dict(os.environ, clean, clear=True):
                self.assertEqual(getpass.getuser(), want, env)

    def test_getpass_prefers_env_in_sidecar_python(self):
        """앱이 쓰는 인터프리터(/usr/bin/python3 -I)에서도 같은지."""
        for over in ({}, {"LOGNAME": ""}, {"LOGNAME": None}):
            r = subprocess.run([PY, "-I", "-c", "import getpass; print(getpass.getuser())"],
                               env=self.env(**over), stdout=subprocess.PIPE, timeout=15)
            self.assertEqual(r.stdout.decode().strip(), "jazzdev", over)


# ---------- desktop/dev/fakebin ----------
class TestFakebin(Base):
    def run_fake(self, name, *args, fakebin=FAKEBIN):
        return subprocess.run([str(Path(fakebin) / name)] + list(args), env=self.env(),
                              stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=15)

    def test_files_are_executable(self):
        self.assertEqual(sorted(p.name for p in FAKEBIN.iterdir()), sorted(FAKEBIN_FILES))
        for n in FAKEBIN_FILES:
            mode = (FAKEBIN / n).stat().st_mode
            self.assertTrue(mode & stat.S_IXUSR, n)
            self.assertTrue((FAKEBIN / n).read_text().startswith("#!/bin/bash\n"), n)

    def test_pmset_sched_returns_last_value_in_real_format(self):
        j = load_jazz_settings(REPO / "jazz_settings.py")
        self.assertIsNone(j.parse_repeat_wake(self.run_fake("pmset", "-g", "sched").stdout.decode()))
        cases = [(("MTWRFSU", "07:55:00"), ("MTWRFSU", "07:55:00")),
                 (("MTWRF", "06:30:00"), ("MTWRF", "06:30:00")),
                 (("SU", "00:10:00"), ("SU", "00:10:00")),
                 (("MWF", "12:05:00"), ("?", "12:05:00")),
                 (("R", "23:45:00"), ("?", "23:45:00"))]
        for (days, t), want in cases:
            self.assertEqual(self.run_fake("pmset", "repeat", "wakeorpoweron", days, t).returncode, 0)
            out = self.run_fake("pmset", "-g", "sched").stdout.decode()
            self.assertEqual(j.parse_repeat_wake(out), want, out)
        self.run_fake("pmset", "repeat", "cancel")
        self.assertIsNone(j.parse_repeat_wake(self.run_fake("pmset", "-g", "sched").stdout.decode()))

    def test_osascript_admin_pmset_is_recorded_not_run(self):
        script = 'do shell script "/usr/bin/pmset repeat wakeorpoweron MTWRFSU 07:55:00" with administrator privileges'
        self.assertEqual(self.run_fake("osascript", "-e", script).returncode, 0)
        self.assertEqual((self.log.parent / "fake_pmset_repeat.txt").read_text(), "MTWRFSU 07:55:00\n")
        calls = self.calls()
        self.assertTrue(calls[0].startswith("osascript -e do shell script"))
        self.assertEqual(calls[1].strip(), "pmset repeat wakeorpoweron MTWRFSU 07:55:00")
        bad = self.run_fake("osascript", "-e", 'do shell script "rm -rf /tmp/x" with administrator privileges')
        self.assertEqual(bad.returncode, 1)
        self.assertEqual((self.log.parent / "fake_pmset_repeat.txt").read_text(), "MTWRFSU 07:55:00\n")

    def test_osascript_admin_accepts_only_run_admin_forms(self):
        """리뷰 #5: $cmd를 인용 없이 펼치지 않음. run_admin()의 두 형식만 통과, 나머지는 1이고 상태 그대로."""
        state = self.log.parent / "fake_pmset_repeat.txt"
        admin = 'do shell script "/usr/bin/pmset repeat %s" with administrator privileges'
        self.assertEqual(self.run_fake("osascript", "-e", admin % "wakeorpoweron MWF 06:00:00").returncode, 0)
        for bad in ("wakeorpoweron MTWRFSU 07:55:00 extra", "wakeorpoweron MTWRFSU", "cancel now", "sleep MTWRF 06:00:00"):
            r = self.run_fake("osascript", "-e", admin % bad)
            self.assertEqual(r.returncode, 1, bad)
            self.assertEqual(state.read_text(), "MWF 06:00:00\n", bad)
        self.assertEqual(self.run_fake("osascript", "-e", admin % "cancel").returncode, 0)
        self.assertEqual(state.read_text(), "")
        self.assertEqual(self.calls()[-1].strip(), "pmset repeat cancel")

    def test_launchctl_records_and_answers(self):
        self.assertEqual(self.run_fake("launchctl", "print", "gui/501/com.jazzdev.jazz.x").returncode, 113)
        self.assertEqual(self.run_fake("launchctl", "bootstrap", "gui/501", "/tmp/x.plist").returncode, 0)
        self.assertEqual(self.run_fake("launchctl", "bootout", "gui/501/com.jazzdev.jazz.x").returncode, 0)
        self.assertEqual([c.split(" ")[1] for c in self.calls()], ["print", "bootstrap", "bootout"])

    def test_caffeinate_records_and_exits_at_once(self):
        """M6 D8: jazz.sh의 `caffeinate -i -w $$`를 기록만 하고 기다리지 않고 0으로 끝남(timeout 15초 안)."""
        r = self.run_fake("caffeinate", "-i", "-w", str(os.getpid()))
        self.assertEqual(r.returncode, 0)
        self.assertEqual(self.calls(), ["caffeinate -i -w %d " % os.getpid()])

    def test_default_log_is_dev_home_next_to_fakebin(self):
        """JAZZ_FAKE_LOG가 없으면 <desktop>/.dev-home/calls.log (HOME과 무관). 복사본 폴더로 확인."""
        fake_desktop = self.tmp / "desktop"
        shutil.copytree(str(FAKEBIN), str(fake_desktop / "dev" / "fakebin"))
        env = self.env(JAZZ_FAKE_LOG=None)
        r = subprocess.run([str(fake_desktop / "dev" / "fakebin" / "launchctl"), "list"], env=env,
                           stdout=subprocess.PIPE, timeout=15)
        self.assertEqual(r.returncode, 0)
        self.assertEqual((fake_desktop / ".dev-home" / "calls.log").read_text(), "launchctl list \n")
        self.assertFalse((self.home / "calls.log").exists())


# ---------- .dev-home 준비 스크립트 (S13) ----------
class TestDevHome(Base):
    def test_copies_files_no_symlinks(self):
        scripts = prepare_dev_home.prepare(repo=REPO, dev_home=self.tmp / "dh")
        for n in prepare_dev_home.CODE_FILES:
            dst = scripts / n
            self.assertFalse(dst.is_symlink(), n)
            self.assertTrue(dst.is_file(), n)
            self.assertEqual(dst.read_bytes(), (REPO / n).read_bytes(), n)
        self.assertTrue(os.access(str(scripts / "jazz.sh"), os.X_OK))
        self.assertFalse([p for p in scripts.iterdir() if p.is_symlink()])
        j = load_jazz_settings(scripts / "jazz_settings.py")
        _, errs = j.validate(json.loads((scripts / "alarms.json").read_text()))
        self.assertEqual(errs, [], "예제 데이터가 validate()를 통과")

    def test_replaces_symlink_without_touching_source(self):
        src_repo = self.tmp / "repo"
        src_repo.mkdir()
        for n in prepare_dev_home.CODE_FILES:
            (src_repo / n).write_text("new %s\n" % n)
        victim = self.tmp / "victim.py"
        victim.write_text("original\n")
        scripts = self.tmp / "dh" / "scripts"
        scripts.mkdir(parents=True)
        (scripts / "jazz_settings.py").symlink_to(victim)
        prepare_dev_home.prepare(repo=src_repo, dev_home=self.tmp / "dh")
        self.assertFalse((scripts / "jazz_settings.py").is_symlink())
        self.assertEqual((scripts / "jazz_settings.py").read_text(), "new jazz_settings.py\n")
        self.assertEqual(victim.read_text(), "original\n")

    def test_keeps_existing_data_unless_reset(self):
        dh = self.tmp / "dh"
        scripts = prepare_dev_home.prepare(repo=REPO, dev_home=dh)
        (scripts / "alarms.json").write_text('{"mine": 1}')
        prepare_dev_home.prepare(repo=REPO, dev_home=dh)
        self.assertEqual((scripts / "alarms.json").read_text(), '{"mine": 1}')
        prepare_dev_home.prepare(repo=REPO, dev_home=dh, reset_data=True)
        self.assertIn("morning", (scripts / "alarms.json").read_text())

    def test_refuses_real_home_and_symlinks(self):
        fake_real = self.tmp / "realhome"
        fake_real.mkdir()
        with self.assertRaises(prepare_dev_home.UnsafeTarget):
            prepare_dev_home.prepare(repo=REPO, dev_home=fake_real, real_home=fake_real)
        self.assertFalse((fake_real / "scripts").exists())
        link = self.tmp / "dh-link"
        link.symlink_to(self.tmp / "dh-target")
        (self.tmp / "dh-target").mkdir()
        with self.assertRaises(prepare_dev_home.UnsafeTarget):
            prepare_dev_home.prepare(repo=REPO, dev_home=link)

    # ---- 볼트 로그 폴더를 만들지 않음 (#55, #47 결정 5: jazz.sh가 볼트에 쓰지 않음) ----
    def test_does_not_create_documents_under_dev_home(self):
        dh = self.tmp / "dh"
        prepare_dev_home.prepare(repo=REPO, dev_home=dh)
        prepare_dev_home.prepare(repo=REPO, dev_home=dh, reset_data=True)
        self.assertEqual(sorted(p.name for p in dh.iterdir()), ["scripts"], "dev_home 바로 아래에는 scripts만")
        self.assertFalse(os.path.lexists(str(dh / "Documents")))

    def test_documents_symlink_outside_gets_nothing(self):
        dh = self.tmp / "dh"
        dh.mkdir()
        outside = self.tmp / "outside-vault"
        outside.mkdir()
        (dh / "Documents").symlink_to(outside)
        prepare_dev_home.prepare(repo=REPO, dev_home=dh)
        self.assertEqual(list(outside.iterdir()), [], "링크를 따라 dev_home 밖에 아무것도 만들지 않음")
        self.assertTrue((dh / "Documents").is_symlink(), "기존 링크는 건드리지 않음")
        self.assertEqual(sorted(p.name for p in dh.iterdir()), ["Documents", "scripts"])

    def test_existing_documents_left_as_is(self):
        dh = self.tmp / "dh"
        log = dh / "Documents" / "Obsidian" / "rules" / "로그" / "재즈 자동재생 로그.md"
        log.parent.mkdir(parents=True)
        log.write_text("- 기존 기록\n", encoding="utf-8")
        prepare_dev_home.prepare(repo=REPO, dev_home=dh)
        self.assertEqual(log.read_text(encoding="utf-8"), "- 기존 기록\n", "이미 있는 폴더는 지우지도 바꾸지도 않음")

    def test_real_home_refusal_creates_nothing(self):
        fake_real = self.tmp / "realhome"
        fake_real.mkdir()
        with self.assertRaises(prepare_dev_home.UnsafeTarget):
            prepare_dev_home.prepare(repo=REPO, dev_home=fake_real, real_home=fake_real)
        self.assertEqual(list(fake_real.iterdir()), [], "거부되면 아무것도 만들지 않음")

    def test_dev_home_is_gitignored(self):
        lines = (DESKTOP / ".gitignore").read_text().splitlines()
        self.assertIn(".dev-home/", lines)
        self.assertEqual(prepare_dev_home.DEFAULT_DEV_HOME, DESKTOP / ".dev-home")


if __name__ == "__main__":
    unittest.main()
