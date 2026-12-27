import {reject} from './diagnostic.ts'
import {patternPoints,type FlightPattern} from './flightPattern.ts'
import type {MotionGoal,Stage,Stop} from './motionGoal.ts'
import {nouns} from './sceneContext.ts'
import {distance,plus,type Mission,type V} from './world.ts'
import type {Motion} from './trajectory.ts'

const near=(a:V,b:V)=>distance(a,b)<.015
const target=(s:Stop)=>s.focus?'#'+s.focus.id+' '+s.focus.side:s.home?'起点':'['+s.at.join(',')+']'
const describe=(s:Stage)=>'pattern' in s?s.pattern.op:target(s)+' 停留至少 '+s.hold+' 秒'

function samePattern(a:FlightPattern,b:FlightPattern){
  if(!near(a.center,b.center))return false
  if(a.op==='orbit'||b.op==='orbit')return a.op==='orbit'&&b.op==='orbit'&&a.radius===b.radius&&
    (a.clockwise??true)===(b.clockwise??true)&&(a.turns??1)===(b.turns??1)&&(a.id===undefined||a.id===b.id)
  if(a.width!==b.width||a.depth!==b.depth)return false
  if(a.op==='survey'||b.op==='survey')return a.op==='survey'&&b.op==='survey'&&b.spacing<=a.spacing&&
    (a.axis??'east-west')===(b.axis??'east-west')
  return (a.clockwise??true)===(b.clockwise??true)
}

function expected(goal:MotionGoal,more:boolean,report:boolean){
  if(goal.issue)reject('goal',goal.issue)
  const branch=goal.condition
  if(!branch)return goal.stages
  if(branch.seen===undefined){
    if(!more)reject('goal','先到指定观察位停稳，设置 more=true，收到机载观测后再决定')
    return goal.stages
  }
  const outcome=branch.seen?branch.yes:branch.no
  if(!more&&outcome.report!==report){
    const reason='本次视野'+(branch.seen?'检测到':'未检出')+nouns[branch.kind]
    reject('goal',reason+(outcome.report?'，应保持原位并用 finish_observation 报告':'，还需要按指令继续飞行'))
  }
  return [...goal.stages,...outcome.stages]
}

// The prior visits are immutable. Check the prefix again so retries cannot
// skip an earlier point, double count a view or reset a loop counter.
export function verifyMotionGoal(goal:MotionGoal|undefined,missions:Mission[],more:boolean,report=false){
  const matched=new Map<Mission,Stop>()
  if(!goal)return matched
  const stages=expected(goal,more,report)
  // An inspection with limits already has its own ID/hold/return verifier.
  if(!stages.length)return matched
  let at=0
  for(const stage of stages){
    if(at===missions.length){
      if(more)return matched
      reject('goal','下一步还需 '+describe(stage)+'。分批执行时请设置 more=true')
    }
    if('pattern' in stage){
      const shape=stage.pattern
      const entry=patternPoints(shape)[0]
      if(missions[at].operation==='flyTo'&&near(missions[at].target,entry))at++
      const action=missions[at]
      if(!action&&more)return matched
      if(!action?.pattern||!samePattern(shape,action.pattern))
        reject('goal','请使用 run_plan 的 '+shape.op+' 动作，参数 '+JSON.stringify(shape)+'。自动进入图形，无需手工连点',at+1)
      if(action.hold<(shape.seconds??.1))reject('goal','图形终点需要停留 '+shape.seconds+' 秒',at+1)
      at++
      continue
    }
    const m=missions[at]
    if(m.handling||m.pattern||m.trace||!near(m.target,stage.at))
      reject('goal','请按顺序到达 '+describe(stage),at+1)
    if(stage.focus&&m.objectId!==stage.focus.id)
      reject('goal','必须使用 inspect 对准 '+target(stage)+'，不能只飞到附近',at+1)
    if(stage.via?.length){
      let passed=0
      for(const p of m.via??[])if(passed<stage.via.length&&near(p,stage.via[passed]))passed++
      if(m.operation!=='flyPath'||passed!==stage.via.length)
        reject('goal','请用一次 flyPath 依次飞过全部 '+(stage.via.length+1)+' 个航点，中途不停靠',at+1)
    }
    if(stage.straight&&(m.via?.length??0)!==(stage.via?.length??0))
      reject('goal','指定直线航段不能添加绕行点',at+1)
    matched.set(m,stage)
    let hold=m.hold
    at++
    // A separate hover at the same point is valid, but it cannot extend
    // camera lock after an inspection has ended.
    if(!stage.focus){
      while(missions[at]?.operation==='hover'&&near(missions[at].target,stage.at)){
        hold=Math.max(hold,missions[at].hold)
        at++
      }
    }
    if(hold+1e-8<stage.hold){
      if(more&&at===missions.length&&!stage.focus)continue
      reject('goal','在 '+target(stage)+' 需要连续停留 '+stage.hold+' 秒',at)
    }
  }
  if(at<missions.length)reject('goal',goal.condition?.seen===undefined&&goal.condition?
    '先停在观察位并设置 more=true，不能提前执行分支':'最后一个指定目标之后还有多余的飞行动作',at+1)
  return matched
}

// Match the *flown* path, including its smoothed corners. A submitted list
// of points alone cannot prove the vehicle went through without stopping.
export class PathCheck {
  private readonly stop?:Stop
  private readonly pattern?:FlightPattern
  private readonly ordinal:number
  private readonly waypoints:V[]
  private passed=0
  private piece=0
  constructor(m:Mission,stop:Stop|undefined,index:number){
    this.ordinal=index+1
    this.stop=stop
    this.pattern=m.pattern
    this.waypoints=stop?.via??[]
  }
  sample(p:V,t:number,path:Motion){
    const waypoint=this.waypoints[this.passed]
    if(waypoint&&distance(p,waypoint)<.04)this.passed++
    const shape=this.pattern
    if(!shape&&!this.stop?.straight)return
    if(shape?.op==='orbit'){
      const [x,y,z]=shape.center
      if(Math.abs(p[1]-y)>.04||Math.abs(Math.hypot(p[0]-x,p[2]-z)-shape.radius)>Math.max(.05,.005*shape.radius))
        reject('simulation','绕飞时偏离了指定高度或半径',this.ordinal)
      return
    }
    if(!path.pieces.length)return
    while(path.pieces[this.piece+1]?.start<=t)this.piece++
    const a=path.knots[this.piece],b=path.knots[this.piece+1]
    const d=plus(b,a,-1)
    const projection=d.reduce((sum,v,i)=>sum+v*(p[i]-a[i]),0)/d.reduce((sum,v)=>sum+v*v,0)
    if(distance(p,plus(a,d,Math.max(0,Math.min(1,projection))))>.04)
      reject('simulation','平滑轨迹偏离指定直线航段',this.ordinal)
  }
  finish(path:Motion){
    if(this.pattern){
      const knots=patternPoints(this.pattern)
      if(knots.length!==path.knots.length||knots.some((p,i)=>!near(p,path.knots[i])))
        reject('route','图形航线缺少指定角点或绕飞圈数',this.ordinal)
    }
    if(this.stop?.straight&&path.knots.length>this.waypoints.length+2)
      reject('route','指定直线航段出现绕行',this.ordinal)
    if(this.passed!==this.waypoints.length)reject('simulation','没有实际依次飞过全部途经点',this.ordinal)
    let j=1
    for(const w of this.waypoints){
      while(j<path.knots.length&&!near(w,path.knots[j]))j++
      const outgoing=path.pieces[j++]
      // A duplicated point or an exact about-face can have zero tangent
      // even though there is no explicit hover in the tool invocation.
      if(!outgoing||5*distance(outgoing.control[1],outgoing.control[0])/outgoing.duration<.02)
        reject('route','连续飞行在途经点停住了，请调整折返点或分段停靠',this.ordinal)
    }
  }
}
