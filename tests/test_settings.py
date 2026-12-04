"""jazz_settings.py 단위·통합 테스트 (macOS 명령은 가짜로 대체). 실행: python3 -m unittest -v tests/test_settings.py"""
import http.server, json, os, re, plistlib, sys, tempfile, threading, unittest, unittest.mock, urllib.error, urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
import jazz_settings as j


class Base(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(); t = Path(self.tmp.name)
        for name, path in {"BASE": t, "DATA": t / "alarms.json", "CONF_DIR": t / "alarms", "STATE_DIR": t / "state",
                           "APPLIED": t / "state/applied.json", "PMSET_STATE": t / "state/pmset_applied.txt",
                           "LAUNCHD_BROKEN": t / "state/launchd_broken.json",   # 레포 폴더 state/ 에 쓰지 않게
                           "SCRIPT": t / "jazz.sh", "LOG": t / "jazz.log", "AGENTS": t / "LaunchAgents",
                           "LIVE_DEFAULT": t}.items():                     # 예약이 없을 때 이 임시 폴더를 실제 위치로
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
        P = j.parse_repeat_wake
        self.assertEqual(P("Repeating power events:\n  wakepoweron at 7:55AM every day\n"), ("MTWRFSU", "07:55:00"))
        self.assertEqual(P("Repeating power events:\n  wakepoweron at 9:58PM weekdays only\n"), ("MTWRF", "21:58:00"))
        self.assertEqual(P("Repeating power events:\n  wake at 12:05AM weekends only\n"), ("SU", "00:05:00"))
        # 요일 이름 형식은 실제 Mac 에서 본 적 없음(실제는 "Some days") — 혹시 나오면 해석만 해 둠
        self.assertEqual(P("Repeating power events:\n  wakepoweron at 12:30PM Monday Wednesday Friday\n"), ("MWF", "12:30:00"))
        self.assertIsNone(P("Scheduled power events:\n [0]  wake at 11/25/2026 09:00:00"))
        self.assertIsNone(P("Repeating power events:\n  sleep at 11:00PM every day"))
        self.assertEqual(P("Repeating power events:\n  wakepoweron at 7:55AM ??\n"), "unknown")

    def test_parse_real_mac_output(self):           # #15: 실제 Mac 출력 (2026-11-25)
        out = ("Repeating power events:\n  wakepoweron at 7:55AM every day\n"
               "Scheduled power events:\n"
               " [0]  wake at 11/22/2026 08:56:12 by 'com.apple.alarm.user-invisible-com.apple.osanalytics.hardhighengagementtimer'\n"
               " [1]  wake at 11/22/2026 11:37:58 by 'com.apple.alarm.user-invisible-com.apple.calaccessd.travelEngine.periodicRefreshTimer'\n")
        self.assertEqual(j.parse_repeat_wake(out), ("MTWRFSU", "07:55:00"))   # 1회성 시스템 깨우기는 무시

    SOME_DAYS = ("Repeating power events:\n  wakepoweron at 7:55AM Some days\n"
                 "Scheduled power events:\n [0]  wake at 11/22/2026 08:56:12 by 'com.apple.alarm.user-invisible-x'\n")

    def test_parse_some_days(self):                # 실제 Mac: MWF 로 걸면 요일 없이 "Some days" (2026-11-25)
        self.assertEqual(j.parse_repeat_wake(self.SOME_DAYS), ("?", "07:55:00"))

    def _mwf(self):
        c, _ = j.validate({"wake_lead_min": 5, "alarms": [self.alarm(start="08:00", end="", days="MWF", wake=True)]})
        j.PMSET_STATE.parent.mkdir(parents=True, exist_ok=True)
        return c

    def test_some_days_trusts_last_applied(self):  # 시각이 같고 마지막 적용 값도 같으면 암호 창 없음
        c = self._mwf(); j.PMSET_STATE.write_text("MWF 07:55:00\n"); self.sched = self.SOME_DAYS
        j.apply_pmset(c)
        self.assertEqual(self.admin_cmds, [])

    def test_some_days_reapply_when_last_applied_differs(self):
        c = self._mwf(); j.PMSET_STATE.write_text("MTWRFSU 07:55:00\n"); self.sched = self.SOME_DAYS
        j.apply_pmset(c)
        self.assertEqual(self.admin_cmds, ["/usr/bin/pmset repeat wakeorpoweron MWF 07:55:00"])

    def test_some_days_reapply_when_time_differs(self):
        c = self._mwf(); j.PMSET_STATE.write_text("MWF 07:55:00\n")
        self.sched = self.SOME_DAYS.replace("7:55AM", "6:00AM")
        j.apply_pmset(c)
        self.assertEqual(len(self.admin_cmds), 1)

    def test_some_days_when_everyday_wanted(self):  # 매일을 원하는데 "Some days" → 누군가 바꾼 것 → 재적용
        c, _ = j.validate({"wake_lead_min": 5, "alarms": [self.alarm(start="08:00", end="", wake=True)]})
        j.PMSET_STATE.parent.mkdir(parents=True, exist_ok=True); j.PMSET_STATE.write_text("MTWRFSU 07:55:00\n")
        self.sched = self.SOME_DAYS
        j.apply_pmset(c)
        self.assertEqual(self.admin_cmds, ["/usr/bin/pmset repeat wakeorpoweron MTWRFSU 07:55:00"])

    def test_reapply_when_user_changed_time(self):      # #12: 존재 여부만 보면 건너뛰던 경우
        c, _ = j.validate({"wake_lead_min": 5, "alarms": [self.alarm(start="08:00", end="", wake=True)]})
        j.PMSET_STATE.parent.mkdir(parents=True, exist_ok=True); j.PMSET_STATE.write_text("MTWRFSU 07:55:00\n")
        self.sched = "Repeating power events:\n  wakepoweron at 6:00AM every day\n"
        j.apply_pmset(c)
        self.assertEqual(self.admin_cmds, ["/usr/bin/pmset repeat wakeorpoweron MTWRFSU 07:55:00"])

    def test_reapply_when_format_unknown(self):
        c, _ = j.validate({"wake_lead_min": 5, "alarms": [self.alarm(start="08:00", end="", wake=True)]})
        self.sched = "Repeating power events:\n  wakepoweron at 7:55AM ??\n"
        j.apply_pmset(c)
        self.assertEqual(len(self.admin_cmds), 1)

    def test_whitelist(self):
        with self.assertRaises(RuntimeError):
            self._run_admin("/usr/bin/pmset repeat cancel; rm -rf /")

    def test_skip_when_actual_matches(self):
        c, _ = j.validate({"wake_lead_min": 5, "alarms": [self.alarm(start="08:00", end="", wake=True)]})
        self.sched = "Repeating power events:\n  wakepoweron at 7:55AM every day\n"
        j.apply_pmset(c); j.apply_pmset(c)
        self.assertEqual(self.admin_cmds, [])          # 실제 값이 이미 같으면 암호 창 없음
        self.assertEqual(j.PMSET_STATE.read_text().strip(), "MTWRFSU 07:55:00")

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


def apply_fixture(t):
    """TestApply 계열 공통 준비: 기존 com.user.jazz 예약 + 08:00 로 적용된 상태"""
    j.AGENTS.mkdir()
    t.legacy = j.AGENTS / "com.user.jazz.plist"
    t.legacy.write_bytes(plistlib.dumps({"Label": "com.user.jazz", "ProgramArguments": ["/bin/bash", str(j.SCRIPT)]}))
    t.old, _ = j.validate({"wake_lead_min": 5, "alarms": [t.alarm(id="morning", start="08:00", end="", wake=True)]})
    j.write_confs(t.old)
    j.atomic_write(j.APPLIED, json.dumps(t.old))
    j.atomic_write(j.PMSET_STATE, "MTWRFSU 07:55:00\n")
    t.new, _ = j.validate({"wake_lead_min": 5, "alarms": [t.alarm(id="morning", start="09:00", end="", wake=True)]})


class TestApply(Base):
    """#17: 적용 도중 실패하면 부분 적용 상태로 남지 않아야 함"""
    def setUp(self):
        super().setUp()
        apply_fixture(self)

    def test_launchd_failure_rolls_back(self):
        def fake(*a):
            self.launchctl_calls.append(a)
            rc = 1 if a[0] == "bootstrap" and "morning.start" in a[-1] else 0
            return type("R", (), {"returncode": rc, "stderr": "boom"})()
        j.launchctl = fake
        with unittest.mock.patch("jazz_settings.time.sleep"):
            with self.assertRaises(j.ApplyError):
                j.apply_all(self.new)
        self.assertIn("START=08:00", (j.CONF_DIR / "morning.conf").read_text())      # conf 복구
        self.assertTrue(self.legacy.exists())                                           # 기존 예약 유지
        self.assertFalse((j.AGENTS / f"{j.PREFIX}morning.start.plist").exists())        # 새 예약 제거
        self.assertEqual(json.loads(j.APPLIED.read_text()), self.old)                  # 적용 기록 그대로
        self.assertEqual(self.admin_cmds, [])                                           # pmset 손대지 않음

    def test_pmset_cancel_keeps_schedule_and_marks_pending(self):
        self.sched = "Repeating power events:\n  wakepoweron at 7:55AM every day\n"
        def cancel(cmd): raise RuntimeError("pmset 적용 취소/실패: User canceled")
        j.run_admin = cancel
        j.atomic_write(j.DATA, json.dumps(self.new))  # 서버 route 가 먼저 저장하는 초안
        msgs, warn = j.apply_all(self.new)
        self.assertIn("깨우기", warn)
        self.assertIn("START=09:00", (j.CONF_DIR / "morning.conf").read_text())
        self.assertEqual(json.loads(j.APPLIED.read_text()), self.new)                   # 예약은 적용된 것으로 기록
        self.assertEqual(j.PMSET_STATE.read_text().strip(), "MTWRFSU 07:55:00")         # pmset 은 이전 값
        p = j.config_payload()
        self.assertTrue(p["pmset_pending"]); self.assertFalse(p["dirty"])


class TestRollbackFailure(Base):
    """#19: 롤백 재등록까지 실패하면 '복구됨'이 아니라 '복구 실패'를 분명히 알려야 함"""
    def setUp(self):
        super().setUp()
        apply_fixture(self)
        self.label = f"{j.PREFIX}morning.start"
        self.old_plist = plistlib.dumps({"Label": self.label, "ProgramArguments": ["/bin/bash", str(j.SCRIPT), "start", "morning"],
                                         "StartCalendarInterval": {"Hour": 8, "Minute": 0}})
        (j.AGENTS / f"{self.label}.plist").write_bytes(self.old_plist)    # 이전에 적용·로드돼 있던 예약
        self.boot = []
        def fake(*a):
            self.launchctl_calls.append(a)
            if a[0] == "bootstrap":
                self.boot.append(a)
                return type("R", (), {"returncode": 1, "stderr": "Bootstrap failed: 5: Input/output error"})()
            return type("R", (), {"returncode": 0, "stderr": ""})()      # print: 로드돼 있음
        j.launchctl = fake

    def test_rollback_bootstrap_failure_is_reported(self):
        with unittest.mock.patch("jazz_settings.time.sleep"):
            with self.assertRaises(j.ApplyError) as cm:
                j.apply_all(self.new)
        text = "\n".join(cm.exception.msgs)
        self.assertIn("예약 복구 실패", text)
        self.assertIn("morning.start", text)
        self.assertNotIn("적용 전 상태로 되돌렸습니다", text)
        self.assertGreaterEqual(len(self.boot), 6)                              # 적용 3회 + 롤백도 재시도 3회
        self.assertEqual((j.AGENTS / f"{self.label}.plist").read_bytes(), self.old_plist)   # plist 는 이전 내용
        self.assertIn(self.label, j.config_payload()["launchd_broken"])        # 화면 배너용

    def test_broken_cleared_after_successful_apply(self):
        with unittest.mock.patch("jazz_settings.time.sleep"):
            with self.assertRaises(j.ApplyError):
                j.apply_all(self.new)
        j.launchctl = lambda *a: type("R", (), {"returncode": 0, "stderr": ""})()
        j.apply_all(self.new)
        self.assertEqual(j.config_payload()["launchd_broken"], [])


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


def write_agent(label, script, prog_key="ProgramArguments"):
    j.AGENTS.mkdir(exist_ok=True)
    pl = {"Label": label, prog_key: ["/bin/bash", str(script), "start", "x"] if prog_key == "ProgramArguments" else str(script)}
    (j.AGENTS / f"{label}.plist").write_bytes(plistlib.dumps(pl))


def location_fixture(t):
    t.other = Path(t.tmp.name) / "live"; t.other.mkdir()                 # 실제 설치 위치 역할 (~/scripts)
    t.base = str(j.BASE.resolve()); t.live = str(t.other.resolve())


class TestLocation(Base):
    """#24 후속: 복사본 폴더(worktree 등)에서 적용해 실제 예약을 덮어쓰지 않도록"""
    def setUp(self):
        super().setUp()
        location_fixture(self)

    def test_no_agents_falls_back_to_default(self):
        self.assertEqual(j.live_dirs(), [self.base]); self.assertTrue(j.location()["is_live"])
        j.LIVE_DEFAULT = self.other
        self.assertEqual(j.location(), {"base": self.base, "live": [self.live], "is_live": False})

    def test_agents_point_here(self):
        j.LIVE_DEFAULT = self.other                                        # 예약이 있으면 기본값은 보지 않음
        write_agent(f"{j.PREFIX}morning.start", j.SCRIPT)
        self.assertTrue(j.location()["is_live"])

    def test_agents_point_elsewhere(self):
        write_agent(f"{j.PREFIX}morning.start", self.other / "jazz.sh")
        write_agent(f"{j.PREFIX}sleep.start", self.other / "jazz.sh", prog_key="Program")
        loc = j.location()
        self.assertFalse(loc["is_live"]); self.assertEqual(loc["live"], [self.live])

    def test_mixed_is_not_live(self):                                     # 오늘처럼 일부만 덮어쓴 상태
        write_agent(f"{j.PREFIX}morning.start", j.SCRIPT)
        write_agent(f"{j.PREFIX}sleep.start", self.other / "jazz.sh")
        loc = j.location()
        self.assertFalse(loc["is_live"]); self.assertEqual(loc["live"], sorted([self.base, self.live]))

    def test_legacy_label_counts(self):                                   # 리뷰 2: 예전 라벨(com.user.jazz)도 jazz.sh 를 실행하면 포함
        write_agent("com.user.jazz", self.other / "jazz.sh")              # 예전 예약만 있음 → 기본값이 아니라 그 폴더
        self.assertEqual(j.location()["live"], [self.live]); self.assertFalse(j.location()["is_live"])

    def test_legacy_and_prefix_here_is_live(self):
        write_agent("com.user.jazz", j.SCRIPT); write_agent(f"{j.PREFIX}morning.start", j.SCRIPT)
        self.assertTrue(j.location()["is_live"])

    def test_non_jazz_agents_ignored(self):
        write_agent("com.other.tool", self.other / "other.sh")
        self.assertTrue(j.location()["is_live"])

    def test_notice(self):
        self.assertEqual(j.location_notice(), "")
        write_agent(f"{j.PREFIX}morning.start", self.other / "jazz.sh")
        n = j.location_notice()
        self.assertIn(self.base, n); self.assertIn(self.live, n)


class TestCopyApplyHTTP(Base):
    """복사본에서 /api/apply: 확인 없으면 409 이고 아무것도 바꾸지 않음 (브라우저·앱 공통 서버)"""
    def setUp(self):
        super().setUp()
        location_fixture(self)
        self.html_orig = j.HTML; j.HTML = j.BASE / "page.html"; j.HTML.write_text("token=__TOKEN__")
        self.srv = http.server.ThreadingHTTPServer((j.HOST, 0), j.H)
        self.port = self.srv.server_address[1]; j.PORT = self.port
        threading.Thread(target=self.srv.serve_forever, daemon=True).start()
        self.agent = j.AGENTS / f"{j.PREFIX}morning.start.plist"
        write_agent(f"{j.PREFIX}morning.start", self.other / "jazz.sh")  # 실제 예약은 다른 폴더의 jazz.sh
        self.agent_bytes = self.agent.read_bytes()
        j.atomic_write(j.DATA, '{"alarms": []}\n'); self.data_before = j.DATA.read_text()
        self.sched = "Repeating power events:\n  wakepoweron at 7:55AM every day\n"

    def tearDown(self):
        self.srv.shutdown(); self.srv.server_close(); j.HTML = self.html_orig; super().tearDown()

    req = TestHTTP.req

    def assert_untouched(self):
        self.assertEqual(self.launchctl_calls, []); self.assertEqual(self.admin_cmds, [])
        self.assertEqual(j.DATA.read_text(), self.data_before)
        self.assertFalse(j.CONF_DIR.exists() and list(j.CONF_DIR.glob("*.conf")))
        self.assertEqual(self.agent.read_bytes(), self.agent_bytes); self.assertFalse(j.APPLIED.exists())

    def test_apply_without_confirm_is_blocked(self):
        code, r = self.req("/api/apply", {"alarms": [self.alarm(wake=True)]})
        self.assertEqual(code, 409); self.assertTrue(r["needs_confirm"]); self.assertFalse(r["ok"])
        self.assertEqual(r["location"], {"base": self.base, "live": [self.live], "is_live": False})
        self.assertIn(self.base, r["errors"][0]); self.assertIn(self.live, r["errors"][0])
        self.assert_untouched()

    def test_wrong_or_stale_confirm_is_blocked(self):
        for c in ["yes", True, {"base": self.base}, {"base": "/elsewhere", "live": [self.live]},
                  {"base": self.base, "live": [self.base]}]:               # 화면이 본 live 와 지금 live 가 다르면 다시 확인
            code, r = self.req("/api/apply", {"alarms": [self.alarm()], "confirm_copy": c})
            self.assertEqual(code, 409, c); self.assertTrue(r["needs_confirm"])
        self.assert_untouched()

    def test_confirmed_apply_proceeds(self):
        code, r = self.req("/api/apply", {"alarms": [self.alarm()], "confirm_copy": {"base": self.base, "live": [self.live]}})
        self.assertEqual(code, 200, r); self.assertTrue(r["ok"])
        self.assertTrue((j.CONF_DIR / "sleep.conf").exists())
        self.assertTrue(any(a[0] == "bootstrap" for a in self.launchctl_calls))   # 가짜 launchctl
        self.assertTrue(j.location()["is_live"])                                   # 이제 예약은 이 폴더를 가리킴
        self.assertIs(r["data"]["location"]["is_live"], True)                     # 리뷰 1: 화면 배너가 바로 꺼지도록

    def test_save_is_allowed_from_copy(self):                             # 초안만 저장 → 예약 영향 없음
        code, r = self.req("/api/save", {"alarms": [self.alarm()]})
        self.assertEqual(code, 200, r); self.assertEqual(self.launchctl_calls, [])
        self.assertEqual(self.agent.read_bytes(), self.agent_bytes)
        self.assertIs(r["data"]["location"]["is_live"], False)                    # 저장 후에도 배너 유지

    def test_config_and_ping_report_location(self):
        with urllib.request.urlopen(f"http://{j.HOST}:{self.port}/api/config") as resp:
            self.assertEqual(json.loads(resp.read())["location"]["is_live"], False)
        with urllib.request.urlopen(f"http://{j.HOST}:{self.port}/api/ping") as resp:
            self.assertEqual(json.loads(resp.read())["base"], self.base)

    def test_live_apply_needs_no_confirm(self):
        write_agent(f"{j.PREFIX}morning.start", j.SCRIPT)                  # 예약이 이 폴더를 가리키면 그대로 적용
        code, r = self.req("/api/apply", {"alarms": [self.alarm()]})
        self.assertEqual(code, 200, r)


class TestHtmlConfirm(unittest.TestCase):
    """화면이 409 needs_confirm 을 확인 창으로 처리하고, 본 base·live 를 그대로 돌려보내는지 (문자열 확인)"""
    def test_html_handles_needs_confirm(self):
        html = (ROOT / "jazz_settings.html").read_text(encoding="utf-8")
        for s in ["needs_confirm", "confirm(", "confirm_copy: { base: loc.base, live: loc.live }", 'id="locBanner"',
                  "showLocation(d.location)", "적용 취소"]:
            self.assertIn(s, html)
        body = re.search(r"function applyData\(d\) \{(.*?)\n\}", html, re.S).group(1)
        self.assertIn("showLocation(d.location)", body)                    # 리뷰 1: 적용·저장 응답으로도 배너 갱신


if __name__ == "__main__":
    unittest.main()
