"""desktop/dev/m6b_snapshot.py 테스트 (M6b, #60). 로컬 전용(CI 워크플로는 바꾸지 않음).

실행(저장소 루트에서):
  /usr/bin/python3 -m unittest -v desktop/dev/tests/test_m6b_snapshot.py

- 모든 테스트는 **임시 HOME 픽스처**만 씁니다. 실제 홈의 ~/scripts·LaunchAgents·plist·alarms.json·state/는 읽지 않습니다.
- pmset은 `desktop/dev/fakebin/pmset`(가짜)만 씁니다. 실제 /usr/bin/pmset은 실행하지 않습니다(S4).
  가짜의 호출 기록(JAZZ_FAKE_LOG, 임시 폴더)으로 가짜가 불렸음을 확인합니다.
"""
import ast
import json
import os
import pwd
import shutil
import stat
import subprocess
import sys
import tempfile
import unittest

DEV = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SCRIPT = os.path.join(DEV, "m6b_snapshot.py")
FAKEBIN = os.path.join(DEV, "fakebin")
FAKE_PMSET = os.path.join(FAKEBIN, "pmset")
sys.path.insert(0, DEV)

import m6b_snapshot as snap  # noqa: E402

REAL_HOME = os.path.realpath(pwd.getpwuid(os.getuid()).pw_dir)
SECRET = "SECRET-CONTENT-DO-NOT-PRINT"


class Base(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp(prefix="autoplay-jazz-m6b-snap-")
        self.addCleanup(shutil.rmtree, self.tmp, True)
        self.home = os.path.join(self.tmp, "home")
        self.out_dir = os.path.join(self.tmp, "out")
        os.makedirs(self.out_dir)
        # 실제 홈이 아님을 먼저 단언(S4)
        real = os.path.realpath(self.home)
        self.assertNotEqual(real.lower(), REAL_HOME.lower())
        self.assertFalse(real.lower().startswith(REAL_HOME.lower().rstrip("/") + "/scripts"))
        self.fake_log = os.path.join(self.tmp, "calls.log")
        os.environ["JAZZ_FAKE_LOG"] = self.fake_log
        self.addCleanup(os.environ.pop, "JAZZ_FAKE_LOG", None)
        self._fixture()

    def _write(self, rel, text):
        p = os.path.join(self.home, rel)
        os.makedirs(os.path.dirname(p), exist_ok=True)
        with open(p, "w", encoding="utf-8") as f:
            f.write(text)
        return p

    def _fixture(self):
        self._write("scripts/alarms.json", '{"alarms": [], "note": "%s"}' % SECRET)
        self._write("scripts/jazz.sh", "#!/bin/bash\n# %s\n" % SECRET)
        self._write("scripts/state/morning.tab", SECRET)
        self._write("Library/LaunchAgents/com.jazzdev.jazz.morning.start.plist", "<plist>%s</plist>" % SECRET)
        self._write("Library/LaunchAgents/com.jazzdev.jazz.sleep.stop.plist", "<plist/>")
        self._write("Library/LaunchAgents/com.example.other.plist", "<plist/>")
        # 가짜 pmset 상태: -g sched가 반복 깨우기 한 줄을 출력
        with open(os.path.join(self.tmp, "fake_pmset_repeat.txt"), "w") as f:
            f.write("MTWRFSU 07:55:00\n")

    def take(self):
        return snap.take_snapshot(self.home, FAKE_PMSET)

    def out(self, name):
        return os.path.join(self.out_dir, name)


class TestTake(Base):
    def test_records_hash_mtime_size_and_no_content(self):
        s = self.take()
        rec = s["scripts"]["~/scripts/alarms.json"]
        self.assertEqual(rec["kind"], "file")
        self.assertEqual(len(rec["sha256"]), 64)
        self.assertIsInstance(rec["mtime"], int)
        self.assertEqual(rec["size"], os.path.getsize(os.path.join(self.home, "scripts/alarms.json")))
        self.assertIn("~/scripts/state/morning.tab", s["scripts"])
        self.assertNotIn(SECRET, json.dumps(s, ensure_ascii=False))

    def test_paths_use_tilde_not_home(self):
        dumped = json.dumps(self.take(), ensure_ascii=False)
        self.assertNotIn(self.home, dumped)

    def test_only_jazz_plists(self):
        self.assertEqual(
            sorted(self.take()["launchagents"]),
            ["~/Library/LaunchAgents/com.jazzdev.jazz.morning.start.plist", "~/Library/LaunchAgents/com.jazzdev.jazz.sleep.stop.plist"],
        )

    def test_links_not_followed(self):
        outside = os.path.join(self.tmp, "outside.txt")
        with open(outside, "w") as f:
            f.write(SECRET)
        os.symlink(outside, os.path.join(self.home, "scripts", "link.txt"))
        os.makedirs(os.path.join(self.tmp, "outside_dir"))
        os.symlink(os.path.join(self.tmp, "outside_dir"), os.path.join(self.home, "scripts", "linkdir"))
        s = self.take()["scripts"]
        self.assertEqual(s["~/scripts/link.txt"]["kind"], "link")
        self.assertNotIn("sha256", s["~/scripts/link.txt"])
        self.assertEqual(s["~/scripts/linkdir"]["kind"], "link")

    def test_pmset_hash_only_and_fake_used(self):
        s = self.take()
        self.assertEqual(s["pmset_sched"]["exit"], 0)
        self.assertEqual(len(s["pmset_sched"]["sha256"]), 64)
        self.assertNotIn("wakepoweron", json.dumps(s))
        with open(self.fake_log) as f:
            self.assertEqual(f.read().split("\n")[0].strip(), "pmset -g sched")

    def test_missing_folders_are_empty(self):
        shutil.rmtree(self.home)
        os.makedirs(self.home)
        s = self.take()
        self.assertEqual(s["scripts"], {})
        self.assertEqual(s["launchagents"], {})
        self.assertEqual(s["broken"], [])

    def test_broken_names_listed(self):
        self._write("scripts/alarms.json.broken-20261217-120000", "x")
        self.assertEqual(self.take()["broken"], ["alarms.json.broken-20261217-120000"])


class TestCompare(Base):
    def test_identical(self):
        self.assertEqual(snap.compare(self.take(), self.take()), [])

    def test_content_change(self):
        before = self.take()
        self._write("scripts/alarms.json", '{"alarms": [1]}')
        lines = snap.compare(before, self.take())
        self.assertEqual(len(lines), 1)
        self.assertIn("[alarms.json] 바뀜", lines[0])
        self.assertIn("내용 해시 바뀜", lines[0])
        self.assertNotIn(SECRET, "\n".join(lines))

    def test_mtime_only(self):
        before = self.take()
        p = os.path.join(self.home, "Library/LaunchAgents/com.jazzdev.jazz.sleep.stop.plist")
        st = os.stat(p)
        os.utime(p, (st.st_atime, st.st_mtime + 100))
        lines = snap.compare(before, self.take())
        self.assertEqual(lines, ["[LaunchAgents plist] 시각만 바뀜: ~/Library/LaunchAgents/com.jazzdev.jazz.sleep.stop.plist"])

    def test_added_removed_grouped(self):
        before = self.take()
        self._write("scripts/state/new.tab", "x")
        os.remove(os.path.join(self.home, "Library/LaunchAgents/com.jazzdev.jazz.morning.start.plist"))
        lines = snap.compare(before, self.take())
        self.assertIn("[LaunchAgents plist] 사라짐: ~/Library/LaunchAgents/com.jazzdev.jazz.morning.start.plist", lines)
        self.assertIn("[state/] 새로 생김: ~/scripts/state/new.tab (file)", lines)

    def test_conf_groups(self):
        self._write("scripts/alarms/morning.conf", "START=08:00\n")
        before = self.take()
        self._write("scripts/alarms/morning.conf", "START=08:10\n")
        self._write("scripts/alarms/test.conf", "START=08:00\n")
        lines = snap.compare(before, self.take())
        self.assertTrue(any(l.startswith("[alarms/*.conf] 바뀜: ~/scripts/alarms/morning.conf") for l in lines), lines)
        self.assertIn("[alarms/test.conf] 새로 생김: ~/scripts/alarms/test.conf (file)", lines)

    def test_pmset_change(self):
        before = self.take()
        with open(os.path.join(self.tmp, "fake_pmset_repeat.txt"), "w") as f:
            f.write("MTWRF 08:10:00\n")
        self.assertEqual(snap.compare(before, self.take()), ["[pmset -g sched] 출력이 달라짐(해시 또는 종료 코드)"])

    def test_new_broken_flagged(self):
        before = self.take()
        self._write("scripts/alarms.json.broken-20261217-120000", "x")
        lines = snap.compare(before, self.take())
        self.assertTrue(any(l.startswith("[broken] 새로 생김") for l in lines))


class TestOutputPath(Base):
    def test_ok_outside(self):
        self.assertIsNone(snap.check_output_path(self.out("a.json"), self.home))

    def test_refuse_inside_scripts_library_repo(self):
        self.assertIn("~/scripts", snap.check_output_path(os.path.join(self.home, "scripts", "a.json"), self.home))
        os.makedirs(os.path.join(self.home, "Library", "Caches"))
        self.assertIn("~/Library", snap.check_output_path(os.path.join(self.home, "Library", "Caches", "a.json"), self.home))
        self.assertIn("저장소", snap.check_output_path(os.path.join(snap.REPO_ROOT, "a.json"), self.home))

    def test_refuse_case_variant_and_link_into_scripts(self):
        # 대소문자만 다른 경로: macOS 기본 볼륨에서는 같은 폴더라 "~/scripts 안" 거부,
        # 대소문자를 구분하는 볼륨이면 폴더가 없어 거부. 어느 쪽이든 거부(None이 아님)
        self.assertIsNotNone(snap.check_output_path(os.path.join(self.home, "SCRIPTS", "a.json"), self.home))
        link = os.path.join(self.tmp, "to_scripts")
        os.symlink(os.path.join(self.home, "scripts"), link)
        self.assertIn("~/scripts", snap.check_output_path(os.path.join(link, "a.json"), self.home))

    def test_refuse_existing_or_missing_parent(self):
        p = self.out("exists.json")
        open(p, "w").close()
        self.assertIn("이미 있습니다", snap.check_output_path(p, self.home))
        self.assertIn("폴더가 없습니다", snap.check_output_path(os.path.join(self.tmp, "nope", "a.json"), self.home))

    def test_written_file_is_0600(self):
        p = snap.write_snapshot(self.out("a.json"), self.take())
        self.assertEqual(stat.S_IMODE(os.stat(p).st_mode), 0o600)


class TestMain(Base):
    def test_snap_and_compare_exit_codes(self):
        a, b = self.out("a.json"), self.out("b.json")
        self.assertEqual(snap.main(["snap", a], home=self.home, pmset=FAKE_PMSET), 0)
        self.assertEqual(snap.main(["snap", a], home=self.home, pmset=FAKE_PMSET), 2)  # 덮어쓰지 않음
        self._write("scripts/jazz.log", "x")
        self.assertEqual(snap.main(["snap", b], home=self.home, pmset=FAKE_PMSET), 0)
        self.assertEqual(snap.main(["compare", a, a], home=self.home), 0)
        self.assertEqual(snap.main(["compare", a, b], home=self.home), 1)
        self.assertEqual(snap.main(["compare", a, self.out("none.json")], home=self.home), 2)

    def test_refused_path_writes_nothing(self):
        target = os.path.join(self.home, "scripts", "snap.json")
        self.assertEqual(snap.main(["snap", target], home=self.home, pmset=FAKE_PMSET), 2)
        self.assertFalse(os.path.exists(target))
        self.assertFalse(os.path.exists(self.fake_log))  # 거부되면 pmset도 부르지 않음

    def test_cli_subprocess_with_temp_home(self):
        env = {"HOME": self.home, "PATH": FAKEBIN + ":/usr/bin:/bin", "JAZZ_FAKE_LOG": self.fake_log, "LANG": "en_US.UTF-8"}
        a, b = self.out("a.json"), self.out("b.json")
        r = subprocess.run([sys.executable, SCRIPT, "snap", a, "--pmset", FAKE_PMSET], env=env, capture_output=True, text=True)
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertNotIn(SECRET, r.stdout)
        r = subprocess.run([sys.executable, SCRIPT, "snap", b, "--pmset", FAKE_PMSET], env=env, capture_output=True, text=True)
        self.assertEqual(r.returncode, 0, r.stderr)
        r = subprocess.run([sys.executable, SCRIPT, "compare", a, b], env=env, capture_output=True, text=True)
        self.assertEqual(r.returncode, 0, r.stdout)
        self.assertIn("차이 없음", r.stdout)


class TestSourceAudit(unittest.TestCase):
    """스크립트가 하는 일의 범위를 원문으로 고정"""

    def setUp(self):
        with open(SCRIPT, encoding="utf-8") as f:
            self.src = f.read()
        self.tree = ast.parse(self.src)

    def test_only_one_subprocess_call_and_it_is_pmset_g_sched(self):
        calls = [n for n in ast.walk(self.tree) if isinstance(n, ast.Call) and isinstance(n.func, ast.Attribute)
                 and isinstance(n.func.value, ast.Name) and n.func.value.id == "subprocess"]
        self.assertEqual(len(calls), 1)
        self.assertEqual(calls[0].func.attr, "run")
        self.assertIn('[pmset, "-g", "sched"]', self.src)

    def test_no_launchctl_and_no_os_system(self):
        self.assertNotIn("launchctl", self.src)
        self.assertNotIn("os.system", self.src)
        self.assertNotIn("os.popen", self.src)

    def test_writes_only_with_exclusive_create(self):
        opens_for_write = [n for n in ast.walk(self.tree) if isinstance(n, ast.Call) and isinstance(n.func, ast.Name)
                           and n.func.id == "open" and len(n.args) > 1
                           and isinstance(n.args[1], ast.Constant) and "w" in str(n.args[1].value)]
        self.assertEqual(opens_for_write, [])
        self.assertIn("os.O_EXCL", self.src)


if __name__ == "__main__":
    unittest.main()
