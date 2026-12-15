#!/bin/bash
# 문서만 바뀐 변경인지 판별합니다 (#52). desktop.yml·test.yml의 `changes` job이 부릅니다.
#
# 사용법 (저장소 루트에서):
#   classify-changes.sh --stdin                  표준 입력: NUL로 구분한 경로 목록
#   classify-changes.sh --git <event> <before>   기준 커밋을 정해 git diff로 경로 목록을 얻음
#
# 출력(표준 출력 한 줄): docs | docdata | full
#   docs     문서만 바뀜 → macOS job을 건너뜀
#   docdata  테스트가 읽는 문서(docs/adr, docs/desktop의 .md)가 섞임 → ubuntu에서 문서 테스트 3개
#   full     그 밖. 판별할 수 없거나 목록이 비어도 full (실패하면 실행하는 쪽으로)
#
# - 이름 변경은 --no-renames로 "옛 경로 삭제 + 새 경로 추가"로 나눠 두 경로를 모두 봅니다(코드→.md로 새지 않게).
# - 경로는 NUL 구분(-z)이라 공백·한글 경로도 따옴표 이스케이프 없이 그대로 받습니다.
# - macOS /bin/bash 3.2에서도 돌도록 배열·mapfile·${x,,}를 쓰지 않습니다.
# - 안전 규칙 S2(legacy-unchanged)·S4는 이 결과와 관계없이 항상 실행됩니다(desktop.yml `safety` job).
set -u

ZERO=0000000000000000000000000000000000000000

full() {
  echo full
  exit 0
}

# 표준 입력의 NUL 구분 경로 목록 → 등급
classify_stdin() {
  n=0
  tier=docs
  # 마지막 항목 뒤에 NUL이 없어도 버리지 않습니다(`|| [ -n "$p" ]`).
  while IFS= read -r -d '' p || [ -n "$p" ]; do
    n=$((n + 1))
    case "$p" in
      docs/adr/*.md | docs/desktop/*.md) tier=docdata ;;
      docs/adr/* | docs/desktop/*) full ;;
      .github/* | desktop/* | tests/*) full ;;
      docs/images/*.png | docs/images/*.jpg | docs/images/*.jpeg | docs/images/*.gif | docs/images/*.svg | docs/images/*.webp) ;;
      *.md) ;;
      *) full ;;
    esac
  done
  [ "$n" -gt 0 ] || full
  echo "$tier"
}

# 이벤트별 기준 커밋을 정해 HEAD와 비교
classify_git() {
  event=$1
  before=$2
  git rev-parse --verify -q HEAD >/dev/null || full
  case "$event" in
    pull_request)
      # actions/checkout은 PR의 머지 ref를 받습니다. 첫 부모가 base 브랜치 끝입니다.
      base=$(git rev-parse --verify -q 'HEAD^1') || full
      ;;
    push)
      base=
      case "$before" in
        "$ZERO" | '') ;;
        *[!0-9a-f]*) ;;
        *) if git cat-file -e "$before^{commit}" 2>/dev/null; then base=$before; fi ;;
      esac
      if [ -z "$base" ]; then
        # 새 브랜치 첫 push·force push: main과의 분기점. main 자신이면 목록이 비어 full
        git rev-parse --verify -q origin/main >/dev/null || full
        base=$(git merge-base origin/main HEAD) || full
      fi
      ;;
    *) full ;;
  esac
  # pipefail 없이도 git 실패를 놓치지 않도록 파이프 대신 임시 파일을 거칩니다.
  tmp=$(mktemp "${TMPDIR:-/tmp}/classify-changes.XXXXXX") || full
  trap 'rm -f "$tmp"' EXIT
  git diff -z --no-renames --name-only "$base" HEAD -- >"$tmp" || full
  classify_stdin <"$tmp"
}

case "${1:-}" in
  --stdin)
    [ $# -eq 1 ] || full
    classify_stdin
    ;;
  --git)
    [ $# -eq 3 ] || full
    classify_git "$2" "$3"
    ;;
  *)
    echo "사용법: classify-changes.sh --stdin | --git <event> <before>" >&2
    full
    ;;
esac
