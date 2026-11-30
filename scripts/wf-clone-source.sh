#!/bin/bash
# 三机型共用：拉取 rtl9617c-openwrt（默认 refactor 滚动 HEAD）。
# 用法：bash scripts/wf-clone-source.sh /mnt/build_wrt [ref|40位SHA]
set -e
ROOT="${1:-/mnt/build_wrt}"
REF="${2:-refactor}"
[ -n "$REF" ] || REF='refactor'
cd "$ROOT"
git init -q
git remote add origin https://github.com/lyq1996/rtl9617c-openwrt.git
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
