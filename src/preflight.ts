import { Experiment } from './experiment.ts'
import { Airspace, type Flight, magnitude } from './flight.ts'
import { reject } from './diagnostic.ts'
import { distance, type Bounds, type Mission, type V, type Park } from './world.ts'
import { compile, SceneContext, round, type Action } from './sceneContext.ts'
import { verifyGoal, type InspectionGoal } from './inspectionGoal.ts'
import { verifyDelivery, type DeliveryGoal } from './deliveryGoal.ts'
import { PathCheck, verifyMotionGoal } from './motionCheck.ts'
import type { MotionGoal,Stop } from './motionGoal.ts'
import type { Motion } from './trajectory.ts'
import { compileCount, type CountRequest } from './countFlight.ts'
import { sameRig, type Rig } from './logistics.ts'
import type { Estimate } from './adaptive.ts'
import { armMotion } from './armMotion.ts'

export type Pose={p:V,v:V,time:number,yaw:number,pitch:number,roll:number,braking:boolean,
  rig:Rig,estimate:Estimate,gustScale:number}
export type TrialInput={solids:Bounds[],pose:Pose,tasks:Mission[],motion?:MotionGoal,stops?:(Stop|undefined)[]}
export type BatchInput={park:Park,pose:Pose,actions:Action[]|CountRequest,prior:Mission[],goal?:InspectionGoal,delivery?:DeliveryGoal,motion?:MotionGoal,more:boolean}
export type Routing={searches:number,iterations:number,nodes:number,rewires:number,pieces:number,length_m:number,flight_s:number}
export type Evidence={ticks:number,duration_s:number,min_margin_m:number,actions:number,goal?:string,routing:Routing,peak_mps:number,peak_height_m:number}
type Track={chunks:Float64Array[],size:number}
export type Trial={pose:Pose,evidence:Evidence,track:Track,tasks:Mission[],motions:Motion[]}

export function prepareBatch({park,pose,actions,prior,goal,delivery,motion,more}:BatchInput,scene=new SceneContext(park)){
  const tasks=Array.isArray(actions)?compile(scene,pose.p,actions,prior.length,pose.rig):compileCount(scene,pose.p,actions,prior.length)
  const missions=[...prior,...tasks]
  verifyGoal(goal,missions,more)
  verifyDelivery(delivery,missions,more)
  const requirements=verifyMotionGoal(motion,missions,more)
  // Apply a global cap to the transfer and home legs as well as the survey.
  const stops=tasks.map(m=>requirements.get(m))
  if(motion)for(const [i,m] of tasks.entries()){
    const inbound=stops[i]?.home||stops[i]?.inbound||m.operation==='home'
    const limit=stops[i]?.speed??(inbound?motion.inbound:motion.outbound)??motion.speed
    if(limit!==undefined)m.speed=Math.min(m.speed??limit,limit,motion.speed??limit)
  }
  return rehearse({solids:park.solids,pose,tasks,motion,stops},scene.air)
}
export function capture(f:Flight):Pose{
  return {p:[...f.p],v:[...f.v],time:f.time,yaw:f.yaw,pitch:f.pitch,roll:f.roll,braking:f.braking,
    rig:structuredClone(f.rig),estimate:structuredClone(f.control.state),gustScale:f.gustScale}
}

// Retain changed positions only. Long stationary holds use no additional frames.
const CHUNK=2048
function record(track:Track,tick:number,p:V){
  const i=track.size++%CHUNK
  if(!i)track.chunks.push(new Float64Array(CHUNK*4))
  const data=track.chunks.at(-1)!
  data[i*4]=tick
  for(let k=0;k<3;k++)data[i*4+1+k]=p[k]
}

class Rehearsal extends Experiment {
  // Trial telemetry never enters the real flight log.
  protected override sample(){}
}

export function rehearse({solids,pose,tasks,motion,stops}:TrialInput,air=new Airspace(solids)):Trial{
  if(!tasks.length||tasks.length>128||magnitude(pose.v)>1e-8||!air.clear(pose.p,pose.p))
    reject('simulation','起始状态无法执行这一批动作')
  const sim=new Rehearsal(air,'fixed',null)
  const {estimate,...initial}=pose
  Object.assign(sim.flight,initial,{p:[...pose.p],v:[...pose.v]})
  sim.flight.control.state=structuredClone(estimate)
  sim.patrol.dispatch(tasks,false)
  const checks=tasks.map((m,i)=>m.pattern||stops?.[i]?.straight||stops?.[i]?.via?.length?new PathCheck(m,stops?.[i],i):undefined)
  const track:Track={chunks:[],size:0}
  let margin=air.margin(pose.p),ticks=0,peak=0,high=pose.p[1]
  while(sim.running){
    const before=sim.flight.p
    sim.step()
    // A settling tick may have selected the next leg before moving.
    const index=sim.flight.mission,time=sim.flight.motionTime
    ticks++
    if(tasks[index].pattern&&tasks[index].focus&&!sim.flight.gimbal.locked)
      reject('simulation','绕飞期间镜头未能持续对准目标，请调整速度或航线',index+1)
    if(!sim.flight.safe&&sim.flight.task.handling&&!armMotion(sim.flight).clear)
      reject('simulation','机械臂与机体间隙不足或挂载未对准，已停止作业',sim.patrol.visited.length+1)
    if(ticks>tasks.length*60000)reject('limit','预演超过仿真步数限制')
    const p=sim.flight.p
    const speed=magnitude(sim.flight.v)
    peak=Math.max(peak,speed)
    high=Math.max(high,p[1])
    checks[index]?.sample(p,time,sim.patrol.motions[index])
    const limit=tasks[index].speed
    if(limit!==undefined&&speed>limit+1e-6)reject('simulation','实测速度超过航段限速',index+1)
    if(motion?.speed&&peak>motion.speed+1e-6)reject('simulation','实测速度超过全程限速')
    if(motion?.ceiling!==undefined&&high>motion.ceiling+1e-6)reject('route','预演轨迹超过限高，请调整中间航点')
    if(before[0]!==p[0]||before[1]!==p[1]||before[2]!==p[2])record(track,ticks,p)
    margin=Math.min(margin,sim.cue.margin)
  }
  const visits=sim.patrol.events.filter(e=>e.action==='visit')
  if(!sim.patrol.complete||!sim.patrol.safe||margin<0||visits.length!==tasks.length)
    reject('simulation','控制器未能安全完成本段，请更换航点或观察方向',visits.length+1)
  for(const [i,event] of visits.entries()){
    const m=tasks[i]
    if(m.handling&&(!event.rig||!sameRig(event.rig,m.handling.after)||event.speed>1e-7||distance(event.position,m.target)>.015))
      reject('simulation','机械臂未在停稳后完成作业',i+1)
    if(m.operation==='inspect'&&(!event.sight||event.sight.id!==m.objectId))
      reject('simulation','镜头未持续对准目标',i+1)
    if(!event.safe||event.target!==m.name||event.held+1e-6<m.hold||distance(event.position,m.target)>m.radius+1e-8)
      reject('simulation','未满足位置和连续停留要求',i+1)
  }
  const motions=sim.patrol.motions
  for(const [i,m] of tasks.entries()){
    checks[i]?.finish(motions[i])
    if(!m.trace?.drawing)continue
    // Reaching the end of a stroke alone is insufficient. No detour may
    // replace or insert a knot while drawing the digit.
    const expected=[visits[i-1].position,...(m.via??[]),m.target]
    if(motions[i].knots.length!==expected.length||expected.some((p,j)=>distance(p,motions[i].knots[j])>1e-7))
      reject('route','无法按原笔画飞完数字，取消执行',i+1)
  }
  const routing:Routing={searches:0,iterations:0,nodes:0,rewires:0,pieces:0,length_m:0,flight_s:0}
  for(const m of motions){
    for(const key of ['searches','iterations','nodes','rewires'] as const)routing[key]+=m.stats[key]
    routing.pieces+=m.pieces.length
    routing.length_m+=m.length
    routing.flight_s+=m.duration
  }
  routing.length_m=round(routing.length_m)
  routing.flight_s=round(routing.flight_s)
  return {pose,track,tasks,motions,evidence:{routing,ticks,actions:tasks.length,duration_s:round(sim.flight.time-pose.time),
    peak_mps:round(peak),peak_height_m:round(high),min_margin_m:Math.floor(margin*1000)/1000}}
}

// Keep the live controller and its brake checks active. Reject stale previews
// and compare against the verified position at every fixed physics tick.
export class PlaybackGuard {
  private at=0
  private tick=0
  private expected:V
  private readonly trial:Trial
  constructor(trial:Trial,flight:Flight){
    const p=trial.pose
    if(!sameRig(flight.rig,p.rig)||p.gustScale!==flight.gustScale||flight.control.state.mass!==p.estimate.mass||
      distance(flight.control.state.wind,p.estimate.wind)>1e-9)reject('environment','载荷或控制状态已变化，请重新预演')
    if(distance(flight.p,p.p)>1e-9||distance(flight.v,p.v)>1e-9||flight.time!==p.time||
      flight.yaw!==p.yaw||flight.roll!==p.roll||flight.pitch!==p.pitch||flight.braking!==p.braking)
      reject('environment','机体状态已变化，请重新预演')
    this.expected=[...p.p]
    this.trial=trial
  }
  matches(position:V,finished:boolean){
    const {track,evidence}=this.trial
    this.tick++
    if(this.at<track.size){
      const buffer=track.chunks[Math.floor(this.at/CHUNK)],i=(this.at%CHUNK)*4
      if(buffer[i]===this.tick){
        for(let j=0;j<3;j++)this.expected[j]=buffer[i+1+j]
        this.at++
      }
    }
    return distance(position,this.expected)<=1e-7&&this.tick<=evidence.ticks&&finished===(this.tick===evidence.ticks)
  }
}
