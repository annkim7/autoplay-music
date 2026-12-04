#!/usr/bin/env python3
"""재즈 알람 설정 — 데스크톱 앱 창 (pywebview)

실행:  .venv/bin/python jazz_app.py   (또는 jazz_app.command 더블클릭)

jazz_settings.py 의 설정 서버를 그대로 쓰고, 브라우저 대신 pywebview 창에 http://127.0.0.1:8765 를 띄운다.
  - 설정 서버가 이미 떠 있으면 새로 띄우지 않고 그 서버를 창에 표시
  - 포트를 다른 프로그램이 쓰고 있으면 jazz_settings.py 와 같은 안내 후 종료 (종료 코드 1)
  - 창을 닫으면 이 앱이 직접 띄운 서버만 끈다. 적용된 알람은 launchd 가 계속 실행한다.
  - 복사본 폴더(실제 예약이 쓰는 폴더가 아님)에서 적용하려 하면 서버가 막고 화면에서 확인을 받는다 (jazz_settings.location)
  - 저장 안 한 변경이 있으면 창을 닫을 때 확인 창을 띄운다 (브라우저의 beforeunload 경고 대신, UnsavedGuard)
"""
import sys, threading
import jazz_settings as j

TITLE = "재즈 알람 설정"
UNSAVED_JS = "typeof unsaved !== 'undefined' && unsaved === true"   # jazz_settings.html 의 전역 변수 unsaved
POLL_SEC = 0.5
CLOSE_TEXT = {"global.quitConfirmation": "저장하지 않은 변경이 있습니다. 창을 닫을까요?",
              "global.quit": "닫기", "global.cancel": "취소"}


class UnsavedGuard:
    """앱 창에서는 HTML 의 beforeunload 경고가 창 닫기에 동작하지 않으므로 Python 쪽에서 대신한다.
    - 백그라운드 데몬 스레드가 POLL_SEC 마다 화면의 unsaved 값을 읽어 둔다
    - 창 닫기(closing) 처리기는 메인 스레드에서 돌기 때문에 evaluate_js 를 부르면 교착된다.
      그래서 읽어 둔 값으로 confirm_close 만 정하고, 확인 창은 pywebview 가 띄운다 (Cmd+W, Cmd+Q 모두)
    - 처리기는 False 를 반환하지 않는다 (False 는 닫기를 무조건 취소함)"""
    def __init__(self, window, interval=POLL_SEC):
        self.window, self.interval = window, interval
        self.unsaved, self.stop = False, threading.Event()
        window.events.closing += self.on_closing
        window.events.closed += self.stop.set

    def poll(self):
        while not self.stop.is_set():
            try: self.unsaved = self.window.evaluate_js(UNSAVED_JS) is True
            except Exception: pass                  # 새로고침 중 등 → 이전 값 유지
            self.stop.wait(self.interval)

    def start(self):
        threading.Thread(target=self.poll, daemon=True).start()   # 창이 사라진 뒤 막혀도 종료를 막지 않게 데몬
        return self

    def on_closing(self):
        self.window.confirm_close = self.unsaved
NO_WEBVIEW = ("pywebview 가 설치되어 있지 않습니다. 레포 폴더에서 다음을 실행하세요:\n"
              "  python3 -m venv .venv && .venv/bin/pip install -r requirements-app.txt\n"
              "(브라우저로 여는 jazz_settings.command 는 pywebview 없이도 동작합니다)")


def load_webview():
    try:
        import webview
        return webview
    except ImportError:
        return None


def run(webview=None):
    """설정 서버를 띄우거나(또는 기존 서버를 재사용) 앱 창에 표시. 창이 닫히면 종료 코드를 반환"""
    webview = webview or load_webview()
    if webview is None: print(NO_WEBVIEW); return 1
    url = j.server_url()
    try: srv = j.open_server()
    except j.PortBusy as e: print(e); return 1
    if srv is None:
        print(f"이미 실행 중인 설정 서버를 창에 엽니다 → {url}")
    else:
        threading.Thread(target=srv.serve_forever, daemon=True).start()   # 소켓은 이미 listen 중
        print(f"재즈 알람 설정 (앱 창): {url}")
        print("창을 닫으면 설정 서버도 꺼집니다. (알람 자체는 서버 없이도 동작합니다)")
        if (notice := j.location_notice()): print(notice)    # 재사용한 서버는 다른 폴더일 수 있어 화면 배너에 맡김
    try:
        win = webview.create_window(TITLE, url, width=860, height=900, min_size=(480, 480), text_select=True,
                                    localization=CLOSE_TEXT)
        if win is not None: UnsavedGuard(win).start()
        webview.start()                                                  # 창이 모두 닫힐 때까지 (메인 스레드)
    finally:
        if srv is not None: srv.shutdown(); srv.server_close()             # 직접 띄운 서버만 정리
    return 0


def main():
    if sys.platform != "darwin": print("macOS 전용입니다."); return 1
    return run()


if __name__ == "__main__":
    sys.exit(main())
