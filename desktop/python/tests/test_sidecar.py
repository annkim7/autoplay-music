"""desktop/python/sidecar.py 테스트 (M2a, 안전 규칙 S4·S10·S11·S13·S19②).

실행 (저장소 루트):  /usr/bin/python3 -m unittest -v desktop/python/tests/test_sidecar.py
pytest로도 돌아갑니다(unittest.TestCase만 씀).

안전 원칙
- 사이드카는 항상 env를 처음부터 만들어 띄웁니다(상속 없음): 임시 HOME, PATH=<desktop/dev/fakebin>:/usr/bin:/bin,
  LOGNAME=USER=jazzdev, 임시 JAZZ_FAKE_LOG. 실제 launchctl·pmset·osascript는 실행하지 않습니다.
- 실제 HOME·PATH·사용자 이름을 흉내 내는 우회 시도는 --base를 **canary 스텁**으로 줍니다. 가드가 고장 나
  import까지 가더라도 스텁이 마커만 남기고 곧바로 종료 99로 끝나, 실제 LaunchAgents를 읽지 않습니다.
- --base = 실제 ~/scripts 경우는 서브프로세스로 돌리지 않고 preflight()를 임시 "실제 홈"으로 단위 테스트합니다.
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
COMMANDS = ("launchctl", "pmset", "osascript")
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

    def stub(self, source, name="stub"):
        d = self.tmp / name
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

    def test_base_not_dir_exits_21(self):
        self.check21(self.sandbox_args(self.tmp / "nope"))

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
        self.base = self.stub(STUB_CANARY)

    def blocked(self, env, fakebin=FAKEBIN):
        r = self.run_sidecar(self.sandbox_args(self.base, fakebin), env)
        self.assert_blocked(r, 20, self.base)
        self.assertEqual(self.calls(), [])
        return r.stderr.decode()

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

    # --- --base = 실제 ~/scripts: 서브프로세스 대신 preflight를 임시 "실제 홈"으로 ---
    def preflight(self, base, real_home, **env_over):
        args = {"mode": "sandbox", "base": str(base), "fakebin": str(FAKEBIN), "readonly": False}
        return sidecar.preflight(args, self.env(**env_over), str(real_home))

    def test_base_is_real_scripts(self):
        fake_real = self.tmp / "realhome"
        (fake_real / "scripts").mkdir(parents=True)
        probs = self.preflight(fake_real / "scripts", fake_real)
        self.assertEqual(probs, ["--base가 실제 ~/scripts입니다"])
        link = self.tmp / "scripts-link"
        link.symlink_to(fake_real / "scripts")
        self.assertIn("--base가 실제 ~/scripts입니다", self.preflight(link, fake_real))
        self.assertIn("--base가 실제 ~/scripts입니다", self.preflight(str(fake_real / "scripts") + "/", fake_real))

    def test_known_limit_symlinked_real_scripts(self):
        """리뷰 #1 (알려진 한계, 결정 대기): 실제 ~/scripts가 링크면 그 대상 X를 --base로 줘도 검사 3은 통과.
        실제 ~/scripts를 stat하지 않는다는 규칙의 결과. 런타임 realpath로 바꾸면 이 테스트를 뒤집을 것."""
        fake_real = self.tmp / "realhome"
        fake_real.mkdir()
        target = self.tmp / "install-x"
        target.mkdir()
        (fake_real / "scripts").symlink_to(target)
        self.assertNotIn("--base가 실제 ~/scripts입니다", self.preflight(target, fake_real))

    def test_preflight_passes_clean_sandbox(self):
        self.assertEqual(self.preflight(self.install(), REAL_HOME), [])

    def test_preflight_has_no_override_hook(self):
        """실제 홈은 pwd에서만 읽음 (env로 바꾸는 훅이 있으면 그 자체가 우회로)."""
        with mock.patch.dict(os.environ, {"HOME": str(self.home)}):
            self.assertEqual(sidecar.real_home(), REAL_HOME)

    # --- ⑤ import 후 재확인 ---
    def test_prefix_recheck_after_import(self):
        base = self.stub(STUB_OK.replace('PREFIX = "com.jazzdev.jazz."', 'PREFIX = "com.other.jazz."'), "s5")
        r = self.run_sidecar(self.sandbox_args(base), self.env())
        self.assert_blocked(r, 20, base, imported=True)
        self.assertIn("PREFIX", r.stderr.decode())

    def test_agents_recheck_after_import(self):
        src = STUB_OK.replace('AGENTS = pathlib.Path.home() / "Library" / "LaunchAgents"',
                              'AGENTS = pathlib.Path("/tmp/elsewhere/LaunchAgents")')
        base = self.stub(src, "s5b")
        r = self.run_sidecar(self.sandbox_args(base), self.env())
        self.assert_blocked(r, 20, base, imported=True)
        self.assertIn("AGENTS", r.stderr.decode())


# ---------- ④ 종료 10 (S11) ----------
class TestCompat(Base):
    def test_old_install_exits_10(self):
        """409 가드가 없는 v4.0 미만 (location·apply_confirmed 없음)."""
        src = STUB_OK.replace("def location():", "def _location():").replace("def apply_confirmed", "def _ac")
        base = self.stub(src)
        r = self.run_sidecar(self.sandbox_args(base), self.env())
        self.assert_blocked(r, 10, base, imported=True)
        self.assertIn("구버전", r.stderr.decode())

    def test_missing_handler_exits_10(self):
        base = self.stub(STUB_OK.replace("class H: pass", ""))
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
    def setUp(self):
        super().setUp()
        self.base = self.install(self.tmp / "elsewhere")          # base ≠ $HOME/scripts → 복사본
        self.p, self.hs = self.start(self.sandbox_args(self.base), self.env())
        self.port, self.token = self.hs["port"], self.hs["token"]
        self.data = json.loads((self.base / "alarms.json").read_text())

    def test_copy_apply_returns_409_and_changes_nothing(self):
        self.assertFalse(self.hs["location"]["is_live"])
        before = (self.base / "alarms.json").read_bytes()
        st, body = self.req(self.port, "POST", "/api/apply", self.data, self.token)
        self.assertEqual(st, 409, body)
        self.assertTrue(body["needs_confirm"])
        self.assertEqual(body["location"], self.hs["location"])
        self.assertEqual([c for c in self.calls() if c.startswith("launchctl")], [])
        self.assertFalse((self.home / "Library" / "LaunchAgents").exists())
        self.assertEqual((self.base / "alarms.json").read_bytes(), before)
        wrong = dict(self.data, confirm_copy={"base": self.hs["base"], "live": ["/somewhere/else"]})
        self.assertEqual(self.req(self.port, "POST", "/api/apply", wrong, self.token)[0], 409)

    def test_confirmed_copy_apply_goes_to_sandbox_only(self):
        _, body = self.req(self.port, "POST", "/api/apply", self.data, self.token)
        loc = body["location"]
        ok = dict(self.data, confirm_copy={"base": loc["base"], "live": loc["live"]})
        st, body = self.req(self.port, "POST", "/api/apply", ok, self.token)
        self.assertEqual(st, 200, body)
        agents = self.home / "Library" / "LaunchAgents"
        self.assertTrue(all(p.name.startswith("com.jazzdev.jazz.") for p in agents.iterdir()))
        import plistlib
        with open(str(agents / "com.jazzdev.jazz.morning.start.plist"), "rb") as f:
            pl = plistlib.load(f)
        self.assertEqual(pl["ProgramArguments"][1], str(Path(self.hs["base"]) / "jazz.sh"))
        self.assertTrue(any("bootstrap" in c for c in self.calls()))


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
        for n in COMMANDS:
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

    def test_dev_home_is_gitignored(self):
        lines = (DESKTOP / ".gitignore").read_text().splitlines()
        self.assertIn(".dev-home/", lines)
        self.assertEqual(prepare_dev_home.DEFAULT_DEV_HOME, DESKTOP / ".dev-home")


if __name__ == "__main__":
    unittest.main()
