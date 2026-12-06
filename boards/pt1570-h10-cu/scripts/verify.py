#!/usr/bin/env python3
"""Static verification for the PT1570-H10-CU rtw89 experimental firmware build.

Updated 2026-11-29 for rolling refactor HEAD: rtw89 lives in mac80211
backports modules with
dedicated AP firmware packages; the old 741/742 kernel patches are obsolete.
"""
import os
import pathlib
import sys

SRC = pathlib.Path(os.environ.get("SRC_DIR", "."))
ASSETS = pathlib.Path(os.environ.get(
    "ASSET_DIR", os.environ.get("GITHUB_WORKSPACE", ".")))
ROOT = pathlib.Path(os.environ.get(
    "GITHUB_WORKSPACE", ASSETS.parent.parent))

errors = []


def check(cond, msg):
    if cond:
        print("  OK   " + msg)
    else:
        errors.append(msg)
        print("  FAIL " + msg, file=sys.stderr)


def read(path):
    try:
        return pathlib.Path(path).read_text(encoding="utf-8", errors="ignore")
    except Exception:
        return ""


cfg = read(SRC / "target/linux/rtl9617c/config-6.18")
dotconfig = read(SRC / ".config")
dtsi = read(SRC / "target/linux/rtl9617c/dts/rtk-taurus.dtsi")
dts = read(ASSETS / "board/dts/rtl9617c-pt1570-h10-cu-rtw89.dts")
mk = read(SRC / "target/linux/rtl9617c/image/Makefile")
plat = read(SRC / "target/linux/rtl9617c/base-files/lib/upgrade/platform.sh")
board_d = read(SRC / "target/linux/rtl9617c/base-files/etc/board.d/02_network")
wireless = read(ASSETS / "files/etc/config/wireless")
realtek_mk = read(SRC / "package/kernel/mac80211/realtek.mk")
fw_dir = SRC / "target/linux/rtl9617c/embedded-firmware/rtw89"

print("=== verify-h10-cu-rtw89-exp.py (rolling refactor HEAD) ===")

# 1) New upstream rtw89 layout: AP firmware package + mac80211 patches.
check((SRC / "package/firmware/rtw89-ap-firmware/Makefile").is_file(),
      "upstream rtw89-ap-firmware package present")
# 2026-12-03 refactor renamed 100/101/102/103 -> 104/105/111/121 and added
# a WFO patch 132; accept either naming so pinned older SHAs still verify.
for names in [
    ("104-wifi-rtw89-ap-firmware-variant.patch", "100-wifi-rtw89-ap-firmware-variant.patch"),
    ("105-wifi-rtw89-factory-calibration.patch", "101-wifi-rtw89-factory-calibration.patch"),
    ("111-wifi-rtw89-8852c-ap-firmware-support.patch", "102-wifi-rtw89-8852c-ap-firmware-support.patch"),
    ("121-wifi-rtw89-add-8192xbe.patch", "103-wifi-rtw89-add-8192xbe.patch"),
]:
    check(any((SRC / "package/kernel/mac80211/patches/rtl" / n).is_file() for n in names),
          "mac80211 rtw89 patch present: " + "/".join(names))
wfo = SRC / "package/kernel/mac80211/patches/rtl/132-wifi-rtw89-rtl9617c-wfo.patch"
if wfo.is_file():
    print("  INFO rtw89 WFO RX-path fixes present (2026-12-03 refactor)")
check("KernelPackage/rtw89-8192xbe" in realtek_mk,
      "realtek.mk has rtw89-8192xbe kernel package")
check("CONFIG_RTW89_8192XBE=y" not in cfg
      and "CONFIG_RTW89_8852CE=y" not in cfg,
      "old built-in CONFIG_RTW89_* removed from target config")

# 2) Thermal guard -- keep the measured -12C correction.
check("deviation = <0xffffd120>" in dts,
      "DTS thermal deviation 0xffffd120 (-12C)")
check("deviation = <0xfffcd120>" not in dts,
      "DTS has no fatal 0xfffcd120 value")

# 3) WiFi DT chain.
check("pcie0_port:" in dtsi and "pcie1_port:" in dtsi,
      "DTSI exposes pcie0_port/pcie1_port")
check("&pcie0_port" in dts and "wifi5g: wifi@0,0" in dts,
      "5G wifi node attached to &pcie0_port")
check("&pcie1_port" in dts and "wifi2g: wifi@0,0" in dts,
      "2.4G wifi node attached to &pcie1_port")
check("pci10ec,c852" in dts, "DTS 5G node pci10ec,c852")
check("pci10ec,0192" in dts, "DTS 2.4G node pci10ec,0192")
check("realtek,ap-firmware" in dts, "DTS requests AP firmware variant")
# 2026-12-05: H10-CU 2.4G (RTL8192XB) also has no external FEM like R10, so it
# must use the iFEM rfe 50 tables; 5G (8852C) stays eFEM RFE54. Mismatch would
# leave the CN 2.4G CCK capped at 15 dBm.
def _node(text, label):
    i = text.find(label)
    if i < 0:
        return ""
    j = text.find("};", i)
    return text[i:j if j > 0 else len(text)]

check("realtek,rfe-type = <50>" in _node(dts, "wifi2g: wifi@0,0"),
      "DTS 2.4G node rfe-type = <50> (H10-CU iFEM, no external FEM)")
check("realtek,rfe-type = <54>" in _node(dts, "wifi5g: wifi@0,0"),
      "DTS 5G node rfe-type = <54> (eFEM)")
# Single shared 140 patch: upstream 70a945a moved the AP-FW limit-table
# clear into __rtw89_set_channel(); we only extend the helper to iFEM.
shared_patch = ASSETS / "../../scripts/patches-shared/140-wifi-rtw89-8192xb-ifem-txpwr-limit.patch"
check(shared_patch.is_file(),
      "canonical shared 140 patch exists in scripts/patches-shared")
txpwr_fix = read(SRC / "package/kernel/mac80211/patches/rtl" /
                 "140-wifi-rtw89-8192xb-ifem-txpwr-limit.patch")
check("rtw89_is_8192xb_ifem" in txpwr_fix
      and "rtw89_ap_fw_use_byr_txpwr" in txpwr_fix
      and "rtw89_core_set_chip_txpwr(rtwdev);" not in txpwr_fix,
      "shared patch 140 injected (new 131 baseline, no start_ap re-apply hack)")
# 2026-12-05: XTAL 保留改为 DTB 属性机制（上游 6d3f9b8 把 113/123 折进
# 111/121）。断言上游 111/121 含 DTB gate + 本板 DTS 两节点声明属性。
for xtal_patch, gate in [
    ("111-wifi-rtw89-8852c-ap-firmware-support.patch", "realtek,preserve-xtal-si-ctrl"),
    ("121-wifi-rtw89-add-8192xbe.patch", "realtek,preserve-xtal-trim"),
]:
    xp = read(SRC / "package/kernel/mac80211/patches/rtl" / xtal_patch)
    check(gate in xp and "of_property_read_bool" in xp,
          "upstream %s carries DTB XTAL gate '%s'" % (xtal_patch, gate))
check("realtek,preserve-xtal-si-ctrl" in _node(dts, "wifi5g: wifi@0,0"),
      "DTS 5G node declares realtek,preserve-xtal-si-ctrl")
check("realtek,preserve-xtal-trim" in _node(dts, "wifi2g: wifi@0,0"),
      "DTS 2.4G node declares realtek,preserve-xtal-trim")
check(dts.split('compatible =')[1].split(';')[0].strip().startswith(
      '"youhua,pt1570-h10-cu-rtw89-exp"'),
      "DTS board_name stays first (board.d/01_leds matches on first compatible)")
check("irq-affinity = <1>" in dts and "irq-affinity = <2>" in dts,
      "DTS pins PCIe MSI affinity to CPU1/CPU2")
check(dts.count("wifi-calibration@") >= 2,
      "DTS has two wifi-calibration cells")
check("wifi-calibration@2000" in dts and "wifi-calibration@3000" in dts,
      "DTS calibration offsets 0x2000/0x3000")
check('volname = "factory"' in dts, "DTS factory UBI volume")
check(dts.count("nvmem-cells = <&wifi_cal_") >= 2,
      "DTS wifi nodes bind calibration nvmem cells")
# 2026-12-06: WFO hard-hang root cause — reserved-memory must carry the
# pe-atu-shadow no-map region so PE0/PE1 ATU windows never clobber Linux
# skb/DMA pools (TYFZA1 / upstream H10-CU have this node; our exp variant
# was missing it and locked up on WiFi traffic).
check("pe-atu-shadow@fc00000" in dts and "0x0fc00000" in dts
      and "0x1fc00000" in dts and "no-map;" in dts,
      "DTS reserved-memory has pe-atu-shadow no-map (WFO ATU window isolation)")

# 2026-12-06: the actual hard-hang root cause. Upstream ni_qm.c gates the WFO
# buffer-pool layout (DDR bufs 9292 / BID base 7092) on TYFZA1 only, but the
# 132 patch enables the WFO datapath by chip_id with no board check. On H10-CU
# the two disagreed, so WFO RX wrote into BID ranges sized for the non-WFO
# layout and collided with the LAN deep queue under wired load.
# Verified on-device: unloading rtl9617c_wfo alone makes the hang disappear.
ni_qm = read(SRC / "target/linux/rtl9617c/files-6.18/drivers/net/ethernet/"
             "realtek/rtl9617c/ni/ni_qm.c")
check("youhua,pt1570-h10-cu-rtw89-exp" in ni_qm,
      "ni_qm.c WFO gate covers h10-cu-rtw89-exp (NI/WFO layout aligned)")
check("tianyi,tyfza1-2p5g" in ni_qm,
      "ni_qm.c WFO gate still covers upstream TYFZA1")

# 2026-12-06: 93-pt1570-h10-cu-leds existed since 2026-12-04 but was never
# injected (rtw89 boards have no blanket `cp -a files/.`; H10-CU apply.sh only
# copied wireless + apk/keys), so the three panel-LED faults were still live.
check((SRC / "files/etc/uci-defaults/93-pt1570-h10-cu-leds").is_file(),
      "panel LED uci-defaults injected into rootfs files/")

# 4) Early firmware fallback + regulatory database.
check('CONFIG_EXTRA_FIRMWARE="rtw89/rtw8852c_fw.bin' in cfg,
      "rtw89 fallback firmware baked into kernel")
check("CONFIG_EXTRA_FIRMWARE=.*regulatory.db" in cfg
      or ("CONFIG_EXTRA_FIRMWARE=" in cfg and "regulatory.db" in cfg),
      "regulatory.db baked into kernel")
for name in ("rtw8852c_fw.bin", "rtw8192xb_fw.bin"):
    check((fw_dir / name).is_file() and (fw_dir / name).stat().st_size > 0,
          "fallback firmware blob present: " + name)
# run28: blobs must NOT be packaged into base-files, else apk aborts with
# "trying to overwrite ... owned by base-files" vs wireless-regdb /
# rtl8852ce-firmware (H10 run18 failure).
bf_fw = SRC / "target/linux/rtl9617c/base-files/lib/firmware"
for name in ("regulatory.db", "regulatory.db.p7s", "rtw89/rtw8852c_fw.bin"):
    check(not (bf_fw / name).exists(),
          "no base-files firmware conflict: " + name)

# 5) Profile, board whitelist and device packages.
check("youhua_pt1570_h10_cu_rtw89_exp" in mk, "image/Makefile device profile")
check("DEVICE_DTS := rtl9617c-pt1570-h10-cu-rtw89" in mk,
      "image/Makefile DTS ref")
check("kmod-rtw89-8852ce" in mk and "kmod-rtw89-8192xbe" in mk,
      "image/Makefile installs both rtw89 chip packages")
check("rtl8852ce-ap-firmware" in mk and "rtl8192xbe-ap-firmware" in mk,
      "image/Makefile installs both AP firmware packages")
check("youhua,pt1570-h10-cu-rtw89-exp" in plat,
      "platform.sh board whitelist")
check("youhua,pt1570-h10-cu-rtw89-exp" in board_d,
      "board.d/02_network registration")

# 6) H10-CU wireless overlay: avoid DFS auto and keep 5G on br-lan.
check("option channel '36'" in wireless and "option htmode 'HE80'" in wireless,
      "wireless overlay pins 5G to non-DFS channel 36 / HE80")
check("option channel '6'" in wireless and "option htmode 'HE40'" in wireless,
      "wireless overlay pins 2.4G to channel 6 / HE40")
check(wireless.count("option network 'lan'") >= 2,
      "both SSIDs are attached to br-lan")

# 7) .config assertions (only when .config is non-empty).
if dotconfig.strip():
    required = [
        "CONFIG_TARGET_rtl9617c_generic_DEVICE_youhua_pt1570_h10_cu_rtw89_exp=y",
        "CONFIG_PACKAGE_kmod-rtw89-pci=y",
        "CONFIG_PACKAGE_kmod-rtw89-8852ce=y",
        "CONFIG_PACKAGE_kmod-rtw89-8192xbe=y",
        "CONFIG_PACKAGE_kmod-rtl9617c-wfo=y",
        "CONFIG_PACKAGE_rtl8852ce-ap-firmware=y",
        "CONFIG_PACKAGE_rtl8192xbe-ap-firmware=y",
        "CONFIG_DRIVER_11AC_SUPPORT=y",
        "CONFIG_DRIVER_11AX_SUPPORT=y",
        "CONFIG_PACKAGE_wpad-openssl=y",
        "CONFIG_PACKAGE_hostapd-common=y",
        "CONFIG_PACKAGE_wifi-scripts=y",
        "CONFIG_WIFI_SCRIPTS_UCODE=y",
        "CONFIG_PACKAGE_iw=y",
        "CONFIG_PACKAGE_fitblk=y",
        "CONFIG_PACKAGE_rtl9617c-pon-control=y",
        "CONFIG_PACKAGE_luci-app-rtl9617c-pon=y",
        "CONFIG_DEVEL=y",
        "CONFIG_CCACHE=y",
        'CONFIG_CCACHE_DIR="/mnt/build_wrt/.ccache"',
    ]
    for sym in required:
        check(sym in dotconfig, ".config " + sym)
    check("CONFIG_PACKAGE_kmod-rtl-ax-ap=y" not in dotconfig
          and "rtl_ax_ap" not in dotconfig,
          "no private rtl_ax_ap in .config")

# 8) APK repository signing keys.
for key in ("openwrt-snapshots.pem", "immortalwrt-25.12.pem",
            "openwrt-25.12.pem"):
    kp = ROOT / "scripts/apk-keys" / key
    check(kp.is_file() and kp.stat().st_size > 100,
          "apk key asset present: " + key)
    ktext = read(kp)
    check("-----BEGIN PUBLIC KEY-----" in ktext
          and "-----END PUBLIC KEY-----" in ktext,
          "apk key asset is valid PEM: " + key)

if errors:
    print("\n%d assertion(s) FAILED:" % len(errors), file=sys.stderr)
    for e in errors:
        print("  - " + e, file=sys.stderr)
    sys.exit(1)
print("\nALL ASSERTIONS PASSED")
