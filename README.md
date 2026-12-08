# 本地高保真触屏 Demo（Task 8.1）

*Scenic Area Guidance & Crowd Evacuation Robot* 的游客面板演示实现：一台模拟机器人、一个模拟缆车排队终端、一段获批的 50 m 引导路线。界面为英文，本说明为工程说明（中文）。

面板以 **420 × 588 CSS px（1 : 1.4 竖向）** 渲染，对应 Task 6.1 的 300 × 420 mm 竖向屏幕比例；截图按 2 倍设备像素导出为 840 × 1176 px。页眉的 `SIMULATION` 徽标与页脚 `Simulated data · no live services` 在每个界面常驻。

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

首次安装后完全离线运行：不依赖微信登录、在线地图、天气服务、远程数据库或实体设备；页面、地图、字体全部来自本地文件。

### 2.1 独立运行（不依赖 ThisWay 仓库）

`face/` 是自包含项目：算法以源码副本形式放在 `vendor/cidi_model/`，运行期不读取 `backend/`。

* 可以整个目录拷到仓库以外的任意路径，按上面同样的命令建 venv、装依赖、启动；
* 上游只在本机检出，用于**核对**副本是否一致（`Get-FileHash`），不是运行前提；
* 出处、提交号、四个文件的 sha256 与升级步骤见 [vendor/cidi_model/PROVENANCE.md](vendor/cidi_model/PROVENANCE.md)。

已实测：把 `face/` 复制到 `%TEMP%\face-standalone`（父目录无 `backend/`）后，16 项单测通过，`server.py` 在 8781 端口启动，`/api/state` 返回 Lake Garden 9.36 / Hill Lookout 0.57，`tools/verify_demo.py` 17/17 通过，`absolute_path` 指向该临时目录。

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

## 4. 初始场景与重置

初始状态：晴（Clear, 21 °C）、缆车队列 24 人、读数新鲜、伞仓 4/6 有伞（槽位 3、6 为空）、引导空闲、无检修、算法在线。

重置方式：

* 演示者视图 **Reset demo** 按钮；
* `POST /api/presenter/reset`；
* 重启 `server.py`（状态只在内存中）。

演示者视图可切换：Rain、Stale queue reading、Umbrella bay maintenance、Algorithm outage；可改队列人数与服务速率、改算法输入人数、触发伞仓传感器信号。所有切换都写入服务端事件日志，便于复述演示过程。

## 5. 演示路径（约 3 分钟）

1. 演示者视图点 **Reset demo**，再点 **Refresh reading**。
2. 打开游客面板：看到缆车队列 `24 people in line`、`Estimated wait 8–12 min`、`Last updated HH:MM`；推荐 `Lake Garden`（`6-minute walk`、`Low crowd · 10% of capacity`）与理由 *"Lake Garden has more spare capacity and is a 6-minute walk."*；备选 `Hill Lookout`（12 分钟、Busy 35%）；底部保留 **Stay at Cable Car** / **Map** / **Staff**。
3. 点 **Choose Lake Garden** → **Guide me to the junction**：确认页写明机器人只带到岔路口（50 m）→ **Start guided section** → 进度条 0→50 m（可随时 **Cancel guided section**）→ 抵达显示 `Guided section complete`、地图标注当前位置 / 引导终点 / 最终目的地 → **Continue on foot** 进入步行地图。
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

**确定性样例**（下一小时人数为仿真直接给出的预测输入）：

| id | 地点 | 纬度 | 经度 | 下一小时人数 | 容量 |
| --- | --- | --- | --- | --- | --- |
| 1 | Cable Car | 30.000 | 110.000 | 90 | 100 |
| 2 | Lake Garden | 30.000 | 110.004 | 10 | 100 |
| 3 | Hill Lookout | 30.000 | 110.010 | 35 | 100 |

**实测输出**（源地点 Cable Car，按上游返回顺序）：

| 排名 | 候选项 | `expectedTransferFlow`（原始值） | 两位小数 | coupon | finalProb | 余量 | 距离 km |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | Lake Garden | 9.3577 | **9.36** | 47.4038 | 0.1040 | 40 | 0.385 |
| 2 | Hill Lookout | 0.5742 | **0.57** | 15.8365 | 0.0064 | 15 | 0.963 |

分流前后：Cable Car 90.00 → 80.07（CI 9.0 → 8.0068），Lake Garden 10.00 → 19.36，Hill Lookout 35.00 → 35.57。与报告给出的 9.36 / 0.57 一致。

界面只读算法返回值：目的地顺序、拥挤百分比、余量与理由文字都由返回数据生成，没有把 9.36 / 0.57 写进成功响应。把 Lake Garden 的下一小时人数从 10 改成 60（演示者视图输入框回车即重算）后，Lake Garden 余量归零，接口只返回 Hill Lookout，首页随之更新。

## 7. 可配置演示参数（`config/demo.json`）

| 键 | 含义 | 默认 |
| --- | --- | --- |
| `queue.fresh_window_minutes` | 读数新鲜度阈值，超过即视为过期 | 5 |
| `queue.service_rate_per_min` | 模拟服务速率区间，决定等待区间 | [2, 3] |
| `queue.long_wait_minutes` | 触发“长等待”提示的阈值 | 15 |
| `queue.low_crowd_percent` / `high_crowd_percent` | 拥挤程度分档 | 30 / 65 |
| `walking_routes.<id>.minutes` / `distance_m` | 单独配置的模拟步行路线 | 2→6 min/430 m，3→12 min/950 m |
| `guidance.route_m` / `speed_mps` / `segments` | 引导段长度、演示速度 | 50 m / 5 m·s⁻¹ / 5 |
| `umbrella_bay.initial_slots` | 6 个槽位初始库存 | 1/2/4/5 有伞 |
| `algorithm.locations[].next_hour_flow` | 仿真提供的下一小时预测人数 | 90 / 10 / 35 |
| `algorithm.regression_reference` | 演示者视图回归核对基准 | 9.36 / 0.57 |

## 8. 交付图片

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

脚本会先重置演示，再通过演示者视图点击 Rain / 传感器信号，用 Playwright 以 420×588、2x 抓取面板，最后用 Pillow 拼接并加英文图注。

> 本次环境中 `playwright install chromium` 的浏览器包下载未能完成（约 780 MB 下载中断、缺 `chrome-headless-shell.exe`），脚本按内置顺序退回系统 Microsoft Edge 158 完成抓取，因此上面三张图来自同一次可在任意浏览器复现的演示。有 Chromium 包时脚本优先使用内置 Chromium。

## 9. 实测记录（单次运行）

服务以 `python server.py` 启动，浏览器与脚本在同一进程上操作；`tools/verify_demo.py` 实测 17/17 通过，`screenshots/verification.json` 保存了完整输出。

* 算法：Cable Car 90 → Lake Garden 9.36、Hill Lookout 0.57（原始 9.3577 / 0.5742），顺序 `['Lake Garden', 'Hill Lookout']`；把 Lake Garden 改成 60 后只返回 `['Hill Lookout']`。
* 队列：24 人 ÷ 2–3 人/分 → `Estimated wait 8–12 min`；标为过期后 `wait_low` 变 `null`，显示 `Queue update pending`（8.0 min 前读数）。
* 取消引导：走到 6.5 m 时取消，记录 `cancelled at 6.5 m of 50 m`。
* 检修暂停：6.3 m 时开检修，1.5 s 后仍是 `6.3 → 6.3 m`（`paused`），解除后继续到 50 m `arrived`；检修期间重新引导被拒（`Guided section disabled during umbrella bay maintenance`）。
* 借伞：分配 slot 1，传感器前库存在 4 不变；传感器触发后确认 → **4 → 3**，held 1；再次确认 `Already recorded — stock unchanged.`（仍为 3）。
* 还伞：分配空槽 1，锁扣确认后归还 → **3 → 4**，held 0。

## 10. 自动核对

```powershell
.\.venv\Scripts\python.exe -m unittest discover -s tests -v   # 16 项，离线
.\.venv\Scripts\python.exe tools\verify_demo.py --json screenshots\verification.json
```

`verify_demo.py` 对运行中的服务执行 17 项验收（实测 17/17 通过）：算法回归值、默认等待区间、理由文案、改人数后重算、数据过期、算法不可用回退、取消引导、检修暂停与续跑、检修禁用引导、借还伞各一次并重复确认、无伞入口隐藏。结果见 `screenshots/verification.json`。

## 11. 已知限制

* **单演示会话**：状态存在单个进程内存里，多台设备共享同一台“机器人”，不支持多游客并发；重启即复位。
* **引导进度按服务器时钟推进**，在浏览器轮询时刷新；关闭页面不会停止计时。
* **伞仓为纯模拟**：传感器信号由演示者视图触发，无实体锁扣或 RFID；6 个槽位固定为 2 × 3。
* **队列读数只覆盖缆车站**（一个终端一条读数），其余地点只显示预测拥挤程度；读取失败时按过期处理。
* **路线与地图为示意**：50 m / 5 m·s⁻¹ 是为演示加速的数值，地图是本地 SVG 示意图，不是真实地理数据。
* **上游依赖较重**：为直接 `import` 上游 `predictor.py`，需安装 torch / pandas / scikit-learn（首次下载数百 MB）；演示只用确定性样例输入，不接真实预测调度或数据库。
* **队列读数会自然过期**：默认 5 分钟新鲜度阈值也作用于真实时间，演示超过 5 分钟未刷新时首页会自动切到 `Queue update pending`（这是阈值在起作用，不是故障）；点 **Refresh reading** 即恢复。
* 等待区间按“人数 ÷ 服务速率”取整上界计算，未考虑排队约束下的随机波动。
