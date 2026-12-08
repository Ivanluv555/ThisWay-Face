# 本地高保真触屏 Demo（Task 8.1）

*Scenic Area Guidance & Crowd Evacuation Robot* 的游客面板演示实现：重庆南山植物园的两个门、一个模拟入园排队终端，以及一台只引导 50 m 到交接点的模拟机器人。游客面板和演示者控制台默认使用英文，均可切换为简体中文。

游客面板以 **640 × 480 CSS px（4:3 横屏）** 为基准，截图按 2 倍设备像素导出为 **1280 × 960 px**。窗口较小时面板保持 4:3，内容改为单列并可在面板内滚动。页眉的 `SIMULATION` 徽标与页脚 `Simulated data · no live services` 在每个界面常驻。演示者控制台保留原布局。

## 1. 目录

```
face/
├─ vendor/cidi_model/      # 上游算法逐字节副本：app/{__init__,models,predictor}.py + LICENSE
│                          #   + PROVENANCE.md（提交号、sha256、更新步骤）
├─ server.py               # 标准库 HTTP 服务：静态页面 + JSON 接口
├─ demo_world.py           # 单机演示世界：场景开关、引导进度、伞仓台账
├─ algorithm_bridge.py     # 只读复用 vendor/cidi_model 里的 run_diversion_strategy
├─ config/demo.json        # 可配置演示参数（阈值、步行时长、样例输入、上游提交号）
├─ web/                    # 游客面板 index.html / 演示者视图 presenter.html
├─ tests/test_demo.py      # 16 个回归用例（算法 / 队列 / 引导 / 伞仓）
├─ tools/verify_demo.py    # 对运行中的服务跑 17 项验收核对
├─ tools/capture_screenshots.py  # 驱动页面并导出三组图
└─ screenshots/            # 交付图片 + manifest.json
```

## 2. 依赖与安装

已在 Windows + Python **3.15.2** 上实测。

```powershell
cd face
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
```

`requirements.txt`（运行演示所需，版本为实测版本）：

| 包 | 版本 | 用途 |
| --- | --- | --- |
| numpy | 2.5.5 | 上游模型依赖 |
| pandas | 3.1.2 | 上游模型依赖 |
| scikit-learn | 1.9.1 | 上游模型依赖 |
| torch | 2.15.0 | 上游模型依赖（`predictor.py` 顶层导入） |
| pydantic | 2.14.4 | 上游 `app/models.py` 数据模型 |

截图工具另装（`requirements-screenshots.txt`，含 `playwright==1.65.3`、`pillow==13.0.0`）：

```powershell
.\.venv\Scripts\python.exe -m pip install -r requirements-screenshots.txt
.\.venv\Scripts\python.exe -m playwright install chromium   # 若下载不可用，脚本会自动退回系统 Edge/Chrome
```

首次安装后完全离线运行：不依赖微信登录、在线地图服务、天气服务、远程数据库或实体设备。底图在本地渲染 [OpenStreetMap 的园区边界](https://www.openstreetmap.org/way/249650768)和[南山公园路](https://www.openstreetmap.org/way/412587731)的简化几何。地图数据 © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright)，采用 ODbL 1.0。

### 2.1 独立运行（不依赖 ThisWay 仓库）

`face/` 是自包含项目：算法以源码副本形式放在 `vendor/cidi_model/`，运行期不读取 `backend/`。

* 可以整个目录拷到仓库以外的任意路径，按上面同样的命令建 venv、装依赖、启动；
* 上游只在本机检出，用于**核对**副本是否一致（`Get-FileHash`），不是运行前提；
* 出处、提交号、四个文件的 sha256 与升级步骤见 [vendor/cidi_model/PROVENANCE.md](vendor/cidi_model/PROVENANCE.md)。

原版 Demo 已在父目录无 `backend/` 的临时目录验证过独立运行。新版仍使用同一份内置算法，新增的 OSM 底图也随项目一同复制。

## 3. 启动

```powershell
.\.venv\Scripts\python.exe server.py            # 默认 127.0.0.1:8770
.\.venv\Scripts\python.exe server.py --port 9000 --host 0.0.0.0
```

| 用途 | 地址 |
| --- | --- |
| 游客面板 | <http://127.0.0.1:8770/> |
| 演示者视图 | <http://127.0.0.1:8770/presenter> |
| 快照接口 | <http://127.0.0.1:8770/api/state> |

两个页面共享同一份演示状态，演示者改场景时游客面板 700 ms 内跟随刷新。

在任一页面的顶部选择 **Language → 简体中文** 或 **语言 → English**，无需刷新。浏览器会记住选择，同一浏览器已打开的两个页面也会同步切换；演示状态不变。翻译词条在 `web/i18n-visitor.js`、`web/i18n-presenter.js` 和 `web/i18n-messages.js` 中，原始算法 JSON 和接口仍保留原样，便于调试。

## 4. 初始场景与重置

初始状态：晴（Clear, 21 °C）、入园队列 24 人、读数新鲜、伞仓 4/6 有伞（槽位 3、6 为空）、引导空闲、无检修、算法在线。

重置方式：

* 演示者视图 **Reset demo** 按钮；
* `POST /api/presenter/reset`；
* 重启 `server.py`（状态只在内存中）。

演示者视图可切换：Rain、Stale queue reading、Umbrella bay maintenance、Algorithm outage；可改队列人数与服务速率、改算法输入人数、触发伞仓传感器信号。所有切换都写入服务端事件日志，便于复述演示过程。

## 5. 演示路径（约 3 分钟）

1. 演示者视图点 **Reset demo**，再点 **Refresh reading**。
2. 打开游客面板：入园队列显示 `24 people in line`、`Estimated wait 8–12 min` 和更新时间；推荐 `Main Gate`（大门，6 分钟，模拟拥挤度 10%），备选 `Gate 2`（二号门，12 分钟，模拟拥挤度 35%）。点 **Map** 可同时查看两个门，算法暂不可用时地图仍可打开。
3. 点 **Choose Main Gate**（也可选二号门）→ **Guide me to the junction** → **Start guided section**。机器人模拟行进 50 m 到交接点，可随时取消；抵达后点 **Continue on foot**，地图会突出显示所选的门。
4. 演示者打开 **Rain** → 首页天气区出现 **Borrow umbrella ›**（原有路线按钮仍在）；进入伞仓 → **Borrow an umbrella**：分配有伞槽；演示者点 **Simulate umbrella removed (slot n)** → 面板出现 **Confirm removal**，点一次扣库存（4→3），再点同一按钮提示 `Already recorded — stock unchanged.` → **Done**。
5. **Return an umbrella**：分配空槽；演示者点 **Simulate latch closed + umbrella detected (slot n)** → **Confirm return** → 库存恢复（3→4）。
6. 其它可演示：**Stale queue reading**（隐藏区间，显示 `Queue update pending`，地图与工作人员入口保留）、**Umbrella bay maintenance**（禁用新引导；引导中会暂停移动，解除后自动续跑）、**Algorithm outage**（首页显示推荐暂不可用，地图入口仍可用，演示者视图显示具体错误）。

## 6. 推荐算法接入与核对

**复用方式**：`vendor/cidi_model/` 是上游 `backend/cidi-model/` 的**逐字节副本**（`app/__init__.py`、`app/models.py`、`app/predictor.py`，外加 `LICENSE` 与 `PROVENANCE.md`）。`algorithm_bridge.py` 只从这份本地副本 `import`，运行期完全不读仓库里的 `backend/`，所以 `face/` 可以整体拷到仓库外独立运行（已实测，见第 9 节）。

| 项 | 值 |
| --- | --- |
| 仓库 | <https://github.com/Ivanluv555/ThisWay> |
| 提交 | `bde098a2ea3a96b82de076a127ee363e259b3c37` |
| 文件 | `backend/cidi-model/app/predictor.py` → `run_diversion_strategy`（本地副本 `vendor/cidi_model/app/predictor.py`） |
| 数据模型 | `backend/cidi-model/app/models.py`（`LocationInfo`、`FlowBeforeAfter`，本地副本 `vendor/cidi_model/app/models.py`） |
| 策略 | 默认 `DiversionPolicy()`（safe_ci 5.0、α/β 1.0、距离上限 12 km、相似度尺度 5 km、券上限 80、分流概率上限 0.45） |
| 许可证 | Apache-2.0（副本自带 `vendor/cidi_model/LICENSE`，与仓库根 LICENSE 逐字节相同） |
| 运行期指纹 | `predictor.py` 的 sha256 `40f7554614c368fb8dba5b1dbafcfb0c9cf221aea96c930614f45c05396ecd6f`，在演示者视图与 `/api/state` 中回显 |

**确定性样例**（坐标为 WGS84，下一小时人数为模拟输入）：

| id | 地点 | 纬度 | 经度 | 下一小时人数 | 容量 |
| --- | --- | --- | --- | --- | --- |
| 1 | Garden kiosk（模拟终端） | 29.5565768 | 106.6235724 | 90 | 100 |
| 2 | Main Gate（大门） | 29.5593808 | 106.6264089 | 10 | 100 |
| 3 | Gate 2（二号门） | 29.5577214 | 106.6205962 | 35 | 100 |

两个门的点位由用户提供的 GCJ‑02 坐标（大门 `29.556501, 106.630133`；二号门 `29.554835, 106.624310`）转换而来，并非 OpenStreetMap 的门点标签。地图和算法共用 `algorithm.locations` 中的 WGS84 坐标。

**实测输出**（源地点 Garden kiosk，按上游返回顺序）：

| 排名 | 候选项 | `expectedTransferFlow`（原始值） | 两位小数 | coupon | finalProb | 余量 | 距离 km |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | Main Gate | 8.9809 | **8.98** | 47.1190 | 0.0998 | 40 | 0.415 |
| 2 | Gate 2 | 0.8719 | **0.87** | 18.0286 | 0.0097 | 15 | 0.315 |

界面仍按算法返回值生成推荐。把 Main Gate 的下一小时人数从 10 改成 60（演示者视图输入框回车即重算）后，大门不再有可分流余量，算法只推荐 Gate 2；地图仍标出两个门。

## 7. 可配置演示参数（`config/demo.json`）

| 键 | 含义 | 默认 |
| --- | --- | --- |
| `screen.css_width` / `css_height` / `pixel_ratio` | 面板基准尺寸与截图倍率；宽高须保持 4:3 | 640 / 480 / 2 |
| `queue.fresh_window_minutes` | 读数新鲜度阈值，超过即视为过期 | 5 |
| `queue.service_rate_per_min` | 模拟服务速率区间，决定等待区间 | [2, 3] |
| `queue.long_wait_minutes` | 触发“长等待”提示的阈值 | 15 |
| `queue.low_crowd_percent` / `high_crowd_percent` | 拥挤程度分档 | 30 / 65 |
| `walking_routes.<id>.minutes` / `distance_m` | 单独配置的模拟步行路线 | 2→6 min/430 m，3→12 min/950 m |
| `guidance.route_m` / `speed_mps` / `segments` | 引导段长度、演示速度 | 50 m / 5 m·s⁻¹ / 5 |
| `guidance.junction` | 模拟交接点的 WGS84 坐标 | 29.5569488, 106.6238126 |
| `umbrella_bay.initial_slots` | 6 个槽位初始库存 | 1/2/4/5 有伞 |
| `algorithm.locations[].next_hour_flow` | 仿真提供的下一小时预测人数 | 90 / 10 / 35 |
| `algorithm.regression_reference` | 演示者视图回归核对基准 | 8.98 / 0.87 |

## 8. 交付图片

目录中现有图片及验收记录是原 Task 8.1 场景的存档；按下方命令可用南山植物园场景重新生成图片。

| 报告图位 | 文件 | 内容 |
| --- | --- | --- |
| Figure 1 · Destination choice | `screenshots/figure1-destination-choice.png` | 新鲜队列读数（`Estimated wait 8–12 min`、`Last updated`）与两个备选地点同屏，含 `Why Lake Garden` |
| Figure 2 · Guidance and handover | `screenshots/figure2-guidance-handover.png` | 左：路线确认（引导段 50 m）；右：`End of guided section` + `Continue on foot` 的地图交接 |
| Figure 3 · Weather and amenities | `screenshots/figure3-weather-umbrella.png` | 雨天首页（`Simulated weather` / 借伞入口）、`Assigned slot` 借伞、`Simulated latch confirmation` 还伞 |

原图（未拼接单帧）在 `screenshots/raw/`，同一次运行的算法结果与伞仓台账在 `screenshots/manifest.json`，演示者视图全景在 `screenshots/presenter-console.png`。

重新生成（服务需已在运行）：

```powershell
.\.venv\Scripts\python.exe tools\capture_screenshots.py
# 指定浏览器：--channel msedge / --channel chrome
```

脚本会先重置演示，从接口读取面板尺寸与像素倍率（默认 640 × 480、2x），再用 Playwright 抓取面板，最后用 Pillow 拼接并加英文图注。

> 本次环境中 `playwright install chromium` 的浏览器包下载未能完成（约 780 MB 下载中断、缺 `chrome-headless-shell.exe`），脚本按内置顺序退回系统 Microsoft Edge 158 完成抓取，因此上面三张图来自同一次可在任意浏览器复现的演示。有 Chromium 包时脚本优先使用内置 Chromium。

## 9. 原 Task 8.1 实测存档

下列是旧场景的验收记录；新版算法样例见第 6 节。原版 `tools/verify_demo.py` 的 17 项验收输出保存在 `screenshots/verification.json`。

* 算法：Cable Car 90 → Lake Garden 9.36、Hill Lookout 0.57（原始 9.3577 / 0.5742），顺序 `['Lake Garden', 'Hill Lookout']`；把 Lake Garden 改成 60 后只返回 `['Hill Lookout']`。
* 队列：24 人 ÷ 2–3 人/分 → `Estimated wait 8–12 min`；标为过期后 `wait_low` 变 `null`，显示 `Queue update pending`（8.0 min 前读数）。
* 取消引导：走到 6.5 m 时取消，记录 `cancelled at 6.5 m of 50 m`。
* 检修暂停：6.3 m 时开检修，1.5 s 后仍是 `6.3 → 6.3 m`（`paused`），解除后继续到 50 m `arrived`；检修期间重新引导被拒（`Guided section disabled during umbrella bay maintenance`）。
* 借伞：分配 slot 1，传感器前库存在 4 不变；传感器触发后确认 → **4 → 3**，held 1；再次确认 `Already recorded — stock unchanged.`（仍为 3）。
* 还伞：分配空槽 1，锁扣确认后归还 → **3 → 4**，held 0。

## 10. 自动核对

```powershell
.\.venv\Scripts\python.exe -m unittest discover -s tests -v   # 16 项，离线
.\.venv\Scripts\python.exe tools\verify_demo.py
```

`verify_demo.py` 对运行中的服务执行 17 项验收：算法回归值、默认等待区间、理由文案、改人数后重算、数据过期、算法不可用回退、取消引导、检修暂停与续跑、检修禁用引导、借还伞各一次并重复确认、无伞入口隐藏。如需保留原 Task 8.1 验收存档，请给 `--json` 指定不同的输出路径或不指定该选项。

## 11. 已知限制

* **单演示会话**：状态存在单个进程内存里，多台设备共享同一台“机器人”，不支持多游客并发；重启即复位。
* **引导进度按服务器时钟推进**，在浏览器轮询时刷新；关闭页面不会停止计时。
* **伞仓为纯模拟**：传感器信号由演示者视图触发，无实体锁扣或 RFID；6 个槽位固定为 2 × 3。
* **队列读数只覆盖模拟入园终端**，两个门只显示模拟预测拥挤度；读取失败时按过期处理。
* **底图是真实地理数据的简化版本，路线不是实地导航**：终端、交接点、50 m 引导段、步行线与步行时长均为演示设定，不代表实际通行条件或开放状态。
* **上游依赖较重**：为直接 `import` 上游 `predictor.py`，需安装 torch / pandas / scikit-learn（首次下载数百 MB）；演示只用确定性样例输入，不接真实预测调度或数据库。
* **队列读数会自然过期**：默认 5 分钟新鲜度阈值也作用于真实时间，演示超过 5 分钟未刷新时首页会自动切到 `Queue update pending`（这是阈值在起作用，不是故障）；点 **Refresh reading** 即恢复。
* 等待区间按“人数 ÷ 服务速率”取整上界计算，未考虑排队约束下的随机波动。
