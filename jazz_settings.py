#!/usr/bin/env python3
"""재즈 알람 설정 프로그램 (로컬 전용 웹 서버) — v3

실행:  python3 ~/scripts/jazz_settings.py   (또는 jazz_settings.command 더블클릭)

  "설정만 저장"   → alarms.json (초안)만 저장. 실제 예약·conf는 바뀌지 않음
  "저장하고 적용" → alarms.json + alarms/<id>.conf + LaunchAgent + pmset, 그리고 state/applied.json
                    실제 예약이 다른 폴더의 jazz.sh 를 쓰고 있으면(복사본에서 실행) 화면에서 확인을 받은 뒤에만 적용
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
LAUNCHD_BROKEN = STATE_DIR / "launchd_broken.json"   # 롤백 재등록까지 실패해 지금 예약되지 않은 라벨 (#19)
LEGACY_CONF = BASE / "jazz.conf.v1"
SCRIPT = BASE / "jazz.sh"
LOG = BASE / "jazz.log"
HTML = BASE / "jazz_settings.html"
AGENTS = Path.home() / "Library" / "LaunchAgents"
LIVE_DEFAULT = Path.home() / "scripts"   # 설치 위치 (README). 예약이 하나도 없을 때의 "실제 위치"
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

# ---------- 실제 설치 위치 확인 (복사본에서 적용해 실제 예약을 덮어쓰는 일 방지, #24 후속) ----------
def live_dirs():
    """지금 LaunchAgent 가 실행하는 jazz.sh 의 폴더들 (정렬). 그런 예약이 없으면 설치 위치 ~/scripts
    com.<user>.jazz.* 뿐 아니라 예전 라벨(com.user.jazz 등)도 이름이 jazz.sh 인 파일을 실행하면 포함한다.
    (관계없는 jazz.sh 가 잡히면 확인을 한 번 더 묻는 쪽으로만 틀림)"""
    dirs = set()
    for p, pl in scan_agents():
        args = pl.get("ProgramArguments")
        args = [str(x) for x in args] if isinstance(args, list) else []
        if "Program" in pl: args.append(str(pl["Program"]))
        for a in args:
            if Path(a).name == "jazz.sh":
                try: dirs.add(str(Path(a).expanduser().resolve().parent))
                except Exception: pass
    return sorted(dirs) or [str(LIVE_DEFAULT.expanduser().resolve())]

def location():
    """이 서버의 폴더(base)와 실제 예약이 쓰는 폴더(live). live 가 정확히 [base] 일 때만 실제 위치"""
    base, live = str(BASE.resolve()), live_dirs()
    return {"base": base, "live": live, "is_live": live == [base]}

def copy_apply_message(loc):
    return ("이 설정 화면은 실제 설치 위치가 아닌 폴더에서 실행 중입니다.\n"
            f"  이 폴더: {loc['base']}\n"
            f"  지금 알람 예약이 실행하는 폴더: {', '.join(loc['live'])}\n"
            "“저장하고 적용”하면 실제 알람 예약(launchd)과 Mac 깨우기(pmset)가 이 폴더의 설정과 jazz.sh 로 바뀌고, "
            "이 폴더의 설정에 없는 알람 예약은 삭제됩니다. "
            "단, 다른 폴더의 jazz.sh 를 실행하는 예전 이름의 예약(com.user.jazz 등)은 지우지 않으므로 함께 울릴 수 있습니다.")

def location_notice():
    """터미널 안내문 (실제 위치면 빈 문자열)"""
    loc = location()
    return "" if loc["is_live"] else "⚠ " + copy_apply_message(loc) + "\n  적용할 때 화면에서 한 번 더 확인을 묻습니다."

def apply_confirmed(data, loc):
    """화면이 보여 준 base·live 와 지금 값이 같을 때만 복사본 적용을 허용"""
    c = data.get("confirm_copy")
    return isinstance(c, dict) and c.get("base") == loc["base"] and c.get("live") == loc["live"]

def bootstrap(dom, p):
    for attempt in range(3):
        r = launchctl("bootstrap", dom, str(p))
        if r.returncode == 0: return
        time.sleep(1)
    raise RuntimeError(f"{p.name} 등록 실패: {r.stderr.strip()}")

class RollbackFailed(Exception):
    def __init__(self, cause, labels):
        super().__init__(str(cause)); self.cause, self.labels = cause, labels

def get_broken():
    try: return json.loads(LAUNCHD_BROKEN.read_text(encoding="utf-8"))
    except Exception: return []

def set_broken(labels):
    if labels or LAUNCHD_BROKEN.exists(): atomic_write(LAUNCHD_BROKEN, json.dumps(labels) + "\n")

def apply_launchd(data):
    """새 예약을 먼저 등록·확인한 뒤, 필요 없는 예약과 기존(com.user.jazz 등) 예약을 백업·삭제"""
    dom, msgs = f"gui/{os.getuid()}", []
    AGENTS.mkdir(parents=True, exist_ok=True)
    want = desired_agents(data)
    changed = []   # (label, 경로, 이전 내용 또는 None, 이전에 로드돼 있었는지) — 실패 시 되돌리기용
    try:
        for label, (args, cal) in want.items():
            p = AGENTS / f"{label}.plist"
            new = plistlib.dumps({"Label": label, "ProgramArguments": args, "StartCalendarInterval": cal})
            loaded = launchctl("print", f"{dom}/{label}").returncode == 0
            old = p.read_bytes() if p.exists() else None
            if old == new and loaded: continue
            changed.append((label, p, old, loaded))
            atomic_write(p, new)
            launchctl("bootout", f"{dom}/{label}")
            bootstrap(dom, p)
            msgs.append(f"예약 등록: {label}")
    except Exception as e:
        failed = []
        for label, p, old, loaded in reversed(changed):     # 이번에 바꾼 예약만 원래대로
            try:
                launchctl("bootout", f"{dom}/{label}")
                if old is None:
                    p.unlink(missing_ok=True)
                else:
                    atomic_write(p, old)
                    if loaded: bootstrap(dom, p)              # 롤백도 재시도 + 결과 확인 (#19)
            except Exception:
                failed.append(label)
        if failed:
            set_broken(sorted(set(get_broken()) | set(failed)))
            raise RollbackFailed(e, failed) from e
        raise
    set_broken([])                                           # 모든 새 예약이 등록됨 → 이전 복구 실패 기록 해제
    # 여기까지 성공해야 옛 예약을 지움
    # (새 예약은 이미 동작 중이므로 정리 실패는 되돌리지 않고 경고만. 같은 알람이 겹쳐 실행돼도 jazz.sh 잠금이 막음)
    for p, pl in scan_agents():
        label = str(pl.get("Label", ""))
        try:
            if label.startswith(PREFIX):
                if label not in want:
                    launchctl("bootout", f"{dom}/{label}"); p.unlink(); msgs.append(f"예약 삭제: {label}")
            elif runs_our_script(pl):
                backup = BASE / f"launchagent_backup_{p.name}"
                if not backup.exists(): backup.write_bytes(p.read_bytes())
                launchctl("bootout", f"{dom}/{label}") if label else launchctl("bootout", dom, str(p))
                p.unlink(); msgs.append(f"기존 예약 {p.name} → {backup.name} 로 백업 후 제거")
        except Exception as e:
            msgs.append(f"⚠ {p.name} 정리 실패 (직접 확인 필요): {e}")
    msgs.append(f"launchd 예약 {len(want)}개 사용 중")
    return msgs

# ---------- pmset ----------
def pmset_sched():
    try: return subprocess.run(["pmset", "-g", "sched"], capture_output=True, text=True, timeout=5).stdout
    except Exception: return ""

DAY_NAMES = {"monday": "M", "tuesday": "T", "wednesday": "W", "thursday": "R",
             "friday": "F", "saturday": "S", "sunday": "U"}

def parse_repeat_wake(sched):
    """pmset -g sched 의 반복 깨우기 → (요일, "HH:MM:00") / None(없음) / "unknown"(해석 불가 → 다시 적용)
    실제 Mac 출력 (2026-11-25 확인): "wakepoweron at 7:55AM every day",
      요일 지정(MWF)은 요일 없이 "wakepoweron at 7:55AM Some days" → 요일 "?" 로 반환.
    "weekdays only"/"weekends only"/요일 이름은 확인 못 한 형식이라 해석만 해 둠"""
    m = re.search(r"Repeating power events:\n(.*?)(?:\n\S|\Z)", sched, re.S)
    if not m: return None
    for raw in m.group(1).splitlines():
        line = raw.strip().lower()
        w = re.match(r"(wakepoweron|wake)\s+at\s+(\d{1,2}):(\d\d)\s*(am|pm)\s*(.*)$", line)
        if not w:
            if "wake" in line: return "unknown"
            continue
        hour = int(w.group(2)) % 12 + (12 if w.group(4) == "pm" else 0)
        rest = w.group(5).strip()
        if rest.startswith("every day") or rest == "daily": days = DAYS
        elif rest.startswith("weekdays"): days = "MTWRF"
        elif rest.startswith("weekends"): days = "SU"
        elif rest.startswith("some days"): days = "?"          # 어떤 요일인지 출력에 없음
        else:
            words = re.findall(r"[a-z]+", rest)
            found = {v for k, v in DAY_NAMES.items() if k in words or k[:3] in words}
            if not found or len(found) != len(words): return "unknown"
            days = "".join(c for c in DAYS if c in found)
        return days, f"{hour:02d}:{w.group(3)}:00"
    return None

def run_admin(cmd):
    """macOS 관리자 암호 창을 띄워 명령 실행 (암호는 사용자가 직접 입력). cmd 는 검증된 고정 형식만."""
    if not re.fullmatch(r"/usr/bin/pmset repeat (cancel|wakeorpoweron [MTWRFSU]{1,7} \d\d:\d\d:00)", cmd):
        raise RuntimeError("허용되지 않은 명령")
    r = subprocess.run(["osascript", "-e", f'do shell script "{cmd}" with administrator privileges'],
                       capture_output=True, text=True)
    if r.returncode != 0:
        raise RuntimeError("pmset 적용 취소/실패: " + (r.stderr.strip() or r.stdout.strip()))

def pmset_want(data):
    spec = wake_spec(data)
    return spec, (f"{spec[0]} {spec[1]}" if spec else "cancel")

def apply_pmset(data):
    """실제 pmset -g sched 값과 비교해 다를 때만 적용 (사용자가 직접 바꾼 경우도 되돌림)"""
    spec, want = pmset_want(data)
    actual = parse_repeat_wake(pmset_sched())
    prev = PMSET_STATE.read_text().strip() if PMSET_STATE.exists() else ""
    if spec:
        # "Some days" 는 요일을 알려 주지 않음 → 시각이 같고, 앱이 마지막으로 적용한 값이 지금 원하는 값이면 같다고 봄
        # (매일을 원하는데 "Some days" 면 누군가 바꾼 것이므로 재적용. 터미널에서 요일만 바꾼 경우는 알아챌 수 없음)
        some_days_same = (isinstance(actual, tuple) and actual[0] == "?" and actual[1] == spec[1]
                          and spec[0] != DAYS and prev == want)
        if actual == spec or some_days_same:
            atomic_write(PMSET_STATE, want + "\n"); return ["pmset 변경 없음 (암호 입력 생략)"]
        run_admin(f"/usr/bin/pmset repeat wakeorpoweron {spec[0]} {spec[1]}")
        msg = f"pmset 깨우기: {want}"
    else:
        if actual is None: atomic_write(PMSET_STATE, "cancel\n"); return ["pmset 깨우기 없음"]
        run_admin("/usr/bin/pmset repeat cancel")
        msg = "pmset 반복 깨우기 해제 (기존 반복 예약 포함)"
    atomic_write(PMSET_STATE, want + "\n")
    return [msg]

# ---------- 적용 (부분 적용 방지, #17) ----------
class ApplyError(Exception):
    def __init__(self, msgs): super().__init__("; ".join(msgs)); self.msgs = msgs

def snapshot_confs():
    return {p.name: p.read_bytes() for p in CONF_DIR.glob("*.conf") if p.name != f"{TEST_ID}.conf"} if CONF_DIR.exists() else {}

def restore_confs(snap):
    for p in (CONF_DIR.glob("*.conf") if CONF_DIR.exists() else []):
        if p.name != f"{TEST_ID}.conf" and p.name not in snap: p.unlink()
    for name, b in snap.items(): atomic_write(CONF_DIR / name, b)

def apply_all(data):
    """1) conf + launchd 를 한 묶음으로: 실패하면 둘 다 이전 상태로 되돌리고 ApplyError
       2) 성공하면 applied.json 기록
       3) pmset 은 따로: 실패(암호 취소 등)해도 예약은 적용된 상태로 두고 경고만 반환
       반환: (메시지 목록, pmset 경고 또는 None)"""
    msgs, snap = [], snapshot_confs()
    try:
        write_confs(data); msgs.append("알람 설정 파일 생성")
        msgs += apply_launchd(data)
    except RollbackFailed as e:
        restore_confs(snap)
        ids = ", ".join(l[len(PREFIX):] for l in e.labels)
        raise ApplyError(msgs + [str(e.cause), f"예약 복구 실패: {ids} — 이 예약은 지금 등록되어 있지 않습니다. "
                                 "알람 설정 파일은 되돌렸습니다. “저장하고 적용”을 다시 누르거나 launchctl 로 확인하세요."])
    except Exception as e:
        restore_confs(snap)
        raise ApplyError(msgs + [str(e), "예약과 알람 설정 파일을 적용 전 상태로 되돌렸습니다."])
    atomic_write(APPLIED, json.dumps(data, ensure_ascii=False, indent=2) + "\n")
    try:
        msgs += apply_pmset(data)
    except Exception as e:
        return msgs, f"예약은 적용됐지만 Mac 깨우기(pmset)는 적용되지 않았습니다 — {e}"
    return msgs, None

def pmset_pending(applied):
    """적용된 설정이 원하는 깨우기 값과 마지막으로 pmset 에 적용한 값이 다른지"""
    if not applied: return False
    try: _, want = pmset_want(applied)
    except Exception: return False
    prev = PMSET_STATE.read_text().strip() if PMSET_STATE.exists() else ""
    return want != prev and not (want == "cancel" and prev == "")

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
    return {**data, "warning": warn, "dirty": applied is None or applied != validate(data)[0],
            "pmset_pending": pmset_pending(applied), "launchd_broken": get_broken(), "location": location()}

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
        if self.path == "/api/ping": return self.js({"app": "jazz_settings", "base": str(BASE.resolve())})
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
            if self.path == "/api/apply":                       # 저장·conf·launchd·pmset 어느 것도 건드리기 전에 확인
                loc = location()
                if not loc["is_live"] and not apply_confirmed(data, loc):
                    return self.js({"ok": False, "needs_confirm": True, "location": loc,
                                    "errors": [copy_apply_message(loc)]}, 409)
            atomic_write(DATA, json.dumps(clean, ensure_ascii=False, indent=2) + "\n")
            msgs = ["설정 저장 (초안)"]
            if self.path == "/api/apply":
                try:
                    more, pm_warn = apply_all(clean)
                except ApplyError as e:
                    return self.js({"ok": False, "errors": msgs + e.msgs,
                                    "data": {**clean, "dirty": True, "pmset_pending": pmset_pending(read_applied()),
                                             "launchd_broken": get_broken(), "location": location()}}, 500)
                msgs[0] = "설정 저장"; msgs += more
                if pm_warn:
                    return self.js({"ok": False, "partial": True, "errors": msgs + [pm_warn],
                                    "data": {**clean, "dirty": False, "pmset_pending": True, "launchd_broken": get_broken(),
                                             "location": location()}})
            else:
                msgs.append("아직 예약에는 반영되지 않았습니다 — “저장하고 적용”을 누르세요.")
            return self.js({"ok": True, "messages": msgs, "data": {**clean, "dirty": self.path == "/api/save",
                                                                   "pmset_pending": pmset_pending(read_applied()),
                                                                   "launchd_broken": get_broken(), "location": location()}})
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

# ---------- 서버 시작 (브라우저 실행과 데스크톱 앱 jazz_app.py 가 함께 씀) ----------
class PortBusy(Exception): pass

def server_url(): return f"http://{HOST}:{PORT}"

def is_running(url):
    """url 에 이 설정 서버가 떠 있는지 (/api/ping)"""
    try: return json.loads(urllib.request.urlopen(url + "/api/ping", timeout=2).read()).get("app") == "jazz_settings"
    except Exception: return False

def open_server():
    """새 서버를 만들어 반환. 이미 이 설정 서버가 떠 있으면 None. 다른 프로그램이 포트를 쓰면 PortBusy"""
    try: return http.server.ThreadingHTTPServer((HOST, PORT), H)
    except OSError:
        if is_running(server_url()): return None
        raise PortBusy(f"포트 {PORT} 를 다른 프로그램이 쓰고 있습니다. 그 프로그램을 끄고 다시 실행하세요.")

if __name__ == "__main__":
    if sys.platform != "darwin": print("macOS 전용입니다."); sys.exit(1)
    url = server_url()
    try: srv = open_server()
    except PortBusy as e: print(e); sys.exit(1)
    if srv is None: print(f"이미 실행 중입니다 → {url}"); webbrowser.open(url); sys.exit(0)
    print(f"재즈 알람 설정: {url}")
    print("이 창을 닫거나 Ctrl+C 를 누르면 설정 서버가 꺼집니다. (알람 자체는 서버 없이도 동작합니다)")
    if (notice := location_notice()): print(notice)
    threading.Timer(0.5, lambda: webbrowser.open(url)).start()
    try: srv.serve_forever()
    except KeyboardInterrupt: print("\n종료")
