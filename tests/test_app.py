"""jazz_app.py (데스크톱 앱 진입점) 테스트 — pywebview 없이 가짜 webview 로 검증. 실행: python3 -m unittest -v tests/test_app.py"""
import contextlib, http.server, io, json, socket, sys, threading, unittest, unittest.mock, urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
import jazz_settings as j
import jazz_app


class FakeWebview:
    """create_window/start 호출을 기록. start() 는 '창이 열려 있는 동안' 할 일을 on_start 로 실행"""
    def __init__(self, on_start=None):
        self.windows, self.started, self.on_start = [], 0, on_start
    def create_window(self, title, url, **kw): self.windows.append((title, url, kw))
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


if __name__ == "__main__":
    unittest.main()
