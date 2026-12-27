// Each preset only fills an editor. An observation-dependent branch needs
// a second model decision, so it has no single-program offline version.
export const motionExamples:{id:string,title:string,instruction:string,program?:string}[]=[
  {id:'takeoff',title:'定高悬停',instruction:'原地悬停 2 秒，垂直上升到离地 12 米，悬停 3 秒，再返回起点。',
    program:'hover(2)\nflyTo([0,12,0],3)\nhome()'},
  {id:'road-video',title:'沿路穿行',instruction:'沿主路连续飞过 [0,4,12]、[0,4,33]、[0,4,44]，中途不停，在终点悬停 3 秒，然后返航。全程限速 3 米/秒。',
    program:'flyPath([[0,4,12],[0,4,33],[0,4,44]],3,3)\nhome(1,3)'},
  {id:'split-speed',title:'分段限速',instruction:'去程限速 4 米/秒，向北飞 22 米，悬停 3 秒。回程限速 1.5 米/秒，返回起点，悬停 2 秒。',
    program:'flyTo([0,4,22],3,4)\nhome(2,1.5)'},
  {id:'shuttle-high',title:'往返两趟',instruction:'在起点和 [0,16,24] 之间往返两趟，每次到达两端都悬停 2 秒，最后停在起点。',
    program:'for(let i=0;i<2;i++){\n  flyTo([0,16,24],2)\n  home(2)\n}'},
  {id:'detour',title:'绕过连廊',instruction:'自动绕障飞到 [0,9,42]，悬停 3 秒，再返回起点。',
    program:'flyTo([0,9,42],3)\nhome()'},
  {id:'warehouse',title:'进出仓库',instruction:'绕开障碍飞到仓库内部 [24,4,24]，停留 3 秒，再飞到外侧 [5,4,24] 停留 2 秒，最后返航。',
    program:'flyTo([24,4,24],3)\nflyTo([5,4,24],2)\nhome()'},
  {id:'two-sides',title:'双侧观察',instruction:'依次从西侧和东侧检查离起点最近的同一辆叉车，每个方向对准 2 秒，最后返回起点。',
    program:'const obj=find("forklift",start)[0]\ninspect(obj,2,"west")\ninspect(obj,2,"east")\nhome()'},
  {id:'track-bridge',title:'环拍连廊',instruction:'以离起点最近的连廊为中心，离地 20 米，半径 12 米，顺时针绕飞一圈，镜头始终对准连廊，最后返航。',
    program:'const obj=find("bridge",start)[0]\nconst [x,,z]=obj.center\norbit([x,20,z],12,true,1,4,0.25,obj)\nhome()'},
  {id:'track-vent',title:'双圈跟拍',instruction:'以离起点最近的通风口为中心，离地 24 米，半径 7 米，逆时针绕飞 2 圈，全程锁定通风口，然后返航。全程限速 3 米/秒。',
    program:'const obj=find("vent",start)[0]\nconst [x,,z]=obj.center\norbit([x,24,z],7,false,2,3,0.25,obj)\nhome(1,3)'},
  {id:'perimeter',title:'边界环飞',instruction:'以 [0,22,20] 为中心，沿东西宽 20 米、南北长 30 米的矩形边界顺时针飞一圈，然后返航。',
    program:'perimeter([0,22,20],20,30,true)\nhome()'},
  {id:'survey-roof',title:'屋顶测线',instruction:'以 [31,26,-28] 为中心，对办公楼上空东西宽 32 米、南北长 40 米的区域进行弓字形扫描，东西向飞行，行距 10 米，扫完返航。全程限速 4 米/秒。',
    program:'survey([31,26,-28],32,40,10,4)\nhome(1,4)'},
  {id:'survey-north',title:'南北扫测',instruction:'以 [0,25,16] 为中心，东西宽 22 米、南北长 28 米，沿南北方向进行蛇形覆盖，行距不超过 6 米，完成后返航。',
    program:'survey([0,25,16],22,28,6,6,0.25,"north-south")\nhome()'},
  {id:'visible-climb',title:'观测后爬升',instruction:'先从西侧检查最近的一辆叉车，停稳 2 秒后观察。如果视野中有货车，就上升 5 米悬停 3 秒后返航，否则直接返航。'}
]
