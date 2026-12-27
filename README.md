# 基于 Robot-Use Agent 的无人机模拟

[开发日志 (PDF)](docs/基于Robot-Use%20Agent的无人机模拟软件开发日志.pdf) · [Release 下载](https://github.com/ZHT1235456/RUA/releases) · [仿真演示](public/rua-opening.mp4) · [使用手册](docs/guide.md) · [工具接口](docs/tools.md) · [开发与验证](docs/development.md)

本项目在 $1\,\text{km} \times 1\,\text{km}$ 三维工业园区仿真环境中，面向 **Robot-Use Agent（RUA）** 范式实现了四旋翼无人机（RUA Q4）自主巡检与机械臂搬运仿真系统。桌面端在线模式直接接入 **DeepSeek 官方 API**（`https://api.deepseek.com`，调用 `deepseek-flash` 模型与 Tool Calling 接口，由 Rust 后端直连并从 Windows 凭据管理器读取 `RUA.DeepSeek` 密钥），不直接输出底层电机推力，而是作为高层决策核心，通过类型化工具接口与 QuickJS 隔离沙盒编排任务级指令；本地调度器完成语义约束核对、三维 RRT* 路径规划、五次贝塞尔轨迹平滑与 120 Hz 确定性预演，再由带在线质量与风扰估计的自适应控制器执行飞行与装卸作业，并将实际状态、库存变更与机载观测闭环回传给模型。

| 工业园区三维全景（121 分块程序化场景） | RUA Q4 四旋翼机体检查视图 |
| :---: | :---: |
| ![工业园区三维航拍全景](docs/park-aerial.jpg) | ![RUA Q4 机体检查视角](docs/q4.png) |

| 自主绕飞与三维航向指引 | 仓库货架机械臂携货出库 |
| :---: | :---: |
| ![四旋翼在园区主路上执行绕飞任务](docs/dialog/flight.png) | ![四旋翼携带工具箱离开仓库货架](docs/dialog/carry.png) |

## 研究背景与 RUA 技术范式

近年来，具身智能领域正在从“为每项任务从零训练端到端 VLA 策略”向 **Robot-Use Agent（RUA）** 范式演进——其思想源自 *Code as Policies*（Liang 等，arXiv:2209.07753），并在 2026 年的 *OpenRUA*（Chu 等，arXiv:2610.02459）、*Democratizing Robot-Use Agents / uni-robot-agent*（Yuan 等，arXiv:2611.01560）、*Toward Agentic Robotics*（Lai 等，arXiv:2611.34778）以及 *$\eta_0$*（Zhang 等，arXiv:2612.40976）等工作中系统化落地：让具备空间、几何与编程能力的通用大模型像操作软件一样，通过结构化的 **Harness（执行护栏与工具层）** 调用机器人原生接口，实现“感知—推理—预演—执行—复查”的闭环自主作业。

本项目将上述范式工程化到四旋翼无人机与空中机械臂领域，详细论文背景、数学推导与彩色架构流程图见 [《基于Robot-Use Agent的无人机模拟软件开发日志》](docs/基于Robot-Use%20Agent的无人机模拟软件开发日志.pdf)。

## 任务执行机制与交互界面

模型根据自然语言指令、场景快照和历史执行记录选择工具或编写同步 JavaScript 程序，在 QuickJS WebAssembly 隔离工作线程中生成动作序列。本地调度器依次执行**参数与语义约束核对 → 三维 RRT* + 五次贝塞尔规划 → 120 Hz 副本预演**；预演通过后方才进入正式飞行，并在需要后续决策（`more=true`）时回传机载视野、已检查目标编号或最新库存。

[![任务决策、工具调度与仿真执行之间的反馈关系](docs/architecture.svg)](docs/architecture.svg)

| 在线自然语言任务与约束识别 | 离线沙盒任务与仅预演模式 |
| :---: | :---: |
| ![在线任务对话框，展示中文指令与自动识别出的观测决策条件](docs/dialog/task.png) | ![离线任务对话框，支持园区编号、堆场密度与自定义 JS 程序](docs/dialog/offline.png) |

| 装卸口近距避障与 `Avoid` 告警 | 暂停面板与二维实时航迹图 |
| :---: | :---: |
| ![四旋翼在装卸口 B4 触发 Avoid 安全余量告警](docs/avoid.png) | ![暂停菜单展示已飞实线轨迹、计划虚线航线与导出选项](docs/pause.png) |

## 机载观测决策与空中计数飞写

机载相机在 58° 垂直视场、80 m 量程内以 96 × 54 条射线计算遮挡并输出结构化视野；需要判读车身喷字等外观细节时，可开启「附机载画面」按需发送 768 × 432 仿真相机图像。在[机载观测对照实验](docs/observation-check.md)中，同一辆叉车从西侧和正上方观测时，模型依据实际视野分别作出“读出 `FL 028`（末位偶数）后返航”与“护顶架遮挡无法辨认、原地报告”的不同决策。对于「检查全部叉车并飞出对应数字」任务，控制器核对全部目标的云台锁定与无遮挡停留后，自动生成笔画航线完成空中数字飞写。

| 西侧机载画面（清晰读出 `FL 028` → 返航） | 正上方机载画面（护顶架遮挡 → 原地报告） |
| :---: | :---: |
| ![西侧画面，叉车车身中部可读出 FL 028](docs/sensor-west.jpg) | ![俯视画面，叉车护顶架遮住了车身侧面的喷字](docs/sensor-above.jpg) |

| 检查两辆叉车后空中飞出数字 `2`（俯视实测） | 机腹折叠机械臂与双镜头云台近景 |
| :---: | :---: |
| ![默认园区中检查两辆叉车后飞出的数字 2](docs/count-flight-2.jpg) | ![Q4 机腹机械臂与双镜头云台近景特写](docs/arm-dock.jpg) |

## 机械臂装卸与基于库存反馈的连续搬运

无人机可自主飞往仓库工具柜挂载 0.42 kg 机械臂，在两组货架（S1–S4）与货车车厢（A–D）间搬运 0.32–0.92 kg 货物。搬运过程中，120 Hz 自适应控制器在线辨识总质量（2.40–3.74 kg）并滤波估计水平阵风扰动（峰值 5.34 N），在载荷阶跃与阵风复合扰动下将位置跟踪均方根误差从固定参数的 **17.04 cm** 压低至 **0.73 cm**（完整运输仿真 5,691 步实测 RMS 为 **0.754 cm**，峰值 **2.258 cm**）。

| 货架 S3 伸臂精准夹取 C03 工具箱（0.92 kg） | 飞入货车车厢 A 位放下 C03 并松开夹爪 |
| :---: | :---: |
| ![机械臂在货架 S3 夹取工具箱](docs/arm-grasp.jpg) | ![工具箱放入车厢 A 后夹爪松开](docs/arm-drop.jpg) |

以下多轮条件分支搬运取自[已保存的 DeepSeek 调用记录](docs/complex-cargo/live-predicate.json)。初始状态下，C04 位于车厢 D，C03 位于货架 S3，机械臂未安装：

> 先把车厢 D 的 C04 放入货架 S4，重新查询库存。如果车厢 D 为空，就把货架上的 C03 放入车厢 D，否则把 C03 放入车厢 A。最后拆臂返航。

| 轮次 | 工具调用 | 执行结果与反馈 | 仿真时刻 |
| ---: | --- | --- | ---: |
| 1 | `attach_arm` | 无人机前往工具柜安装机械臂，启用货物操作工具 | 11.483 s |
| 2 | `find_cargo` | 查询库存，确认 C04 占用 D，C03 位于 S3 | 11.483 s |
| 3 | `run_plan` | 将 C04 从 D 移至 S4，停稳后复查库存，确认 D 空闲（`more=true`） | 40.467 s |
| 4 | `run_plan` | 将 C03 从 S3 移至 D，卸下机械臂并返回起点 | 84.942 s |

在[对照测试](docs/complex-cargo/README.md)中，31 项可行运输任务全部完成，133 份错误计划（含跳过复查、漏搬、错位、乱序、错误分支）和 8 条冲突指令均被起飞前拦截。

## 运动控制与完成判据

园区飞行范围为 1 km × 1 km，离地高度上限为 100 m。规划器在直线航段受阻时采用三维 RRT* 搜索无碰通路，并以 $C^2$ 连续的分段五次贝塞尔曲线平滑航迹；控制器以 120 Hz 更新机体状态，每步基于最大制动减速度 $b = 7\,\text{m/s}^2$ 核验前向位移与直线刹停线段 $|v|\Delta t + |v|^2/(2b)$ 是否同时落于安全自由空间内。定点观测要求无人机距观察位 $\le 0.35\,\text{m}$、速率 $\le 0.5\,\text{m/s}$、制动与净空达标且云台持续无遮挡对准目标，任一条件中断即重置有效计时。

系统仅核验已识别的任务约束。仿真采用静态场景、已知位置与简化碰撞模型，验证结果不构成实机飞行安全证明。

[路径规划与预演](docs/tools.md#连续航线与路径规划) · [任务完成判据](docs/tools.md#如何判定任务完成) · [自适应控制实验](docs/adaptive-control.md) · [机载观测对照](docs/observation-check.md)

## 运行与复现

Windows 桌面版（v0.11.0）可直接从 [GitHub Releases](https://github.com/ZHT1235456/RUA/releases) 下载 `RUA.exe` 运行，初始状态为待命。离线模式支持运行预设示例或自定义 JavaScript 程序；在线模式直接连接 **DeepSeek API**（`https://api.deepseek.com/chat/completions`，模型 `deepseek-flash`）解析中文自然语言指令并执行多轮工具调用，需预先通过 Windows 凭据管理器[配置访问凭据](docs/guide.md#配置-deepseek)（`RUA.DeepSeek`），全部 HTTPS 请求由 Rust 后端加密发送且密钥用后内存擦除，机载图像默认不上传。

源码环境使用 Node.js 24（桌面构建另需 Rust 与 WebView2）。在项目根目录安装依赖后，可离线复现全套单元测试与重放验证：

```powershell
npm.cmd ci
npm.cmd test
node --experimental-strip-types --test tests/complexCargo.test.mjs
node --experimental-strip-types scripts/check-transport.mjs
```

`npm.cmd run dev` 启动[浏览器离线预览](http://127.0.0.1:1420/)；桌面开发使用 `npm.cmd run desktop`（两者共用端口 1420，需分别启动）。完整环境要求与验证脚本见[开发与测试](docs/development.md)。

**任务资料与实验报告**　[开发日志 (PDF)](docs/基于Robot-Use%20Agent的无人机模拟软件开发日志.pdf) · [飞行指令](docs/motion/instructions.md) · [运输指令](docs/complex-cargo/instructions.md) · [轨迹回放](docs/motion/flights.html) · [连续搬运录像](docs/multi-cargo/three-boxes.mp4)
