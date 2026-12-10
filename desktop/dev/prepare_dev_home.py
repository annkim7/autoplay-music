#!/usr/bin/env python3
"""sandbox 대상 폴더 desktop/.dev-home/scripts 준비 (안전 규칙 S13, ADR-0002 1절).

실행 (저장소 어디서든):
  /usr/bin/python3 desktop/dev/prepare_dev_home.py            # 코드 파일 새로 복사, 예제 데이터는 없을 때만
  /usr/bin/python3 desktop/dev/prepare_dev_home.py --reset-data  # 예제 alarms.json으로 덮어씀

- worktree의 jazz.sh·jazz_settings.py·jazz_settings.html을 **복사**합니다. 심볼릭 링크는 쓰지 않습니다.
  jazz_settings.BASE = Path(__file__).resolve().parent라서, 링크면 worktree가 BASE가 되고
  worktree에 alarms.json·state/가 생깁니다.
- 대상에 이미 링크가 있으면 링크를 지우고 실제 파일로 바꿉니다(링크를 따라가 원본을 덮어쓰지 않게).
- 실제 홈이나 실제 ~/scripts를 대상으로 하면 거부합니다. 실제 ~/scripts는 경로 문자열로만 비교합니다.
- .dev-home은 gitignore 대상입니다(desktop/.gitignore).
- 표준 라이브러리만 씁니다(/usr/bin/python3 3.9).

만드는 것 (모두 dev_home 아래)
- scripts/ : 코드 파일 3개 복사본 + 예제 alarms.json(없을 때만, --reset-data면 덮어씀)
- Documents/Obsidian/rules/로그/ : sandbox 볼트 로그 폴더(빈 폴더, 2026-12-10 결정). jazz.sh:23-24는
  `$HOME/Documents/Obsidian/rules/로그/재즈 자동재생 로그.md`에 `>>`로 기록하는데, sandbox의 HOME은 dev_home
  (desktop/src/main/proc.ts envFor)이라 이 폴더가 없으면 "볼트 기록 실패"만 남습니다. 로그 파일은 만들지 않습니다
  (jazz.sh가 만듦). 이미 있으면 그대로 둡니다. 실제 홈 거부(check_target)를 통과한 뒤에만 만들고, 경로 중간에
  심볼릭 링크가 있으면 거부합니다(링크를 따라가 dev_home 밖, 특히 실제 볼트에 만들지 않게).
  한계: 검사(check_vault_path)와 생성(mkdir) 사이에 경로를 링크로 바꾸는 경쟁(TOCTOU)은 막지 않습니다. 위협 모델이
  "개발 중 실수"라서입니다(ADR-0001 7절, desktop/src/main/fsGuard.ts 머리 주석과 같은 기준). 이미 dev_home에 쓸 수
  있는 쪽이라면 이 스크립트를 거치지 않고도 같은 일을 할 수 있습니다.
"""
import json
import os
import pwd
import shutil
import sys
from pathlib import Path

CODE_FILES = ("jazz.sh", "jazz_settings.py", "jazz_settings.html")
DESKTOP = Path(__file__).resolve().parent.parent
REPO = DESKTOP.parent
DEFAULT_DEV_HOME = DESKTOP / ".dev-home"

# 예제 데이터: jazz_settings.validate()를 통과하는 값. sandbox에서 적용해도 fakebin 기록만 남습니다.
EXAMPLE_DATA = {
    "wake_lead_min": 5,
    "alarms": [
        {"id": "morning", "name": "아침 재즈", "enabled": True, "start": "08:00", "end": "09:00",
         "days": "MTWRFSU", "query": "morning jazz playlist", "volume": "30", "wake": True},
        {"id": "sleep", "name": "수면 재즈", "enabled": True, "start": "22:00", "end": "23:00",
         "days": "MTWRFSU", "query": "sleep jazz playlist", "volume": "15", "wake": False},
    ],
}


class UnsafeTarget(Exception):
    pass


# sandbox 볼트 로그 폴더: dev_home 기준 상대 경로 (jazz.sh:23-24의 $HOME/Documents/Obsidian/rules/로그)
VAULT_LOG_PARTS = ("Documents", "Obsidian", "rules", "로그")


def vault_log_dir(dev_home):
    return Path(dev_home).joinpath(*VAULT_LOG_PARTS)


def check_vault_path(dev_home):
    """dev_home부터 로그 폴더까지 이미 있는 구성요소 중 심볼릭 링크가 있으면 거부(S13). 없는 것은 괜찮음."""
    cur = Path(dev_home)
    for part in VAULT_LOG_PARTS:
        cur = cur / part
        if cur.is_symlink():
            raise UnsafeTarget("%s가 심볼릭 링크입니다 (S13)" % cur)
        if cur.exists() and not cur.is_dir():
            raise UnsafeTarget("%s가 폴더가 아닙니다" % cur)


def _real(p):
    return os.path.realpath(os.path.abspath(str(p)))


def check_target(dev_home, real_home):
    """대상이 실제 홈·실제 ~/scripts가 아니고, 링크가 아닌지."""
    dev_home = Path(dev_home)
    scripts = dev_home / "scripts"
    real_home_rp = _real(real_home)
    if _real(dev_home) == real_home_rp:
        raise UnsafeTarget("dev home이 실제 홈입니다")
    if _real(scripts) in (os.path.join(real_home_rp, "scripts"), os.path.join(os.path.abspath(str(real_home)), "scripts")):
        raise UnsafeTarget("대상이 실제 ~/scripts입니다")
    for p in (dev_home, scripts):
        if p.is_symlink():
            raise UnsafeTarget("%s가 심볼릭 링크입니다 (S13)" % p)


def prepare(repo=REPO, dev_home=DEFAULT_DEV_HOME, real_home=None, reset_data=False):
    """dev_home/scripts를 만들고 코드 파일을 복사합니다. 만든 scripts 경로를 돌려줍니다."""
    real_home = real_home if real_home is not None else pwd.getpwuid(os.getuid()).pw_dir
    repo, dev_home = Path(repo), Path(dev_home)
    check_target(dev_home, real_home)
    check_vault_path(dev_home)  # 쓰기 전에 모두 검사(거부되면 아무것도 만들지 않음)
    scripts = dev_home / "scripts"
    scripts.mkdir(parents=True, exist_ok=True)
    for name in CODE_FILES:
        src, dst = repo / name, scripts / name
        if not src.is_file():
            raise FileNotFoundError(str(src))
        if dst.is_symlink():
            dst.unlink()                      # 링크를 따라가 원본을 덮어쓰지 않도록 먼저 지움
        tmp = dst.with_name(dst.name + ".tmp")
        shutil.copyfile(str(src), str(tmp))
        shutil.copymode(str(src), str(tmp))
        os.replace(str(tmp), str(dst))
    data = scripts / "alarms.json"
    if data.is_symlink():
        data.unlink()
    if reset_data or not data.exists():
        data.write_text(json.dumps(EXAMPLE_DATA, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    # 확인: 대상 폴더에 링크가 하나도 없음 (S13)
    links = [p.name for p in scripts.iterdir() if p.is_symlink()]
    if links:
        raise UnsafeTarget("대상에 심볼릭 링크가 남아 있습니다: %s" % ", ".join(links))
    # sandbox 볼트 로그 폴더(빈 폴더, 멱등). 로그 파일은 jazz.sh가 >>로 만듦
    vault_log_dir(dev_home).mkdir(parents=True, exist_ok=True)
    return scripts


def main(argv=None):
    argv = sys.argv[1:] if argv is None else argv
    unknown = [a for a in argv if a != "--reset-data"]
    if unknown:
        sys.stderr.write("usage: prepare_dev_home.py [--reset-data]\n")
        return 2
    try:
        scripts = prepare(reset_data="--reset-data" in argv)
    except (UnsafeTarget, FileNotFoundError) as e:
        sys.stderr.write("prepare_dev_home: 거부: %s\n" % e)
        return 1
    print("sandbox 대상 폴더 준비 완료: %s" % scripts)
    print("복사한 파일: %s" % ", ".join(CODE_FILES))
    print("sandbox 볼트 로그 폴더: %s" % vault_log_dir(scripts.parent))
    return 0


if __name__ == "__main__":
    sys.exit(main())
