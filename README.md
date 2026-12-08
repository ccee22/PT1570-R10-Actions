# PT1570 / PT1500 云编译资产仓库

本仓库只存**编译资产与 CI workflow**，不存 OpenWrt 源码。实际固件由 GitHub Actions 拉取上游源码后，在编译期注入本仓库的板级文件、脚本与配置。

维护范围：PT1570-R10（4×GE）、PT1570-H10-CU（联通 1×2.5GE + 3×GE）、PT1500-H10（电信 2.5G）。

当前源码基线：`lyq1996/rtl9617c-openwrt@refactor` 滚动 HEAD（不锁 SHA）；QoS v2 由 `crysister/rtl9617c-packages` feed 的 `luci-app-rtl9617c-qos-v2` 子模块跟踪 main（r10+，已修复 OAF 括号解析导致的启动 OOM）。同步策略见 [`docs/UPSTREAM-SYNC-POLICY.md`](docs/UPSTREAM-SYNC-POLICY.md)。

## 构建通道

仓库现在只有 **2 条 workflow**：

| Workflow | 角色 | 说明 |
|---|---|---|
| `build-ont-unified.yml` | 固件唯一 dispatch 入口 | 三板同入口；`board` 可选单板、任意两板、三板全选 |
| `build-uboot-youhua.yml` | U-Boot 独立入口 | `board=both` 一次构建 R10 / H10-CU 两块板 |

`build-ont-unified.yml` 的 `board` 选项：

- `all`：三板全选（三选三）
- `pt1570-r10+pt1570-h10-cu`、`pt1570-r10+pt1500-h10`、`pt1570-h10-cu+pt1500-h10`：三种双板组合（三选二）
- 三个单板值：`pt1570-r10`、`pt1570-h10-cu`、`pt1500-h10`

通过 API dispatch 还可以用 `+` 拼接任意组合（例如 `pt1570-r10+pt1500-h10+pt1570-h10-cu`），`select` job 会去重并展开为 matrix；单板走 `jobs.pt1500` 或 `jobs.rtw89`，双板/三板由两个 job 并行执行，各自独立 artifact 与 release tag。

常用输入：

- `source_ref`：留空即拉 `lyq1996/rtl9617c-openwrt@refactor` 最新 HEAD；填分支或 40 位 SHA 仅用于复现/回退。
- `test_only`：默认 `true`，只跑注入、defconfig、静态护栏并上传 `.config`；正式出包须置 `false`。
- `create_release`：正式构建后发布 Release。
- `publish_packages`：已废弃/忽略；三板 artifact/release 统一只含 sysupgrade 固件。
- `packages_repo_url` / `apk_mirror_base` / `apk_repo_key_url`：仅 PT1500-H10 使用。

U-Boot workflow 与固件入口分离：板型命名与 Release 语义不同，且 U-Boot stock 是设备专用备份。

## 产物约定

三板统一产出 `<board>-sysupgrade.itb`；artifact/release 只含 sysupgrade 固件，诊断附件单独命名 `<board>-sysupgrade-{config,build-log}-<run>`；固件 SHA256 写入 Release 正文。

## 面板灯与物理按键（2026-12-08 实机修正）

- 两板共用 `pt1570-wifi-leds`：DTS 默认 `phy0radio/phy1radio` 在本固件下亮度恒为 0，改为按频段绑定 AP netdev 并打开 `link/tx/rx`；R10 与 H10-CU 的 `lights_toggle` 恢复分支都会重绑 WiFi/USB 灯。
- H10-CU 上游 DTS 中 `gpio3:7 = KEY_WPS_BUTTON`、`gpio3:3 = KEY_WLAN`；后者上报的事件名是 `wlan` 而不是节点名 `wifi`。板级资产注入 `rc.button/{wps,lights_toggle,wlan}`：短按切灯、长按 5 秒仍走 WPS、相邻键启动 WPS PBC。
- R10 上游 DTS 中 `gpio3:7 = KEY_LIGHTS_TOGGLE`、`gpio3:3 = KEY_RFKILL`，分别由上游 `lights_toggle` / `rfkill` 处理器承接，因此**不需要** H10-CU 的按键改名补丁；只吸收 WiFi 灯与静默恢复修正。
- 按键定义来源：[`lyq1996/rtl9617c-openwrt@refactor` 的 R10 DTS](https://github.com/lyq1996/rtl9617c-openwrt/blob/refactor/target/linux/rtl9617c/dts/rtl9617c-pt1570-r10-4ge.dts) 与 [H10-CU DTS](https://github.com/lyq1996/rtl9617c-openwrt/blob/refactor/target/linux/rtl9617c/dts/rtl9617c-pt1570-h10-cu.dts)；致谢见下方“上游与致谢”。

## 目录约定

```
.github/workflows/
  build-ont-unified.yml       固件唯一入口（内含 PT1500 与 rtw89 两条 job）
  build-uboot-youhua.yml      U-Boot 入口
boards/pt1500-h10/            PT1500-H10 的 Config / scripts / files
boards/pt1570-r10/            R10 的 Config / scripts / board / files
boards/pt1570-h10-cu/         H10-CU 的 Config / scripts / board / files / firmware / patches
scripts/wf-clone-source.sh    共享源码克隆（lyq1996/refactor 滚动 HEAD）
scripts/wb-cache.sh           共享缓存键与时间戳归一化
scripts/wb-build-common.sh    共享下载/准备/包闭包检查等
scripts/apk-keys/             三机型共用 apk 公钥（唯一副本）
scripts/files-common/         三机型共用 LuCI / uci-defaults 资产（唯一副本）
scripts/patches-shared/       双 rtw89 板共用补丁（140 iFEM TX power）
uboot/stocks/<board>/         设备专用原厂 mtd0 备份
uboot/tools/                  CU / R10 灯表静态护栏
migration/                    历史迁移检查清单与设备预检脚本
docs/                         历史记录
```

## 上游与致谢

本仓库依赖以下上游项目，源码与版权归各上游作者所有：

| 项目 | 角色 | 链接 |
|---|---|---|
| OpenWrt | 基础发行版与构建系统 | https://github.com/openwrt/openwrt |
| ImmortalWrt | 25.12 源与 apk 公钥/镜像参考 | https://github.com/immortalwrt/immortalwrt |
| `lyq1996/rtl9617c-openwrt` | 三机型当前源码基线（refactor 分支，2.5G 正解架构、WFO/DeepQ 等） | https://github.com/lyq1996/rtl9617c-openwrt |
| `lyq1996/rtl9617c-uboot` | U-Boot / FIT 启动链来源 | https://github.com/lyq1996/rtl9617c-uboot |
| `crysister/rtl9617c-packages` | PON / LuCI / QoS feed，`feeds update -a` 滚动跟踪 | https://github.com/crysister/rtl9617c-packages |
| `crysister/luci-app-rtl9617c-qos-v2` | QoS v2（r10 修复 OAF 括号解析导致的启动 OOM） | https://github.com/crysister/luci-app-rtl9617c-qos-v2 |
| `crysister/rtl9617c-immortalwrt` | 2026-12-01 历史对照基线（新版 ucode 实验），当前不再使用 | https://github.com/crysister/rtl9617c-immortalwrt |

2026-12-06 上游 refactor HEAD 为 `70a945a997db`：其 mac80211 131 号补丁把 AP-FW TX power limit 表清位放到 `__rtw89_set_channel()`，R10 板级 DTS 也已由 [PR #13](https://github.com/lyq1996/rtl9617c-openwrt/pull/13) 合入上游。本仓库据此移除了补丁 140 中重复的 AP-start 重下发逻辑，只保留 RTL8192XB iFEM 的共性扩展。

感谢 **lyq1996** 提供并持续维护 RTL9617C OpenWrt / U-Boot 主线；感谢 **crysister** 维护 rtl9617c packages feed、PON/LuCI 与 QoS v2；感谢 **oenhu** 贡献 QoS v2 r10 的 OAF 括号解析修复；同时感谢 OpenWrt / ImmortalWrt 社区。没有这些上游工作，本项目三机型固件无法成型。

## 资产归属规则

1. 三板资产统一放在 `boards/<board>/`；新增机型沿用同构目录，不再在仓库根目录新增机型专属 Config / scripts / overlay。
2. R10 与 H10-CU 走主线 `rtw89`：只注入 DTS、device mk、wireless 配置与 AP firmware，不再注入私有 `rtl_ax_ap` 驱动源码。
3. 机型差异不合并：DTS、LED GPIO、2.5G PHY、校准表、profile 名、SSID 一律按机型独立。
4. 先护栏后编译：资产改动先跑 `test_only`；`boards/<board>/scripts/verify.py`、workflow 内断言与上游 defconfig 检查全部通过后才允许正式编译。独立的 `dts-syntax-check.yml` 已取消，DTS 静态检查并入各板护栏。
5. 发布必须实机验证：rtw89 实验固件刷机前先进 U-Boot Web Failsafe 备份 `factory`，观察温度并抓 `dmesg | grep -i rtw89` 复核。
6. U-Boot 不保存上游板级副本：只保留每机唯一的 stock 与灯表护栏；stock 摘要直接读上游 board json。
7. 软件源公钥只存 `scripts/apk-keys/` 一份（`openwrt-snapshots.pem`、`immortalwrt-25.12.pem`、`openwrt-25.12.pem`），由 `scripts/apply-common-system.sh` 编译期注入三板 rootfs；不再在 `boards/*/files/etc/apk/keys/` 存副本。这样无论固件默认源指向 OpenWrt snapshot（R10 / H10-CU）还是 ImmortalWrt 25.12 北大镜像（PT1500-H10），apk 安装软件时都不会因缺公钥报 `UNTRUSTED signature`。
8. 共性文件只保留单一事实源：LuCI 首页 `10_system.js` / `luci.rtl9617c-system` 只在 `scripts/files-common/`；R10 与 H10-CU 共用的 rtw89 追加补丁只在 `scripts/patches-shared/`。`boards/<board>/` 仅放本板差异，避免同一文件多处定义后漂移。

## 历史

完整演进时间线、根因分析与上游对照见 [`docs/PROJECT-HISTORY-20261117.md`](docs/PROJECT-HISTORY-20261117.md)。
已被取代的旧 workflow / 资产可从备份 tag 恢复：
`backup/pre-single-entry-20261125`、`backup/pre-uboot-unify-20261125`、`backup/pre-legacy-wf-removal-20261125`、`backup/pre-consolidation-main-20261125`。
