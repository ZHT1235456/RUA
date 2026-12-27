# 开发与测试

[返回首页](../README.md) · [操作手册](guide.md) · [工具与程序接口](tools.md)

## 从源码启动

项目使用 Three.js、Vite、TypeScript 和 Tauri 2。下面的命令适用于 Windows PowerShell，从项目根目录运行。开发和测试使用 Node.js 24。首次拉取代码或依赖锁文件更新后，先安装依赖。

```powershell
npm.cmd ci
```

| 用途 | 命令 | 结果 |
| --- | --- | --- |
| 浏览器预览 | `npm.cmd run dev` | 打开 [127.0.0.1:1420](http://127.0.0.1:1420/)，可运行离线任务 |
| 桌面开发 | `npm.cmd run desktop` | 启动开发服务和桌面窗口，可使用[在线任务](guide.md#配置-deepseek) |
| 前端构建 | `npm.cmd run build` | 检查类型并写入 `dist/` |
| 桌面构建 | `npm.cmd run desktop:build` | 生成 `src-tauri/target/release/rua.exe`，不生成安装包 |

浏览器预览和桌面开发共用端口 1420，切换前请在原终端按 **Ctrl + C** 结束服务。桌面开发和构建需要 Rust、Windows C++ 构建工具及 WebView2。运行所需的场景素材和开场动画随程序分发。项目根目录的 `RUA.exe` 是交付副本，构建不会替换它。

## 本地验证

以下命令均不发起模型生成请求。桌面后端测试默认跳过需要在线凭据的用例。

```powershell
npm.cmd run check
npm.cmd test
cargo test --manifest-path src-tauri/Cargo.toml
```

| 验证内容 | 从项目根目录运行 |
| --- | --- |
| 对比结构化计划与程序的执行结果 | `node --experimental-strip-types scripts/check-preflight.mjs` |
| 绕障、曲线连续性、净空与速度 | `node --experimental-strip-types --test tests/trajectory.test.mjs` |
| 云台对准、观测反馈和按数量飞写 | `node --experimental-strip-types --test tests/observation.test.mjs tests/countFlight.test.mjs` |
| 机械臂间隙与夹爪对准 | `node --experimental-strip-types --test tests/armGeometry.test.mjs` |

### 执行一致性

[预演对照脚本](../scripts/check-preflight.mjs)使用 10 个园区编号和 3 档堆场密度。每种布局分别检查最近的两辆叉车、最近的两辆货车及最近的三辆货车。各目标连续观察 3 秒，随后返航。在当前布局中，最近的两辆货车位置固定，第三辆货车的观察位随布局变化。

每项任务分别使用结构化计划和程序生成动作。脚本核对目标编号、预演与正式飞行步数、完成状态和安全状态，并逐点比较两次仿真的采样记录。版本 0.11.0 下的复核结果为 30 种布局、180 次仿真，90 组配对采样记录全部一致。该测试使用固定输入，不调用在线模型。

### 运输与自适应控制

以下命令依次重放已记录的云端工具调用并检查异常分支，批量核验运输计划，最后比较固定参数控制与自适应控制的跟踪误差。

```powershell
node --experimental-strip-types --test tests/complexCargo.test.mjs
node --experimental-strip-types scripts/check-deliveries.mjs
node --experimental-strip-types scripts/check-transport.mjs
```

| 验证项目 | 输入与判据 | 复核结果 |
| --- | --- | --- |
| [库存复查](complex-cargo/live-predicate.json) | 按记录重放四轮工具调用，核对两次交付之间的库存 | C04 交付至 S4 后 D 空闲，随后 C03 交付至 D，84.942 s 时完成返航 |
| [运输约束](complex-cargo/README.md) | 各任务从初始库存独立执行，核对交付顺序、货位与终态 | 31 项可行任务全部完成，133 份错误计划和 8 条冲突指令均未被判定为完成 |
| [位置跟踪](adaptive-control.md) | 园区 2018，将 0.92 kg 的 C03 从货架 S3 运至车厢 A，计入载荷变化与阵风 | 完整仿真的运输阶段共 5 691 步，位置误差均方根为 0.754 cm，峰值为 2.258 cm |

完整运输仿真和独立动力学重放的控制条件不同。[自适应控制记录](adaptive-control.md)分别列出了两类结果。上述数据仅反映给定输入下的仿真行为，无法据此估计模型对任意指令的成功率。

下列报告区分了手写计划、保存的模型回复与实际在线请求。

- [飞行指令与轨迹对照](motion/README.md) · [机载观测对照](observation-check.md)
- [连续搬运](multi-cargo/README.md) · [复杂运输](complex-cargo/README.md) · [载荷变化与阵风补偿](adaptive-control.md)

## 场景与机体

园区由 121 个分块构成，飞行边界为东、西、南、北各 500 m，离地高度上限 100 m。近处按距离加载实例化细节，远处保留简化几何。图形细节的切换不会移除仿真碰撞体。画质自适应只调整图像分辨率，飞行逻辑保持固定步长。

[打开新旧场景对比](park-comparison.html)可对照 8 组相同机位的园区画面。拖动分隔线查看细节。行道树画面已更新至 0.8.1，其他机位沿用 0.8.0 的画面。页面和图片均保存在本地。

- [行道树](../src/trees.ts)按物体位置和编号生成树干、分枝、叶簇和树池。枝叶纹理和树皮纹理由[本地绘制程序](../src/plantTextures.ts)生成，重新进入同一分块会复现原来的树形。
- [树池近景](park-soil.jpg)可见向树根隆起的土面、颗粒和草丛。远景共用一层简化土面。[同机位旧版](park-trees-080.jpg)和[新版](park-trees.jpg)均使用原有树木范围及碰撞数据。
- [厂房与办公楼](../src/factory.ts)使用压型板、分格窗、门套、卷帘门、雨水管和独立入口。装卸区保留所有原有通道，屋面可见采光窗、风机和管线。
- [园区车辆](../src/vehicles.ts)保留原有停放位置和朝向。货车具有独立的驾驶室、底盘、车轮和货厢，叉车配有驾驶位、护顶架和液压门架。
- [分块渲染](../src/scenery.ts)使用近景、中景和远景三档模型。重复零件由[实例批次](../src/batch.ts)合并绘制。模型切换与碰撞、物体编号和飞行控制相互独立。细小装饰使用所属物体的简化碰撞包络，不单独生成可检查的目标。

### 四旋翼与机械臂

Q4 是为园区作业设计的虚拟机型。机身、机臂、电机、双镜头云台及起落架由[机体几何代码](../src/airframe.ts)按毫米生成。[桨叶](../src/rotor.ts)具有厚度、扭角和后掠，四副桨叶扫过的最远点距机体中心约 0.585 m，处于原有 0.60 m 碰撞包络内。[几何测试](../tests/drone.test.mjs)还检查了桨盘之间的间距和倾斜时的云台姿态。旋翼动画只用于显示。检查目标时的云台角度参与任务判定，使用仿真位置作为光心，按包围盒估算遮挡。

机械臂固定在机腹传感器后方，收起时肘关节位于两根滑管之间。取放时，夹爪降到云台下方再对准货箱。预演、飞行和画面共用[关节位置计算](../src/armMotion.ts)。控制器按几何包络检查装卸时的间隙和挂载对准状态，超限时中止作业。

机械臂几何测试逐步复查装车与归位过程，网格允许 0.02 mm 的贴合误差。查看[挂载](arm-dock.jpg)、[转向](arm-turn.jpg)和[夹持](arm-latched.jpg)近景，或在软件中按 **I** 打开[机体视图](guide.md#查看机体)。

### 航向指引

[渲染代码](../src/routeGuide.ts)按当前动作的仿真时间查找曲线进度，沿曲线长度截取前方一段。跟随视角和俯视视角按投影调整箭头宽度。第一视角将指引近端略微下移，避免直行时整条路径在画面中心重叠。此效果只读取飞行状态，不会改变航线、控制器或预演结果。

### 开场动画

[开场镜头](../scripts/opening.ts) 使用机体模型和默认园区预渲染，成片随程序打包。需要重新出片时，在 Windows 上释放 1420 端口，运行 `cargo build --manifest-path src-tauri/Cargo.toml`，再运行 `node scripts/render-opening.mjs --preview` 在 `src-tauri/target/proofs` 检查关键帧。去掉 `--preview` 后会调用 FFmpeg 的 libx264 编码器，更新 1080p、60 帧每秒的无声开场。可以用环境变量 `FFMPEG` 指定可执行文件路径。

### 素材来源

天空、混凝土与金属纹理来自 Poly Haven 的 [Kloofendal 48d Partly Cloudy Pure Sky](https://polyhaven.com/a/kloofendal_48d_partly_cloudy_puresky)、[Concrete Floor 02](https://polyhaven.com/a/concrete_floor_02) 和 [Rusty Metal 02](https://polyhaven.com/a/rusty_metal_02)，按 [CC0](https://polyhaven.com/license) 提供。厂房、货物、车辆和四旋翼使用程序化几何。

## 历史基准实验

四站任务和原有耗时估计策略仍用于命令行基准测试。桌面版和模型工具不再使用这组固定目标。原始记录见 [四站策略对比](patrol.md)。

使用 Node.js 24 可直接运行，无需显卡、桌面窗口或训练服务器。

```powershell
npm.cmd test
npm.cmd run evaluate
node --experimental-strip-types scripts/evaluate.mjs --seed=2000 --count=100 --density=1 > trials.jsonl
```

每个种子运行四项任务。密度 0、1、2 分别表示低、标准、高。每行 JSON 记录种子、任务、首次进入时间、连续停留时间、是否保持安全、采样点最小余量、制动次数和终止状态。计时从起飞状态开始，时限为 60 秒。所有参数相同会得到相同的逻辑布局，与渲染分块加载顺序无关。中心任务点固定，因此不同种子并不意味着所有航线都不同。

[基线记录](baseline.jsonl) 包含种子 2000 至 2099、三档密度、四项任务的 1,200 个回合。每个回合都在时限内完成。可以按 `(seed, density, task)` 与新策略逐一比较，避免因场景分布不同误读性能。文件存的是回合指标。需要位置序列时使用界面的「导出轨迹」。

用自己的策略做对比实验时，可以复用 [world.ts](../src/world.ts)、[flight.ts](../src/flight.ts) 和 [skills.ts](../src/skills.ts)。[evaluate.mjs](../scripts/evaluate.mjs) 展示了单站回合。省略 `startAuto()` 即可向 `step([东向速度, 垂直速度, 北向速度])` 传入速度指令，单位为 m/s。用 `select(任务索引)` 从当前位置切换目标，随后调用 `startAuto()`。用 `reset(任务索引)` 才会回到起点并将时钟清零。
