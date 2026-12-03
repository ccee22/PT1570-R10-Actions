#!/bin/bash
# 三机型共用：feeds update/install + rpcd exec 插件权限/CRLF 归一化。
# 由原 PT1500-H10 job 的实现提升为公共实现，两个 job 调用同一份脚本。
set -e
LOG="$GITHUB_WORKSPACE/step-feeds.log"
: > "$LOG"
exec > >(tee -a "$LOG") 2>&1
trap '
  rc=$?
  if [ "$rc" -ne 0 ]; then
    sleep 1
    echo "::group::FEEDS STEP FAILED (exit $rc) - last 80 lines"
    tail -n 80 "$LOG"
    echo "::endgroup::"
    last_step=$(grep "^STEP:" "$LOG" | tail -n 1)
    echo "::error::失败前最后进度: ${last_step:-未知}"
    grep -E "fatal:|error:|Error [0-9]|ERROR|No such file|not found|Failed|failed|denied|timed out|refusing" "$LOG" \
      | grep -v "::error::" | tail -n 6 | tr -d "\r" | while IFS= read -r l; do
          echo "::error::${l//%/%25}"
        done
    echo "::error::Update and install feeds 失败 (exit $rc)"
  fi
' EXIT

echo "STEP: feeds update -a"
./scripts/feeds update -a
echo "STEP: drop unused feeds (video/kenzok8)"
# PT15xx profiles never use video/kenzok8 packages. Keeping them made
# `make defconfig` emit recursive-dependency errors from qt5/qt6/openwrt-fttr
# on every build (run#60). Disable before install and remove their checkouts.
sed -i 's|^src-git video |#src-git video |; s|^src-git kenzok8 |#src-git kenzok8 |' feeds.conf.default
rm -rf feeds/video feeds/kenzok8
echo "STEP: feeds install -a"
./scripts/feeds install -a
echo "STEP: fix feed file permissions"
chmod -R go-w feeds/luci feeds/packages 2>/dev/null || true
find feeds/luci -path '*/root/usr/share/rpcd/ucode/*' -type f -exec chmod 0755 {} + 2>/dev/null || true
find feeds/luci -path '*/root/usr/share/rpcd/acl.d/*.json' -type f -exec chmod 0644 {} + 2>/dev/null || true
find feeds -path '*/root/usr/libexec/rpcd/*' -type f -print 2>/dev/null | while IFS= read -r f; do
  [ "$(head -c 2 "$f" 2>/dev/null)" = '#!' ] || continue
  tr -d '\r' < "$f" > "$f.lf" && cat "$f.lf" > "$f" && rm -f "$f.lf"
  chmod 0755 "$f"
done || true
echo "  OK   feeds 安装完成 + rpcd exec 插件 CRLF 归一化（三机型共用）"
