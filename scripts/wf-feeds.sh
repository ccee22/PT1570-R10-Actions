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

echo "STEP: ensure kenzok8 feed (luci-theme-argon provider, rolling HEAD)"
# lyq1996 refactor >= 3208b1c (PR#18 hardening) removed the kenzok8 feed.
# Both PT15xx profiles select CONFIG_PACKAGE_luci-theme-argon=y; without the
# feed `make defconfig` silently drops the symbol. Re-add it WITHOUT a SHA pin
# so each build tracks the kenzok8 master HEAD (Argon 3.2.1+). Correctness is
# guaranteed by the downstream assertions: package present in feed + theme
# static dir present in the built image. If a future kenzok8 revision breaks
# the build, pin by appending ^<sha> to the src-git line below.
if grep -q '^src-git kenzok8 ' feeds.conf.default; then
  # strip any leftover ^<sha> pin -> rolling
  sed -i 's#\(^src-git kenzok8 [^ ]*\)\^.*$#\1#' feeds.conf.default
  echo "  OK   kenzok8 feed set to rolling HEAD"
else
  echo 'src-git kenzok8 https://github.com/kenzok8/openwrt-packages.git' >> feeds.conf.default
  echo "  OK   re-added kenzok8 feed (rolling HEAD) for luci-theme-argon"
fi

echo "STEP: ensure rtp2httpd feed (IPTV v2 WITH_RTP2HTTPD dependency)"
# luci-app-rtl9617c-iptv-v2's WITH_RTP2HTTPD suboption needs the rtp2httpd
# package, which upstream feeds do not provide. Provide it as a single-package
# src-link feed (vendored from immortalwrt/packages@aac448d2, PKG_HASH pinned)
# to avoid pulling the whole immortalwrt/packages tree and its symbol clashes.
IPTV_FEED="$GITHUB_WORKSPACE/feeds/iptvextra"
[ -f "$IPTV_FEED/rtp2httpd/Makefile" ] \
  || { echo "::error::missing vendored rtp2httpd feed at $IPTV_FEED"; exit 1; }
if ! grep -q '^src-link iptvextra ' feeds.conf.default; then
  echo "src-link iptvextra $IPTV_FEED" >> feeds.conf.default
fi
echo "STEP: feeds update -a"
./scripts/feeds update -a
echo "STEP: verify luci-theme-argon feed package present"
[ -d feeds/kenzok8/luci-theme-argon ] \
  || { echo "::error::kenzok8 feed 缺 luci-theme-argon，固件将无 Argon 主题"; exit 1; }
echo "  OK   luci-theme-argon package found in feeds/kenzok8"
echo "STEP: verify rtp2httpd feed package present"
[ -f feeds/iptvextra/rtp2httpd/Makefile ] \
  || { echo "::error::iptvextra feed 缺 rtp2httpd，IPTV v2 将无 Web 播放器"; exit 1; }
echo "  OK   rtp2httpd package found in feeds/iptvextra"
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

echo "STEP: drop ghost msd_lite dep from IPTV v2 (package does not exist in any feed)"
# luci-app-rtl9617c-iptv-v2 >= 2.2.0-r3 (crysister 29eeb921, 2026-12-14)
# declares +msd_lite as a hard DEPENDS, but no feed provides a package named
# `msd_lite` (openwrt/packages only has `udpxy`). apk then aborts with
# "msd_lite (no such package)". The real MSD hub is the built-in
# `rtl9617c-iptv-msd` (kept in DEPENDS). Strip only the ghost token; keep
# udpxy/rtp2httpd/rtl9617c-iptv-msd. Idempotent + hard-assert.
IPTV_MK="feeds/rtl9617c/luci-app-rtl9617c-iptv-v2/Makefile"
if [ -f "$IPTV_MK" ]; then
  if grep -q ' +msd_lite' "$IPTV_MK"; then
    sed -i 's/ +msd_lite//g' "$IPTV_MK"
    echo "  stripped ghost msd_lite from IPTV v2 DEPENDS"
  fi
  ! grep -q 'msd_lite' "$IPTV_MK" \
    || { echo "::error::msd_lite 幽灵依赖未清除，apk 选包会失败"; exit 1; }
  grep -q 'rtl9617c-iptv-msd' "$IPTV_MK" \
    || { echo "::error::IPTV v2 丢了内置 msd 依赖"; exit 1; }
  echo "  OK   IPTV v2 依赖已净化（保留 rtl9617c-iptv-msd/rtp2httpd/udpxy）"
else
  echo "::warning::IPTV v2 Makefile not found; skip ghost-dep fixup"
fi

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
