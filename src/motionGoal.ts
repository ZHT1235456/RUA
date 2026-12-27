import {Rejection} from './diagnostic.ts'
import {patternPoints,patternTitle,type FlightPattern} from './flightPattern.ts'
import {numberOf,readGoal,readObservationGoal,type ObservationGoal} from './inspectionGoal.ts'
import {inspectionPoint,nouns,point,vector,type SceneContext,type Viewpoint} from './sceneContext.ts'
import {clearSight} from './gimbal.ts'
import {START,plus,type Kind,type V} from './world.ts'

type Side=Exclude<Viewpoint,'auto'>
export type Stop={at:V,hold:number,speed?:number,via?:V[],home?:boolean,inbound?:boolean,straight?:boolean,focus?:{id:number,side:Side}}
export type Stage=Stop|{pattern:FlightPattern}
type Outcome={stages:Stage[],report:boolean}
export type MotionGoal={
  stages:Stage[],speed?:number,outbound?:number,inbound?:number,ceiling?:number,issue?:string
  condition?:{kind:Kind,yes:Outcome,no:Outcome,seen?:boolean}
}
const direction:Record<string,Side>={东侧:'east',西侧:'west',南侧:'south',北侧:'north',上方:'above',下方:'below'}
const axes:Record<string,V>={东:[1,0,0],西:[-1,0,0],北:[0,0,1],南:[0,0,-1]}
const kindOf=(n:string)=>(Object.keys(nouns) as Kind[]).find(k=>nouns[k]===n)
const objects=new RegExp(Object.values(nouns).join('|'),'g')
const coords=/[\[(]([+-]?\d+(?:\.\d+)?),([+-]?\d+(?:\.\d+)?),([+-]?\d+(?:\.\d+)?)[\])]/g
const move=/(?:(垂直|原地)?(上升|升高|爬升|升至|升到|下降|降至|降到|降低)(到|至)?(?:离地|高度)?|(?:向|往|朝)([东南西北])(?:飞行|平移|移动|飞|前进)?)(\d+(?:\.\d+)?)米/g
const vectorOf=(m:RegExpMatchArray):V=>[Number(m[1]),Number(m[2]),Number(m[3])]
const dwell=(s:string)=>/(\d+(?:\.\d+)?)秒/.exec(s)?.[1]
const seconds=(s:string,defaultHold=.1)=>Number(dwell(s)??defaultHold)
const ret=/(?:返航|返回起点|回到起点)/
const pause=/(?:悬停|停留|停稳|等待|停顿|停靠)(?:至少)?(\d+(?:\.\d+)?)秒/

function normalize(text:string){
  return text.normalize('NFKC').replace(/\s/g,'')
    .replace(/[零一二三四五六七八九十两]+(?=米|秒|圈|趟|辆|台|个|棵|座|盏|次|栋)/g,n=>{
      const value=numberOf(n)
      return Number.isFinite(value)?String(value):n
    }).replace(/米每秒|米\/秒/gi,'m/s')
}

function readPattern(s:string,center:V):FlightPattern|undefined{
  const clockwise=!/逆时针/.test(s)
  const radius=/(?:半径(?:为)?)([\d.]+)米/.exec(s)?.[1]??/以([\d.]+)米为半径/.exec(s)?.[1]
  const hold=seconds(s,.25)
  if(radius&&/绕飞|环绕|盘旋|圆周/.test(s))
    return {op:'orbit',center,radius:+radius,turns:Number(/(\d+)圈/.exec(s)?.[1]??1),clockwise,seconds:hold}
  const width=/(?:东西)?宽(?:度为|为)?([\d.]+)米/.exec(s)?.[1]
  const depth=/(?:南北)?长(?:度为|为)?([\d.]+)米/.exec(s)?.[1]
  if(!width||!depth)return
  if(/矩形|边界|周界/.test(s)&&!/蛇形|弓字/.test(s))
    return {op:'perimeter',center,width:+width,depth:+depth,clockwise,seconds:hold}
  const spacing=/(?:间距|行距)(?:不超过|为)?([\d.]+)米/.exec(s)?.[1]
  if(spacing&&/蛇形|弓字/.test(s))
    return {op:'survey',center,width:+width,depth:+depth,spacing:+spacing,seconds:hold,
      axis:/南北向|沿南北|南北方向/.test(s)?'north-south':'east-west'}
}

function objectOrbit(s:string,scene:SceneContext){
  if(!/绕飞|环绕|盘旋|圆周/.test(s)||!/最近/.test(s))return
  const names=new Set(s.match(objects))
  if(names.size!==1)return
  const name=names.values().next().value!
  const obj=scene.find(kindOf(name)!,START,1600,1)[0]
  if(!obj)return
  const specified=[...s.matchAll(coords)]
  const height=/(?:离地|飞行高度|高度为|高度)([\d.]+)米/.exec(s)
  if(specified.length>1||(!height&&!specified.length))return
  const center:V=specified.length?vectorOf(specified[0]):[obj.center[0],+height![1],obj.center[2]]
  const pattern=readPattern(s,center)
  if(pattern?.op!=='orbit')return
  if(/对准|锁定|跟拍|朝向/.test(s))pattern.id=obj.id
  return pattern
}

function navigation(s:string,initial:V):Stage[]{
  const points=[...s.matchAll(coords)]
  const moves=[...s.matchAll(move)]
  const pattern=points.length===1?readPattern(s,vectorOf(points[0])):undefined
  if(pattern)return [{pattern}]
  if(/圆心|绕飞|矩形|蛇形|弓字|盘旋|环绕|折线图/.test(s))return []
  const list=points.map(vectorOf)
  const repeats=/往返(\d+)趟/.exec(s)
  if(repeats&&list.length===1&&!moves.length){
    const pair:Stop[]=[{at:list[0],hold:seconds(s)},{at:START,hold:seconds(s),home:true}]
    return Array.from({length:Math.min(65,+repeats[1])},()=>pair).flat()
  }
  const straight=/直线|笔直/.test(s)
  if(/连续(?:飞过|经过|通过|穿过)|中途不停|中间不停|途中不停/.test(s)){
    if(moves.length||!list.length)return []
    return [{at:list.at(-1)!,via:list.slice(0,-1),hold:seconds(s),straight}]
  }
  const route=[...moves,...points].sort((a,b)=>a.index!-b.index!)
  if(!route.length&&!/^(?:请)?(?:先)?(?:在)?(?:当前位置|当前地点|原地|这里)?(?:保持)?(?:悬停|等待|停留)/.test(s))return []
  const stages:Stop[]=[]
  let p=initial
  const delay=pause.exec(s.slice(0,route[0]?.index))
  if(delay)stages.push({at:p,hold:+delay[1]})
  const shared=/(每(?:处|个点|站|点|个航点|个拐点|段)|各|分别)[^,。;]*?([\d.]+)秒/.exec(s)
  for(const [i,m] of route.entries()){
    const [,vertical,climb,to,heading,metres]=m
    const absolute=points.includes(m)
    if(absolute)p=vectorOf(m)
    else if(heading)p=plus(p,axes[heading],+metres)
    else p=[p[0],to||/[至到]$/.test(climb)?+metres:p[1]+(climb.includes('降')?-1:1)*+metres,p[2]]
    const clause=s.slice(m.index!+m[0].length,route[i+1]?.index)
    const common=shared&&(shared[1]!=='每个拐点'||heading)
    stages.push({at:p,hold:common?+shared[2]:seconds(clause),straight:(!absolute&&!!vertical)||straight})
  }
  if(/逆序|沿原(?:路|航点|路线)/.test(s))
    stages.push(...stages.slice(delay?1:0,-1).reverse().map(st=>({...st,inbound:true})))
  return stages
}

function focusStop(scene:SceneContext,id:number,side:Side,hold:number):Stop{
  return {at:vector(inspectionPoint(scene.object(id),side)),hold,focus:{id,side}}
}

function targets(s:string,scene:SceneContext,goal:MotionGoal):Stop[]{
  const names=[...s.matchAll(objects)]
  const result:Stop[]=[]
  for(const [i,m] of names.entries()){
    const prev=names[i-1],next=names[i+1]
    const prefix=s.slice(prev?prev.index!+prev[0].length:0,m.index)
    const suffix=s.slice(m.index!+m[0].length,next?.index)
    const before=prefix.match(/东侧|西侧|南侧|北侧|上方|下方/g)??[]
    const after=[...suffix.matchAll(/东侧|西侧|南侧|北侧|上方|下方/g)]
    // A direction following a noun may refer to the same object again.
    // If another noun follows, its direction belongs to the next clause.
    const repeated=next?[]:after.filter(m=>!/(?:留在|停在|保持在)$/.test(suffix.slice(0,m.index)))
    const sides=before.map(side=>({side,hold:seconds(suffix.slice(0,repeated[0]?.index))}))
    for(const [j,part] of repeated.entries()){
      const clause=suffix.slice(part.index,repeated[j+1]?.index)
      sides.push({side:part[0],hold:seconds(clause,seconds(suffix))})
    }
    if(!sides.length)return []
    const kind=kindOf(m[0])!
    const count=Number(/最近的?(\d+)(?:个|辆|台|座|棵|盏|栋)/.exec(prefix)?.[1]??1)
    if(count<1||count>32){goal.issue='每组观察目标应为 1 至 32 个';return []}
    const found=scene.find(kind,START,1600,count)
    if(found.length!==count){goal.issue='要求 '+count+' 个'+nouns[kind]+'，当前园区只有 '+found.length+' 个';return []}
    for(const obj of found)for(const {side,hold} of sides)result.push(focusStop(scene,obj.id,direction[side],hold))
  }
  return result
}

function withReturn(s:string,stages:Stage[]){
  const end=ret.exec(s)
  if(!end)return
  const after=s.slice(end.index+end[0].length)
  const back=/回程[^。]*?([\d.]+)秒/.exec(s)
  stages.push({at:START,home:true,hold:back?+back[1]:seconds(after)})
}

function outcome(s:string,start:V):Outcome|undefined{
  const stages=navigation(s.split(ret)[0],start)
  withReturn(s,stages)
  const report=/报告|汇报|留在原/.test(s)&&!stages.length
  if(!report&&!stages.length)return
  return {stages,report}
}

function readBranch(s:string,scene:SceneContext,first:ObservationGoal):MotionGoal|undefined{
  const m=/(?:如果|若)视野(?:里|中)?(?:有|出现|看到)([\u4e00-\u9fff]{2,5}?),?(?:就|则)(.+?)[,;]?否则(.+)/.exec(s)
  if(!m)return
  const initial=focusStop(scene,first.id,first.side,first.seconds||.1)
  const kind=kindOf(m[1]),yes=outcome(m[2],initial.at),no=outcome(m[3],initial.at)
  if(!kind||!yes||!no)return
  return {stages:[initial],condition:{kind,yes,no}}
}

function checkTargets(goal:MotionGoal,scene:SceneContext,start:V){
  if(goal.issue)return goal.issue
  for(const limit of [goal.speed,goal.inbound,goal.outbound]){
    if(limit!==undefined&&(!Number.isFinite(limit)||limit<.5||limit>6.8))return '限速应在 0.5 至 6.8 米/秒之间'
  }
  if(goal.ceiling!==undefined&&!Number.isFinite(goal.ceiling))return '请指定有效的限高'
  if(goal.ceiling!==undefined&&start[1]>goal.ceiling)return '当前高度已经超过指令限高'
  if(goal.stages.length>128)return '动作数量超过 128，请缩短航线'
  let prior=start
  for(const stage of goal.stages){
    if('pattern' in stage){
      try{
        const points=patternPoints(stage.pattern)
        if(goal.ceiling!==undefined&&points[0][1]>goal.ceiling)return '图形高度超过指令限高'
        if(points.some((p,i)=>!scene.air.clear(points[i-1]??p,p)))return '图形航线经过障碍物或越界，请检查中心、高度和范围'
        if(stage.pattern.op==='orbit'&&stage.pattern.id){
          const obj=scene.object(stage.pattern.id)
          if(points.some(p=>!clearSight(scene.air,p,obj)))return '绕飞时目标 #'+obj.id+' 会被遮挡，请调整半径或高度'
        }
        prior=points.at(-1)!
      }catch(e){if(e instanceof Rejection)return e.diagnostic.message;throw e}
      continue
    }
    if(!Number.isFinite(stage.hold)||stage.hold<.1||stage.hold>120)return '单次停留应在 0.1 至 120 秒之间'
    if(stage.focus&&!clearSight(scene.air,stage.at,scene.object(stage.focus.id)))return '指定侧无法看清目标 #'+stage.focus.id
    if(stage.via&&stage.via.length>=32)return '连续飞行最多指定 32 个航点'
    for(const p of [...stage.via??[],stage.at]){
      if(!point(p)||!scene.air.clear(p,p))return '目标 ['+p.join(', ')+'] 越界或净空不足'
      if(goal.ceiling!==undefined&&p[1]>goal.ceiling)return '目标高度 '+p[1]+' 米超过限高 '+goal.ceiling+' 米'
      if(stage.straight&&!scene.air.clear(prior,p))return '指定直线航段受阻，不能按要求直飞'
      prior=p
    }
  }
}

function extractLimits(s:string,goal:MotionGoal){
  return s.replace(/(全程|去程|回程|返程|返航时)?(?:限速|速度(?:上限|不得超过|不超过|限制在)|最高速度)(?:为)?([\d.]+)m\/s/ig,(_,part,v)=>{
    const key=part==='去程'?'outbound':!part||part==='全程'?'speed':'inbound'
    goal[key]=Math.min(goal[key]??Infinity,Number(v))
    return ''
  }).replace(/(?:全程)?(?:高度(?:不超过|不得超过)|限高)([\d.]+)米/g,(_,v)=>{
    goal.ceiling=Math.min(goal.ceiling??Infinity,Number(v));return ''
  }).replace(/^[,;。]+|[,;。]+$/g,'')
}

// The editor and the executor use identical requirements. A global speed
// clause must not cause an otherwise recognised inspection to be forgotten.
export function flightRequirements(text:string,scene:SceneContext,start:V=START){
  const limits:MotionGoal={stages:[]}
  const stripped=extractLimits(normalize(text),limits)
  const limited=[limits.speed,limits.inbound,limits.outbound,limits.ceiling].some(n=>n!==undefined)
  const instruction=limited?stripped:text
  const goal=readGoal(instruction,scene),observation=readObservationGoal(instruction,scene)
  if(goal){
    if(limited)limits.issue=checkTargets(limits,scene,start)
    return {goal,observation,motion:limited?limits:undefined}
  }
  return {goal,observation,motion:readMotionGoal(text,scene,start,observation)}
}

// Bind explicit motion requirements only. Never use coordinates from an
// example or from an unresolved conditional as unconditional destinations.
export function readMotionGoal(text:string,scene:SceneContext,start:V=START,first?:ObservationGoal):MotionGoal|undefined{
  const clean=normalize(text)
  if(!clean||/装车|装卸|货物|搬运|机械臂|卸货|C0[1-4]|比如|例如|举例|飞写|数字/.test(clean))return
  const goal:MotionGoal={stages:[]}
  const s=extractLimits(clean,goal).replace(/(?:不要|无需|不用|不|禁止)(?:返航|返回起点|回到起点)/g,'')
  if(/如果|若|否则/.test(s)){
    const branch=first&&readBranch(s,scene,first)
    if(!branch)return
    Object.assign(goal,branch)
    goal.issue=checkTargets(goal,scene,start)
    return goal
  }
  if(/不要|禁止|任选|或者|二选一|视情况|根据观测|依据观测|除非|假如/.test(s))return
  if(/(?:返航|返回起点|回到起点).*?(?:飞到|去往|前往|上升|升至|下降|[向往朝][东南西北]|观察|检查)/.test(s))return
  const route=s.split(ret)[0]
  const orbit=objectOrbit(route,scene)
  if(orbit)goal.stages=[{pattern:orbit}]
  else if(/检查|观察|查看|复查|巡[检视]/.test(route)){
    if(!/最近/.test(route)||/最远|第[二三四五六七八九2-9]|所有|全部/.test(route))return
    const then=route.search(/(?:再|然后|随后)(?:飞到|飞至|前往|上升|向|下降)/)
    const inspection=then<0?route:route.slice(0,then)
    if([...inspection.matchAll(coords)].length||[...inspection.matchAll(move)].length)return
    const stops=targets(inspection,scene,goal)
    goal.stages=stops
    if(then>=0&&stops.length){
      const next=navigation(route.slice(then),stops.at(-1)!.at)
      if(!next.length)return
      goal.stages=[...stops,...next]
    }
  }else{
    goal.stages=navigation(route,start)
  }
  const returnOnly=ret.test(s)&&/^(?:请)?(?:直接|立即|马上)?$/.test(route)
  if(!goal.stages.length&&!goal.issue&&!returnOnly)return
  if(!/往返\d+趟/.test(s))withReturn(s,goal.stages)
  for(const stage of goal.stages)if('at' in stage){
    const speed=stage.home||stage.inbound?goal.inbound:goal.outbound
    if(speed!==undefined)stage.speed=speed
  }
  goal.issue=checkTargets(goal,scene,start)
  return goal
}

export function motionLabel(g:MotionGoal){
  if(g.issue)return g.issue
  const route=g.stages.filter(t=>!('home' in t&&t.home))
  const first=route[0]
  const title=!first?undefined:'pattern' in first?patternTitle(first.pattern):
    first&&'via' in first&&first.via?.length?'连续飞过 '+(first.via.length+1)+' 个航点':
    route.length+(route.every(t=>'focus' in t&&t.focus)?' 个观察位':' 个停靠点')
  return [title,g.speed&&'限速 '+g.speed+' m/s',g.outbound&&'去程 ≤ '+g.outbound+' m/s',g.inbound&&'回程 ≤ '+g.inbound+' m/s',g.ceiling&&'限高 '+g.ceiling+' m',
    g.condition?'根据视野决定':route.length!==g.stages.length?'返航':undefined].filter(Boolean).join(' · ')
}
