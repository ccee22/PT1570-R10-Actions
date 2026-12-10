#!/usr/bin/env python3
"""恢复 R10 / H10-CU 的 2.4G + 5G WiFi 面板灯。

根因：
  老版 rtw89 132 补丁把 AP 固件的 WiFi LED 硬编码在模块 GPIO8 (active-low)，
  灯名为 LED_WLAN_5G (RTL8852C) / LED_WLAN_2G (RTL8192XB)，实机验证过能亮。
  上游把该逻辑改成 DT 驱动（现 130-wifi-rtw89-ap-led-and-fw-warn.patch）：
  rtw89_ap_led_register() 只在 PCIe wifi 节点下存在 `leds` 子节点时注册灯，
  读取子节点的 reg (GPIO 8..15) / label / active-low。
  官方 R10/H10-CU DTS 从来没有这个节点 → 软件层没有任何 WiFi LED → 灯不亮。

修法：在 &pcie0_port (5G) / &pcie1_port (2.4G) 的 wifi@0,0 节点内补 leds 子节点：
      reg = <8>          —— 对应老补丁硬编码的 GPIO8
      label              —— LED_WLAN_5G / LED_WLAN_2G（与老补丁同名）
      active-low         —— 低电平点亮（老补丁语义）
      linux,default-trigger —— phy1radio / phy0radio（实机确认 phy0=2.4G, phy1=5G）

幂等：检测到 LED_WLAN_5G / LED_WLAN_2G 已存在则原样返回。
用法：patch-wifi-led-gpios.py <源码根> <DTS 相对路径>
"""
import pathlib
import sys

LEDS_TMPL = """
		leds {{
			#address-cells = <1>;
			#size-cells = <0>;

			led@8 {{
				reg = <8>;
				label = "{label}";
				active-low;
				linux,default-trigger = "{trigger}";
			}};
		}};
"""

# (端口锚点, 灯名, 默认 trigger) —— phy0=2.4G / phy1=5G 由实机 iw dev 确认
PORTS = [
    ("&pcie0_port", "LED_WLAN_5G", "phy1radio"),
    ("&pcie1_port", "LED_WLAN_2G", "phy0radio"),
]


def insert_into_port(text: str, port: str, label: str, trigger: str, path: str) -> str:
    if label in text:
        print(f"  {label}: already present, skip")
        return text

    # 定位端口覆盖块
    start = text.find(port + " {")
    if start < 0:
        raise SystemExit(f"ERROR: {path} missing node {port}")
    # wifi@0,0 节点（R10 带 wifi5g:/wifi2g: label；H10-CU 裸节点）
    w = text.find("wifi@0,0 {", start)
    if w < 0:
        raise SystemExit(f"ERROR: {path} {port} missing wifi@0,0")
    # wifi 节点结束：从 wifi@0,0 起第一个独占一行的 "\t};"（深度 1）
    end = text.find("\n\t};", w)
    if end < 0:
        raise SystemExit(f"ERROR: {path} {port} wifi node closing brace not found")
    ins = LEDS_TMPL.format(label=label, trigger=trigger)
    # end 指向换行符，插在 "\n\t};" 之前，保持缩进
    return text[:end] + "\n" + ins.rstrip("\n") + text[end:]


def main() -> None:
    if len(sys.argv) != 3:
        raise SystemExit("usage: patch-wifi-led-gpios.py <src-root> <dts-rel-path>")
    src = pathlib.Path(sys.argv[1])
    rel = sys.argv[2]
    dts = src / rel
    if not dts.is_file():
        raise SystemExit(f"ERROR: DTS not found: {dts}")

    orig = dts.read_text(encoding="utf-8")
    text = orig
    for port, label, trigger in PORTS:
        text = insert_into_port(text, port, label, trigger, str(dts))

    if text != orig:
        dts.write_text(text, encoding="utf-8", newline="\n")
        print(f"  patched {rel}: added LED_WLAN_5G + LED_WLAN_2G (GPIO8, active-low)")
    else:
        print(f"  {rel}: both WiFi LED nodes already present")

    # 断言：两个灯都必须在，且带正确 reg / trigger
    # 以 label 行为锚点，向前取 200 字符覆盖 led@8/reg=8，向后取 400 覆盖 trigger。
    for label, trigger in (("LED_WLAN_5G", "phy1radio"), ("LED_WLAN_2G", "phy0radio")):
        blk_start = text.find(f'label = "{label}"')
        if blk_start < 0:
            raise SystemExit(f"ERROR: {label} missing after patch")
        blk = text[max(0, blk_start - 200):blk_start + 400]
        if "reg = <8>" not in blk or "active-low" not in blk:
            raise SystemExit(f"ERROR: {label} block lost reg=8 / active-low")
        # 上游 PR#25 官方 DTS 已含 led@8 但不带 default-trigger；
        # 上游 130 用 led_classdev_register_ext 不读该属性，trigger 由
        # init.d/pt1570-wifi-leds 运行时绑 netdev。故仅在显式声明时校验值。
        if 'linux,default-trigger' in blk and \
           f'linux,default-trigger = "{trigger}"' not in blk:
            raise SystemExit(f"ERROR: {label} default-trigger mismatch (expected {trigger})")
    print("  OK   WiFi LED DTS nodes verified (GPIO8 active-low, phy0=2.4G/phy1=5G)")


if __name__ == "__main__":
    main()
