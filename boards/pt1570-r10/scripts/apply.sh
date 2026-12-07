#!/bin/bash
# Inject experimental PT1570-R10 rtw89 board DTS + profile into refactor source tree.
# Called from workflow with: bash apply-r10-rtw89-exp.sh
# Env: GITHUB_WORKSPACE (assets root), PWD = wrt (source root)
set -e

# Prefer ASSET_DIR from the unified workflow; otherwise derive from script
# location so both the legacy root layout and boards/pt1570-r10/ work.
ASSETS="${ASSET_DIR:-$(cd "$(dirname "$0")/.." && pwd)}"
SRC="$(pwd)"
DTS_DIR="$SRC/target/linux/rtl9617c/dts"
IMG_DIR="$SRC/target/linux/rtl9617c/image"
PLAT="$SRC/target/linux/rtl9617c/base-files/lib/upgrade/platform.sh"

echo "=== apply-r10-rtw89-exp.sh ==="
echo "assets=$ASSETS src=$SRC"

# --- sanity: refactor baseline markers (old built-in OR new AP-firmware split) ---
[ -f "$DTS_DIR/rtk-taurus.dtsi" ] || { echo "ERROR: rtk-taurus.dtsi missing (not refactor baseline)" >&2; exit 1; }
if [ -f "$SRC/package/firmware/rtw89-ap-firmware/Makefile" ]; then
  echo "  baseline: rtw89 AP-firmware split (>= 299da19e2ea6)"
  grep -q 'pcie0_port:' "$DTS_DIR/rtk-taurus.dtsi" \
    || { echo "ERROR: pcie0_port missing (baseline older than 2df200550b73)" >&2; exit 1; }
elif [ -f "$SRC/target/linux/rtl9617c/patches-6.18/740-wifi-rtw89-8192xb.patch" ]; then
  echo "  baseline: legacy built-in rtw89 (pre-299da19e2ea6)"
else
  echo "ERROR: no rtw89 baseline marker found (source too old)" >&2; exit 1
fi

# --- 1) inject DTS ---
# Guard the injected DTS BEFORE copying: PCIe PERST# reset-gpios are mandatory.
# A 2026-11 build dropped them and both WiFi cards stayed in reset forever
# (PCIe link-down POLL_COMPLIANCE, iw dev empty, no hostapd = WiFi invisible).
DTS_ASSET="$ASSETS/board/dts/rtl9617c-pt1570-r10-rtw89.dts"
grep -q 'reset-gpios = <&gpio_bank3 5 GPIO_ACTIVE_LOW>' "$DTS_ASSET" \
  || { echo "ERROR: DTS asset missing &pcie0 reset-gpios (bank3 pin5, 5G PERST#)" >&2; exit 1; }
grep -q 'reset-gpios = <&gpio_bank3 6 GPIO_ACTIVE_LOW>' "$DTS_ASSET" \
  || { echo "ERROR: DTS asset missing &pcie1 reset-gpios (bank3 pin6, 2.4G PERST#)" >&2; exit 1; }
cp -f "$DTS_ASSET" "$DTS_DIR/rtl9617c-pt1570-r10-rtw89.dts"
echo "  injected DTS (PCIe PERST# reset-gpios guarded)"

# --- 2) inject device profile before final BuildImage line ---
PROFILE_INC="$ASSETS/board/devices/device.mk.inc"
if ! grep -q 'youhua_pt1570_r10_rtw89_exp' "$IMG_DIR/Makefile"; then
  awk -v inc="$PROFILE_INC" '
    /^\$\(eval \$\(call BuildImage\)\)/ {
      while ((getline line < inc) > 0) print line
      close(inc)
    }
    { print }
  ' "$IMG_DIR/Makefile" > "$IMG_DIR/Makefile.new"
  mv -f "$IMG_DIR/Makefile.new" "$IMG_DIR/Makefile"
  echo "  injected device profile"
fi

# --- 3) whitelist board in platform.sh (both case blocks) ---
python3 - "$PLAT" <<'PY'
import sys
p=sys.argv[1]
s=open(p, encoding='utf-8').read()
if 'youhua,pt1570-r10-rtw89-exp' in s:
    print("  platform.sh already whitelisted")
    sys.exit(0)
# First fallback "*)" -> check_image arm; second -> do_upgrade arm
i1=s.find('\t*)\n')
if i1 < 0:
    print("ERROR: platform.sh fallback arm not found", file=sys.stderr); sys.exit(1)
s=s[:i1] + '\tyouhua,pt1570-r10-rtw89-exp)\n\t\tfit_check_image "$1"\n\t\treturn $?\n\t\t;;\n' + s[i1:]
i2=s.find('\t*)\n', i1 + 200)
if i2 < 0:
    print("ERROR: platform.sh 2nd fallback arm not found", file=sys.stderr); sys.exit(1)
s=s[:i2] + '\tyouhua,pt1570-r10-rtw89-exp)\n\t\tfit_do_upgrade "$1"\n\t\t;;\n' + s[i2:]
open(p,'w', encoding='utf-8', newline='\n').write(s)
print("  whitelisted board in platform.sh")
PY

# --- 4a) inject apk repository signing keys (snapshot + ImmortalWrt + OpenWrt 25.12) ---
# All keyrings are baked so the image trusts OpenWrt snapshot / ImmortalWrt 25.12
# mirrors / OpenWrt 25.12.0 releases feeds; canonical keys live in scripts/apk-keys/.
REPO_ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
KEYS_SRC="$REPO_ROOT/scripts/apk-keys"
KEYS_DST="$SRC/files/etc/apk/keys"
mkdir -p "$KEYS_DST"
cp -f "$KEYS_SRC"/*.pem "$KEYS_DST"/
for k in openwrt-snapshots.pem immortalwrt-25.12.pem openwrt-25.12.pem; do
  [ -s "$KEYS_DST/$k" ] || { echo "ERROR: apk key $k not injected" >&2; exit 1; }
done
echo "  injected 3 apk keys (openwrt-snapshots + immortalwrt-25.12 + openwrt-25.12)"

# --- 4) inject wireless overlay into rootfs files/ ---
# OpenWrt copies <source>/files/ into the rootfs; place standard mac80211 config there
# so both radios come up as AP with mainline rtw89.
mkdir -p "$SRC/files/etc/config"
cp -f "$ASSETS/files/etc/config/wireless" "$SRC/files/etc/config/wireless"
echo "  injected wireless overlay"

# --- 4b-LED) 面板灯 uci-defaults 必须随镜像下发 ---
# R10 board_name 是 youhua,pt1570-r10-rtw89-exp，上游 board.d/01_leds
# 只匹配 tianyi,tyfza1-2p5g，不会生成 LAN/WAN/PWR 灯 trigger。
# 99-pt1570-r10-leds 是唯一修复，漏注入会导致电源/网口灯全灭。
mkdir -p "$SRC/files/etc/uci-defaults"
LED_UCI_SRC="$ASSETS/files/etc/uci-defaults/99-pt1570-r10-leds"
[ -f "$LED_UCI_SRC" ] || { echo "ERROR: 99-pt1570-r10-leds asset missing" >&2; exit 1; }
cp -f "$LED_UCI_SRC" "$SRC/files/etc/uci-defaults/99-pt1570-r10-leds"
chmod 0755 "$SRC/files/etc/uci-defaults/99-pt1570-r10-leds"
echo "  injected 99-pt1570-r10-leds (PWR on + LAN/WAN netdev triggers)"

# --- 4a-2) USB VBUS 供电脚本（网友 4GE R10 实机验证） ---
# gpio_bank3 pin4 控制 USB VBUS；缺失时 USB 口/USB 灯不工作。
mkdir -p "$SRC/files/etc/init.d"
if [ -f "$ASSETS/files/etc/init.d/pt1570-usb-vbus" ]; then
  cp -f "$ASSETS/files/etc/init.d/pt1570-usb-vbus" "$SRC/files/etc/init.d/pt1570-usb-vbus"
  chmod 0755 "$SRC/files/etc/init.d/pt1570-usb-vbus"
  echo "  injected pt1570-usb-vbus init.d"
else
  echo "ERROR: pt1570-usb-vbus asset missing" >&2
  exit 1
fi

# --- 4b) register board in board.d so first boot creates /etc/config/network ---
# Upstream 02_network only knows pt1500-h10-2p5g and tyfza1-2p5g. The R10
# experimental DTS uses youhua,pt1570-r10-rtw89-exp, so without this case
# preinit prints "Unsupported hardware. Network interfaces not initialized"
# and the device has no LAN/IPv6/SSH after flashing.
python3 - "$SRC" <<'PY'
import pathlib
import sys

src = pathlib.Path(sys.argv[1])
board = 'youhua,pt1570-r10-rtw89-exp'
p = src / 'target/linux/rtl9617c/base-files/etc/board.d/02_network'
s = p.read_text(encoding='utf-8')
if board not in s:
    arm = ('\t%s)\n'
           '\t\tucidef_set_interfaces_lan_wan "lan1 lan2 lan3 lan4" "pon0"\n'
           '\t\t;;\n') % board
    i = s.find('\t*)\n')
    if i < 0:
        raise SystemExit('ERROR: 02_network fallback arm not found')
    p.write_text(s[:i] + arm + s[i:], encoding='utf-8', newline='\n')
    print('  registered board in board.d/02_network')
else:
    print('  board already registered in board.d/02_network')
PY

# --- 4.5) upstream drift: drop unavailable diagnostic packages from profile ---
# Current OpenWrt packages feed no longer provides tc, and these three are not
# auto-selected by defconfig. Upstream Device/... still lists them, so strip
# them here to keep package closure and image assembly consistent.
sed -i -E 's/(^|[[:space:]])(tc|mtr|conntrack-tools)([[:space:]]|$)/ /g' "$IMG_DIR/Makefile"
! grep -qE '[[:space:]](tc|mtr|conntrack-tools)([[:space:]]|$)' "$IMG_DIR/Makefile" \
  || { echo "ERROR: diagnostic packages still in profile" >&2; exit 1; }
echo "  dropped stale profile packages: tc mtr conntrack-tools"

# --- 4c) RTL8192XB iFEM TX power fix (single shared copy for R10 + H10-CU) ---
# 实机 2026-12-05：RTL8192XB AP 固件初始化后，厂商 limit 表默认使能
# (0xd208[21:20] / 0xd21c[18])，2.4G 被 CN limit 表压在 15 dBm（PC 同位置
# RSSI 21%，清位后 ~40%）。上游 70a945a997db 已把清位动作收进
# rtw89_chip_set_txpwr() 并由 __rtw89_set_channel() 调用，旧的 start_ap
# 重下发方案已不再需要；本仓库只共享保留 iFEM 适配的一小段：
# 把 rtw89_ap_fw_use_byr_txpwr() 扩展到 rfe-type 50，并将复用的 RFE54
# by-rate 表封顶 20 dBm。R10 与 H10-CU 使用同一份补丁，不再各存一份。
RTL_DIR="$SRC/package/kernel/mac80211/patches/rtl"
TXPWR_FIX="$ASSETS/../../scripts/patches-shared/140-wifi-rtw89-8192xb-ifem-txpwr-limit.patch"
[ -f "$TXPWR_FIX" ] || { echo "ERROR: shared 140 txpwr patch missing: $TXPWR_FIX" >&2; exit 1; }
[ -d "$RTL_DIR" ] || { echo "ERROR: $RTL_DIR missing (baseline too old)" >&2; exit 1; }
[ -f "$RTL_DIR/131-wifi-rtw89-ap-ra-and-txpwr.patch" ] \
  || { echo "ERROR: upstream patch 131 missing; 140 would not apply" >&2; exit 1; }
grep -q 'rtw89_ap_fw_use_byr_txpwr' "$RTL_DIR/131-wifi-rtw89-ap-ra-and-txpwr.patch" \
  || { echo "ERROR: upstream 131 predates 70a945a; shared 140 needs rtw89_ap_fw_use_byr_txpwr()" >&2; exit 1; }
cp -f "$TXPWR_FIX" "$RTL_DIR/140-wifi-rtw89-8192xb-ifem-txpwr-limit.patch"
grep -q 'rtw89_is_8192xb_ifem' "$RTL_DIR/140-wifi-rtw89-8192xb-ifem-txpwr-limit.patch" \
  || { echo "ERROR: 140 txpwr fix patch copy failed" >&2; exit 1; }
echo "  injected shared 140-wifi-rtw89-8192xb-ifem-txpwr-limit.patch (iFEM 20 dBm 封顶)"

# --- 4d) XTAL 保留（上游已将 113/123 折进 111/121，改为 DTB 属性） ---
# 上游 6d3f9b8b70b4 起：删除 113-wifi-rtw89-preserve-pt1570-xtal-control.patch
# 和 123-wifi-rtw89-preserve-8192xb-xtal-trim.patch，把"跳过 AP 固件清 XTAL"
# 的逻辑折进 111 (8852C) / 121 (8192XB)，由板级 DTS 的
# realtek,preserve-xtal-si-ctrl / realtek,preserve-xtal-trim 属性控制。
# 因此不再替换补丁，改为：1) 校验上游 111/121 含 of_property_read_bool gate；
# 2) 校验注入后的 DTS 两节点都声明了对应属性。二者缺一即 fail fast。
for pair in \
  "111-wifi-rtw89-8852c-ap-firmware-support.patch:realtek,preserve-xtal-si-ctrl" \
  "121-wifi-rtw89-add-8192xbe.patch:realtek,preserve-xtal-trim"; do
  pf=${pair%%:*}; prop=${pair##*:}
  UP="$RTL_DIR/$pf"
  [ -f "$UP" ] || { echo "ERROR: upstream patch $pf missing (baseline too old)" >&2; exit 1; }
  grep -q "$prop" "$UP" \
    || { echo "ERROR: upstream patch $pf lost DTB XTAL gate '$prop' (baseline too old)" >&2; exit 1; }
  echo "  verified $pf carries DTB gate '$prop'"
done
# 断言注入后的 DTS 5G/2.4G 节点都声明了 XTAL 保留属性（板级 DTS 随 PWD 注入到 DTS_DIR）。
for prop_pair in \
  "wifi5g: wifi@0,0|realtek,preserve-xtal-si-ctrl" \
  "wifi2g: wifi@0,0|realtek,preserve-xtal-trim"; do
  node=${prop_pair%%|*}; prop=${prop_pair##*|}
  awk -v n="$node" -v p="$prop" 'index($0,n){f=1} f && index($0,p){ok=1; exit} f && /^[[:space:]]*};/{exit} END{exit ok?0:1}' \
    "$DTS_DIR/rtl9617c-pt1570-r10-rtw89.dts" \
    || { echo "ERROR: DTS node '$node' missing '$prop' (XTAL cold-start regression)" >&2; exit 1; }
  echo "  verified DTS '$node' declares '$prop'"
done

# --- 5) verify injection landed ---
grep -q 'youhua,pt1570-r10-rtw89-exp' "$PLAT" || { echo "ERROR: platform.sh whitelist failed" >&2; exit 1; }
grep -q 'DEVICE_DTS := rtl9617c-pt1570-r10-rtw89' "$IMG_DIR/Makefile" || { echo "ERROR: profile injection failed" >&2; exit 1; }
[ -f "$DTS_DIR/rtl9617c-pt1570-r10-rtw89.dts" ] || { echo "ERROR: DTS injection failed" >&2; exit 1; }
grep -q 'deviation = <0xffffd120>' "$DTS_DIR/rtl9617c-pt1570-r10-rtw89.dts" \
  || { echo "ERROR: thermal deviation not fixed (boot-shutdown risk)" >&2; exit 1; }
! grep -q 'deviation = <0xfffcd120>' "$DTS_DIR/rtl9617c-pt1570-r10-rtw89.dts" \
  || { echo "ERROR: fatal thermal value still present" >&2; exit 1; }
grep -q 'reset-gpios = <&gpio_bank3 5 GPIO_ACTIVE_LOW>' "$DTS_DIR/rtl9617c-pt1570-r10-rtw89.dts" \
  || { echo "ERROR: &pcie0 reset-gpios lost after injection (5G WiFi invisible)" >&2; exit 1; }
grep -q 'reset-gpios = <&gpio_bank3 6 GPIO_ACTIVE_LOW>' "$DTS_DIR/rtl9617c-pt1570-r10-rtw89.dts" \
  || { echo "ERROR: &pcie1 reset-gpios lost after injection (2.4G WiFi invisible)" >&2; exit 1; }
# 2.4G 前端：R10 无外置 FEM → iFEM rfe-type 50；5G 仍为 RFE54。
awk '/wifi2g: wifi@0,0/{f=1} f && /realtek,rfe-type = <50>/{ok=1; exit} f && /^[[:space:]]*};/{exit} END{exit ok?0:1}' \
  "$DTS_DIR/rtl9617c-pt1570-r10-rtw89.dts" \
  || { echo "ERROR: DTS 2.4G wifi node must use rfe-type = <50> (R10 iFEM, 无外置 FEM)" >&2; exit 1; }
awk '/wifi5g: wifi@0,0/{f=1} f && /realtek,rfe-type = <54>/{ok=1; exit} f && /^[[:space:]]*};/{exit} END{exit ok?0:1}' \
  "$DTS_DIR/rtl9617c-pt1570-r10-rtw89.dts" \
  || { echo "ERROR: DTS 5G wifi node must keep rfe-type = <54>" >&2; exit 1; }
grep -q "path 'soc/f4325000.pcie" "$SRC/files/etc/config/wireless" \
  || { echo "ERROR: wireless overlay injection failed" >&2; exit 1; }
# NI WFO 缓冲池布局：上游 342e346caa 起改读 DT 属性 realtek,wifi-wfo-radios。
# R10 此前靠 compatible 里的 tianyi,tyfza1-2p5g 命中旧硬编码 gate；新 gate 下
# 必须显式声明 <2>，否则 NI 普通布局 + WFO 照常武装 = BID 踩踏（run100 死机组合）。
NI_QM="$SRC/target/linux/rtl9617c/files-6.18/drivers/net/ethernet/realtek/rtl9617c/ni/ni_qm.c"
[ -f "$NI_QM" ] || { echo "ERROR: ni_qm.c not found at $NI_QM" >&2; exit 1; }
grep -q 'realtek,wifi-wfo-radios' "$NI_QM" \
  || { echo "ERROR: upstream ni_qm.c lacks DT gate realtek,wifi-wfo-radios (baseline older than 342e346caa)" >&2; exit 1; }
grep -q 'realtek,wifi-wfo-radios = <2>;' "$DTS_DIR/rtl9617c-pt1570-r10-rtw89.dts" \
  || { echo "ERROR: DTS &ni must declare realtek,wifi-wfo-radios = <2> (NI/WFO layout mismatch)" >&2; exit 1; }
echo "  OK   NI WFO 布局 gate = DT realtek,wifi-wfo-radios = <2>"
# 灯 GPIO: 网友实机验证的 4GE R10 定义(gpio_bank0 全组)
for triple in 'LED_PPP_G 2 GPIO_ACTIVE_LOW' \
              'LED_PWR_G 11 GPIO_ACTIVE_HIGH' \
              'LED_FXS 12 GPIO_ACTIVE_HIGH' \
              'LED_EPHY0 4 GPIO_ACTIVE_LOW' \
              'LED_EPHY1 3 GPIO_ACTIVE_LOW' \
              'LED_EPHY2 1 GPIO_ACTIVE_LOW' \
              'LED_EPHY3 0 GPIO_ACTIVE_LOW' \
              'LED_WPS_G 5 GPIO_ACTIVE_HIGH' \
              'LED_USB0 7 GPIO_ACTIVE_HIGH' \
              'LED_USB1 6 GPIO_ACTIVE_LOW'; do
  lbl=${triple% * *}; rest=${triple#* }; pin=${rest% *}; pol=${rest#* }
  grep -A2 "label = \"$lbl\"" "$DTS_DIR/rtl9617c-pt1570-r10-rtw89.dts" \
    | grep -qE "gpios = <&gpio_bank0 $pin $pol>" \
    || { echo "ERROR: DTS 灯 $lbl 应为 gpio_bank0 $pin $pol（4GE R10 实机 pin）" >&2; exit 1; }
done
echo "  OK   R10 4GE 面板灯 GPIO 已核对（10 盏变更 + LOS/PON 未变）"
[ -f "$SRC/files/etc/uci-defaults/99-pt1570-r10-leds" ] \
  || { echo "ERROR: LED uci-defaults 未注入源树 files/etc/uci-defaults/" >&2; exit 1; }
echo "  all injections verified"
