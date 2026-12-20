#!/bin/bash
# 태그 + GitHub 릴리스를 한 번에 만듭니다 (v0.1 ~ v5.1). 이미 있는 것은 건너뜁니다.
# 사용:  bash release-notes/create-releases.sh [v5.1-대상-커밋-40자]
#   - v5.1 릴리스가 아직 없으면 첫 인자(40자 커밋 해시)가 필요합니다.
#   - v5.1에는 desktop/dist/Autoplay-Jazz-*-arm64.dmg 하나를 올립니다(v5.0은 이미 dmg와 함께 있음, 2026-12-18).
#     **그 커밋을 체크아웃한 상태에서** `npm --prefix desktop run package:dmg`로 만든 dmg를 쓰세요.
#   - v5.1 릴리스가 이미 있는데 dmg가 없으면 dmg만 올립니다. 이미 있으면 덮어쓰지 않습니다.
#   - GitHub의 "최신(Latest)" 표시는 v5.1에 붙입니다(나머지는 --latest=false).
# 필요:  gh (brew install gh) 로그인 상태 — gh auth login
# bash 3.2(macOS 기본)와 호환: 빈 배열을 "${arr[@]}"로 펼치지 않습니다(set -u에서 오류).
set -euo pipefail
REPO="annkim7/autoplay-music"
DIR="$(cd "$(dirname "$0")" && pwd)"
DIST="$DIR/../desktop/dist"
DMG_TAG="v5.1"
V5_SHA="${1:-}"

command -v gh >/dev/null || { echo "gh 가 없습니다: brew install gh 후 gh auth login"; exit 1; }
gh auth status >/dev/null 2>&1 || { echo "gh 로그인이 필요합니다: gh auth login"; exit 1; }

# dmg를 정확히 하나 찾아 DMG에 넣습니다. 0개·2개 이상이면 안내하고 종료합니다.
DMG=""
find_dmg() {
  local found=() f
  for f in "$DIST"/Autoplay-Jazz-*-arm64.dmg; do
    [ -f "$f" ] && found+=("$f")   # 일반 파일만. 맞는 파일이 없으면 패턴 문자열 그대로 남으므로 걸러 냄(nullglob 대신)
  done
  local n=${#found[@]}
  if [ "$n" -eq 0 ]; then
    echo "dmg가 없습니다: $DIST/Autoplay-Jazz-*-arm64.dmg"
    echo "먼저 v5.0 대상 커밋을 체크아웃한 상태에서 npm --prefix desktop run package:dmg 를 실행하세요."
    exit 1
  fi
  if [ "$n" -gt 1 ]; then
    echo "dmg가 ${n}개 있습니다. 올릴 것 하나만 남기세요:"
    for f in "${found[@]}"; do echo "  $f"; done
    exit 1
  fi
  DMG="${found[0]}"
  echo "dmg: $(basename "$DMG")  ($(wc -c < "$DMG" | tr -d ' ') bytes)"
  echo "SHA-256: $(shasum -a 256 "$DMG" | cut -d' ' -f1)   ← 릴리스 화면에 적으세요"
}

# 사전 점검(반복문 전): v5.1 릴리스가 없을 때만 인자와 dmg를 확인
if ! gh release view "$DMG_TAG" -R "$REPO" >/dev/null 2>&1; then
  if ! printf '%s' "$V5_SHA" | grep -Eq '^[0-9a-fA-F]{40}$'; then
    echo "v5.1 릴리스를 만들려면 대상 커밋(40자 해시)을 첫 인자로 주세요."
    echo "  예: bash release-notes/create-releases.sh \$(git rev-parse <머지 커밋>)"
    exit 1
  fi
  find_dmg
fi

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
"v5.0|7b1fa2afc064730ffd07d09638ef432e3cf4bfd3|v5.0 Electron 데스크톱 앱"
"v5.1|ARG|v5.1 최종 디자인 — 포스터 화면과 설정 패널"
)

for r in "${RELEASES[@]}"; do
  IFS='|' read -r tag sha title <<< "$r"
  [ "$sha" = "ARG" ] && sha="$V5_SHA"
  if gh release view "$tag" -R "$REPO" >/dev/null 2>&1; then
    if [ "$tag" = "$DMG_TAG" ]; then
      # 이미 있는 v5.1: dmg가 붙어 있지 않을 때만 올림(--clobber 없음, 덮어쓰지 않음)
      if gh release view "$tag" -R "$REPO" --json assets --jq '.assets[].name' | grep -Eq -- '-arm64\.dmg$'; then
        echo "· $tag 이미 있음(dmg 포함) — 건너뜀"
      else
        find_dmg
        gh release upload "$tag" -R "$REPO" "$DMG"
        echo "✓ $tag dmg 추가"
      fi
      continue
    fi
    echo "· $tag 이미 있음 — 건너뜀"; continue
  fi
  latest="--latest=false"; [ "$tag" = "$DMG_TAG" ] && latest="--latest"
  if [ "$tag" = "$DMG_TAG" ]; then
    gh release create "$tag" -R "$REPO" --target "$sha" --title "$title" \
       --notes-file "$DIR/$tag.md" $latest "$DMG"
  else
    gh release create "$tag" -R "$REPO" --target "$sha" --title "$title" \
       --notes-file "$DIR/$tag.md" $latest
  fi
  echo "✓ $tag"
done
echo; echo "완료: https://github.com/$REPO/releases"
