#!/usr/bin/env python3
"""Static assertions for the PT1570-R10 rtw89 experimental firmware build.

Run from the workflow after Clone/Apply/Configure. Exits 1 on any failure.
Updated 2026-11-29 for rolling refactor HEAD (rtw89 AP-firmware split plus
multi-BSS/txpower/SER/ACS/MACID-sleep fixes) and for the thermal/port/MAC
regressions that bricked the 2026-11-22 firmware.
"""
import os
import sys

SRC = os.environ.get("SRC_DIR", ".")
ASSETS = os.environ.get("ASSET_DIR",
                        os.environ.get("GITHUB_WORKSPACE", "."))
ROOT = os.environ.get("GITHUB_WORKSPACE",
                      os.path.dirname(os.path.dirname(ASSETS)))

errors = []


def check(cond, msg):
    if cond:
        print("  OK   " + msg)
    else:
        errors.append(msg)
        print("  FAIL " + msg, file=sys.stderr)


def read(path):
    try:
        with open(path, encoding="utf-8", errors="ignore") as f:
            return f.read()
    except Exception:
        return ""


cfg = read(os.path.join(SRC, "target/linux/rtl9617c/config-6.18"))
dtsi = read(os.path.join(SRC, "target/linux/rtl9617c/dts/rtk-taurus.dtsi"))
dts = read(os.path.join(SRC, "target/linux/rtl9617c/dts/rtl9617c-pt1570-r10-rtw89.dts"))
mk = read(os.path.join(SRC, "target/linux/rtl9617c/image/Makefile"))
plat = read(os.path.join(SRC, "target/linux/rtl9617c/base-files/lib/upgrade/platform.sh"))
dotconfig = read(os.path.join(SRC, ".config"))
feeds = read(os.path.join(SRC, "feeds.conf.default"))
realtek_mk = read(os.path.join(SRC, "package/kernel/mac80211/realtek.mk"))

print("=== verify-r10-rtw89-exp.py (rolling refactor HEAD) ===")

# 1) New upstream rtw89 layout: AP firmware package + mac80211 patches.
check(os.path.isfile(os.path.join(SRC, "package/firmware/rtw89-ap-firmware/Makefile")),
      "upstream rtw89-ap-firmware package present")
# 2026-12-03 refactor renamed 100/101/102/103 -> 104/105/111/121 and added
# a WFO patch 132; accept either naming so pinned older SHAs still verify.
for n, names in enumerate([
    ("104-wifi-rtw89-ap-firmware-variant.patch", "100-wifi-rtw89-ap-firmware-variant.patch"),
    ("105-wifi-rtw89-factory-calibration.patch", "101-wifi-rtw89-factory-calibration.patch"),
    ("111-wifi-rtw89-8852c-ap-firmware-support.patch", "102-wifi-rtw89-8852c-ap-firmware-support.patch"),
    ("121-wifi-rtw89-add-8192xbe.patch", "103-wifi-rtw89-add-8192xbe.patch"),
], start=1):
    check(any(os.path.isfile(os.path.join(
        SRC, "package/kernel/mac80211/patches/rtl", name)) for name in names),
        "mac80211 rtw89 patch %d present" % n)
check("KernelPackage/rtw89-8192xbe" in realtek_mk,
      "realtek.mk has rtw89-8192xbe kernel package")
check("CONFIG_RTW89_8192XBE=y" not in cfg,
      "old built-in CONFIG_RTW89_8192XBE removed from target config")

# 2) Critical thermal guard -- this exact value bricked the device in run#3.
check("deviation = <0xffffd120>" in dts,
      "DTS thermal deviation 0xffffd120 (-12C, upstream 43c48a4c16)")
check("deviation = <0xfffcd120>" not in dts,
      "DTS has no fatal 0xfffcd120 (-208.6C critical-trip) value")

# 3) WiFi DT chain: PCIe port nodes, AP firmware, RFE type, factory calibration.
check("pcie0_port:" in dtsi and "pcie1_port:" in dtsi,
      "DTSI exposes pcie0_port/pcie1_port (baseline >= 2df200550b73)")
# CRITICAL (2026-11-26): without PERST# reset-gpios the WiFi cards never leave
# reset, PCIe link stays in LTSSM POLL_COMPLIANCE and NO card is ever enumerated
# (iw dev empty, hostapd never starts). This exact omission made WiFi invisible.
check("reset-gpios = <&gpio_bank3 5 GPIO_ACTIVE_LOW>" in dts,
      "DTS &pcie0 has reset-gpios bank3 pin5 (5G PERST# deassert)")
check("reset-gpios = <&gpio_bank3 6 GPIO_ACTIVE_LOW>" in dts,
      "DTS &pcie1 has reset-gpios bank3 pin6 (2.4G PERST# deassert)")
check("irq-affinity = <1>" in dts and "irq-affinity = <2>" in dts,
      "DTS PCIe IRQ affinity pinned for both radios")
check("&pcie0_port" in dts and "wifi5g: wifi@0,0" in dts,
      "5G wifi node attached to &pcie0_port")
check("&pcie1_port" in dts and "wifi2g: wifi@0,0" in dts,
      "2.4G wifi node attached to &pcie1_port")
check("pci10ec,c852" in dts, "DTS 5G node pci10ec,c852")
check("pci10ec,0192" in dts, "DTS 2.4G node pci10ec,0192")
check("realtek,ap-firmware" in dts, "DTS requests AP firmware variant")


def node_block(text, head):
    i = text.find(head)
    if i < 0:
        return ""
    j = text.find("};", i)
    return text[i:j] if j > 0 else text[i:]


# 2026-12-05: R10 has no external 2.4G front end (unlike tianyi-tyfza1), so the
# 8192XB must use the iFEM table set (rfe 50). 5G stays on the eFEM RFE54 set.
check("realtek,rfe-type = <50>" in node_block(dts, "wifi2g: wifi@0,0"),
      "DTS 2.4G node rfe-type = <50> (R10 iFEM, no external FEM)")
check("realtek,rfe-type = <54>" in node_block(dts, "wifi5g: wifi@0,0"),
      "DTS 5G node rfe-type = <54>")
# Single shared 140 patch for R10 + H10-CU.  Upstream 70a945a moved the
# AP-FW limit-table clear into __rtw89_set_channel(); we only extend the
# helper to iFEM.  Assert the canonical asset and the injected copy agree.
canonical = os.path.join(ASSETS, "..", "..", "scripts", "patches-shared",
                         "140-wifi-rtw89-8192xb-ifem-txpwr-limit.patch")
check(os.path.isfile(canonical),
      "canonical shared 140 patch exists in scripts/patches-shared")
txpwr_fix = read(os.path.join(SRC, "package/kernel/mac80211/patches/rtl",
                              "140-wifi-rtw89-8192xb-ifem-txpwr-limit.patch"))
check("rtw89_is_8192xb_ifem" in txpwr_fix
      and "rtw89_ap_fw_use_byr_txpwr" in txpwr_fix
      and "rtw89_core_set_chip_txpwr(rtwdev);" not in txpwr_fix,
      "shared patch 140 injected (new 131 baseline, no start_ap re-apply hack)")
# 2026-12-05: XTAL 保留改为 DTB 属性机制（上游 6d3f9b8 把 113/123 折进
# 111/121）。断言上游 111/121 含 of_property_read_bool gate，且注入后的
# DTS 两节点声明了对应属性；旧的 113/123 补丁在本基线已不存在。
for xtal_patch, gate in [
    ("111-wifi-rtw89-8852c-ap-firmware-support.patch", "realtek,preserve-xtal-si-ctrl"),
    ("121-wifi-rtw89-add-8192xbe.patch", "realtek,preserve-xtal-trim"),
]:
    xp = read(os.path.join(SRC, "package/kernel/mac80211/patches/rtl", xtal_patch))
    check(gate in xp and "of_property_read_bool" in xp,
          "upstream %s carries DTB XTAL gate '%s'" % (xtal_patch, gate))
check("realtek,preserve-xtal-si-ctrl" in node_block(dts, "wifi5g: wifi@0,0"),
      "DTS 5G node declares realtek,preserve-xtal-si-ctrl")
check("realtek,preserve-xtal-trim" in node_block(dts, "wifi2g: wifi@0,0"),
      "DTS 2.4G node declares realtek,preserve-xtal-trim")
check(dts.count("wifi-calibration@") >= 2,
      "DTS has two wifi-calibration cells")
check("wifi-calibration@2000" in dts and "wifi-calibration@3000" in dts,
      "DTS calibration offsets 0x2000/0x3000 (R10 TYFC0003)")
check('volname = "factory"' in dts, "DTS factory UBI volume")
check(dts.count("nvmem-cells = <&wifi_cal_") >= 2,
      "DTS wifi nodes bind calibration nvmem cells")
# 2026-12-06: WFO hard-hang root cause — reserved-memory must carry the
# pe-atu-shadow no-map region so PE0/PE1 ATU windows never clobber Linux
# skb/DMA pools (TYFZA1 / upstream have this node; our exp variant was
# missing it and locked up on WiFi traffic).
check("pe-atu-shadow@fc00000" in dts and "0x0fc00000" in dts
      and "0x1fc00000" in dts and "no-map;" in dts,
      "DTS reserved-memory has pe-atu-shadow no-map (WFO ATU window isolation)")

# 2026-12-07: 上游 342e346caa 起 NI 的 WFO 缓冲池布局改由 DT 属性
# realtek,wifi-wfo-radios 决定（旧的 compatible 硬编码 gate 已删）。132 补丁的
# rtw89_wfo_init() 仍只按 chip_id 武装 WFO，所以本板 DTS 必须声明 <2>，
# 否则 NI 退回普通布局、WFO RX 的 BID 与 LAN 深队列踩踏（run100 死机组合）。
ni_qm = read(os.path.join(
    SRC, "target/linux/rtl9617c/files-6.18/drivers/net/ethernet/realtek/"
         "rtl9617c/ni/ni_qm.c"))
check("realtek,wifi-wfo-radios" in ni_qm,
      "upstream ni_qm.c gates the WFO pool layout on DT realtek,wifi-wfo-radios")
check("realtek,wifi-wfo-radios = <2>;" in dts,
      "DTS &ni declares realtek,wifi-wfo-radios = <2> (NI/WFO layout aligned)")

# 4) LAN ports: 0..3 + per-port MAC binding (upstream e23dc7d6fb/8eb4e46287).
for i in range(4):
    check(("port@%d {" % i) in dts, "DTS port@%d present" % i)
for i in range(1, 5):
    check(("nvmem-cells = <&base_mac %d>" % i) in dts,
          "DTS LAN port binds base_mac %d" % i)

# 5) Profile + board whitelist.
check("youhua_pt1570_r10_rtw89_exp" in mk, "image/Makefile device profile")
check("DEVICE_DTS := rtl9617c-pt1570-r10-rtw89" in mk, "image/Makefile DTS ref")
check("kmod-rtw89-8852ce" in mk and "kmod-rtw89-8192xbe" in mk,
      "image/Makefile installs both rtw89 chip packages")
check("rtl8852ce-ap-firmware" in mk, "image/Makefile installs AP firmware")
check("youhua,pt1570-r10-rtw89-exp" in plat, "platform.sh board whitelist")
check("youhua,pt1570-r10-rtw89-exp" in read(
    os.path.join(SRC, "target/linux/rtl9617c/base-files/etc/board.d/02_network")),
    "board registered in board.d/02_network (network config generated)")

# 6.5) LED triggers: custom board_name is not matched by upstream 01_leds,
# so our uci-defaults must create the netdev triggers and power LED explicitly.
led_script = os.path.join(ASSETS, "files/etc/uci-defaults/99-pt1570-r10-leds")
check(os.path.isfile(led_script),
      "LED uci-defaults present (board_name 不匹配上游 01_leds)")
led = read(led_script)
check("LED_PWR_G" in led and "default='1'" in led,
      "LED script forces power LED on")
# 2026-12-05 修正：MAC port 与面板丝印相反，LED_EPHY 也跟随 MAC port，
# 因此 netdev 名与 EPHY 编号必须反向绑定：lan1->EPHY3 .. lan4->EPHY0。
for n in range(4):
    ephy = 3 - n
    lan = n + 1
    check(("set system.led_r10_lan%d.sysfs='LED_EPHY%d'" % (lan, ephy)) in led
          and ("set system.led_r10_lan%d.dev='lan%d'" % (lan, lan)) in led,
          "LED script binds lan%d to LED_EPHY%d (reversed vs panel)" % (lan, ephy))

# The static asset check above is not enough: the 2026-12-03 build proved the
# script existed in the repo but was never copied into <source>/files/, so the
# image shipped with no LED fix at all. Assert the injected copy as well.
src_led = os.path.join(SRC, "files/etc/uci-defaults/99-pt1570-r10-leds")
check(os.path.isfile(src_led),
      "LED uci-defaults injected into source files/ (镜像可见)")
check(read(src_led) == led,
      "injected LED uci-defaults matches asset content")

# 6) External feed URL typo in upstream feeds.conf.default must be corrected.
check("crysister/rtl9617c-packages.git" in feeds,
      "feed URL corrected to crysister/rtl9617c-packages.git")
check("cryster/rtl9617c-packages.git" not in feeds,
      "upstream typo cryster/... not present")

# 7) .config user-space + ccache settings (only when .config is non-empty).
if dotconfig.strip():
    required = [
        "CONFIG_TARGET_rtl9617c_generic_DEVICE_youhua_pt1570_r10_rtw89_exp=y",
        "CONFIG_PACKAGE_kmod-rtw89-pci=y",
        "CONFIG_PACKAGE_kmod-rtw89-8852ce=y",
        "CONFIG_PACKAGE_kmod-rtw89-8192xbe=y",
        "CONFIG_PACKAGE_kmod-rtl9617c-wfo=y",
        "CONFIG_PACKAGE_rtl8852ce-ap-firmware=y",
        "CONFIG_PACKAGE_rtl8192xbe-ap-firmware=y",
        "CONFIG_PACKAGE_wpad-openssl=y",
        "CONFIG_PACKAGE_hostapd-common=y",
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

# 8) No private driver assets injected into source.
priv = os.path.join(SRC, "board/wifi/rtl_ax_ap")
check(not os.path.exists(priv), "no private rtl_ax_ap source in tree")

# 9) APK repository signing keys (both OpenWrt snapshot and ImmortalWrt).
assets_keys = os.path.join(ROOT, "scripts/apk-keys")
for key in ("openwrt-snapshots.pem", "immortalwrt-25.12.pem",
            "openwrt-25.12.pem"):
    kp = os.path.join(assets_keys, key)
    check(os.path.isfile(kp) and os.path.getsize(kp) > 100,
          "apk key asset %s present" % key)
    ktext = read(kp)
    check("-----BEGIN PUBLIC KEY-----" in ktext and "-----END PUBLIC KEY-----" in ktext,
          "apk key asset %s is valid PEM" % key)

if errors:
    print("\n%d assertion(s) FAILED:" % len(errors), file=sys.stderr)
    for e in errors:
        print("  - " + e, file=sys.stderr)
    sys.exit(1)
print("\nALL ASSERTIONS PASSED")
