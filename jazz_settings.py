#!/usr/bin/env python3
"""재즈 알람 설정 프로그램 (로컬 전용 웹 서버) — v2: 여러 알람 + 종료 시간

실행:  python3 ~/scripts/jazz_settings.py   (또는 jazz_settings.command 더블클릭)
브라우저에서 http://127.0.0.1:8765 이 열리고, "저장하고 적용"을 누르면
  - alarms.json            : 전체 설정 (화면이 읽고 쓰는 원본)
  - alarms/<id>.conf       : jazz.sh 가 읽는 알람별 설정
  - LaunchAgent plist      : 알람별 시작(start)/종료(stop) 예약
      ~/Library/LaunchAgents/com.example.jazz.<id>.start.plist / .stop.plist
  - pmset repeat           : "Mac 깨우기"로 지정한 알람 1개를 몇 분 전에 깨우기
"""
import http.server, json, os, plistlib, re, secrets, shlex, subprocess, sys, threading, webbrowser
from pathlib import Path

HOST, PORT = "127.0.0.1", 8765
BASE = Path(__file__).resolve().parent
DATA = BASE / "alarms.json"
CONF_DIR = BASE / "alarms"
STATE_DIR = BASE / "state"
PMSET_STATE = STATE_DIR / "pmset_applied.txt"
LEGACY_CONF = BASE / "jazz.conf"
SCRIPT = BASE / "jazz.sh"
LOG = BASE / "jazz.log"
HTML = BASE / "jazz_settings.html"
AGENTS = Path.home() / "Library" / "LaunchAgents"
PREFIX = "com.example.jazz."
TOKEN = secrets.token_hex(16)

DAYS = "MTWRFSU"   # pmset 요일 문자 (월~일)
LAUNCHD_WEEKDAY = {"M": 1, "T": 2, "W": 3, "R": 4, "F": 5, "S": 6, "U": 0}
TIME_RE = r"([01]\d|2[0-3]):[0-5]\d"

def default_data():
    """첫 실행: 기존 jazz.conf(v1)가 있으면 아침 알람으로 옮겨옴."""
    m = {"id": "morning", "name": "아침 재즈", "enabled": True, "start": "08:00", "end": "",
         "days": DAYS, "query": "jazz playlist", "volume": "", "wake": True}
    lead = 2
    if LEGACY_CONF.exists():
        kv = {}
        for line in LEGACY_CONF.read_text(encoding="utf-8").splitlines():
            mm = re.match(r"^([A-Z_]+)=(.*)$", line.strip())
            if mm:
                try: v = shlex.split(mm.group(2)); kv[mm.group(1)] = v[0] if v else ""
                except ValueError: pass
        m.update(enabled=kv.get("ENABLED", "1") == "1", start=kv.get("ALARM_TIME", "08:00"),
                 days=kv.get("DAYS", DAYS), query=kv.get("SEARCH_QUERY", "jazz playlist"),
                 volume=kv.get("VOLUME", ""))
        lead = int(kv.get("WAKE_LEAD_MIN", "2") or 2)
    return {"wake_lead_min": lead, "alarms": [m]}

def read_data():
    if DATA.exists():
        try: return json.loads(DATA.read_text(encoding="utf-8"))
        except Exception: pass
    return default_data()

# ---------- 검증 ----------
def validate(d):
    errs, out, seen = [], [], set()
    try:
        lead = int(d.get("wake_lead_min", 2))
        if not 0 <= lead <= 60: raise ValueError
    except (TypeError, ValueError):
        errs.append("미리 깨우기는 0~60분이어야 합니다."); lead = 2
    alarms = d.get("alarms")
    if not isinstance(alarms, list) or not alarms: return None, ["알람이 하나 이상 있어야 합니다."]
    if len(alarms) > 20: return None, ["알람은 최대 20개까지입니다."]
    for i, a in enumerate(alarms, 1):
        if not isinstance(a, dict): return None, ["잘못된 형식"]
        name = str(a.get("name", "")).strip()[:40] or f"알람 {i}"
        tag = f"[{name}] "
        aid = str(a.get("id", ""))
        if not re.fullmatch(r"[a-z0-9_-]{1,32}", aid) or aid in seen:
            aid = "a" + secrets.token_hex(4)
        seen.add(aid)
        start = str(a.get("start", "")).strip()
        if not re.fullmatch(TIME_RE, start): errs.append(tag + "시작 시간 형식이 올바르지 않습니다.")
        end = str(a.get("end", "") or "").strip()
        if end and not re.fullmatch(TIME_RE, end): errs.append(tag + "종료 시간 형식이 올바르지 않습니다.")
        if end and end == start: errs.append(tag + "시작과 종료 시간이 같습니다.")
        days = "".join(c for c in DAYS if c in str(a.get("days", "")))
        if not days: errs.append(tag + "요일을 하나 이상 선택하세요.")
        q = str(a.get("query", "")).strip()
        if not q or len(q) > 200 or "\n" in q: errs.append(tag + "검색어를 1~200자로 입력하세요.")
        vol = str(a.get("volume", "") or "").strip()
        if vol and not (vol.isdigit() and 0 <= int(vol) <= 100): errs.append(tag + "볼륨은 0~100 이어야 합니다.")
        out.append({"id": aid, "name": name, "enabled": bool(a.get("enabled")), "start": start, "end": end,
                    "days": days, "query": q, "volume": vol, "wake": bool(a.get("wake"))})
    if sum(1 for a in out if a["wake"] and a["enabled"]) > 1:
        errs.append("“Mac 깨우기”는 켜진 알람 중 하나에만 지정할 수 있습니다 (pmset 반복 예약 제한).")
    return {"wake_lead_min": lead, "alarms": out}, errs

# ---------- 저장 ----------
def write_all(data):
    DATA.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    CONF_DIR.mkdir(exist_ok=True)
    keep = set()
    for a in data["alarms"]:
        p = CONF_DIR / f"{a['id']}.conf"; keep.add(p.name)
        vals = {"NAME": a["name"], "ENABLED": "1" if a["enabled"] else "0", "START": a["start"],
                "END": a["end"], "QUERY": a["query"], "VOLUME": a["volume"]}
        p.write_text("# jazz_settings.py 가 관리하는 파일입니다.\n" +
                     "".join(f"{k}={shlex.quote(v)}\n" for k, v in vals.items()), encoding="utf-8")
    for p in CONF_DIR.glob("*.conf"):
        if p.name not in keep: p.unlink()

# ---------- 일정 계산 ----------
def shift_days(days, n):
    """요일 문자열을 n일(+1: 다음날, -1: 전날) 이동"""
    return "".join(c for c in DAYS if DAYS[(DAYS.index(c) - n) % 7] in days)

def to_min(t): h, m = map(int, t.split(":")); return h * 60 + m

def calendar(time, days):
    h, m = map(int, time.split(":"))
    if days == DAYS: return {"Hour": h, "Minute": m}
    return [{"Weekday": LAUNCHD_WEEKDAY[c], "Hour": h, "Minute": m} for c in days]

def desired_agents(data):
    agents = {}
    for a in data["alarms"]:
        if not a["enabled"]: continue
        agents[f"{PREFIX}{a['id']}.start"] = (["/bin/bash", str(SCRIPT), "start", a["id"]], calendar(a["start"], a["days"]))
        if a["end"]:
            ed = a["days"] if to_min(a["end"]) > to_min(a["start"]) else shift_days(a["days"], 1)
            agents[f"{PREFIX}{a['id']}.stop"] = (["/bin/bash", str(SCRIPT), "stop", a["id"]], calendar(a["end"], ed))
    return agents

def wake_spec(data):
    """pmset 반복 깨우기 (요일, HH:MM:SS) 또는 None"""
    for a in data["alarms"]:
        if a["enabled"] and a["wake"]:
            total, days = to_min(a["start"]) - data["wake_lead_min"], a["days"]
            if total < 0: total += 1440; days = shift_days(days, -1)
            return days, f"{total // 60:02d}:{total % 60:02d}:00"
    return None

# ---------- launchd ----------
def launchctl(*args):
    return subprocess.run(["launchctl", *args], capture_output=True, text=True)

def apply_launchd(data):
    dom, msgs = f"gui/{os.getuid()}", []
    AGENTS.mkdir(parents=True, exist_ok=True)
    want = desired_agents(data)
    for p in sorted(AGENTS.glob("*.plist")):
        try:
            with open(p, "rb") as f: pl = plistlib.load(f)
        except Exception: continue
        label = str(pl.get("Label", ""))
        args = " ".join(map(str, pl.get("ProgramArguments", []))) + " " + str(pl.get("Program", ""))
        if label.startswith(PREFIX):
            if label not in want:
                launchctl("bootout", dom, str(p)); p.unlink(); msgs.append(f"예약 삭제: {label}")
        elif "jazz.sh" in args:   # v1 이전부터 쓰던 예약 → 백업 후 교체
            backup = BASE / f"launchagent_backup_{p.name}"
            backup.write_bytes(p.read_bytes())
            launchctl("bootout", dom, str(p)); p.unlink()
            msgs.append(f"기존 예약 {p.name} → {backup.name} 로 백업 후 교체")
    for label, (args, cal) in want.items():
        p = AGENTS / f"{label}.plist"
        with open(p, "wb") as f:
            plistlib.dump({"Label": label, "ProgramArguments": args, "StartCalendarInterval": cal}, f)
        launchctl("bootout", dom, str(p))
        r = launchctl("bootstrap", dom, str(p))
        if r.returncode != 0: raise RuntimeError(f"{label} 등록 실패: {r.stderr.strip()}")
    msgs.append(f"launchd 예약 {len(want)}개 등록")
    return msgs

# ---------- pmset ----------
def run_admin(cmd):
    """macOS 관리자 암호 창을 띄워 명령 실행 (암호는 사용자가 직접 입력)."""
    r = subprocess.run(["osascript", "-e", f'do shell script "{cmd}" with administrator privileges'],
                       capture_output=True, text=True)
    if r.returncode != 0:
        raise RuntimeError("pmset 적용 취소/실패: " + (r.stderr.strip() or r.stdout.strip()))

def apply_pmset(data):
    spec = wake_spec(data)
    want = f"{spec[0]} {spec[1]}" if spec else "cancel"
    prev = PMSET_STATE.read_text().strip() if PMSET_STATE.exists() else ""
    if want == prev: return ["pmset 변경 없음 (암호 입력 생략)"]
    if spec: run_admin(f"/usr/bin/pmset repeat wakeorpoweron {spec[0]} {spec[1]}")
    elif prev: run_admin("/usr/bin/pmset repeat cancel")
    else: return ["pmset 깨우기 지정 없음"]
    STATE_DIR.mkdir(exist_ok=True); PMSET_STATE.write_text(want + "\n")
    return [f"pmset 깨우기: {want}" if spec else "pmset 반복 깨우기 해제"]

# ---------- 상태 ----------
def status():
    def sh(a):
        try: return subprocess.run(a, capture_output=True, text=True, timeout=5).stdout.strip()
        except Exception as e: return str(e)
    lines = []
    if AGENTS.is_dir():
        for p in sorted(AGENTS.glob("*.plist")):
            try:
                with open(p, "rb") as f: pl = plistlib.load(f)
            except Exception: continue
            args = " ".join(map(str, pl.get("ProgramArguments", [])))
            if "jazz.sh" in args:
                lines.append(f"{pl.get('Label')}\n   {pl.get('StartCalendarInterval')}")
    log = ""
    if LOG.exists(): log = "\n".join(LOG.read_text(encoding="utf-8", errors="replace").splitlines()[-30:])
    return {"pmset": sh(["pmset", "-g", "sched"]) or "(예약 없음)",
            "agent": "\n".join(lines) or "등록된 예약 없음", "log": log}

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
            return self.send(200, HTML.read_text(encoding="utf-8").replace("__TOKEN__", TOKEN), "text/html; charset=utf-8")
        if self.path == "/api/config": return self.js(read_data())
        if self.path == "/api/status": return self.js(status())
        self.send(404, "not found", "text/plain")

    def do_POST(self):
        if not self.host_ok() or self.headers.get("X-Token") != TOKEN:
            return self.send(403, "forbidden", "text/plain")
        try: data = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))) or b"{}")
        except Exception: return self.js({"ok": False, "errors": ["잘못된 요청"]}, 400)
        if self.path in ("/api/save", "/api/apply"):
            clean, errs = validate(data)
            if errs: return self.js({"ok": False, "errors": errs}, 400)
            write_all(clean); msgs = ["설정 저장"]
            if self.path == "/api/apply":
                for fn in (apply_launchd, apply_pmset):
                    try: msgs += fn(clean)
                    except Exception as e: return self.js({"ok": False, "errors": msgs + [str(e)]}, 500)
            return self.js({"ok": True, "messages": msgs, "data": clean})
        if self.path in ("/api/test", "/api/stop"):
            aid = str(data.get("id", ""))
            if not (CONF_DIR / f"{aid}.conf").exists() or not re.fullmatch(r"[a-z0-9_-]{1,32}", aid):
                return self.js({"ok": False, "errors": ["먼저 설정을 저장하세요."]}, 400)
            args = ["start", aid, "--force"] if self.path == "/api/test" else ["stop", aid]
            subprocess.Popen(["/bin/bash", str(SCRIPT), *args], start_new_session=True)
            return self.js({"ok": True, "messages": [("재생 테스트 시작" if args[0] == "start" else "종료 실행") + " (결과는 잠시 후 로그 확인)"]})
        self.send(404, "not found", "text/plain")

if __name__ == "__main__":
    if sys.platform != "darwin": print("macOS 전용입니다."); sys.exit(1)
    url = f"http://{HOST}:{PORT}"
    try: srv = http.server.ThreadingHTTPServer((HOST, PORT), H)
    except OSError:
        print(f"이미 실행 중인 것 같습니다 → {url}"); webbrowser.open(url); sys.exit(0)
    print(f"재즈 알람 설정: {url}  (종료: Ctrl+C)")
    threading.Timer(0.5, lambda: webbrowser.open(url)).start()
    try: srv.serve_forever()
    except KeyboardInterrupt: print("\n종료")
