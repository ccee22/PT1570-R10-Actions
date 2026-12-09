# PT15xx 上游同步策略（2026-11-29 起：滚动最新）

## 策略

两块板（PT1570-H10-CU、PT1570-R10）**不再锁定任何 OpenWrt 提交**：
`.github/workflows/build-ont-unified.yml` 默认 `source_ref` 为空，clone 步骤使用
`git fetch --depth=1 origin refactor` + `FETCH_HEAD`，**每次编译都拉取
`lyq1996/rtl9617c-openwrt@refactor` 最新 HEAD**。仅在需要复现/回退时，手动在
workflow 输入里填 40 位 SHA 覆盖；正式编译默认不填。

U-Boot 仍独立跟踪 `lyq1996/rtl9617c-uboot@main` 并保留固定 ref（涉及 BL2/BL31 与
设备专用 stock，不能随 HEAD 漂移），仅在真实有新提交且验证通过后更新。

PON/LuCI feed（`crysister/rtl9617c-packages@main`）同样不锁 SHA，随 `feeds update -a`
滚动。源码与 feed 都滚动时，靠 workflow 里的硬断言与产物校验兜底：
DTS/2.5G 架构防回退、包闭包、双公钥/双镜像源、时区/NTP、LuCI 首页、FIT/UBI 布局。
任一断言失败即终止，不允许「跳过断言换固件」。

## 固定点 / 滚动点

| 项目 | 位置 | 当前策略 |
|---|---|---|
| 两板 OpenWrt 源码 | `.github/workflows/build-ont-unified.yml` clone 步骤 | **滚动** `refactor` HEAD；`source_ref` 可临时覆盖 |
| PON/LuCI feed | `feeds.conf.default` + `feeds update -a` | 滚动 `main`，不锁 SHA |
| U-Boot | `.github/workflows/build-uboot-youhua.yml` 的 `uboot_ref` | 固定 `ad056996854cfd7ea009f6a0d05a0f86f045b800` |

## 两机型统一项（2026-11-29；2026-12-08 移除 PT1500-H10）

`scripts/apply-common-system.sh` 在两板 apply/configure 之后统一注入：

- 时区 `Asia/Shanghai`（`<+08>-8`），NTP `cn.ntp.org.cn` + `ntp.fudan.edu.cn`
- 三公钥 `openwrt-snapshots.pem` + `immortalwrt-25.12.pem` + `openwrt-25.12.pem`，
  唯一副本在 `scripts/apk-keys/`，由 `apply-common-system.sh` 注入，不再逐板存放
- 国内双镜像源：北大 ImmortalWrt 25.12-SNAPSHOT ×5 + 清华 OpenWrt 25.12.0 releases ×5，
  架构统一 `aarch64_cortex-a53`（与上游 `CPU_TYPE=cortex-a53` 一致）
- LuCI 首页：CPU/PON 温度、型号括号内的网口类别 / CPU 频率 / CPU 占用；
  资产唯一副本在 `scripts/files-common/`
- **两机型默认 LAN 统一 `192.168.1.1/24`**（2026-12-04 用户指定改回默认）：
  编译期由 `apply-common-system.sh` 改 `config_generate` 的出厂默认 IP；
  已刷机/保留配置升级的用户由首启 `uci-defaults/98-pt15xx-lan-dhcp` 把历史的
  `192.168.2.1` / `192.168.18.1` 迁移过来
- WiFi 默认：R10 `PT1570-R10-5G` / `PT1570-R10-2.4G`，H10-CU
  `PT1570-H10-CU-5G` / `PT1570-H10-CU-2.4G`；两套默认均为开放网络
  （`option encryption 'none'`，无 `option key`），其余射频参数不变
- 上游 U-Boot（`lyq1996/rtl9617c-uboot@main`，pin `ad056996854c`）的 factory
  卷尺寸**按机型区分**：友华两板（PT1570-R10 / PT1570-H10-CU）
  defconfig `CONFIG_RTK_FACTORY_SIZE=0x10000`，即 **64 KiB**；天邑 TYFZA1 为
  `0x800000`，即 **8 MiB**（见 `lyq1996/rtl9617c-factory` README 机型表）。
  旧文档里笼统写的 8 MiB 属于天邑/旧设备实测值，不可套用到友华两板
- 首启 `uci-defaults/98-pt15xx-lan-dhcp` 显式启用 dnsmasq `dhcpv4='server'`
  （上游默认不设该项会导致 67 端口不监听）
- 软件选择：两份 `Config.txt` 公共段完全一致；默认 QoS v2 + `tc-tiny`，
  QoS v1 因 `CONFLICTS` 必须关闭

## 上游更新时的标准流程

1. `python3 scripts/check-upstream.py`：确认 OpenWrt 处于滚动模式、U-Boot 固定 ref 跟上 HEAD。
2. 直接跑 `board=all`、`test_only=true`：两板最新源码 + 最新 feed 全量断言。
3. 全部 job success 且日志出现 `ALL ASSERTIONS PASSED` 后，再跑
   `test_only=false`（按需 `create_release=true`）正式编译。
4. release / BUILD_INFO 里用 `$SOURCE_HASH` 记录本轮实际源码 SHA，便于回溯。
5. 实机回归：R10/CU 看 WiFi 双卡枚举、hostapd、5G/2.4G、多 SSID；H10-CU 另看 2.5G link、
   PON 注册、面板灯、WAN/VLAN 1101、APK 源；两板都看首页温度/CPU 使用率与
   `uci show system.ntp.server`。

## 兼容层原则

- 两板源码统一后，板级资产仍各管各的：`boards/<board>/`；但共性资产只留一份：
  公钥在 `scripts/apk-keys/`、LuCI/首启/面板灯与按键脚本在 `scripts/files-common/`、
  两板共用的 rtw89 追加补丁在 `scripts/patches-shared/`。禁止在板级目录再存副本。
- H10-CU 的 PON/LuCI 资产来自 `crysister/rtl9617c-packages` feed；
  `apply.sh` 同时搜索源码树与 `feeds/rtl9617c/`。
- H10-CU 的 P6 驱动标记 `ni_te_flow.c` / `ni_p6.c` 二选一；上游再改名时只改这一处。
- 面板灯/WiFi LED 按 `scripts/files-common/` 的单一事实源注入；两板按键丝印均为「指示灯 / 无线」，键码以用户提交的 R10 上游 DTS 为准（`KEY_LIGHTS_TOGGLE` / `KEY_RFKILL`）。H10-CU 上游 DTS 的 `KEY_WPS_BUTTON` / `KEY_WLAN` 属于错误，构建时用 `scripts/patch-h10-cu-button-keys.py` 修正，不靠事件软链兼容；无线键统一复用上游 `rfkill` 处理器做 Wi-Fi 开关，不走 WPS。
- 缓存键含源码 SHA 前 12 位，滚动基线自动分桶；不要手工混用不同基线的 build_dir/staging_dir。

## 禁止事项

- 不要把某块板单独留在很旧的基线（除非有明确实机阻断原因并记录在此文件）。
- 不要在 `test_only` 失败时直接改默认值或关掉断言。
- 不要用私有 `rtl_ax_ap` 驱动替代主线 `rtw89`。
- 不要同时选择 QoS v1 与 v2（`CONFLICTS`）。

## 2026-12-09 对齐 upstream 57c1733（滚动基线）
- 上游 `lyq1996/rtl9617c-openwrt@refactor` 从 `fe6378c2` 前进到 `57c1733`：
  PR #20 大改 rtw89（补丁统一为 `backports-7.2` 格式、AP FW 升 `0.27.112`、
  8192XB 2.4G BB/RFK、8852C AP NCTL/RFK、SER/WFO 竞态），PR #21 修 2.5G
  10/100M 协商。两板 DTS 未变，PON/面板灯/按键注入脚本继续适用。
- 个性化补丁仍以**上游规范为首**：共享 `140` 只扩展上游 131 的
  `rtw89_ap_fw_use_byr_txpwr()` 以覆盖 iFEM rfe 50，不再自带 start_ap 钩子。
- H10-CU 内核内嵌固件改为直接取上游 `rtw89-ap-firmware` 包内 `0.27.112` blob；
  `boards/pt1570-h10-cu/firmware/*.bin` 旧副本不再注入，仅作备份。
- workflow 的 WFO 断言改为按内容（`rtl9617c-wfo.h`）识别：上游 `106` 现为
  `clear-hisr0`，不能再按文件名当 WFO 补丁。
