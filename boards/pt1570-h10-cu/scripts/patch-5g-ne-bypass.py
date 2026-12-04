#!/usr/bin/env python3
"""Bypass NE hardware offload on the H10-CU 5GHz radio.

Evidence (2026-12-04 on-device):
  - Both radios get NE offload ports: phy1-ap0(5G)=ID1, phy0-ap0(2.4G)=ID2.
  - After `wifi reload`, ONLY the 5G port re-registers repeatedly
    (`native NE Wi-Fi interface ID1 registered` in a loop), and the 5G
    netdev's TX/RX counters freeze (TX delta=0, RX=0, hostapd status empty).
  - 2.4G (8192XB) stays healthy with the same offload code.
  - R10 (same firmware/DTS/WFO patches) connects on 5G -> not a generic
    WFO bug, specific to H10-CU's 8852C + NE attach interaction.

Fix: on H10-CU only (of_machine_is_compatible exact match), do not attach
the 5GHz netdev to the NE offload datapath; let it use the normal mac80211
path. Scoped by board compatible so R10 and other boards are untouched,
and by band so the healthy 2.4G offload is preserved. Removing the
apply.sh call fully reverts it.
"""
import pathlib
import sys

src = pathlib.Path(sys.argv[1])
target = (src / "target/linux/rtl9617c/files-6.18/drivers/net/ethernet/"
          "realtek/rtl9617c/rtl9617c-wifi.c")
s = target.read_text(encoding="utf-8")

if "PT1570_H10_CU_5G_NE_BYPASS" in s:
    print("  INFO 5G NE bypass already applied")
    sys.exit(0)

# 1) Ensure <linux/of.h> is included for of_machine_is_compatible().
inc_anchor = "#include <net/cfg80211.h>\n"
if "#include <linux/of.h>\n" not in s:
    if inc_anchor not in s:
        raise SystemExit("ERROR: 5G NE bypass: cfg80211 include anchor not found")
    s = s.replace(inc_anchor, "#include <linux/of.h>\n" + inc_anchor, 1)

# 2) Gate the NE attach in wifi_event() for H10-CU 5GHz only.
old = (
    "\tif (!wifi_ni || !netdev->ieee80211_ptr)\n"
    "\t\treturn NOTIFY_DONE;\n"
    "\tsupported = netdev->ieee80211_ptr->iftype == NL80211_IFTYPE_AP ||\n"
    "\t\t    netdev->ieee80211_ptr->iftype == NL80211_IFTYPE_STATION;\n"
)
new = (
    "\tif (!wifi_ni || !netdev->ieee80211_ptr)\n"
    "\t\treturn NOTIFY_DONE;\n"
    "/* PT1570_H10_CU_5G_NE_BYPASS (2026-12-04): the 8852C 5G NE offload\n"
    " * port re-attaches in a loop and freezes TX/RX on this board. Skip\n"
    " * the NE datapath for 5GHz here so it runs the normal mac80211 path.\n"
    " * Scoped by board compatible (R10 unaffected) and by 5GHz band\n"
    " * (healthy 2.4G offload preserved). Only gate the add-up path: DOWN\n"
    " * and UNREGISTER must still run so any live port can be cleaned up.\n"
    " * Remove to fully revert. */\n"
    "\t{\n"
    "\t\tstruct wiphy *wiphy = netdev->ieee80211_ptr->wiphy;\n"
    "\t\tbool skip_5g = of_machine_is_compatible(\n"
    "\t\t\t\"youhua,pt1570-h10-cu-rtw89-exp\") && wiphy &&\n"
    "\t\t\tIS_ENABLED(CONFIG_CFG80211) &&\n"
    "\t\t\twiphy->bands[NL80211_BAND_5GHZ];\n"
    "\t\tif (skip_5g && (event == NETDEV_REGISTER || event == NETDEV_UP))\n"
    "\t\t\treturn NOTIFY_DONE;\n"
    "\t}\n"
    "\tsupported = netdev->ieee80211_ptr->iftype == NL80211_IFTYPE_AP ||\n"
    "\t\t    netdev->ieee80211_ptr->iftype == NL80211_IFTYPE_STATION;\n"
)
if old not in s:
    raise SystemExit("ERROR: 5G NE bypass: wifi_event anchor not found")
s = s.replace(old, new, 1)

target.write_text(s, encoding="utf-8", newline="\n")
print("  OK 5G NE offload bypass applied (H10-CU 5GHz -> mac80211 path)")
