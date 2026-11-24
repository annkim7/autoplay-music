#!/usr/bin/env python3
"""재즈 알람 설정 프로그램 (로컬 전용 웹 서버)

실행:  python3 ~/scripts/jazz_settings.py   (또는 jazz_settings.command 더블클릭)
브라우저에서 http://127.0.0.1:8765 이 열리고, 설정을 바꾸면
  - jazz.conf          : jazz.sh가 읽는 설정 파일
  - LaunchAgent plist  : jazz.sh 실행 시각/요일 (launchd)
  - pmset repeat       : 알람 몇 분 전에 Mac 깨우기 (관리자 암호 창이 뜸)
을 갱신합니다.
"""
import http.server, json, os, plistlib, re, secrets, shlex, subprocess, sys, threading, webbrowser
from pathlib import Path

HOST, PORT = "127.0.0.1", 8765
BASE = Path(__file__).resolve().parent
CONF = BASE / "jazz.conf"
SCRIPT = BASE / "jazz.sh"
LOG = BASE / "jazz.log"
HTML = BASE / "jazz_settings.html"
AGENTS = Path.home() / "Library" / "LaunchAgents"
DEFAULT_LABEL = "com.example.jazz"
TOKEN = secrets.token_hex(16)

DAYS = "MTWRFSU"                     # pmset 요일 문자 (월~일)
LAUNCHD_WEEKDAY = {"M": 1, "T": 2, "W": 3, "R": 4, "F": 5, "S": 6, "U": 0}

DEFAULTS = {
    "ENABLED": "1",
    "ALARM_TIME": "08:00",
    "DAYS": "MTWRFSU",
    "WAKE_LEAD_MIN": "2",
    "SEARCH_QUERY": "jazz playlist",
    "VOLUME": "",                    # 빈 값이면 볼륨을 건드리지 않음
}

# ---------- 설정 파일 ----------
def read_conf():
    cfg = dict(DEFAULTS)
    if CONF.exists():
        for line in CONF.read_text(encoding="utf-8").splitlines():
            m = re.match(r"^([A-Z_]+)=(.*)$", line.strip())
            if m and m.group(1) in cfg:
                try:
                    v = shlex.split(m.group(2))
                    cfg[m.group(1)] = v[0] if v else ""
                except ValueError:
                    pass
    return cfg

def validate(d):
    cfg = read_conf()
    errs = []
    cfg["ENABLED"] = "1" if d.get("ENABLED") in (True, "1", 1, "true") else "0"
    t = str(d.get("ALARM_TIME", "")).strip()
    if not re.fullmatch(r"([01]\d|2[0-3]):[0-5]\d", t): errs.append("알람 시간 형식이 올바르지 않습니다 (HH:MM).")
    cfg["ALARM_TIME"] = t
    days = "".join(c for c in DAYS if c in str(d.get("DAYS", "")))
    if not days: errs.append("요일을 하나 이상 선택하세요.")
    cfg["DAYS"] = days
    try:
        lead = int(d.get("WAKE_LEAD_MIN", 2))
        if not 0 <= lead <= 60: raise ValueError
    except (TypeError, ValueError):
        errs.append("미리 깨우기는 0~60분이어야 합니다."); lead = 2
    cfg["WAKE_LEAD_MIN"] = str(lead)
    q = str(d.get("SEARCH_QUERY", "")).strip()
    if not q or len(q) > 200 or "\n" in q: errs.append("검색어를 1~200자로 입력하세요.")
    cfg["SEARCH_QUERY"] = q
    vol = str(d.get("VOLUME", "")).strip()
    if vol and not (vol.isdigit() and 0 <= int(vol) <= 100): errs.append("볼륨은 0~100 이어야 합니다.")
    cfg["VOLUME"] = vol
    return cfg, errs

def write_conf(cfg):
    lines = ["# jazz_settings.py 가 관리하는 파일입니다. (직접 수정해도 됩니다)"]
    lines += [f"{k}={shlex.quote(cfg[k])}" for k in DEFAULTS]
    CONF.write_text("\n".join(lines) + "\n", encoding="utf-8")

# ---------- launchd ----------
def find_agent():
    if AGENTS.is_dir():
        for p in sorted(AGENTS.glob("*.plist")):
            try:
                with open(p, "rb") as f: pl = plistlib.load(f)
            except Exception:
                continue
            args = " ".join(map(str, pl.get("ProgramArguments", []))) + " " + str(pl.get("Program", ""))
            if "jazz.sh" in args:
                return p, pl
    return None, None

def apply_launchd(cfg):
    path, pl = find_agent()
    if pl is None:
        path = AGENTS / f"{DEFAULT_LABEL}.plist"
        pl = {"Label": DEFAULT_LABEL, "ProgramArguments": ["/bin/bash", str(SCRIPT)]}
    else:
        (BASE / "launchagent_backup.plist").write_bytes(path.read_bytes())
    h, m = map(int, cfg["ALARM_TIME"].split(":"))
    if cfg["DAYS"] == DAYS:
        pl["StartCalendarInterval"] = {"Hour": h, "Minute": m}
    else:
        pl["StartCalendarInterval"] = [{"Weekday": LAUNCHD_WEEKDAY[c], "Hour": h, "Minute": m} for c in cfg["DAYS"]]
    AGENTS.mkdir(parents=True, exist_ok=True)
    with open(path, "wb") as f: plistlib.dump(pl, f)
    dom = f"gui/{os.getuid()}"
    subprocess.run(["launchctl", "bootout", dom, str(path)], capture_output=True)
    r = subprocess.run(["launchctl", "bootstrap", dom, str(path)], capture_output=True, text=True)
    if r.returncode != 0:
        raise RuntimeError(f"launchctl bootstrap 실패: {r.stderr.strip()}")
    return f"{path.name} 갱신 ({cfg['ALARM_TIME']}, {cfg['DAYS']})"

# ---------- pmset ----------
def wake_time(cfg):
    """알람 시각에서 lead 분을 뺀 깨우기 시각. 자정을 넘으면 요일도 하루 당김."""
    h, m = map(int, cfg["ALARM_TIME"].split(":"))
    total = h * 60 + m - int(cfg["WAKE_LEAD_MIN"])
    days = cfg["DAYS"]
    if total < 0:
        total += 24 * 60
        days = "".join(c for c in DAYS if DAYS[(DAYS.index(c) + 1) % 7] in cfg["DAYS"])
    return f"{total // 60:02d}:{total % 60:02d}:00", days

def run_admin(cmd):
    """macOS 관리자 암호 창을 띄워 명령 실행 (암호는 사용자가 직접 입력)."""
    script = f'do shell script "{cmd}" with administrator privileges'
    r = subprocess.run(["osascript", "-e", script], capture_output=True, text=True)
    if r.returncode != 0:
        raise RuntimeError("pmset 적용 취소/실패: " + (r.stderr.strip() or r.stdout.strip()))

def apply_pmset(cfg):
    if cfg["ENABLED"] != "1":
        run_admin("/usr/bin/pmset repeat cancel")
        return "pmset 반복 깨우기 해제"
    t, days = wake_time(cfg)
    run_admin(f"/usr/bin/pmset repeat wakeorpoweron {days} {t}")
    return f"pmset: {days} {t} 에 깨우기"

# ---------- 상태 ----------
def status():
    def sh(a):
        try: return subprocess.run(a, capture_output=True, text=True, timeout=5).stdout.strip()
        except Exception as e: return str(e)
    path, pl = find_agent()
    agent = "등록된 LaunchAgent 없음"
    if pl is not None:
        agent = f"{path.name}\nStartCalendarInterval = {pl.get('StartCalendarInterval')}"
    log = ""
    if LOG.exists():
        log = "\n".join(LOG.read_text(encoding="utf-8", errors="replace").splitlines()[-25:])
    return {"pmset": sh(["pmset", "-g", "sched"]) or "(예약 없음)", "agent": agent, "log": log}

# ---------- HTTP ----------
class H(http.server.BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def send(self, code, body, ctype="application/json; charset=utf-8"):
        b = body.encode("utf-8") if isinstance(body, str) else body
        self.send_response(code); self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(b))); self.send_header("Cache-Control", "no-store")
        self.end_headers(); self.wfile.write(b)
    def js(self, obj, code=200): self.send(code, json.dumps(obj, ensure_ascii=False))
    def host_ok(self): return self.headers.get("Host", "") in (f"{HOST}:{PORT}", f"localhost:{PORT}")

    def do_GET(self):
        if not self.host_ok(): return self.send(403, "forbidden", "text/plain")
        if self.path in ("/", "/index.html"):
            html = HTML.read_text(encoding="utf-8").replace("__TOKEN__", TOKEN)
            return self.send(200, html, "text/html; charset=utf-8")
        if self.path == "/api/config":
            t, d = wake_time(read_conf())
            return self.js({"config": read_conf(), "wake": {"time": t, "days": d}})
        if self.path == "/api/status": return self.js(status())
        self.send(404, "not found", "text/plain")

    def do_POST(self):
        if not self.host_ok() or self.headers.get("X-Token") != TOKEN:
            return self.send(403, "forbidden", "text/plain")
        try:
            n = int(self.headers.get("Content-Length", 0))
            data = json.loads(self.rfile.read(n) or b"{}")
        except Exception:
            return self.js({"ok": False, "errors": ["잘못된 요청"]}, 400)
        if self.path in ("/api/save", "/api/apply"):
            cfg, errs = validate(data)
            if errs: return self.js({"ok": False, "errors": errs}, 400)
            write_conf(cfg); msgs = ["jazz.conf 저장"]
            if self.path == "/api/apply":
                for fn in (apply_launchd, apply_pmset):
                    try: msgs.append(fn(cfg))
                    except Exception as e: return self.js({"ok": False, "errors": msgs + [str(e)]}, 500)
            return self.js({"ok": True, "messages": msgs})
        if self.path == "/api/test":
            subprocess.Popen(["/bin/bash", str(SCRIPT)], start_new_session=True)
            return self.js({"ok": True, "messages": ["jazz.sh 실행 시작 (결과는 잠시 후 로그에서 확인)"]})
        self.send(404, "not found", "text/plain")

if __name__ == "__main__":
    if sys.platform != "darwin": print("macOS 전용입니다."); sys.exit(1)
    try:
        srv = http.server.ThreadingHTTPServer((HOST, PORT), H)
    except OSError:
        print(f"이미 실행 중인 것 같습니다 → http://{HOST}:{PORT}")
        webbrowser.open(f"http://{HOST}:{PORT}"); sys.exit(0)
    url = f"http://{HOST}:{PORT}"
    print(f"재즈 알람 설정: {url}  (종료: Ctrl+C)")
    threading.Timer(0.5, lambda: webbrowser.open(url)).start()
    try: srv.serve_forever()
    except KeyboardInterrupt: print("\n종료")
