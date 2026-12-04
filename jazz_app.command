#!/bin/bash
# 더블클릭하면 재즈 알람 설정 화면이 데스크톱 앱 창으로 열립니다 (pywebview, 레포 폴더의 .venv 필요)
cd "$(dirname "$0")" || exit 1
if [ ! -x .venv/bin/python ]; then
  echo "가상환경(.venv)이 없습니다. 레포 폴더에서 다음을 먼저 실행하세요:"
  echo "  python3 -m venv .venv && .venv/bin/pip install -r requirements-app.txt"
  echo "(브라우저로 여는 jazz_settings.command 는 설치 없이 동작합니다)"
  exit 1
fi
exec .venv/bin/python jazz_app.py
