#!/usr/bin/env python3
"""재즈 알람 설정 프로그램 (로컬 전용 웹 서버) — v3

실행:  python3 ~/scripts/jazz_settings.py   (또는 jazz_settings.command 더블클릭)

  "설정만 저장"   → alarms.json (초안)만 저장. 실제 예약·conf는 바뀌지 않음
  "저장하고 적용" → alarms.json + alarms/<id>.conf + LaunchAgent + pmset, 그리고 state/applied.json
  재생/종료 테스트 → 화면의 현재 값으로 alarms/test.conf 를 만들어 'jazz.sh start|stop test' 실행
"""
import getpass, http.server, json, os, plistlib, re, secrets, subprocess, sys, threading, time, urllib.request, webbrowser
from pathlib import Path

HOST, PORT = "127.0.0.1", 8765
BASE = Path(__file__).resolve().parent
DATA = BASE / "alarms.json"
CONF_DIR = BASE / "alarms"
STATE_DIR = BASE / "state"
APPLIED = STATE_DIR / "applied.json"
PMSET_STATE = STATE_DIR / "pmset_applied.txt"
LEGACY_CONF = BASE / "jazz.conf.v1"
SCRIPT = BASE / "jazz.sh"
LOG = BASE / "jazz.log"
HTML = BASE / "jazz_settings.html"
AGENTS = Path.home() / "Library" / "LaunchAgents"
PREFIX = f"com.{getpass.getuser()}.jazz."   # 예: com.<사용자이름>.jazz.
TEST_ID = "test"
TOKEN = secrets.token_hex(16)
LOCK = threading.Lock()
MAX_BODY = 64 * 1024

DAYS = "MTWRFSU"   # pmset 요일 문자 (월~일)
LAUNCHD_WEEKDAY = {"M": 1, "T": 2, "W": 3, "R": 4, "F": 5, "S": 6, "U": 0}
TIME_RE = r"([01]\d|2[0-3]):[0-5]\d"
ID_RE = r"[a-z0-9_-]{1,32}"

# ---------- 파일 ----------
def atomic_write(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + ".tmp")
    if isinstance(data, str): data = data.encode("utf-8")
    tmp.write_bytes(data); os.replace(tmp, path)

def default_data():
    return {"wake_lead_min": 5, "alarms": [
        {"id": "morning", "name": "아침 재즈", "enabled": True, "start": "08:00", "end": "",
         "days": DAYS, "query": "jazz playlist", "volume": "", "wake": True}]}

def read_data():
    """(data, 경고문). alarms.json 이 깨졌으면 원본을 .broken-시각 으로 보존하고 기본값 반환"""
    if not DATA.exists(): return default_data(), ""
    try:
        d = json.loads(DATA.read_text(encoding="utf-8"))
        if isinstance(d, dict) and isinstance(d.get("alarms"), list): return d, ""
        raise ValueError("형식 오류")
    except Exception as e:
        bk = DATA.with_name(f"alarms.json.broken-{time.strftime('%Y%m%d-%H%M%S')}")
        try: os.replace(DATA, bk)
        except OSError: pass
        return default_data(), f"alarms.json 을 읽지 못해({e}) {bk.name} 로 보존하고 기본값을 표시합니다."

def read_applied():
    try: return json.loads(APPLIED.read_text(encoding="utf-8"))
    except Exception: return None

# ---------- 검증 ----------
def clean_text(v, n):
    return re.sub(r"[\x00-\x1f\x7f]", "", str(v if v is not None else "")).strip()[:n]

def validate_alarm(a, i, seen, errs):
    if not isinstance(a, dict): errs.append(f"알람 {i}: 잘못된 형식"); return None
    name = clean_text(a.get("name"), 40) or f"알람 {i}"
    tag = f"[{name}] "
    aid = str(a.get("id", ""))
    if not re.fullmatch(ID_RE, aid) or aid in seen or aid == TEST_ID:
        aid = "a" + secrets.token_hex(4)
    seen.add(aid)
    start = str(a.get("start", "")).strip()
    if not re.fullmatch(TIME_RE, start): errs.append(tag + "시작 시간 형식이 올바르지 않습니다.")
    end = str(a.get("end", "") or "").strip()
    if end and not re.fullmatch(TIME_RE, end): errs.append(tag + "종료 시간 형식이 올바르지 않습니다.")
    if end and end == start: errs.append(tag + "시작과 종료 시간이 같습니다.")
    days = "".join(c for c in DAYS if c in str(a.get("days", "")))
    if not days: errs.append(tag + "요일을 하나 이상 선택하세요.")
    raw_q = str(a.get("query", "") or "")
    q = clean_text(raw_q, 1000)
    if not q or len(q) > 200 or q != raw_q.strip(): errs.append(tag + "검색어를 1~200자(줄바꿈·제어문자 없이)로 입력하세요.")
    vol = str(a.get("volume", "") or "").strip()
    if vol and not (re.fullmatch(r"\d{1,3}", vol, re.ASCII) and int(vol) <= 100):
        errs.append(tag + "볼륨은 0~100 이어야 합니다.")
    return {"id": aid, "name": name, "enabled": a.get("enabled") is True, "start": start, "end": end,
            "days": days, "query": q, "volume": vol, "wake": a.get("wake") is True}

def validate(d):
    if not isinstance(d, dict): return None, ["잘못된 형식"]
    errs, out, seen = [], [], set()
    lead = d.get("wake_lead_min", 5)
    if not (isinstance(lead, int) or (isinstance(lead, str) and re.fullmatch(r"\d{1,2}", lead, re.ASCII))) or not 0 <= int(lead) <= 60:
        errs.append("미리 깨우기는 0~60분이어야 합니다."); lead = 5
    alarms = d.get("alarms")
    if not isinstance(alarms, list) or not alarms: return None, ["알람이 하나 이상 있어야 합니다."]
    if len(alarms) > 20: return None, ["알람은 최대 20개까지입니다."]
    for i, a in enumerate(alarms, 1):
        r = validate_alarm(a, i, seen, errs)
        if r: out.append(r)
    if sum(1 for a in out if a["wake"] and a["enabled"]) > 1:
        errs.append("“Mac 깨우기”는 켜진 알람 중 하나에만 지정할 수 있습니다 (pmset 반복 예약 제한).")
    return {"wake_lead_min": int(lead), "alarms": out}, errs

# ---------- conf (jazz.sh 가 KEY=VALUE 로 파싱. 값에 줄바꿈 없음은 검증에서 보장) ----------
def conf_text(a):
    vals = {"NAME": a["name"], "ENABLED": "1" if a["enabled"] else "0", "START": a["start"], "END": a["end"],
            "DAYS": a["days"], "QUERY": a["query"], "VOLUME": a["volume"]}
    return "# jazz_settings.py 가 관리하는 파일입니다. (적용할 때 다시 만들어짐)\n" + "".join(f"{k}={v}\n" for k, v in vals.items())

def write_confs(data):
    keep = {f"{TEST_ID}.conf"}
    for a in data["alarms"]:
        p = CONF_DIR / f"{a['id']}.conf"; keep.add(p.name)
        atomic_write(p, conf_text(a))
    for p in CONF_DIR.glob("*.conf"):
        if p.name not in keep: p.unlink()

# ---------- 일정 계산 ----------
def shift_days(days, n):
    """요일 문자열을 n일(+1: 다음날, -1: 전날) 이동"""
    return "".join(c for c in DAYS if DAYS[(DAYS.index(c) - n) % 7] in days)

def to_min(t): h, m = map(int, t.split(":")); return h * 60 + m

def calendar(t, days):
    h, m = map(int, t.split(":"))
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

def runs_our_script(pl):
    """ProgramArguments/Program 중 하나가 정확히 이 jazz.sh 인지"""
    args = [str(x) for x in pl.get("ProgramArguments", [])] + ([str(pl["Program"])] if "Program" in pl else [])
    target = SCRIPT.resolve()
    for a in args:
        try:
            if Path(a).expanduser().resolve() == target: return True
        except Exception: pass
    return False

def scan_agents():
    out = []
    if AGENTS.is_dir():
        for p in sorted(AGENTS.glob("*.plist")):
            try:
                with open(p, "rb") as f: pl = plistlib.load(f)
            except Exception: continue
            if isinstance(pl, dict): out.append((p, pl))
    return out

def bootstrap(dom, p):
    for attempt in range(3):
        r = launchctl("bootstrap", dom, str(p))
        if r.returncode == 0: return
        time.sleep(1)
    raise RuntimeError(f"{p.name} 등록 실패: {r.stderr.strip()}")

def apply_launchd(data):
    """새 예약을 먼저 등록·확인한 뒤, 필요 없는 예약과 기존(com.user.jazz 등) 예약을 백업·삭제"""
    dom, msgs = f"gui/{os.getuid()}", []
    AGENTS.mkdir(parents=True, exist_ok=True)
    want = desired_agents(data)
    for label, (args, cal) in want.items():
        p = AGENTS / f"{label}.plist"
        new = plistlib.dumps({"Label": label, "ProgramArguments": args, "StartCalendarInterval": cal})
        if p.exists() and p.read_bytes() == new and launchctl("print", f"{dom}/{label}").returncode == 0:
            continue
        atomic_write(p, new)
        launchctl("bootout", f"{dom}/{label}")
        bootstrap(dom, p)
        msgs.append(f"예약 등록: {label}")
    # 여기까지 성공해야 옛 예약을 지움
    for p, pl in scan_agents():
        label = str(pl.get("Label", ""))
        if label.startswith(PREFIX):
            if label not in want:
                launchctl("bootout", f"{dom}/{label}"); p.unlink(); msgs.append(f"예약 삭제: {label}")
        elif runs_our_script(pl):
            backup = BASE / f"launchagent_backup_{p.name}"
            if not backup.exists(): backup.write_bytes(p.read_bytes())
            launchctl("bootout", f"{dom}/{label}") if label else launchctl("bootout", dom, str(p))
            p.unlink(); msgs.append(f"기존 예약 {p.name} → {backup.name} 로 백업 후 제거")
    msgs.append(f"launchd 예약 {len(want)}개 사용 중")
    return msgs

# ---------- pmset ----------
def pmset_sched():
    try: return subprocess.run(["pmset", "-g", "sched"], capture_output=True, text=True, timeout=5).stdout
    except Exception: return ""

def has_repeat_wake(sched):
    m = re.search(r"Repeating power events:(.*?)(?:\n\S|\Z)", sched, re.S)
    return bool(m and re.search(r"wake", m.group(1)))

def run_admin(cmd):
    """macOS 관리자 암호 창을 띄워 명령 실행 (암호는 사용자가 직접 입력). cmd 는 검증된 고정 형식만."""
    if not re.fullmatch(r"/usr/bin/pmset repeat (cancel|wakeorpoweron [MTWRFSU]{1,7} \d\d:\d\d:00)", cmd):
        raise RuntimeError("허용되지 않은 명령")
    r = subprocess.run(["osascript", "-e", f'do shell script "{cmd}" with administrator privileges'],
                       capture_output=True, text=True)
    if r.returncode != 0:
        raise RuntimeError("pmset 적용 취소/실패: " + (r.stderr.strip() or r.stdout.strip()))

def apply_pmset(data):
    spec = wake_spec(data)
    want = f"{spec[0]} {spec[1]}" if spec else "cancel"
    prev = PMSET_STATE.read_text().strip() if PMSET_STATE.exists() else ""
    actual_wake = has_repeat_wake(pmset_sched())
    if spec:
        if want == prev and actual_wake: return ["pmset 변경 없음 (암호 입력 생략)"]
        run_admin(f"/usr/bin/pmset repeat wakeorpoweron {spec[0]} {spec[1]}")
        msg = f"pmset 깨우기: {want}"
    else:
        if not actual_wake: atomic_write(PMSET_STATE, "cancel\n"); return ["pmset 깨우기 없음"]
        run_admin("/usr/bin/pmset repeat cancel")
        msg = "pmset 반복 깨우기 해제 (기존 반복 예약 포함)"
    atomic_write(PMSET_STATE, want + "\n")
    return [msg]

# ---------- 상태 ----------
def status():
    lines = [f"{pl.get('Label')}\n   {pl.get('StartCalendarInterval')}" for p, pl in scan_agents()
             if runs_our_script(pl) or str(pl.get("Label", "")).startswith(PREFIX)]
    log = ""
    if LOG.exists():
        with open(LOG, "rb") as f:
            f.seek(0, 2); f.seek(max(0, f.tell() - 16384))
            log = "\n".join(f.read().decode("utf-8", "replace").splitlines()[-30:])
    return {"pmset": pmset_sched().strip() or "(예약 없음)", "agent": "\n".join(lines) or "등록된 예약 없음", "log": log}

def config_payload():
    data, warn = read_data()
    applied = read_applied()
    return {**data, "warning": warn, "dirty": applied is None or applied != validate(data)[0]}

# ---------- HTTP ----------
class H(http.server.BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def send(self, code, body, ctype="application/json; charset=utf-8"):
        b = body.encode("utf-8") if isinstance(body, str) else body
        self.send_response(code); self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(b))); self.send_header("Cache-Control", "no-store")
        self.end_headers(); self.wfile.write(b)
    def js(self, obj, code=200): self.send(code, json.dumps(obj, ensure_ascii=False))
    def fail(self, code, msg): self.js({"ok": False, "errors": [msg]}, code)
    def host_ok(self): return self.headers.get("Host", "") in (f"{HOST}:{PORT}", f"localhost:{PORT}")

    def do_GET(self):
        if not self.host_ok(): return self.fail(403, "forbidden")
        if self.path in ("/", "/index.html"):
            return self.send(200, HTML.read_text(encoding="utf-8").replace("__TOKEN__", TOKEN), "text/html; charset=utf-8")
        if self.path == "/api/config": return self.js(config_payload())
        if self.path == "/api/status": return self.js(status())
        if self.path == "/api/ping": return self.js({"app": "jazz_settings"})
        self.fail(404, "not found")

    def do_POST(self):
        if not self.host_ok(): return self.fail(403, "forbidden")
        if self.headers.get("X-Token") != TOKEN:
            return self.fail(403, "설정 서버가 다시 시작됐습니다. 페이지를 새로고침하세요.")
        try:
            n = int(self.headers.get("Content-Length", "0"))
            if not 0 <= n <= MAX_BODY: raise ValueError
            data = json.loads(self.rfile.read(n) or b"{}")
            if not isinstance(data, dict): raise ValueError
        except Exception:
            return self.fail(400, "잘못된 요청")
        with LOCK:
            try: return self.route(data)
            except Exception as e: return self.fail(500, f"처리 중 오류: {e}")

    def route(self, data):
        if self.path in ("/api/save", "/api/apply"):
            clean, errs = validate(data)
            if errs: return self.js({"ok": False, "errors": errs}, 400)
            atomic_write(DATA, json.dumps(clean, ensure_ascii=False, indent=2) + "\n")
            msgs = ["설정 저장 (초안)"]
            if self.path == "/api/apply":
                try:
                    write_confs(clean); msgs.append("알람 설정 파일 생성")
                    msgs += apply_launchd(clean)
                    msgs += apply_pmset(clean)
                except Exception as e:
                    return self.js({"ok": False, "errors": msgs + [str(e)], "data": clean}, 500)
                atomic_write(APPLIED, json.dumps(clean, ensure_ascii=False, indent=2) + "\n")
                msgs[0] = "설정 저장"
            else:
                msgs.append("아직 예약에는 반영되지 않았습니다 — “저장하고 적용”을 누르세요.")
            return self.js({"ok": True, "messages": msgs, "data": {**clean, "dirty": self.path == "/api/save"}})
        if self.path == "/api/test":
            errs = []
            a = validate_alarm(data.get("alarm"), 1, set(), errs)
            if errs or not a: return self.js({"ok": False, "errors": errs or ["잘못된 요청"]}, 400)
            a.update(id=TEST_ID, enabled=True)
            atomic_write(CONF_DIR / f"{TEST_ID}.conf", conf_text(a))
            subprocess.Popen(["/bin/bash", str(SCRIPT), "start", TEST_ID, "--force"], start_new_session=True)
            return self.js({"ok": True, "messages": [f"재생 테스트 시작 — 화면의 현재 값(“{a['query']}”)으로 실행합니다. 결과는 잠시 후 로그에서 확인"]})
        if self.path == "/api/stop":
            subprocess.Popen(["/bin/bash", str(SCRIPT), "stop", TEST_ID], start_new_session=True)
            return self.js({"ok": True, "messages": ["종료 테스트 실행 — 재생 테스트로 연 탭을 닫습니다"]})
        self.fail(404, "not found")

if __name__ == "__main__":
    if sys.platform != "darwin": print("macOS 전용입니다."); sys.exit(1)
    url = f"http://{HOST}:{PORT}"
    try: srv = http.server.ThreadingHTTPServer((HOST, PORT), H)
    except OSError:
        try:
            ok = json.loads(urllib.request.urlopen(url + "/api/ping", timeout=2).read()).get("app") == "jazz_settings"
        except Exception: ok = False
        if ok: print(f"이미 실행 중입니다 → {url}"); webbrowser.open(url)
        else: print(f"포트 {PORT} 를 다른 프로그램이 쓰고 있습니다. 그 프로그램을 끄고 다시 실행하세요.")
        sys.exit(0 if ok else 1)
    print(f"재즈 알람 설정: {url}")
    print("이 창을 닫거나 Ctrl+C 를 누르면 설정 서버가 꺼집니다. (알람 자체는 서버 없이도 동작합니다)")
    threading.Timer(0.5, lambda: webbrowser.open(url)).start()
    try: srv.serve_forever()
    except KeyboardInterrupt: print("\n종료")
