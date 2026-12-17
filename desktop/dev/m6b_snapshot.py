#!/usr/bin/python3
"""M6b 실기기 확인용 전후 스냅숏 (#60). **남경 님이 직접** 터미널에 붙여 넣어 실행합니다.

AI·테스트 러너·CI는 이 스크립트를 실제 홈에서 실행하지 않습니다(안전 규칙 S1 ②·S4).
테스트(desktop/dev/tests/test_m6b_snapshot.py)는 임시 HOME과 가짜 pmset으로만 돕니다.

읽기만 합니다. 쓰는 곳은 사람이 고른 출력 파일 하나뿐입니다(이미 있으면 거부, 권한 0600).

기록하는 것 (파일 **내용은 출력·저장하지 않고** sha256만):
  - ~/scripts 아래 모든 파일: 종류·sha256·수정 시각(mtime)·크기. 링크는 따라가지 않고 "링크"로만 기록
  - ~/Library/LaunchAgents/*jazz*.plist: 종류·sha256·mtime·크기
  - `pmset -g sched` 출력의 sha256과 종료 코드(출력 자체는 저장하지 않음)
  - ~/scripts 바로 아래 `alarms.json.broken-*` 이름 목록(깨진 alarms.json을 옮긴 흔적)
경로는 `~/…` 모양으로 적어 결과 파일에 계정 이름이 들어가지 않게 합니다.

사용법:
  /usr/bin/python3 desktop/dev/m6b_snapshot.py snap <결과 파일>
  /usr/bin/python3 desktop/dev/m6b_snapshot.py compare <전 결과> <후 결과>

결과 파일은 ~/scripts·~/Library·이 저장소 안에 둘 수 없습니다(거부, 종료 2). 예: ~/Desktop/m6b-snap-1-before.json
compare 종료 코드: 0 = 차이 없음, 1 = 차이 있음, 2 = 오류.
"""
import argparse
import fnmatch
import hashlib
import json
import os
import stat
import subprocess
import sys
import time

FORMAT = "m6b-snapshot/1"
PMSET_DEFAULT = "/usr/bin/pmset"
REPO_ROOT = os.path.realpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".."))


def _sha256_file(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def _entry(path):
    """링크를 따라가지 않고 한 항목을 기록합니다. 일반 파일만 해시합니다."""
    st = os.lstat(path)
    rec = {"mtime": int(st.st_mtime), "size": st.st_size}
    if stat.S_ISLNK(st.st_mode):
        rec["kind"] = "link"
    elif stat.S_ISREG(st.st_mode):
        rec["kind"] = "file"
        try:
            rec["sha256"] = _sha256_file(path)
        except OSError as e:
            rec["sha256"] = "읽기 실패: %s" % e.__class__.__name__
    elif stat.S_ISDIR(st.st_mode):
        # 폴더는 종류만(안의 파일이 생기고 지워질 때마다 시각이 바뀌어 비교를 흐리므로). 안의 파일은 따로 기록됨
        rec = {"kind": "dir"}
    else:
        rec["kind"] = "other"
    return rec


def _walk_scripts(home):
    """~/scripts 아래 항목. ~/scripts가 링크면 그 사실을 기록하고 링크 대상 폴더를 훑습니다(안쪽 링크는 따라가지 않음)."""
    out = {}
    top = os.path.join(home, "scripts")
    if not os.path.lexists(top):
        return out
    out["~/scripts"] = _entry(top)
    root = os.path.realpath(top)
    if not os.path.isdir(root):
        return out
    for dirpath, dirnames, filenames in os.walk(root, followlinks=False):
        dirnames.sort()
        rel_dir = os.path.relpath(dirpath, root)
        for name in sorted(filenames) + [d for d in dirnames if os.path.islink(os.path.join(dirpath, d))]:
            rel = name if rel_dir == "." else os.path.join(rel_dir, name)
            out["~/scripts/" + rel] = _entry(os.path.join(dirpath, name))
    return out


def _launch_agents(home):
    out = {}
    d = os.path.join(home, "Library", "LaunchAgents")
    if not os.path.isdir(d):
        return out
    for name in sorted(os.listdir(d)):
        if fnmatch.fnmatch(name, "*jazz*.plist"):
            out["~/Library/LaunchAgents/" + name] = _entry(os.path.join(d, name))
    return out


def _broken(home):
    d = os.path.join(home, "scripts")
    if not os.path.isdir(d):
        return []
    return sorted(n for n in os.listdir(d) if n.startswith("alarms.json.broken-"))


def _pmset(pmset):
    """`pmset -g sched` 출력의 sha256만. 출력 자체는 돌려주지 않습니다."""
    try:
        p = subprocess.run([pmset, "-g", "sched"], stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=30)
    except (OSError, subprocess.SubprocessError) as e:
        return {"error": e.__class__.__name__}
    return {"exit": p.returncode, "sha256": hashlib.sha256(p.stdout).hexdigest()}


def take_snapshot(home, pmset=PMSET_DEFAULT):
    return {
        "format": FORMAT,
        "taken_at": time.strftime("%Y-%m-%d %H:%M:%S"),
        "scripts": _walk_scripts(home),
        "launchagents": _launch_agents(home),
        "pmset_sched": _pmset(pmset),
        "broken": _broken(home),
    }


def _inside(path, root):
    """대소문자를 무시하고(macOS 기본 볼륨) path가 root 자신이거나 그 안인지."""
    p = os.path.normcase(path).lower()
    r = os.path.normcase(root).lower().rstrip("/")
    return p == r or p.startswith(r + "/")


def check_output_path(out, home, repo_root=REPO_ROOT):
    """결과 파일 위치 검사. 문제가 있으면 이유 문장, 괜찮으면 None."""
    absout = os.path.abspath(os.path.expanduser(out))
    parent = os.path.dirname(absout)
    if not os.path.isdir(parent):
        return "결과 파일의 폴더가 없습니다: %s" % parent
    if os.path.lexists(absout):
        return "결과 파일이 이미 있습니다(덮어쓰지 않음): %s" % absout
    real = os.path.join(os.path.realpath(parent), os.path.basename(absout))
    forbidden = [
        ("~/scripts", os.path.join(home, "scripts")),
        ("~/Library", os.path.join(home, "Library")),
        ("이 저장소", repo_root),
    ]
    for label, root in forbidden:
        if _inside(absout, root) or _inside(real, os.path.realpath(root)):
            return "결과 파일을 %s 안에 둘 수 없습니다. 예: ~/Desktop/m6b-snap-1-before.json" % label
    return None


def write_snapshot(out, snap):
    absout = os.path.abspath(os.path.expanduser(out))
    fd = os.open(absout, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as f:
        json.dump(snap, f, ensure_ascii=False, indent=1, sort_keys=True)
        f.write("\n")
    os.chmod(absout, 0o600)
    return absout


def _group(path):
    if path.startswith("~/Library/LaunchAgents/"):
        return "LaunchAgents plist"
    if path == "~/scripts/alarms.json":
        return "alarms.json"
    if path == "~/scripts/alarms/test.conf":
        return "alarms/test.conf"  # 재생 테스트가 만듦(jazz_settings.py /api/test). 정지로 지워지지 않음
    if path.startswith("~/scripts/alarms/"):
        return "alarms/*.conf"  # 적용 때 알람마다 다시 씀(jazz_settings.py write_confs)
    if path.startswith("~/scripts/state/") or path == "~/scripts/state":
        return "state/"
    if path == "~/scripts/jazz.log":
        return "jazz.log"
    return "그 밖의 ~/scripts"


def compare(before, after):
    """두 스냅숏의 차이 줄 목록(내용 없음, 경로·종류·해시 같음 여부·크기·mtime만)."""
    lines = []
    for section in ("launchagents", "scripts"):
        b, a = before.get(section, {}), after.get(section, {})
        for path in sorted(set(b) | set(a)):
            g = _group(path)
            if path not in a:
                lines.append("[%s] 사라짐: %s" % (g, path))
            elif path not in b:
                lines.append("[%s] 새로 생김: %s (%s)" % (g, path, a[path].get("kind")))
            elif b[path] != a[path]:
                x, y = b[path], a[path]
                parts = []
                if x.get("kind") != y.get("kind"):
                    parts.append("종류 %s→%s" % (x.get("kind"), y.get("kind")))
                if x.get("sha256") != y.get("sha256"):
                    parts.append("내용 해시 바뀜")
                if x.get("size") != y.get("size"):
                    parts.append("크기 %s→%s" % (x.get("size"), y.get("size")))
                if x.get("mtime") != y.get("mtime"):
                    parts.append("수정 시각 바뀜")
                only_mtime = parts == ["수정 시각 바뀜"]
                lines.append("[%s] %s: %s%s" % (g, "시각만 바뀜" if only_mtime else "바뀜", path, "" if only_mtime else " (" + ", ".join(parts) + ")"))
    pb, pa = before.get("pmset_sched", {}), after.get("pmset_sched", {})
    if pb != pa:
        lines.append("[pmset -g sched] 출력이 달라짐(해시 또는 종료 코드)")
    new_broken = sorted(set(after.get("broken", [])) - set(before.get("broken", [])))
    for n in new_broken:
        lines.append("[broken] 새로 생김: ~/scripts/%s  ← alarms.json이 깨져 옮겨졌다는 뜻. 멈추고 알려 주세요" % n)
    return lines


def _load(path):
    with open(os.path.expanduser(path), encoding="utf-8") as f:
        d = json.load(f)
    if not isinstance(d, dict) or d.get("format") != FORMAT:
        raise ValueError("m6b 스냅숏 파일이 아닙니다: %s" % path)
    return d


def main(argv=None, home=None, pmset=None):
    ap = argparse.ArgumentParser(description="M6b 전후 스냅숏(읽기 전용, 해시·시각·크기만)")
    sub = ap.add_subparsers(dest="cmd")
    s = sub.add_parser("snap", help="스냅숏을 결과 파일에 저장")
    s.add_argument("out")
    # 테스트 전용: 가짜 pmset 경로(테스트는 실제 pmset을 읽기 목적으로도 실행하지 않음, S4). 실제 사용에서는 쓰지 않습니다.
    s.add_argument("--pmset", default=None, help=argparse.SUPPRESS)
    c = sub.add_parser("compare", help="두 결과 파일 비교")
    c.add_argument("before")
    c.add_argument("after")
    args = ap.parse_args(argv)
    home = home or os.path.expanduser("~")
    if args.cmd == "snap":
        why = check_output_path(args.out, home)
        if why:
            print(why, file=sys.stderr)
            return 2
        snap = take_snapshot(home, args.pmset or pmset or PMSET_DEFAULT)
        path = write_snapshot(args.out, snap)
        print("저장했습니다: %s (~/scripts 항목 %d개, plist %d개, pmset %s)" % (
            path, len(snap["scripts"]), len(snap["launchagents"]),
            "확인" if "sha256" in snap["pmset_sched"] else "실패"))
        return 0
    if args.cmd == "compare":
        try:
            b, a = _load(args.before), _load(args.after)
        except (OSError, ValueError) as e:
            print("읽지 못했습니다: %s" % e, file=sys.stderr)
            return 2
        lines = compare(b, a)
        print("비교: %s (%s) → %s (%s)" % (args.before, b.get("taken_at"), args.after, a.get("taken_at")))
        if not lines:
            print("차이 없음")
            return 0
        for line in lines:
            print("  " + line)
        print("차이 %d건" % len(lines))
        return 1
    ap.print_help()
    return 2


if __name__ == "__main__":
    sys.exit(main())
