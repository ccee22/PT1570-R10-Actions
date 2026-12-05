#!/bin/bash
# 三机型共用：镜像负载公共基线校验。
# 用法：bash scripts/wf-verify-image.sh <rootfs-dir>
# 两个 job 都调用本脚本；板型专属校验（H10 的 PE/PON/FIT、rtw89 的 WiFi）
# 仍留在各自 job 内。
set -e
ROOT="${1:-}"
[ -n "$ROOT" ] && [ -d "$ROOT" ] || { echo "ERROR: rootfs dir missing: $ROOT" >&2; exit 1; }

for k in openwrt-snapshots.pem immortalwrt-25.12.pem openwrt-25.12.pem; do
  [ -s "$ROOT/etc/apk/keys/$k" ] \
    || { echo "ERROR: 镜像缺 apk key $k" >&2; exit 1; }
  head -1 "$ROOT/etc/apk/keys/$k" | grep -q 'BEGIN PUBLIC KEY' \
    || { echo "ERROR: apk key $k 不是 PEM" >&2; exit 1; }
  echo "  OK   apk key: $k"
done

DF="$ROOT/etc/apk/repositories.d/distfeeds.list"
grep -q 'mirrors.pku.edu.cn/immortalwrt' "$DF" \
  || { echo "ERROR: 镜像缺北大 ImmortalWrt 源" >&2; exit 1; }
grep -q 'mirrors.tuna.tsinghua.edu.cn/openwrt/releases/25.12.0' "$DF" \
  || { echo "ERROR: 镜像缺清华 OpenWrt 25.12.0 源" >&2; exit 1; }
echo "  OK   国内双镜像源（ImmortalWrt + OpenWrt）"

CG="$ROOT/bin/config_generate"
grep -q "zonename='Asia/Shanghai'" "$CG" \
  || { echo "ERROR: 镜像时区不是 Asia/Shanghai" >&2; exit 1; }
grep -q "system.ntp.server='cn.ntp.org.cn'" "$CG" \
  || { echo "ERROR: 镜像缺 cn.ntp.org.cn" >&2; exit 1; }
grep -q "system.ntp.server='ntp.fudan.edu.cn'" "$CG" \
  || { echo "ERROR: 镜像缺 ntp.fudan.edu.cn" >&2; exit 1; }
grep -qF 'lan) ipad=${ipaddr:-"192.168.1.1"} ;;' "$CG" \
  || { echo "ERROR: 镜像默认 LAN IP 不是 192.168.1.1（三机型统一）" >&2; exit 1; }
echo "  OK   上海时区 + 双 NTP + LAN 192.168.1.1"

grep -q "dispModel+' ('+portClass+' , '+mhzText+' , '+cpuUse+')'" \
  "$ROOT/www/luci-static/resources/view/status/include/10_system.js" \
  || { echo "ERROR: 首页型号未显示 网口类别/频率/占用" >&2; exit 1; }
! grep -q "_('CPU 使用率')" \
  "$ROOT/www/luci-static/resources/view/status/include/10_system.js" \
  || { echo "ERROR: 首页仍保留独立 CPU 使用率行" >&2; exit 1; }
grep -q 'available_governors' "$ROOT/usr/share/rpcd/ucode/luci.rtl9617c-system" \
  || { echo "ERROR: 调频状态源缺 available_governors" >&2; exit 1; }
echo "  OK   首页型号(网口类别/频率/占用) + 调频状态源"

LD="$ROOT/etc/uci-defaults/98-pt15xx-lan-dhcp"
[ -s "$LD" ] || { echo "ERROR: 镜像缺 LAN+DHCP 首启脚本" >&2; exit 1; }
grep -q "dhcp.lan.dhcpv4='server'" "$LD" \
  || { echo "ERROR: 镜像未启用 DHCPv4 server" >&2; exit 1; }
grep -q "network.lan.ipaddr='192.168.1.1/24'" "$LD" \
  || { echo "ERROR: 首启脚本未把 LAN 迁移到 192.168.1.1/24" >&2; exit 1; }
echo "  OK   LAN+DHCPv4 首启脚本"
WF="$ROOT/etc/config/wireless"
if [ -f "$WF" ]; then
  grep -qE "^[[:space:]]*option ssid 'PT1570-[A-Za-z0-9-]+-(5G|2\\.4G)'$" "$WF" \
    || { echo "ERROR: WiFi SSID 未按 型号+频段 命名" >&2; exit 1; }
  enc_n=$(grep -c "option encryption 'none'" "$WF" || true)
  [ "$enc_n" -ge 2 ] || { echo "ERROR: WiFi 默认未设为不加密（encryption none）" >&2; exit 1; }
  ! grep -q "option key" "$WF" \
    || { echo "ERROR: 开放网络不应残留 option key" >&2; exit 1; }
  echo "  OK   WiFi SSID 型号+频段 / 默认不加密"
fi

# fullcone NAT：三机型统一（内核模块 + 上游 firewall4 fullcone patch）
if grep -q '^P:kmod-nft-fullcone$' "$ROOT/lib/apk/db/installed" 2>/dev/null \
   || ls "$ROOT"/etc/modules.d/*fullcone* >/dev/null 2>&1 \
   || find "$ROOT" -name 'nft_fullcone*.ko' -print -quit 2>/dev/null | grep -q .; then
  echo "  OK   fullcone NAT (kmod-nft-fullcone)"
else
  echo "ERROR: 镜像缺 kmod-nft-fullcone（三机型统一 fullcone NAT）" >&2
  exit 1
fi

echo "  OK   三机型公共镜像基线全部通过"
