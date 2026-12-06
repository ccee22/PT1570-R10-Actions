#!/usr/bin/env python3
"""Align the NI buffer-pool layout with WFO on PT1570-H10-CU (exp variant).

Root cause (verified 2026-12-06 on-device):
  Upstream `ni/ni_qm.c` gates the WFO buffer-pool layout on a single board:

      static bool rtl_ni_qm_has_wifi_wfo(void)
      {
              return of_machine_is_compatible("tianyi,tyfza1-2p5g");
      }

  That function picks BOTH the LAN deep-queue DDR pool size
  (QM_LAN_DQ_DDR_BUFS_WIFI = 9292 vs the non-WFO value) AND the BID base
  (QM_LAN_DQ_DDR_BID_BASE_WIFI = 7092 vs the non-WFO value).

  H10-CU reports compatible "youhua,pt1570-h10-cu-rtw89-exp", so the gate is
  false and the NI side uses the *non-WFO* layout. But the upstream 132 patch
  enables WFO in rtw89_wfo_init() purely by chip_id (RTL8852C / RTL8192XB)
  with no board check, so the WFO datapath runs anyway.

  Result: WFO RX writes into BID ranges sized for the non-WFO layout. With WFO
  armed, dmesg showed
      L3QM WFO RX armed for radio0 (cpu=4 eq=3  bufs=2496 bid=4596..7091)
      L3QM WFO RX armed for radio1 (cpu=5 eq=14 bufs=1248 bid=3072..4319)
  where radio1's 3072..4319 overlaps the non-WFO LAN deep-queue BID space.
  WiFi and wired traffic then contend for the same buffer IDs; the LAN deep
  queue is only busy under wired load, which is why a wired speed test reliably
  hung the box.

  Proof: with rtl9617c_wfo unloaded (WFO datapath idle) the box survives the
  same wired speed test. TYFZA1 works because upstream enables WFO *only*
  there, so both sides agree.

Fix: extend the gate to the H10-CU exp compatible so the NI layout matches
what the WFO datapath expects. R10 is deliberately NOT included: its WFO
status is unverified and it must stay on the proven non-WFO layout.

Usage: patch_ni_wfo_gate.py <path-to-upstream-source-root>
"""
import pathlib
import sys

if len(sys.argv) < 2:
    raise SystemExit("usage: patch_ni_wfo_gate.py <src-root>")

src = pathlib.Path(sys.argv[1])
target = (src / "target/linux/rtl9617c/files-6.18/drivers/net/ethernet/"
          "realtek/rtl9617c/ni/ni_qm.c")

if not target.is_file():
    raise SystemExit(f"ERROR: ni_qm.c not found at {target}")

s = target.read_text(encoding="utf-8")

MARK = "PT1570_H10_CU_NI_WFO_GATE"
if MARK in s:
    print("  INFO NI WFO gate already applied")
    sys.exit(0)

old = (
    "static bool rtl_ni_qm_has_wifi_wfo(void)\n"
    "{\n"
    "\treturn of_machine_is_compatible(\"tianyi,tyfza1-2p5g\");\n"
    "}\n"
)
new = (
    "static bool rtl_ni_qm_has_wifi_wfo(void)\n"
    "{\n"
    "\t/* " + MARK + " (2026-12-06): upstream only enables the WFO buffer\n"
    "\t * pool layout on TYFZA1, but rtw89_wfo_init() in the 132 patch turns\n"
    "\t * the WFO datapath on by chip_id alone. On H10-CU that mismatch made\n"
    "\t * WFO RX write into BID ranges sized for the non-WFO layout, colliding\n"
    "\t * with the LAN deep queue and hanging the box under wired load.\n"
    "\t * Verified: unloading rtl9617c_wfo alone makes the hang disappear.\n"
    "\t * Keep this list in sync with the boards that actually enable WFO. */\n"
    "\treturn of_machine_is_compatible(\"tianyi,tyfza1-2p5g\") ||\n"
    "\t       of_machine_is_compatible(\"youhua,pt1570-h10-cu-rtw89-exp\");\n"
    "}\n"
)

if old not in s:
    raise SystemExit(
        "ERROR: rtl_ni_qm_has_wifi_wfo() anchor not found -- upstream "
        "changed; re-check the exact gate text before re-running"
    )

s = s.replace(old, new, 1)
target.write_text(s, encoding="utf-8", newline="\n")
print("  OK NI WFO gate extended to youhua,pt1570-h10-cu-rtw89-exp")
