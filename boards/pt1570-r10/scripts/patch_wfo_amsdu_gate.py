#!/usr/bin/env python3
"""Gate the WFO uplink shortcut per client by A-MSDU capability (PT1570-H10-CU).

Root cause (verified on-device 2026-12-13):
  crysister/rtl9617c-wfo@ d2a53a7f `wfo_sta_assoc()` unconditionally attaches
  every associated client to the PE0 uplink shortcut: it calls
  wfo_uplink_activate_peer_locked() and writes the 0x11a00 flag followed by
  wfo_route_peer(pe, macid, true). The decision only checks `ni_active &&
  peer_wifi_id`, and never looks at whether the client can aggregate A-MSDU.

  PE0's uplink path processes frames through the A-MSDU / BlockAck pipeline.
  A client whose `caps->max_amsdu_len == 0` (no A-MSDU support, e.g. the Intel
  card in SugarHP) gets pushed onto that aggregation shortcut anyway. Under
  bulk traffic the PE cannot obtain BlockAcks: pe0_ul no_ba/ooo climb sharply
  and the data flow stalls even though the WiFi association stays up. The
  source already acknowledges the distinction at line ~2855, where traffic
  updates skip the A-MSDU policy for peers with `caps.max_amsdu_len == 0` --
  only the shortcut activation path forgot to apply the same gate.

Fix (keeps WFO fully enabled):
  In `wfo_sta_assoc()`, skip the uplink shortcut for peers with no A-MSDU
  support. Do NOT write the 0x11a00 flag (=1), do NOT uplink-activate and do
  NOT route to the PE. Such a client's uplink frames then traverse the normal
  software bridge, while its downlink still uses PE1 hardware acceleration.
  wfo_uplink_arm()'s re-arm scan (line ~1035) relies on the 0x11a00 flag to
  re-activate peers, so keeping the flag 0 makes the bypass persistent.

Impact: only "clients without A-MSDU" lose the uplink shortcut. Their
downlink, all A-MSDU-capable clients (e.g. Xiaomi), 2.4G radio, and WFO module
loading are unchanged.

Usage: patch_wfo_amsdu_gate.py <path-to-openwrt-source-root>
"""
import pathlib
import sys

if len(sys.argv) < 2:
    raise SystemExit("usage: patch_wfo_amsdu_gate.py <src-root>")

src = pathlib.Path(sys.argv[1])

# The WFO kmod comes from the rtl9617c feed (crysister/rtl9617c-packages ->
# submodule crysister/rtl9617c-wfo). Accept a couple of layouts so the patcher
# is robust to OpenWrt feed path differences; fail loudly if none is present.
candidates = [
    src / "feeds/rtl9617c/rtl9617c-wfo/kmod/wfo.c",
    src / "feeds/rtl9617c-wfo/kmod/wfo.c",
    src / "package/kernel/rtl9617c-wfo/kmod/wfo.c",
]
target = next((p for p in candidates if p.is_file()), None)
if target is None:
    raise SystemExit(
        "ERROR: wfo.c not found under any of:\n  "
        + "\n  ".join(str(p) for p in candidates)
        + "\n(feeds update/install may not have materialized the rtl9617c-wfo submodule)"
    )

s = target.read_text(encoding="utf-8")

MARK = "PT1570_H10_CU_AMSDU_UPLINK_GATE"
if MARK in s:
    print("  INFO WFO A-MSDU uplink gate already applied")
    sys.exit(0)

# Anchor: the unconditional uplink activation block in wfo_sta_assoc().
old = (
    "\t\tif (pe->ni_active && !pe->uplink_armed)\n"
    "\t\t\twfo_uplink_arm(pe);\n"
    "\t\tmutex_lock(&pe->uplink_lock);\n"
    "\t\tpe->uplink_trigger_tids[macid] = trigger_tids;\n"
    "\t\twfo_uplink_activate_peer_locked(pe, macid);\n"
    "\t\tmutex_unlock(&pe->uplink_lock);\n"
    "\t\tif (pe->ni_active && pe->peer_wifi_id[macid]) {\n"
    "\t\t\tput_unaligned_le32(1, pe->tx.memory + 0x11a00 + macid * 4);\n"
    "\t\t\tdma_wmb();\n"
    "\t\t\twfo_route_peer(pe, macid, true);\n"
    "\t\t}\n"
)
new = (
    "\t\tif (pe->ni_active && !pe->uplink_armed)\n"
    "\t\t\twfo_uplink_arm(pe);\n"
    "\t\t/* " + MARK + " (2026-12-13): the PE0 uplink shortcut processes\n"
    "\t\t * frames through the A-MSDU / BlockAck pipeline. Clients without\n"
    "\t\t * A-MSDU support (caps->max_amsdu_len == 0, e.g. Intel cards) stall\n"
    "\t\t * under bulk traffic because the PE cannot get BlockAcks (no_ba/\n"
    "\t\t * ooo climb). Keep them off the shortcut: their uplink uses the\n"
    "\t\t * software bridge, downlink still uses PE1. Leaving the 0x11a00\n"
    "\t\t * flag at 0 also keeps wfo_uplink_arm()'s re-arm scan from pulling\n"
    "\t\t * them back in. This mirrors the A-MSDU gate already present at\n"
    "\t\t * the traffic-update path (~line 2855). */\n"
    "\t\tif (caps->max_amsdu_len) {\n"
    "\t\t\tmutex_lock(&pe->uplink_lock);\n"
    "\t\t\tpe->uplink_trigger_tids[macid] = trigger_tids;\n"
    "\t\t\twfo_uplink_activate_peer_locked(pe, macid);\n"
    "\t\t\tmutex_unlock(&pe->uplink_lock);\n"
    "\t\t\tif (pe->ni_active && pe->peer_wifi_id[macid]) {\n"
    "\t\t\t\tput_unaligned_le32(1, pe->tx.memory + 0x11a00 + macid * 4);\n"
    "\t\t\t\tdma_wmb();\n"
    "\t\t\t\twfo_route_peer(pe, macid, true);\n"
    "\t\t\t}\n"
    "\t\t}\n"
)

if old not in s:
    raise SystemExit(
        "ERROR: wfo_sta_assoc uplink activation anchor not found in "
        + str(target)
        + " -- upstream wfo.c changed; re-check before re-running"
    )

s = s.replace(old, new, 1)
target.write_text(s, encoding="utf-8", newline="\n")
print("  OK WFO A-MSDU uplink gate applied to " + str(target))
