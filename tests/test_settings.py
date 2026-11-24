"""jazz_settings.py 단위·통합 테스트 (macOS 명령은 가짜로 대체). 실행: python3 -m unittest -v tests/test_settings.py"""
import http.server, json, os, plistlib, sys, tempfile, threading, unittest, urllib.error, urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
import jazz_settings as j


class Base(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(); t = Path(self.tmp.name)
        for name, path in {"BASE": t, "DATA": t / "alarms.json", "CONF_DIR": t / "alarms", "STATE_DIR": t / "state",
                           "APPLIED": t / "state/applied.json", "PMSET_STATE": t / "state/pmset_applied.txt",
                           "SCRIPT": t / "jazz.sh", "LOG": t / "jazz.log", "AGENTS": t / "LaunchAgents"}.items():
            setattr(j, name, path)
        j.SCRIPT.write_text("#!/bin/bash\n")
        self.launchctl_calls = []
        j.launchctl = lambda *a: (self.launchctl_calls.append(a), type("R", (), {"returncode": 0, "stderr": ""})())[1]
        self.admin_cmds = []
        self._run_admin = j.run_admin
        j.run_admin = lambda cmd: self.admin_cmds.append(cmd)
        j.pmset_sched = lambda: self.sched
        self.sched = ""

    def tearDown(self):
        j.run_admin = self._run_admin
        self.tmp.cleanup()

    def alarm(self, **kw):
        a = {"id": "sleep", "name": "수면", "enabled": True, "start": "22:00", "end": "00:00",
             "days": "MTWRFSU", "query": "sleep jazz", "volume": "", "wake": False}
        a.update(kw); return a


class TestValidate(Base):
    def test_errors(self):
        _, e = j.validate({"alarms": [self.alarm(start="7:00", end="", days="", query="", volume="200")]})
        self.assertEqual(len(e), 4)

    def test_same_start_end(self):
        self.assertTrue(j.validate({"alarms": [self.alarm(end="22:00")]})[1])

    def test_wake_only_one(self):
        _, e = j.validate({"alarms": [self.alarm(wake=True), self.alarm(id="m", wake=True)]})
        self.assertIn("하나에만", e[0])

    def test_duplicate_and_reserved_id(self):
        c, _ = j.validate({"alarms": [self.alarm(), self.alarm(), self.alarm(id="test")]})
        ids = [a["id"] for a in c["alarms"]]
        self.assertEqual(len(set(ids)), 3); self.assertNotIn("test", ids)

    def test_unicode_digit_volume(self):           # "²".isdigit() 이 True 인 문제
        self.assertTrue(j.validate({"alarms": [self.alarm(volume="²")]})[1])

    def test_newline_in_query_rejected(self):
        self.assertTrue(j.validate({"alarms": [self.alarm(query="a\nb")]})[1])

    def test_bool_strict(self):
        c, _ = j.validate({"alarms": [self.alarm(enabled="false")]})
        self.assertFalse(c["alarms"][0]["enabled"])

    def test_not_dict(self):
        self.assertEqual(j.validate([])[1], ["잘못된 형식"])


class TestSchedule(Base):
    def test_stop_next_day(self):
        c, _ = j.validate({"alarms": [self.alarm(days="MF")]})
        cal = j.desired_agents(c)[f"{j.PREFIX}sleep.stop"][1]
        self.assertEqual(sorted(x["Weekday"] for x in cal), [2, 6])   # 화·토 00:00

    def test_everyday_single_dict(self):
        c, _ = j.validate({"alarms": [self.alarm()]})
        self.assertEqual(j.desired_agents(c)[f"{j.PREFIX}sleep.start"][1], {"Hour": 22, "Minute": 0})

    def test_wake_crosses_midnight(self):
        c, _ = j.validate({"wake_lead_min": 5, "alarms": [self.alarm(start="00:03", days="MF", wake=True)]})
        self.assertEqual(j.wake_spec(c), ("RU", "23:58:00"))          # 일·목 23:58

    def test_disabled_has_no_agent(self):
        c, _ = j.validate({"alarms": [self.alarm(enabled=False)]})
        self.assertEqual(j.desired_agents(c), {})


class TestPmset(Base):
    def test_parse(self):
        self.assertTrue(j.has_repeat_wake("Repeating power events:\n  wakepoweron at 7:55AM every day\n"))
        self.assertFalse(j.has_repeat_wake("Scheduled power events:\n [0]  wake at 11/25/2026 09:00:00"))
        self.assertFalse(j.has_repeat_wake("Repeating power events:\n  sleep at 11:00PM every day"))

    def test_whitelist(self):
        with self.assertRaises(RuntimeError):
            self._run_admin("/usr/bin/pmset repeat cancel; rm -rf /")

    def test_skip_when_same_and_present(self):
        c, _ = j.validate({"wake_lead_min": 5, "alarms": [self.alarm(start="08:00", end="", wake=True)]})
        self.sched = "Repeating power events:\n  wakepoweron at 7:55AM every day\n"
        j.apply_pmset(c); j.apply_pmset(c)
        self.assertEqual(self.admin_cmds, ["/usr/bin/pmset repeat wakeorpoweron MTWRFSU 07:55:00"])

    def test_cancel_existing_when_no_wake(self):
        c, _ = j.validate({"alarms": [self.alarm()]})
        self.sched = "Repeating power events:\n  wakepoweron at 7:55AM every day\n"
        j.apply_pmset(c)
        self.assertEqual(self.admin_cmds, ["/usr/bin/pmset repeat cancel"])


class TestLaunchd(Base):
    def test_exact_script_match(self):
        self.assertTrue(j.runs_our_script({"ProgramArguments": ["/bin/bash", str(j.SCRIPT)]}))
        self.assertFalse(j.runs_our_script({"ProgramArguments": ["/bin/bash", str(j.SCRIPT.parent / "otherjazz.sh")]}))

    def test_new_registered_before_legacy_removed(self):
        j.AGENTS.mkdir()
        legacy = j.AGENTS / "com.user.jazz.plist"
        legacy.write_bytes(plistlib.dumps({"Label": "com.user.jazz", "ProgramArguments": ["/bin/bash", str(j.SCRIPT)]}))
        other = j.AGENTS / "com.other.plist"
        other.write_bytes(plistlib.dumps({"Label": "com.other", "ProgramArguments": ["/bin/bash", "/x/otherjazz.sh"]}))
        c, _ = j.validate({"alarms": [self.alarm()]})
        j.apply_launchd(c)
        boot = [i for i, a in enumerate(self.launchctl_calls) if a[0] == "bootstrap"]
        out = [i for i, a in enumerate(self.launchctl_calls) if a[0] == "bootout" and "com.user.jazz" in a[1]]
        self.assertTrue(boot and out and max(boot) < min(out))
        self.assertFalse(legacy.exists()); self.assertTrue(other.exists())
        self.assertTrue((j.BASE / "launchagent_backup_com.user.jazz.plist").exists())
        self.assertTrue((j.AGENTS / f"{j.PREFIX}sleep.stop.plist").exists())


class TestFiles(Base):
    def test_broken_json_preserved(self):
        j.DATA.write_text("{oops")
        d, warn = j.read_data()
        self.assertTrue(warn); self.assertEqual(d["alarms"][0]["id"], "morning")
        self.assertTrue(list(j.BASE.glob("alarms.json.broken-*")))

    def test_conf_format(self):
        c, _ = j.validate({"alarms": [self.alarm(query="it's 재즈 $(x)")]})
        self.assertIn("QUERY=it's 재즈 $(x)\n", j.conf_text(c["alarms"][0]))


class TestHTTP(Base):
    def setUp(self):
        super().setUp()
        self.html_orig = j.HTML; j.HTML = j.BASE / "page.html"; j.HTML.write_text("token=__TOKEN__")
        self.srv = http.server.ThreadingHTTPServer((j.HOST, 0), j.H)
        self.port = self.srv.server_address[1]; j.PORT = self.port
        threading.Thread(target=self.srv.serve_forever, daemon=True).start()

    def tearDown(self):
        self.srv.shutdown(); self.srv.server_close(); j.HTML = self.html_orig; super().tearDown()

    def req(self, path, body=None, token=None, raw=None):
        url = f"http://{j.HOST}:{self.port}{path}"
        data = raw if raw is not None else (json.dumps(body).encode() if body is not None else None)
        r = urllib.request.Request(url, data=data, headers={"X-Token": token or j.TOKEN, "Content-Type": "application/json"})
        try:
            with urllib.request.urlopen(r) as resp: return resp.status, json.loads(resp.read())
        except urllib.error.HTTPError as e: return e.code, json.loads(e.read())

    def test_token_injected(self):
        with urllib.request.urlopen(f"http://{j.HOST}:{self.port}/") as r:
            self.assertIn(j.TOKEN, r.read().decode())

    def test_bad_token(self):
        self.assertEqual(self.req("/api/save", {}, token="x")[0], 403)

    def test_array_body(self):
        self.assertEqual(self.req("/api/save", raw=b"[]")[0], 400)

    def test_save_is_draft_only(self):
        code, r = self.req("/api/save", {"alarms": [self.alarm()]})
        self.assertEqual(code, 200); self.assertTrue(r["data"]["dirty"])
        self.assertEqual(list(j.CONF_DIR.glob("*.conf")) if j.CONF_DIR.exists() else [], [])

    def test_apply_writes_conf_and_clears_dirty(self):
        code, r = self.req("/api/apply", {"alarms": [self.alarm()]})
        self.assertEqual(code, 200, r); self.assertFalse(r["data"]["dirty"])
        self.assertTrue((j.CONF_DIR / "sleep.conf").exists())
        with urllib.request.urlopen(f"http://{j.HOST}:{self.port}/api/config") as resp:
            self.assertFalse(json.loads(resp.read())["dirty"])


if __name__ == "__main__":
    unittest.main()
