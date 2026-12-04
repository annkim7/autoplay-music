#!/bin/bash
# 태그 + GitHub 릴리스를 한 번에 만듭니다 (v0.1 ~ v4.0). 이미 있는 것은 건너뜁니다.
# 사용:  bash release-notes/create-releases.sh
# 필요:  gh (brew install gh) 로그인 상태 — gh auth login
set -euo pipefail
REPO="annkim7/autoplay-music"
DIR="$(cd "$(dirname "$0")" && pwd)"

command -v gh >/dev/null || { echo "gh 가 없습니다: brew install gh 후 gh auth login"; exit 1; }
gh auth status >/dev/null 2>&1 || { echo "gh 로그인이 필요합니다: gh auth login"; exit 1; }

# 태그  대상 커밋                                  제목
RELEASES=(
"v0.1|2f7b4fe06fae65ac80630ced8c458e6c0b2a9992|v0.1 파일럿 — 매일 08:00 재즈 자동재생"
"v1.0|0b42a59d75ecc996a95736670b2c5645b30b92e7|v1.0 HTML 설정 화면 + pmset 미리 깨우기"
"v2.0|2d8fa35392f9e1d2bc6a6bee797d2afbe46960c3|v2.0 알람 여러 개 + 시작·종료 시간"
"v2.1|21d16e1111be8ce130170555bbfb841a249f2ac9|v2.1 종료 시 탭을 찾지 못하는 문제 수정"
"v3.0|297f3f346ebedbd703e44ecf4cfd50e10bc6ec2b|v3.0 외부 검수 반영"
"v3.1|b93d08544414ad3716316d0b84bf37d28b0bed71|v3.1 2·3차 검수 반영 — 적용 롤백"
"v3.2|64f6d9d4dff8e05fe9ae267c59b3662ef7d87405|v3.2 실기기 검증에서 나온 수정"
"v4.0|c79691b0879ba3cbcf1db463cd91252931046d53|v4.0 pywebview 데스크톱 앱 창 + 복사본 적용 경고"
)

for r in "${RELEASES[@]}"; do
  IFS='|' read -r tag sha title <<< "$r"
  if gh release view "$tag" -R "$REPO" >/dev/null 2>&1; then
    echo "· $tag 이미 있음 — 건너뜀"; continue
  fi
  latest="--latest=false"; [ "$tag" = "v4.0" ] && latest="--latest"
  gh release create "$tag" -R "$REPO" --target "$sha" --title "$title" \
     --notes-file "$DIR/$tag.md" $latest
  echo "✓ $tag"
done
echo; echo "완료: https://github.com/$REPO/releases"
