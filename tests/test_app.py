"""jazz_app.py (데스크톱 앱 진입점) 테스트 — pywebview 없이 가짜 webview 로 검증. 실행: python3 -m unittest -v tests/test_app.py"""
import contextlib, http.server, importlib.util, inspect, io, json, socket, sys, threading, time, unittest, unittest.mock, urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
import jazz_settings as j
import jazz_app


class FakeEvent:
    def __init__(self): self.items = []
    def __iadd__(self, f): self.items.append(f); return self
    def set(self): return [f() for f in self.items]


class FakeWindow:
    """pywebview Window 흉내: events.closing/closed, evaluate_js, confirm_close"""
    def __init__(self, js=lambda script: False):
        self.events = type("Events", (), {})()
        self.events.closing, self.events.closed = FakeEvent(), FakeEvent()
        self.js, self.js_calls, self.confirm_close = js, 0, False
    def evaluate_js(self, script):
        self.js_calls += 1; return self.js(script)


class FakeWebview:
    """create_window/start 호출을 기록. start() 는 '창이 열려 있는 동안' 할 일을 on_start 로 실행"""
    def __init__(self, on_start=None):
        self.windows, self.started, self.on_start = [], 0, on_start
    def create_window(self, title, url, **kw):
        self.windows.append((title, url, kw)); self.window = FakeWindow(); return self.window
    def start(self):
        self.started += 1
        if self.on_start: self.on_start(self.windows[-1][1])


def free_port():
    with socket.socket() as s:
        s.bind((j.HOST, 0)); return s.getsockname()[1]


class Other(http.server.BaseHTTPRequestHandler):
    """포트를 차지한 '다른 프로그램' — /api/ping 에 다른 응답"""
    def log_message(self, *a): pass
    def do_GET(self):
        b = b'{"app": "other"}'
        self.send_response(200); self.send_header("Content-Length", str(len(b))); self.end_headers(); self.wfile.write(b)


class TestApp(unittest.TestCase):
    def setUp(self):
        self.port_orig = j.PORT; j.PORT = free_port()
        self.url = f"http://{j.HOST}:{j.PORT}"
        self.servers = []

    def tearDown(self):
        for s in self.servers: s.shutdown(); s.server_close()
        j.PORT = self.port_orig

    def serve(self, handler):
        s = http.server.ThreadingHTTPServer((j.HOST, j.PORT), handler)
        threading.Thread(target=s.serve_forever, daemon=True).start()
        self.servers.append(s); return s

    def run_app(self, wv):
        out = io.StringIO()
        with contextlib.redirect_stdout(out): code = jazz_app.run(wv)
        return code, out.getvalue()

    def test_starts_own_server_and_stops_it_on_close(self):
        seen = {}
        def while_open(url):
            seen["ping"] = j.is_running(url)
            with urllib.request.urlopen(url + "/") as r:          # 창이 여는 주소의 Host 헤더가 Host 검사를 통과하고 토큰이 들어감
                seen["page"] = r.status, j.TOKEN in r.read().decode()
        wv = FakeWebview(while_open)
        code, out = self.run_app(wv)
        self.assertEqual(code, 0)
        self.assertEqual(wv.windows[0][:2], (jazz_app.TITLE, self.url)); self.assertEqual(wv.started, 1)
        kw = wv.windows[0][2]
        self.assertTrue(kw.get("text_select"))                     # macOS 기본은 텍스트 선택 꺼짐 → 브라우저처럼 켬
        self.assertEqual(kw.get("localization"), jazz_app.CLOSE_TEXT)
        self.assertEqual(len(wv.window.events.closing.items), 1)   # 닫기 경고 처리기 연결
        self.assertTrue(seen["ping"]); self.assertEqual(seen["page"], (200, True))
        self.assertFalse(j.is_running(self.url))                  # 창을 닫으면 직접 띄운 서버는 꺼짐
        srv = j.open_server(); self.assertIsNotNone(srv); srv.server_close()   # 포트도 반환됨
        self.assertIn("앱 창", out)

    def test_reuses_running_server_and_leaves_it_running(self):
        self.serve(j.H)                                            # 이미 떠 있는 설정 서버 (브라우저 방식 등)
        wv = FakeWebview(lambda url: self.assertTrue(j.is_running(url)))
        with unittest.mock.patch.object(j, "open_server", wraps=j.open_server) as op:
            code, out = self.run_app(wv)
        self.assertEqual(code, 0); op.assert_called_once()
        self.assertEqual(wv.windows[0][1], self.url)
        self.assertIn("이미 실행 중", out)
        self.assertTrue(j.is_running(self.url))                    # 앱이 띄운 서버가 아니므로 끄지 않음

    def test_copy_folder_notice_when_own_server(self):           # #24 후속: 복사본 폴더 경고 (터미널)
        with unittest.mock.patch.object(j, "location_notice", return_value="⚠ 복사본 경고") as n:
            code, out = self.run_app(FakeWebview())
        self.assertEqual(code, 0); n.assert_called_once(); self.assertIn("⚠ 복사본 경고", out)

    def test_no_notice_for_reused_server(self):                  # 재사용한 서버는 다른 폴더일 수 있어 화면 배너에 맡김
        self.serve(j.H)
        with unittest.mock.patch.object(j, "location_notice", return_value="⚠ 복사본 경고") as n:
            code, out = self.run_app(FakeWebview())
        n.assert_not_called(); self.assertNotIn("복사본", out)

    def test_port_used_by_other_program(self):
        self.serve(Other)
        wv = FakeWebview()
        code, out = self.run_app(wv)
        self.assertEqual(code, 1)
        self.assertEqual(wv.windows, []); self.assertEqual(wv.started, 0)
        self.assertIn(f"포트 {j.PORT} 를 다른 프로그램이 쓰고 있습니다", out)

    def test_server_stopped_even_if_window_fails(self):
        def boom(url): raise RuntimeError("창 오류")
        with self.assertRaises(RuntimeError), contextlib.redirect_stdout(io.StringIO()):
            jazz_app.run(FakeWebview(boom))
        self.assertFalse(j.is_running(self.url))

    def test_without_pywebview(self):
        with unittest.mock.patch.object(jazz_app, "load_webview", return_value=None), \
             unittest.mock.patch.object(j, "open_server") as op:
            code, out = self.run_app(None)
        self.assertEqual(code, 1); op.assert_not_called()          # 서버를 띄우기 전에 안내 후 종료
        self.assertIn("requirements-app.txt", out)

    def test_macos_only(self):
        with unittest.mock.patch.object(sys, "platform", "linux"), \
             unittest.mock.patch.object(jazz_app, "run") as run, contextlib.redirect_stdout(io.StringIO()):
            self.assertEqual(jazz_app.main(), 1)
        run.assert_not_called()


def wait_until(cond, timeout=2):
    end = time.time() + timeout
    while time.time() < end:
        if cond(): return True
        time.sleep(0.01)
    return False


class TestUnsavedGuard(unittest.TestCase):
    """브라우저의 beforeunload 대신 창 닫기 확인 (#24 리뷰 1)"""
    def guard(self, js):
        w = FakeWindow(js); g = jazz_app.UnsavedGuard(w, interval=0.01).start()
        self.addCleanup(g.stop.set); return w, g

    def test_unsaved_asks_before_close(self):
        w, g = self.guard(lambda s: True)
        self.assertTrue(wait_until(lambda: g.unsaved))
        self.assertEqual(w.events.closing.set(), [None])           # False 를 반환하면 닫기가 무조건 취소됨
        self.assertTrue(w.confirm_close)

    def test_saved_closes_without_asking(self):
        w, g = self.guard(lambda s: False)
        self.assertTrue(wait_until(lambda: w.js_calls >= 2))
        self.assertEqual(w.events.closing.set(), [None]); self.assertFalse(w.confirm_close)

    def test_closing_handler_never_calls_js(self):              # 메인 스레드에서 evaluate_js → 교착
        w = FakeWindow(lambda s: True); g = jazz_app.UnsavedGuard(w)
        g.unsaved = True; w.events.closing.set()
        self.assertEqual(w.js_calls, 0); self.assertTrue(w.confirm_close)

    def test_reads_html_variable(self):
        self.assertIn("unsaved", jazz_app.UNSAVED_JS)
        self.assertIn("let unsaved", (ROOT / "jazz_settings.html").read_text(encoding="utf-8"))

    def test_js_error_keeps_polling_and_value(self):
        calls = []
        def js(s):
            calls.append(1)
            if len(calls) == 2: raise RuntimeError("새로고침 중")
            return True
        w, g = self.guard(js)
        self.assertTrue(wait_until(lambda: len(calls) >= 4)); self.assertTrue(g.unsaved)

    def test_stops_when_window_closed(self):
        w, g = self.guard(lambda s: False)
        self.assertTrue(wait_until(lambda: w.js_calls >= 1))
        w.events.closed.set(); time.sleep(0.05); n = w.js_calls; time.sleep(0.05)
        self.assertEqual(w.js_calls, n)


@unittest.skipUnless(importlib.util.find_spec("webview"), "pywebview 미설치 (.venv 에서 실행하면 확인)")
class TestPywebviewContract(unittest.TestCase):
    """가짜 webview 가 실제 pywebview API 와 어긋나지 않는지 (설치된 경우만)"""
    def test_api_shape(self):
        import webview, webview.localization
        self.assertIn("localization", inspect.signature(webview.create_window).parameters)
        self.assertIn("text_select", inspect.signature(webview.create_window).parameters)
        self.assertTrue(set(jazz_app.CLOSE_TEXT) <= set(webview.localization.original_localization))
        w = webview.Window("uid", "t", "about:blank")
        self.assertTrue(hasattr(w, "confirm_close"))
        self.assertTrue(hasattr(w.events, "closing") and hasattr(w.events, "closed"))

    def test_js_confirm_supported(self):                         # 복사본 적용 확인 창(confirm)을 앱 창이 띄울 수 있는지
        import webview.platforms
        src = (Path(webview.platforms.__file__).parent / "cocoa.py").read_text(encoding="utf-8")
        self.assertIn("runJavaScriptConfirmPanelWithMessage", src)

    def test_guard_with_real_events(self):                     # 실제 Event 의 += / set() 의미 (창은 띄우지 않음)
        import webview
        w = webview.Window("uid", "t", "about:blank")
        g = jazz_app.UnsavedGuard(w)                              # start() 안 함: evaluate_js 는 창이 있어야 함
        g.unsaved = True
        self.assertFalse(w.events.closing.set())                  # True 면 pywebview 가 닫기를 취소함
        self.assertTrue(w.confirm_close)
        g.unsaved = False; w.events.closing.set(); self.assertFalse(w.confirm_close)
        w.events.closed.set(); self.assertTrue(wait_until(g.stop.is_set))


class TestOpenServer(unittest.TestCase):
    """jazz_settings.open_server — 브라우저 방식(__main__)과 앱이 함께 쓰는 부분"""
    def setUp(self): self.port_orig = j.PORT; j.PORT = free_port()
    def tearDown(self): j.PORT = self.port_orig

    def test_busy_raises(self):
        s = http.server.ThreadingHTTPServer((j.HOST, j.PORT), Other)
        threading.Thread(target=s.serve_forever, daemon=True).start()
        try:
            with self.assertRaises(j.PortBusy): j.open_server()
        finally: s.shutdown(); s.server_close()

    def test_ping_waits_until_serving(self):                    # #24 리뷰 3: bind 후 serve_forever 전에도 오판하지 않음
        s = http.server.ThreadingHTTPServer((j.HOST, j.PORT), j.H)   # listen 상태, 아직 accept 안 함
        threading.Timer(0.5, s.serve_forever).start()
        try: self.assertTrue(j.is_running(j.server_url()))      # 커널 backlog 에서 기다렸다가 응답 받음
        finally: s.shutdown(); s.server_close()


if __name__ == "__main__":
    unittest.main()
