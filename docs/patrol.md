# 连续巡检实验 · v0.2

**研究问题**　给定同一套 Reach、Stay、Avoid 技能，按预计用时选择下一目标，能否比按距离选点更快完成四站巡检？

## 方法

[巡检执行器](../src/patrol.ts) 保留飞机位置、速度、朝向和时钟。每次决策时先等待飞机刹停。[选点器](../src/policy.ts) 用可见性图构造候选航线，最多比较四个目标的 24 种排列。只有每一段都有几何路径的顺序才会进入候选集。每次只提交第一段。到站后从实际状态重新求解。

| 接口 | 动作和前置条件 | 完成或失败 |
| --- | --- | --- |
| `Reach.accepts`、`Reach.command` | 检查起点到首航点、相邻航点间的整条线段和末端目标归属。沿航点序列生成限速指令 | 满足 Stay 条件后交接。缺少可用路径时报告 blocked |
| `Stay.canStart`、`Stay.command` | 速度不超过 0.5 m/s，刹停线段位于目标区与自由空间内。自动模式下发零速度请求 | 完整步连续满足条件直至规定时长。条件中断后计时归零 |
| `Avoid.admissible`、`Avoid.swept` | 每步检查候选位移及后续刹停线段，并复核实际位移 | 请求不合规时制动。实际安全条件失效后终止本轮巡检 |

任意一站未完成，整趟巡检都不能报告成功。单站执行超时为 60 秒。桌面版由[自动实验](../src/experiment.ts)在启动时发起巡检，每一段因避障受阻后最多自动重规划一次。无法规划、再次受阻、超时或安全条件失效时，本次实验以失败结束。状态记录见 `Patrol.report().events`。

### 制动检查能保证什么

当前控制器使用 120 Hz 分段匀速运动。设当前速率为 s，步长为 Δt，直线制动减速度为 b = 7 m/s²。刹车时先把速率降至 s′ = max(0, s − bΔt)，再沿原方向移动 s′Δt。对于 s ≥ bΔt，

    s′Δt + s′²/(2b) = s²/(2b) − bΔt²/2 ≤ s²/(2b)

若 s < bΔt，下一步位移为零。因此，刹停过程后续所需线段始终包含在切入 Stay 时已检查的线段内。在静态障碍、精确状态和此更新规则下，持续制动并悬停可以保持这个集合约束。组合区域的保守包含判据见 [skills.ts](../src/skills.ts)。

这个推论只覆盖已验证的刹停与悬停过程。它不能证明所有 Reach 都能成功，也不能把不同目标中心之间的几何连线直接当作实际停靠点之间的执行保证。

## 本机训练与复现

使用 Node.js 24 在仓库根目录运行。首条命令会用新权重替换 [travel-model.json](../src/travel-model.json)。桌面可执行文件包含构建当时的权重，更新后需运行 `npm.cmd run desktop:build`。

```powershell
npm.cmd run train
npm.cmd test
npm.cmd run patrol
node --experimental-strip-types scripts/patrol.mjs --seed=40000 --count=100 --density=all --start=sample > replay.jsonl
node --experimental-strip-types scripts/compare.mjs replay.jsonl
```

只查看已保存的结果可运行 `npm.cmd run compare`。自定义训练集可以运行 `npm.cmd run train -- --seed=50000 --count=90`。选取训练种子时，请留出后续 12 个种子用于验证，并与测试集隔离。

[训练脚本](../scripts/train.mjs) 从低空车道、不同高度与目标附近采样静止起点。标签为模拟器实际完成时间减去规定停留时间。已经处于目标区内的静止起点直接执行 Stay，移动时间为零。非法起点、无法规划或未完成的航段不会作为有限耗时标签。可行性始终单独检查。

| 数据 | 种子范围 | 用于回归的航段 | 已在区内 | 被排除 |
| --- | --- | ---: | ---: | ---: |
| 训练 | 10000–10059 | 1,125 | 76 | 239 |
| 验证 | 10060–10071 | 220 | 19 | 49 |

模型用岭回归拟合航段耗时，特征包括航点段数、总长度及各段长度的分段线性函数。验证集平均绝对误差为 0.00720 秒，绝对误差第 95 百分位为 0.01922 秒。这些误差针对给定路径的单段飞行，完整巡检还会发生换站和重规划。训练得到的是耗时估计器。目标顺序由搜索决定，底层飞行使用确定性控制器。

## 独立配对实验

[原始记录](patrol.jsonl) 使用种子 40000–40099，每个种子分别生成三档密度。每个场景从东向 −6 至 6 米、高度 2 至 22 米、北向 −12 至 44 米的范围内抽取一个静止起点，排除离碰撞体或边界太近的位置。四种策略使用相同起点与场景。固定顺序为 B4、C2、B5、A1。就近优先比较直线距离，最短航程比较完整可行航线的折线总长。

| 选点策略 | 完成且通过 Avoid | 平均用时 | 选点中位耗时 | 选点 P95 |
| --- | ---: | ---: | ---: | ---: |
| 预测用时最短 | 300 / 300 | 37.23 s | 0.086 ms | 0.592 ms |
| 最短航程 | 300 / 300 | 37.66 s | 0.081 ms | 0.580 ms |
| 就近优先 | 300 / 300 | 38.54 s | 0.080 ms | 0.353 ms |
| 固定顺序 | 300 / 300 | 41.53 s | 0.051 ms | 0.174 ms |

平均用时为完整四站仿真时间，含共计 10 秒停留。选点计时取自本机 Node.js 的 `performance.now()`，包含候选路径查询、缓存访问、估价和排序，不包含渲染、飞行或策略训练。相同种子可复现仿真结果，实际计算耗时会随硬件与负载变化。

与最短航程相比，预测用时策略快 119 次、持平 179 次、慢 2 次，平均节省 0.438 秒。两次慢的情况都发生在高密度场景。种子 40025 慢 0.583 秒，40049 慢 0.558 秒。两次都先到 C2，刹停点相对 C2 中心存在偏移。下一段到 B5 的规划多经过一个中间航点。这个差异会使基于中心点计算的初始估时偏低。测试只涵盖四个固定目标和当前起点分布。

```powershell
node --experimental-strip-types scripts/patrol.mjs --seed=40025 --density=2 --start=sample --trace
node --experimental-strip-types scripts/patrol.mjs --seed=40049 --density=2 --start=sample --trace
```

### 用自己的选点逻辑

在 Node.js 中可从以下最小回合开始。任务索引与 [world.ts](../src/world.ts) 的 MISSIONS 数组一致。固定顺序接受目标子集，所以也可以直接传入自己的有序列表。

```js
import { generate } from './src/world.ts'
import { Airspace, Flight } from './src/flight.ts'
import { Patrol } from './src/patrol.ts'

const world = generate(2022, 1)
const flight = new Flight(new Airspace(world.solids))
const patrol = new Patrol(flight, 'fixed', [0, 2, 1, 3])
while (patrol.active) patrol.step()
console.log(patrol.report())
```

逐站决策时可修改 [policy.ts](../src/policy.ts) 中的候选排序。保留路径检查和执行器的实时保护，便于将策略效果与避障约束分开评估。
