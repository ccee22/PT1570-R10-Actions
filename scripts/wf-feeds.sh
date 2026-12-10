#!/bin/bash
# 两机型共用：feeds update/install + rpcd exec 插件权限/CRLF 归一化。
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

echo "STEP: ensure kenzok8 feed (luci-theme-argon provider)"
# lyq1996 refactor >= 3208b1c (PR#18 hardening) removed the kenzok8 feed from
# feeds.conf.default. Both PT15xx profiles select CONFIG_PACKAGE_luci-theme-argon=y,
# so without this feed `make defconfig` silently drops the symbol and the built
# firmware ships without Argon. Re-add it at the same pinned SHA the old baseline
# used (17d5881) so the theme stays available and builds stay reproducible.
if ! grep -q '^src-git kenzok8 ' feeds.conf.default; then
  echo 'src-git kenzok8 https://github.com/kenzok8/openwrt-packages.git^17d58810c2a827c51a97e5858d1b1e0559bae63d' >> feeds.conf.default
  echo "  OK   re-added kenzok8 feed (pinned 17d5881) for luci-theme-argon"
else
  echo "  OK   kenzok8 feed already present"
fi
echo "STEP: feeds update -a"
./scripts/feeds update -a
echo "STEP: verify luci-theme-argon feed package present"
[ -d feeds/kenzok8/luci-theme-argon ] \
  || { echo "::error::kenzok8 feed 缺 luci-theme-argon，固件将无 Argon 主题"; exit 1; }
echo "  OK   luci-theme-argon package found in feeds/kenzok8"
echo "STEP: drop unused video feed"
# PT15xx profiles never use the video feed. Keeping it made `make defconfig`
# emit qt5/qt6 recursive-dependency errors on every build (run#60).
sed -i 's|^src-git video |#src-git video |' feeds.conf.default
rm -rf feeds/video
echo "STEP: break openwrt-fttr Kconfig recursion"
# feeds/rtl9617c/openwrt-fttr declares config symbols that depend on
# PACKAGE_openwrt-fttr while the package DEPENDS on those same symbols.
# Drop the two conditional kmod/ip-full terms so defconfig stops reporting
# recursive dependencies; the FTTR package itself is not selected by PT15xx.
FTTR_MK="feeds/rtl9617c/openwrt-fttr/fttr/Makefile"
if [ -f "$FTTR_MK" ]; then
  sed -i \
    -e 's|+FTTR_PLATFORM_FIBERHOME_AN4475_G2:kmod-fiberhome-fsl ||g' \
    -e 's|+FTTR_PLATFORM_FIBERHOME_AN4475_G2:ip-full ||g' \
    "$FTTR_MK"
else
  echo "::warning::openwrt-fttr Makefile not found; skip recursion fixup"
fi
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
echo "  OK   feeds 安装完成 + rpcd exec 插件 CRLF 归一化（两机型共用）"
