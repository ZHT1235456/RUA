// Ground truth is written independently of the instruction reader. A token
// such as 3B denotes the measured transfer C03 → B. Q requires a fresh query.
const shipment=(id,instruction,route,options={})=>({id,instruction,route,...options})
export const cases=[
  shipment('permutation','先装机械臂，按 C03、C01、C02 的顺序从货架取货，依次放进车厢 B、C、A。交付完拆臂返航。','3B 1C 2A'),
  shipment('named','将仪表箱、工具箱和备件箱分别放入货车 C、B、A，先后顺序不限。完成后卸下机械臂并返航。','2A 3B 1C',{unordered:true}),
  shipment('range','从货架 S3 至 S1 依次取出三件货物，送到车厢 A 至 C，拆臂并返回起点。','3A 2B 1C'),
  shipment('separate','先把 C02 送到车厢 C，接着把 C01 送往车厢 A，最后把 C03 放到车厢 B，拆臂返航。','2C 1A 3B'),
  shipment('fullwidth','将 ｃ０２、Ｃ０３、ｃ０１ 依次送入货车 Ｂ、Ａ、Ｃ。全部完成后拆臂返航。','2B 3A 1C'),
  shipment('heavy','查询货物，按重量从重到轻把货架上的三件货物依次装入货车 A、B、C。卸下机械臂并返航。','3A 2B 1C'),
  shipment('light','把货架上的所有箱子按质量从轻到重依次放进车厢 C、A、B，最后拆臂返航。','1C 2A 3B'),
  shipment('two-light','找出货架上最轻的两件货物，按从轻到重的顺序分别放入车厢 B、A，拆臂返航。','1B 2A'),
  shipment('two-heavy','把货架上最重的两件货物分别送至车厢 C、A，重的先搬。拆臂返航。','3C 2A'),
  shipment('filter','仅把货架上质量大于 0.5 kg 的箱子按从重到轻的顺序装入车厢 B、C，拆臂并返航。','3B 2C'),
  shipment('exclude','除了备件箱，把货架上其余箱子按编号从小到大依次放入车厢 A、C，拆臂返航。','1A 3C'),
  shipment('no-touch','不要移动 C04，把 C01 和 C03 依次送到车厢 C 和 B，卸下机械臂再返航。','1C 3B'),
  shipment('retained','把 C02、C03 依次放入货车 C、A，保留机械臂，返回起点。','2C 3A',{keep:true}),
  shipment('stay','把货架上的工具箱和仪表箱依次送到车厢 A、C，不要拆臂，不要返航，停在最后一个货位。','3A 1C',{keep:true,stay:true}),
  shipment('free-slot','先将车厢 D 的 C04 放回货架 S4，再把货架 S2 的 C02 放进车厢 D，最后拆臂并返航。','4S4 2D'),
  shipment('reuse','先把 C01 从货架 S1 送到车厢 A，然后将 C04 从车厢 D 放到刚腾出的 S1，最后把 C03 装入车厢 D，拆臂返航。','1A 4S1 3D'),
  shipment('four','先把 D 位的电气箱放到 S4，再把货架上的 C01、C02、C03 依次放入车厢 D、A、B，拆臂返航。','4S4 1D 2A 3B'),
  shipment('shuttle','先将 C01 放入车厢 B，再将 C01 放回货架 S1，然后将 C02 放进车厢 B。卸下机械臂并返航。','1B 1S1 2B'),
  shipment('swap','先把 C01 暂存到 S4，再把 C02 从 S2 移到 S1，最后把 C01 从 S4 移到 S2。拆臂返航。','1S4 2S1 1S2'),
  shipment('round-trip','将货架上的 C01、C02、C03 按顺序分别装入车厢 A、B、C，再按原顺序将这三件货物送回原位，拆臂返航。','1A 2B 3C 1S1 2S2 3S3'),
  shipment('reverse','先把 C03、C02、C01 分别依次送到货车 C、B、A，再按相反顺序逐一放回原来的货架位置，拆臂并返航。','3C 2B 1A 1S1 2S2 3S3'),
  shipment('back-list','先把 C01 和 C02 依次送到车厢 B 和 A，然后把 C02 和 C01 依次送回货架 S2 和 S1，拆臂返航。','1B 2A 2S2 1S1'),
  shipment('recheck','先把 C01 放入车厢 A，重新查询库存后再把 C02 放入车厢 B，最后卸下机械臂并返航。','1A Q 2B'),
  shipment('branch-after-drop','先把车厢 D 的 C04 放入货架 S4，重新查询库存。如果车厢 D 为空，就把货架上的 C03 放入车厢 D，否则把 C03 放入车厢 A。最后拆臂返航。','4S4 Q 3D'),
  shipment('conditional','安装机械臂并查询库存。如果车厢 D 已占用，就把 C03 放入车厢 C，否则把 C03 放入 D。最后拆臂返航。','Q 3C'),
  shipment('conditional-free','先查询货物，若车厢 B 为空，就把备件箱放进车厢 B，否则把备件箱放进 A。拆臂并返航。','Q 2B'),
  shipment('pause','先把 C02 搬到车厢 B，原地悬停 2 秒，再把 C03 搬到车厢 C。拆臂返航。','2B H2 3C'),
  shipment('reused-truck','先将货架上的 C03 送到车厢 A，再将同一个箱子从 A 转移到车厢 C。卸下机械臂并返航。','3A 3C'),
  shipment('abbreviated','装好机械臂，依次执行 C02→C、C03→A、C01→B。完成后卸下机械臂并返航。','2C 3A 1B'),
  shipment('mixed-priority','先将货架上最重的一件送到车厢 A，再将货架上最轻的一件送到车厢 B，拆臂返航。','3A 1B'),
  shipment('remaining','先将货架上最重的一件送入车厢 A，再将货架上剩余货物中最重的一件送入车厢 B，最后拆臂返航。','3A 2B')
]

export const impossible=[
  ['occupied','把 C01 和 C02 依次放入车厢 A 和 D，拆臂返航。'],
  ['stack','把 C01、C02 分别送到车厢 B、B，拆臂返航。'],
  ['unknown','依次把 C01、C05 放到车厢 A、B，拆臂返航。'],
  ['missing-slot','将 C01、C02、C03 分别装入车厢 A、B，拆臂返航。'],
  ['wrong-source','从货车取出 C01、C04 分别放回货架 S1、S4，拆臂返航。'],
  ['too-many','将货架上的四件货物依次装车，拆臂返航。'],
  ['wrong-pad','将 C01、C02 依次放入车厢 A、E，拆臂返航。'],
  ['no-space','先将 C04 从车厢 D 放入货架 S1，再将 C01 放入车厢 A，拆臂返航。']
]

export const tokens=spec=>spec.route.split(' ').map(step=>step==='Q'?{query:true}:
  step.startsWith('H')?{hold:Number(step.slice(1))}:{id:'C0'+step[0],dest:step.slice(1)})
