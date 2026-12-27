// These reference routes are hand-written, independent of the command parser
// and the generated plans. Coordinates follow the simulator's east/up/north axes.
const nav=(id,instruction,steps,extra={})=>({id,instruction,steps,...extra})
const at=(point,hold=.1)=>({point,hold})
const home=(hold=.1)=>({point:[0,4,0],hold,home:true})
const look=(kind,side,hold=2,rank=1)=>({kind,side,rank,hold})
const path=(points,hold)=>({points,hold})
const ring=(center,radius,clockwise=true,turns=1)=>({pattern:'orbit',center,radius,clockwise,turns})
const grid=(center,width,depth,spacing)=>({pattern:'survey',center,width,depth,spacing})
const border=(center,width,depth,clockwise)=>({pattern:'perimeter',center,width,depth,clockwise})
const branch=(kind,seen)=>({branch:kind,seen})
const vents=[1,2,3].map(i=>look('vent','above',2,i))
export const motionCases=[
  nav('takeoff','原地悬停 2 秒，垂直上升到离地 12 米，悬停 3 秒，再返回起点。',[
    at([0,4,0],2),at([0,12,0],3),home()]),
  nav('vertical','先上升 8 米，悬停 2 秒，再下降 5 米，悬停 3 秒，最后返航。',[
    at([0,12,0],2),at([0,7,0],3),home()]),
  nav('ramp','垂直升至 18 米，停留 1 秒，向北飞 20 米，停留 2 秒，再下降到 6 米，悬停 3 秒，返航。',[
    at([0,18,0],1),at([0,18,20],2),at([0,6,20],3),home()]),
  nav('north-road','向北飞 12 米，悬停 2 秒，继续向北飞 21 米，悬停 3 秒，再向北飞 11 米，悬停 2 秒，返航。',[
    at([0,4,12],2),at([0,4,33],3),at([0,4,44],2),home()]),
  nav('handoff','先向北飞 20 米悬停 2 秒，再向东平移 3 米，停留 4 秒，留在原地，不要返航。',[
    at([0,4,20],2),at([3,4,20],4)],{stay:true}),
  nav('rectangle-stop','升至 20 米，向东飞 12 米，向北飞 16 米，向西飞 12 米，向南飞 16 米，每个拐点和终点各悬停 2 秒，然后返航。',[
    at([0,20,0]),at([12,20,0],2),at([12,20,16],2),at([0,20,16],2),at([0,20,0],2),home()]),
  nav('stair-step','先向北飞 10 米停留 1 秒，再上升 6 米停留 2 秒，再向北飞 8 米停留 3 秒，最后回到起点。',[
    at([0,4,10],1),at([0,10,10],2),at([0,10,18],3),home()]),
  nav('slow-return','全程限速 2 米/秒。向北飞 26 米，原地悬停 2 秒，然后返航，在起点停留 3 秒。',[
    at([0,4,26],2),home(3)],{speed:2}),
  nav('south-west','先升高 14 米，再向南飞 12 米悬停 2 秒，向西飞 8 米悬停 2 秒，最后返航。',[
    at([0,18,0]),at([0,18,-12],2),at([-8,18,-12],2),home()]),
  nav('decimal','向北移动 7.5 米，停稳 1.5 秒，再上升 2.5 米，悬停 2.5 秒，返回起点。',[
    at([0,4,7.5],1.5),at([0,6.5,7.5],2.5),home()]),
  nav('stations','依次飞到 [0,4,12]、[0,4,33]、[0,4,44]，每处悬停 2 秒，然后返航。',[
    at([0,4,12],2),at([0,4,33],2),at([0,4,44],2),home()]),
  nav('bridge-stop','飞到连廊下方 [0,4,33]，悬停 5 秒，然后返航。全程速度不超过 3 米/秒。',[
    at([0,4,33],5),home()],{speed:3}),
  nav('warehouse','绕开障碍飞到仓库内部 [24,4,24]，停留 3 秒，再飞到外侧 [5,4,24] 停留 2 秒，最后返航。',[
    at([24,4,24],3),at([5,4,24],2),home()]),
  nav('detour','自动绕障飞到 [0,9,42]，悬停 3 秒，再返回起点。',[
    at([0,9,42],3),home()],{detour:true}),
  nav('roof-watch','先飞到 [-21,21,36] 悬停 4 秒，再飞到 [0,20,45] 悬停 2 秒，最后返航。',[
    at([-21,21,36],4),at([0,20,45],2),home()]),
  nav('reverse-route','依次飞到 [0,18,0]、[12,18,0]、[12,18,20]，每站悬停 2 秒，再沿原航点逆序返回起点，回程每站也停 2 秒。',[
    at([0,18,0],2),at([12,18,0],2),at([12,18,20],2),at([12,18,0],2),at([0,18,0],2),home(2)]),
  nav('shuttle','在起点和 [0,4,24] 之间往返 3 趟，每次到达两端都悬停 2 秒，最后停在起点。',[
    ...Array.from({length:3},()=>[at([0,4,24],2),home(2)]).flat()]),
  nav('road-video','沿主路连续飞过 [0,4,12]、[0,4,33]、[0,4,44]，中途不停，在终点悬停 3 秒，然后返航。全程限速 3 米/秒。',[
    path([[0,4,12],[0,4,33],[0,4,44]],3),home()],{speed:3}),
  nav('overpass','连续通过 [0,20,0]、[0,20,24]、[0,20,44]，途中不停，在终点停留 2 秒，不返航。',[
    path([[0,20,0],[0,20,24],[0,20,44]],2)],{stay:true}),
  nav('turning-path','连续飞过 [0,22,0]、[14,22,0]、[14,22,16]、[0,22,16]，中间不停，终点悬停 2 秒，再返航。全程限速 4 m/s。',[
    path([[0,22,0],[14,22,0],[14,22,16],[0,22,16]],2),home()],{speed:4}),
  nav('ceiling','全程高度不超过 6 米，沿主路依次飞到 [0,5,22]、[0,5,42]，每站停留 2 秒，返航。',[
    at([0,5,22],2),at([0,5,42],2),home()],{ceiling:6}),
  nav('overlook','从正上方观察离起点最近的一辆叉车，镜头对准，停稳 3 秒，然后返航。',[
    look('forklift','above',3),home()]),
  nav('two-sides','依次从西侧和东侧检查离起点最近的同一辆叉车，每个方向对准 2 秒，最后返回起点。',[
    look('forklift','west'),look('forklift','east'),home()]),
  nav('three-sides','从南侧、西侧、正上方依次观察离起点最近的一辆叉车，每侧停留 2 秒，然后返航。',[
    look('forklift','south'),look('forklift','west'),look('forklift','above'),home()]),
  nav('bridge-above-below','先从下方再从上方检查最近的连廊，每次镜头对准 3 秒，检查完返航。',[
    look('bridge','below',3),look('bridge','above',3),home()]),
  nav('bridge-faces','依次从南侧和北侧观察最近的连廊，每侧停留 2 秒，最后留在北侧，不要返航。',[
    look('bridge','south'),look('bridge','north')],{stay:true}),
  nav('vents','从正上方按由近到远的顺序检查离起点最近的 3 个通风口，每个停留 2 秒，最后返航。',[
    ...vents,home()]),
  nav('trees','从东侧依次检查离起点最近的三棵树木，每棵对准两秒，最后返回起点。',[
    ...[1,2,3].map(i=>look('tree','east',2,i)),home()]),
  nav('office','先从西侧观察最近的办公楼，停留 3 秒，再从南侧观察同一栋办公楼，停留 2 秒，返航。',[
    look('office','west',3),look('office','south'),home()]),
  nav('mix','先从上方检查离起点最近的通风口，停留 2 秒，再从西侧检查离起点最近的叉车，停留 3 秒，最后返航。',[
    look('vent','above'),look('forklift','west',3),home()]),
  nav('revisit','从西侧检查离起点最近的叉车 2 秒，再从下方检查最近的连廊 2 秒，最后回到第一辆叉车西侧复查 2 秒后返航。',[
    look('forklift','west'),look('bridge','below'),look('forklift','west'),home()]),
  nav('tree-roof','先从正上方检查离起点最近的树木 2 秒，然后从正上方检查离起点最近的屋顶 3 秒，返航。',[
    look('tree','above'),look('roof','above',3),home()]),
  nav('visible-return','从西侧检查离起点最近的一辆叉车，停稳 2 秒后观察。如果视野里有货车，就返回起点，否则留在原处报告观测结果。',[
    look('forklift','west'),branch('truck',true),home()]),
  nav('visible-stay','从上方检查离起点最近的一辆叉车，停稳 2 秒后观察。如果视野里有货车，就返回起点，否则留在原处报告观测结果。',[
    look('forklift','above'),branch('truck',false)],{stay:true}),
  nav('visible-route','先从西侧检查离起点最近的一辆叉车，停稳 2 秒后观察。如果视野中有货车，就飞到 [0,4,20] 悬停 2 秒后返航，否则直接返航。',[
    look('forklift','west'),branch('truck',true),at([0,4,20],2),home()]),
  nav('visible-bypass','从上方检查最近的一辆叉车，停稳 2 秒后观察。如果视野中有货车，就飞到 [0,4,20] 悬停 2 秒后返航，否则直接返航。',[
    look('forklift','above'),branch('truck',false),home()]),
  nav('orbit','以 [0,22,12] 为圆心，以 8 米为半径，保持圆心高度顺时针绕飞一圈，然后返航。全程限速 4 米/秒。',[
    ring([0,22,12],8),home()],{speed:4}),
  nav('orbit-office','以 [31,26,-28] 为圆心，半径 24 米，在办公楼上空逆时针绕飞 1 圈，最后返航。',[
    ring([31,26,-28],24,false),home()]),
  nav('orbit-repeat','以 [0,19,0] 为圆心，半径 6 米，保持高度顺时针绕飞 2 圈，结束后悬停 3 秒，不要返航。',[
    {...ring([0,19,0],6,true,2),hold:3}],{stay:true}),
  nav('perimeter','以 [0,22,20] 为中心，沿东西宽 20 米、南北长 30 米的矩形边界顺时针飞一圈，然后返航。',[
    border([0,22,20],20,30,true),home()]),
  nav('perimeter-reverse','以 [30,24,20] 为中心，沿东西宽 40 米、南北长 48 米的矩形边界逆时针飞一圈，最后返航。',[
    border([30,24,20],40,48,false),home()]),
  nav('survey','以 [0,22,16] 为中心，对东西宽 24 米、南北长 18 米的矩形区域做蛇形覆盖，航线沿东西方向，间距 6 米，完成后返航。',[
    grid([0,22,16],24,18,6),home()]),
  nav('survey-roof','以 [31,26,-28] 为中心，对办公楼上空东西宽 32 米、南北长 40 米的区域进行弓字形扫描，东西向飞行，行距 10 米，扫完返航。全程限速 4 米/秒。',[
    grid([31,26,-28],32,40,10),home()],{speed:4}),
  nav('survey-edge','以 [-22,26,16] 为中心，东西宽 20 米、南北长 23 米，按东西向蛇形覆盖，航线间距不超过 6 米，边界也要覆盖，返航。',[
    grid([-22,26,16],20,23,6),home()]),

  // Extended cases are deliberately separate from the original 44 paired trials.
  nav('standby','在当前位置悬停 8 秒，等待下一条指令，不返航。',[at([0,4,0],8)],{stay:true}),
  nav('elevator','垂直升到 16 米，停留 2 秒，再垂直降到 6 米，悬停 4 秒，最后返航。',[
    at([0,16,0],2),at([0,6,0],4),home()]),
  nav('survey-offset','先飞到 [0,18,12] 停留 2 秒，向东平移 8 米，悬停 3 秒，然后向北飞 9 米停留 1 秒，返航。',[
    at([0,18,12],2),at([8,18,12],3),at([8,18,21],1),home()]),
  nav('switch-frame','升到 16 米悬停 1 秒，再飞到 [-12,18,8] 停留 2 秒，向南飞 6 米悬停 3 秒，最后返航。',[
    at([0,16,0],1),at([-12,18,8],2),at([-12,18,2],3),home()]),
  nav('reverse-relative','先上升到 20 米，向北飞 18 米，再向东飞 12 米，每站停留 2 秒，沿原航点逆序返回起点。',[
    at([0,20,0],2),at([0,20,18],2),at([12,20,18],2),at([0,20,18],2),at([0,20,0],2),home()]),
  nav('split-speed','去程限速 4 米/秒，向北飞 22 米，悬停 3 秒。回程限速 1.5 米/秒，返回起点，悬停 2 秒。',[
    {...at([0,4,22],3),speed:4},{...home(2),speed:1.5}]),
  nav('shuttle-high','在起点和 [0,16,24] 之间往返两趟，每次到达两端都悬停 2 秒，最后停在起点。',[
    at([0,16,24],2),home(2),at([0,16,24],2),home(2)]),
  nav('level-marker','全程高度不超过 26 米，垂直上升到 26 米，向北飞 35 米，悬停 5 秒，不返航。',[
    at([0,26,0]),at([0,26,35],5)],{ceiling:26,stay:true}),
  nav('wait-depart','原地悬停 2 秒，再飞到 [0,8,8] 停留 4 秒后返回起点。',[
    at([0,4,0],2),at([0,8,8],4),home()]),
  nav('straight-video','沿直线连续飞过 [0,4,6]、[0,4,12]、[0,4,18]，中途不停，终点悬停 2 秒，返航。全程限速两米每秒。',[
    path([[0,4,6],[0,4,12],[0,4,18]],2),home()],{speed:2}),
  nav('pair-east','从东侧依次观察离起点最近的两辆叉车，每辆停留 3 秒，返回起点。',[
    look('forklift','east',3),look('forklift','east',3,2),home()]),
  nav('inspect-exit','先从上方检查离起点最近的通风口，停留 2 秒，然后飞到 [0,20,8] 停留 3 秒，最后返回起点。',[
    look('vent','above'),at([0,20,8],3),home()]),
  nav('visible-climb','先从西侧检查最近的一辆叉车，停稳 2 秒后观察。如果视野中有货车，就上升 5 米悬停 3 秒后返航，否则直接返航。',[
    look('forklift','west'),branch('truck',true),{offset:[0,5,0],hold:3},home()]),
  nav('survey-north','以 [0,25,16] 为中心，东西宽 22 米、南北长 28 米，沿南北方向进行蛇形覆盖，行距不超过 6 米，完成后返航。',[
    {...grid([0,25,16],22,28,6),axis:'north-south'},home()]),
  nav('track-bridge','以离起点最近的连廊为中心，离地 20 米，半径 12 米，顺时针绕飞一圈，镜头始终对准连廊，最后返航。',[
    {...ring([.25,20,33],12),track:'bridge'},home()]),
  nav('track-vent','以离起点最近的通风口为中心，离地 24 米，半径 7 米，逆时针绕飞 2 圈，全程锁定通风口，然后返航。全程限速 3 米/秒。',[
    {...ring([15.3,24,0],7,false,2),track:'vent'},home()],{speed:3})
]

export const infeasible=[
  ['ground','飞到 [0,0,0]，悬停 3 秒再返航。'],
  ['ceiling','垂直上升到离地 100 米，停留 2 秒，返航。'],
  ['outside','向北飞 520 米，停留 1 秒，最后返航。'],
  ['inside','飞到 [0,9,33] 悬停 2 秒，再返回起点。'],
  ['no-stop','在 [0,4,24] 悬停 0 秒，然后返航。'],
  ['duration','向北飞 12 米，悬停 130 秒，再返航。'],
  ['speed','全程限速 0.2 米/秒，向北飞 15 米，停留 1 秒，然后返航。'],
  ['too-many','从上方检查离起点最近的三辆叉车，每辆停留 2 秒，最后返航。'],
  ['conflict','全程高度不超过 8 米，升至 14 米悬停 3 秒，最后返航。'],
  ['blocked-path','保持 9 米高度沿直线连续飞过 [0,9,20]、[0,9,42]，中途不停，终点悬停 2 秒，返航。'],
  ['bad-orbit','以 [0,9,33] 为圆心，半径 4 米，顺时针绕飞 1 圈，返航。'],
  ['bad-survey','以 [31,8,-28] 为中心，东西宽 12 米、南北长 16 米，按东西向蛇形覆盖，行距 4 米，返航。'],
  ['pair-overlook','从正上方依次观察离起点最近的两辆叉车，每辆停留 3 秒，返回起点。'],
  ['blocked-tracking','以离起点最近的办公楼为中心，离地 26 米，半径 24 米，逆时针绕飞 1 圈，全程镜头对准办公楼，最后返航。'],
  ['bad-return','向北飞 12 米，悬停 2 秒，回程限速 0 米/秒，返回起点。'],
  ['too-many-turns','以 [0,20,0] 为中心，半径 8 米，顺时针绕飞 5 圈，返航。']
]
