#!/usr/bin/env python3
"""Gate the WFO uplink shortcut per client by A-MSDU offload capability (V2).

V1 (2026-12-13 release 125 candidate) gated only wfo_sta_assoc() on
caps->max_amsdu_len and was insufficient:

  1. The decisive capability is caps->max_amsdu_subframes, not max_amsdu_len.
     The Intel client has max_amsdu_subframes <= 1, which makes
     rtl_ax_amsdu_queue_policy() return 0 (seen on device as
     `peer[...] amsdu=00000000`), while max_amsdu_len can still be nonzero.
  2. wfo_key() re-arms the uplink states after the 4-way handshake.
  3. wfo_vif_up() re-activates every authorized peer on that VIF and writes
     the 0x11a00 NI-route flag back to 1.

V2 therefore:
  - gates wfo_sta_assoc() on `max_amsdu_len && max_amsdu_subframes > 1`;
  - skips wfo_key() uplink activation when the peer's AMSDU policy is 0;
  - skips wfo_vif_up() NI-route refresh for peers whose AMSDU policy is 0;
  - explicitly clears the 0x11a00 flag / route for gated peers at assoc and
    vif-up so re-arm scans cannot pull them back in.

Only the uplink shortcut for peers without A-MSDU offload is bypassed.
Downlink PE1, A-MSDU-capable clients, 2.4G and WFO module loading are intact.

Usage: patch_wfo_amsdu_gate_v2.py <path-to-openwrt-source-root>
"""
import pathlib
import sys

if len(sys.argv) < 2:
    raise SystemExit("usage: patch_wfo_amsdu_gate_v2.py <src-root>")

src = pathlib.Path(sys.argv[1])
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
    )

s = target.read_text(encoding="utf-8")
MARK = "PT1570_H10_CU_AMSDU_UPLINK_GATE_V2"
if MARK in s:
    print("  INFO WFO A-MSDU uplink gate V2 already applied")
    sys.exit(0)


def replace_once(old, new, label):
    global s
    if s.count(old) != 1:
        raise SystemExit(
            "ERROR: anchor %s found %d times in %s" % (label, s.count(old), target)
        )
    s = s.replace(old, new, 1)
    print("  patched " + label)


# ---- 1) wfo_sta_assoc(): gate by subframes, clear stale NI route ----
old_assoc = (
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
new_assoc = (
    "\t\tif (pe->ni_active && !pe->uplink_armed)\n"
    "\t\t\twfo_uplink_arm(pe);\n"
    "\t\t/* " + MARK + " (2026-12-13): gate the PE0 uplink shortcut by\n"
    "\t\t * A-MSDU offload capability. max_amsdu_subframes <= 1 makes\n"
    "\t\t * rtl_ax_amsdu_queue_policy() return 0 (peer amsdu=00000000);\n"
    "\t\t * such clients stall under bulk traffic with no_ba/ooo storms.\n"
    "\t\t * Keep them on the software bridge for uplink; downlink PE1,\n"
    "\t\t * A-MSDU-capable peers and 2.4G are unchanged. */\n"
    "\t\tif (caps->max_amsdu_len && caps->max_amsdu_subframes > 1) {\n"
    "\t\t\tmutex_lock(&pe->uplink_lock);\n"
    "\t\t\tpe->uplink_trigger_tids[macid] = trigger_tids;\n"
    "\t\t\twfo_uplink_activate_peer_locked(pe, macid);\n"
    "\t\t\tmutex_unlock(&pe->uplink_lock);\n"
    "\t\t\tif (pe->ni_active && pe->peer_wifi_id[macid]) {\n"
    "\t\t\t\tput_unaligned_le32(1, pe->tx.memory + 0x11a00 + macid * 4);\n"
    "\t\t\t\tdma_wmb();\n"
    "\t\t\t\twfo_route_peer(pe, macid, true);\n"
    "\t\t\t}\n"
    "\t\t} else if (pe->tx.memory) {\n"
    "\t\t\tput_unaligned_le32(0, pe->tx.memory + 0x11a00 + macid * 4);\n"
    "\t\t\tdma_wmb();\n"
    "\t\t\twfo_route_peer(pe, macid, false);\n"
    "\t\t}\n"
)
replace_once(old_assoc, new_assoc, "wfo_sta_assoc uplink gate")

# ---- 2) wfo_key(): do not re-arm uplink after 4-way handshake for gated peers ----
old_key = (
    "\tif (added && pe->uplink_states) {\n"
    "\t\tfor (tid = 0; tid < 16; tid++)\n"
    "\t\t\tmemset(pe->uplink_states + (macid * 16 + tid) * 32, 0, 28);\n"
    "\t\tmemset(pe->uplink_seen[macid], 0, sizeof(pe->uplink_seen[macid]));\n"
    "\t\twfo_uplink_activate_peer_locked(pe, macid);\n"
    "\t}\n"
)
new_key = (
    "\tif (added && pe->uplink_states) {\n"
    "\t\tfor (tid = 0; tid < 16; tid++)\n"
    "\t\t\tmemset(pe->uplink_states + (macid * 16 + tid) * 32, 0, 28);\n"
    "\t\tmemset(pe->uplink_seen[macid], 0, sizeof(pe->uplink_seen[macid]));\n"
    "\t\t/* " + MARK + ": wfo_key() runs after assoc and used to re-arm\n"
    "\t\t * the uplink states unconditionally. Skip peers whose AMSDU\n"
    "\t\t * policy is 0 so the assoc gate stays effective. */\n"
    "\t\tif (pe->tx.memory &&\n"
    "\t\t    get_unaligned_le32(pe->tx.memory +\n"
    "\t\t\t\t       RTL_AX_TX_PEER_AMSDU + macid * 4))\n"
    "\t\t\twfo_uplink_activate_peer_locked(pe, macid);\n"
    "\t}\n"
)
replace_once(old_key, new_key, "wfo_key uplink re-arm gate")

# ---- 3) wfo_vif_up(): do not restore NI route for gated peers ----
old_vif = (
    "\t\t\tpe->peer_wifi_id[macid] = vslot->wifi_id;\n"
    "\t\t\tmemcpy(pe->tx.memory + RTL_AX_TX_PEER_BSSID + macid * 8,\n"
    "\t\t\t       vif->addr, ETH_ALEN);\n"
    "\t\t\tput_unaligned_le32(1, pe->tx.memory + 0x11a00 + macid * 4);\n"
    "\t\t\tdma_wmb();\n"
    "\t\t\tmutex_lock(&pe->uplink_lock);\n"
    "\t\t\twfo_uplink_activate_peer_locked(pe, macid);\n"
    "\t\t\tmutex_unlock(&pe->uplink_lock);\n"
    "\t\t\twfo_route_peer(pe, macid, true);\n"
)
new_vif = (
    "\t\t\tpe->peer_wifi_id[macid] = vslot->wifi_id;\n"
    "\t\t\tmemcpy(pe->tx.memory + RTL_AX_TX_PEER_BSSID + macid * 8,\n"
    "\t\t\t       vif->addr, ETH_ALEN);\n"
    "\t\t\t/* " + MARK +": keep gated peers off the NI route when a\n"
    "\t\t\t * VIF is refreshed (hostapd reload / wifi reload). */\n"
    "\t\t\tif (pe->tx.memory &&\n"
    "\t\t\t    !get_unaligned_le32(pe->tx.memory +\n"
    "\t\t\t\t\tRTL_AX_TX_PEER_AMSDU + macid * 4)) {\n"
    "\t\t\t\tput_unaligned_le32(0, pe->tx.memory + 0x11a00 + macid * 4);\n"
    "\t\t\t\tdma_wmb();\n"
    "\t\t\t\twfo_route_peer(pe, macid, false);\n"
    "\t\t\t\tcontinue;\n"
    "\t\t\t}\n"
    "\t\t\tput_unaligned_le32(1, pe->tx.memory + 0x11a00 + macid * 4);\n"
    "\t\t\tdma_wmb();\n"
    "\t\t\tmutex_lock(&pe->uplink_lock);\n"
    "\t\t\twfo_uplink_activate_peer_locked(pe, macid);\n"
    "\t\t\tmutex_unlock(&pe->uplink_lock);\n"
    "\t\t\twfo_route_peer(pe, macid, true);\n"
)
replace_once(old_vif, new_vif, "wfo_vif_up NI route refresh gate")

target.write_text(s, encoding="utf-8", newline="\n")
print("  OK WFO A-MSDU uplink gate V2 applied to " + str(target))
