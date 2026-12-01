#!/bin/bash
# PT15xx 三机型共用基线注入（在任何机型 apply.sh / configure.sh 之后调用）。
#
# 统一以下六项，三块板完全一致：
#   1. 时区 Asia/Shanghai（config_generate + 首启配置）
#   2. NTP：cn.ntp.org.cn + ntp.fudan.edu.cn
#   3. 双公钥：openwrt-snapshots.pem + immortalwrt-25.12.pem
#   4. 国内双镜像源：北大 ImmortalWrt 25.12-SNAPSHOT + USTC OpenWrt snapshots
#   5. LuCI 首页：CPU / PON 温度、CPU 使用率（负载估算）、CPU 频率
#   6. 三机型默认 LAN 统一 192.168.2.1/24（避免与运营商光猫 192.168.1.1 冲突）
#   7. 首启显式启用 dnsmasq DHCPv4 + 迁移历史 LAN 地址（sysupgrade 防回退）
#   8. 编译架构：aarch64_cortex-a53（与上游 CPU_TYPE=cortex-a53 一致）
#
# 用法：bash scripts/apply-common-system.sh <源码根目录>
set -euo pipefail

ROOT="${1:-$(pwd)}"
HERE="$(cd "$(dirname "$0")" && pwd)"
CFG="$ROOT/package/base-files/files/bin/config_generate"
ARCH="aarch64_cortex-a53"
FEEDS="base luci packages routing telephony"
NTP1="cn.ntp.org.cn"
NTP2="ntp.fudan.edu.cn"

[ -f "$CFG" ] || { echo "ERROR: 找不到 $CFG（请在源码根目录执行）" >&2; exit 1; }

echo "=== apply-common-system.sh: root=$ROOT ==="

# ---- 1/2. 时区与 NTP（直接改 config_generate，首启生成 /etc/config/system）----
sed -i "s|timezone='[^']*'|timezone='<+08>-8'|" "$CFG"
sed -i "s|zonename='[^']*'|zonename='Asia/Shanghai'|" "$CFG"
# 上游默认 4 条 *.openwrt.pool.ntp.org；H10 旧 sed 里的时间.apple.com 等并不存在，
# 这里先删掉全部默认 server 行，再插入我们指定的两条，保证幂等。
sed -i "/^[[:space:]]*add_list system\.ntp\.server=/d" "$CFG"
python3 - "$CFG" "$NTP1" "$NTP2" <<'PY'
import pathlib, sys
p = pathlib.Path(sys.argv[1])
s = p.read_text(encoding='utf-8')
marker = "set system.ntp.enable_server='0'"
if marker not in s:
    raise SystemExit('ERROR: config_generate 缺 system.ntp.enable_server 标记')
if sys.argv[2] not in s:
    block = marker + "\n\t\tadd_list system.ntp.server='%s'\n\t\tadd_list system.ntp.server='%s'" % (sys.argv[2], sys.argv[3])
    s = s.replace(marker, block, 1)
    p.write_text(s, encoding='utf-8', newline='\n')
PY
grep -q "timezone='<+08>-8'" "$CFG"
grep -q "zonename='Asia/Shanghai'" "$CFG"
grep -q "add_list system.ntp.server='$NTP1'" "$CFG"
grep -q "add_list system.ntp.server='$NTP2'" "$CFG"
echo "  OK   timezone=Asia/Shanghai  NTP=$NTP1 + $NTP2"

# ---- 2b. 三机型默认 LAN 统一 192.168.2.1（避免与运营商光猫 192.168.1.1 冲突）----
# config_generate 决定首次启动生成的 /etc/config/network 默认 LAN IP；
# 上游默认 192.168.1.1，与运营商光猫冲突。这里统一改成 192.168.2.1。
# 已刷机用户由首启 uci-defaults（98-pt15xx-lan-dhcp）迁移旧地址兜底。
sed -i 's/192\.168\.[0-9]*\.[0-9]*/192.168.2.1/g' "$CFG"
grep -qF 'lan) ipad=${ipaddr:-"192.168.2.1"} ;;' "$CFG" \
  || { echo "ERROR: config_generate 默认 LAN IP 不是 192.168.2.1" >&2; exit 1; }
echo "  OK   config_generate 默认 LAN IP=192.168.2.1（三机型统一）"

# ---- 3. 双公钥（集中资产，覆盖三板各自副本，避免漂移）----
mkdir -p "$ROOT/files/etc/apk/keys"
for k in openwrt-snapshots.pem immortalwrt-25.12.pem; do
  cp -f "$HERE/apk-keys/$k" "$ROOT/files/etc/apk/keys/$k"
  [ -s "$ROOT/files/etc/apk/keys/$k" ] || { echo "ERROR: 公钥 $k 缺失" >&2; exit 1; }
  head -1 "$ROOT/files/etc/apk/keys/$k" | grep -q 'BEGIN PUBLIC KEY' \
    || { echo "ERROR: 公钥 $k 非 PEM 格式" >&2; exit 1; }
done
echo "  OK   双公钥已注入（openwrt-snapshots + immortalwrt-25.12）"

# ---- 4. 国内双镜像源（a53；kmod-* 仍需同批 packages）----
mkdir -p "$ROOT/files/etc/apk/repositories.d"
{
  echo '# 由 scripts/apply-common-system.sh 生成：三机型统一国内双镜像源'
  echo "# 公钥 /etc/apk/keys/openwrt-snapshots.pem + immortalwrt-25.12.pem"
  echo "# kmod-* 请勿从镜像安装（内核 ABI 不同），使用同批 packages"
  echo "# 镜像 A：北大 ImmortalWrt 25.12-SNAPSHOT"
  for f in $FEEDS; do
    echo "https://mirrors.pku.edu.cn/immortalwrt/releases/25.12-SNAPSHOT/packages/$ARCH/$f/packages.adb"
  done
  echo "# 镜像 B：USTC OpenWrt snapshots"
  for f in $FEEDS; do
    echo "https://mirrors.ustc.edu.cn/openwrt/snapshots/packages/$ARCH/$f/packages.adb"
  done
} > "$ROOT/files/etc/apk/repositories.d/distfeeds.list"
grep -q 'mirrors.pku.edu.cn/immortalwrt' "$ROOT/files/etc/apk/repositories.d/distfeeds.list"
grep -q 'mirrors.ustc.edu.cn/openwrt' "$ROOT/files/etc/apk/repositories.d/distfeeds.list"
echo "  OK   distfeeds：北大 ImmortalWrt ×5 + USTC OpenWrt snapshots ×5（$ARCH）"

# ---- 5. LuCI 首页：温度 / CPU 使用率 / CPU 频率 ----
mkdir -p "$ROOT/files/www/luci-static/resources/view/status/include" \
         "$ROOT/files/usr/share/rpcd/ucode"
cp -f "$HERE/files-common/www/luci-static/resources/view/status/include/10_system.js" \
      "$ROOT/files/www/luci-static/resources/view/status/include/10_system.js"
cp -f "$HERE/files-common/usr/share/rpcd/ucode/luci.rtl9617c-system" \
      "$ROOT/files/usr/share/rpcd/ucode/luci.rtl9617c-system"
chmod 0644 "$ROOT/files/www/luci-static/resources/view/status/include/10_system.js"
chmod 0755 "$ROOT/files/usr/share/rpcd/ucode/luci.rtl9617c-system"
grep -q "_('温度')" "$ROOT/files/www/luci-static/resources/view/status/include/10_system.js"
grep -q "_('CPU 使用率')" "$ROOT/files/www/luci-static/resources/view/status/include/10_system.js"
echo "  OK   LuCI 首页：温度 + CPU 使用率 + CPU 频率（共 3 项）"

# ---- 7. LAN 默认地址 + DHCPv4 server（首启 uci-defaults，三板一致）----
mkdir -p "$ROOT/files/etc/uci-defaults"
cp -f "$HERE/files-common/etc/uci-defaults/98-pt15xx-lan-dhcp" \
      "$ROOT/files/etc/uci-defaults/98-pt15xx-lan-dhcp"
chmod 0755 "$ROOT/files/etc/uci-defaults/98-pt15xx-lan-dhcp"
grep -q "dhcp.lan.dhcpv4='server'" "$ROOT/files/etc/uci-defaults/98-pt15xx-lan-dhcp"
grep -q "network.lan.ipaddr='192.168.2.1/24'" "$ROOT/files/etc/uci-defaults/98-pt15xx-lan-dhcp"
echo "  OK   LAN 192.168.2.1/24 + DHCPv4 server 首启启用（三机型统一）"

# ---- 8. QoS v2 DPI 防护（首启 uci-defaults，三板一致）----
# rtl9617c-qos-v2 r9 的 DPI 引擎在启动时使 apply 进程 RSS 线性增长到
# 数百 MB 触发 OOM（现场复现 + 11-29 OOM 日志）。首启默认关闭 DPI。
mkdir -p "$ROOT/files/etc/uci-defaults"
cp -f "$HERE/files-common/etc/uci-defaults/97-pt15xx-qos-dpi-guard" \
      "$ROOT/files/etc/uci-defaults/97-pt15xx-qos-dpi-guard"
chmod 0755 "$ROOT/files/etc/uci-defaults/97-pt15xx-qos-dpi-guard"
grep -q "dpi.enabled='0'" "$ROOT/files/etc/uci-defaults/97-pt15xx-qos-dpi-guard"
echo "  OK   QoS v2 DPI 首启关闭（防启动 OOM，保留 SQM/WRED；可手动恢复）"

echo "COMMON_BASELINE_OK=True"
