#!/bin/bash
# 三机型共用：拉取 crysister/rtl9617c-immortalwrt（默认 pinned master HEAD，对齐新版 ucode）。
# 用法：bash scripts/wf-clone-source.sh /mnt/build_wrt [ref|40位SHA]
# 默认基线：38b2a4a68de3bf8d251c9b2df222972714760203
set -e
ROOT="${1:-/mnt/build_wrt}"
REF="${2:-38b2a4a68de3bf8d251c9b2df222972714760203}"
[ -n "$REF" ] || REF='38b2a4a68de3bf8d251c9b2df222972714760203'
cd "$ROOT"
git init -q
git remote add origin https://github.com/crysister/rtl9617c-immortalwrt.git
git fetch -q --depth=1 origin "$REF" \
  || { echo "::error::failed to fetch source ref: $REF" >&2; exit 1; }
git checkout -q FETCH_HEAD
HASH=$(git rev-parse HEAD)
[ "${#HASH}" -eq 40 ] || { echo "::error::SOURCE_HASH invalid: $HASH" >&2; exit 1; }
{
  echo "SOURCE_HASH=$HASH"
  echo "SOURCE_REF=$REF"
} >> "$GITHUB_ENV"
echo "source: $HASH (ref=$REF)"
