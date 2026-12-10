#!/usr/bin/env python3
"""修正上游 H10-CU DTS 的物理按键键码，使其与 R10 完全一致。

用户实机：R10 与 H10-CU 的两个按键丝印都是「指示灯 / 无线」。
R10 上游 DTS（用户提交）为：
    gpio_bank3:7 = KEY_LIGHTS_TOGGLE -> 事件 lights_toggle（指示灯键）
    gpio_bank3:3 = KEY_RFKILL        -> 事件 rfkill        （无线键）
上游 H10-CU DTS 却把这两个键写成 KEY_WPS_BUTTON / KEY_WLAN，导致事件名变成
wps / wlan，无法复用两板共用的灯控脚本与上游 rfkill 处理器。

本脚本在构建时只改 H10-CU 的 gpio-keys 节点：
    wps / KEY_WPS_BUTTON -> led / KEY_LIGHTS_TOGGLE
    KEY_WLAN             -> KEY_RFKILL
GPIO 编号、有效电平与 debounce 均不动。幂等：已修正则原样返回。

用法：patch-h10-cu-button-keys.py <源码根> <DTS 相对路径>
"""
import pathlib
import re
import sys

DTS_REL = "target/linux/rtl9617c/dts/rtl9617c-pt1570-h10-cu.dts"


def gpio_keys_block(text: str, path: str):
    start = text.find("gpio-keys {")
    if start < 0:
        raise SystemExit(f"ERROR: {path} missing gpio-keys node")
    end = text.find("\n\t};", start)
    if end < 0:
        raise SystemExit(f"ERROR: {path} gpio-keys closing brace not found")
    return start, end, text[start:end]


def patch(text: str, path: str) -> str:
    start, end, block = gpio_keys_block(text, path)

    # 上游原样：wps 节点 + KEY_WPS_BUTTON。改成 R10 的 led / KEY_LIGHTS_TOGGLE。
    block, n1 = re.subn(
        r'(?m)^([ \t]*)wps \{\n([ \t]*)label = "wps";\n([ \t]*)linux,code = <KEY_WPS_BUTTON>;',
        r'\1led {\n\2label = "led";\n\3linux,code = <KEY_LIGHTS_TOGGLE>;',
        block,
    )
    # 上游 KEY_WLAN -> R10 的 KEY_RFKILL（节点名 wifi / label "wifi" 已一致）。
    block, n2 = re.subn(r'linux,code = <KEY_WLAN>;',
                        'linux,code = <KEY_RFKILL>;', block)

    # 硬断言：两个键码与 R10 一致，GPIO 与 debounce 未被误改。
    if block.count("linux,code = <KEY_LIGHTS_TOGGLE>;") != 1 \
            or block.count("linux,code = <KEY_RFKILL>;") != 1:
        raise SystemExit(f"ERROR: {path} gpio-keys key codes not aligned with R10")
    if "KEY_WPS_BUTTON" in block or "KEY_WLAN" in block:
        raise SystemExit(f"ERROR: {path} still has wrong WPS/WLAN key codes")
    if "led {" not in block or 'label = "led";' not in block:
        raise SystemExit(f"ERROR: {path} LED key node not renamed to led")
    for pin in (7, 3):
        if f"gpios = <&gpio_bank3 {pin} GPIO_ACTIVE_LOW>;" not in block:
            raise SystemExit(f"ERROR: {path} gpio_bank3:{pin} definition lost")
    # 上游 PR#25（3208b1c）把 debounce 从 60 优化到 100ms；两者都视为合法，
    # 只要三个键的 debounce 值一致且非 0 即可（防止误改/丢失）。
    dbg = re.findall(r'debounce-interval = <(\d+)>;', block)
    if len(dbg) < 3 or any(int(v) == 0 for v in dbg) or len(set(dbg)) != 1:
        raise SystemExit(f"ERROR: {path} debounce settings lost: {dbg}")
    print(f"  debounce = <{dbg[0]}> x{len(dbg)}（60 旧版 / 100 上游 PR#25 均可）")

    print(f"  {'patched' if n1 or n2 else 'OK'}: {path} gpio-keys = "
          "LED(KEY_LIGHTS_TOGGLE,gpio3:7) + Wi-Fi(KEY_RFKILL,gpio3:3)")
    return text[:start] + block + text[end:]


def main() -> None:
    if len(sys.argv) != 3:
        raise SystemExit("usage: patch-h10-cu-button-keys.py <src-root> <dts-rel-path>")
    src = pathlib.Path(sys.argv[1])
    rel = sys.argv[2]
    dts = src / rel
    if not dts.is_file():
        raise SystemExit(f"ERROR: DTS not found: {dts}")
    if rel != DTS_REL:
        raise SystemExit(f"ERROR: unexpected DTS path {rel} (expected {DTS_REL})")

    orig = dts.read_text(encoding="utf-8")
    new = patch(orig, str(dts))
    if new != orig:
        dts.write_text(new, encoding="utf-8", newline="\n")
    print("  OK   H10-CU button key codes match R10 upstream (lights_toggle / rfkill)")


if __name__ == "__main__":
    main()
