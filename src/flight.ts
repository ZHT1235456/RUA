import { START, MISSIONS, LIMITS, distance, plus, type Bounds, type V, type Mission } from './world.ts'
import { Avoid, BRAKE, TaskMonitor } from './skills.ts'
import { rrtStar, statistics } from './rrtStar.ts'
import { drawMotion, positionAt, type Motion } from './trajectory.ts'
import { Gimbal } from './gimbal.ts'
import { Adaptive, windForce } from './adaptive.ts'
import { emptyRig, taskMass } from './logistics.ts'
import { armMotion } from './armMotion.ts'

export const DT=1/120
// The flight model uses a spherical hull plus a clearance margin.
export const HULL=.60
export const BUFFER=.3
const PAD=HULL+BUFFER
const ACC=6
export const clamp=(v:number,lo:number,hi:number)=>Math.max(lo,Math.min(hi,v))
export function localAxes(yaw:number):[V,V] {
  return [[Math.sin(yaw),0,Math.cos(yaw)],[Math.cos(yaw),0,-Math.sin(yaw)]]
}
function delta(b:V,a:V):V{return plus(b,a,-1)}
export function magnitude(v:V){return Math.hypot(...v)}
function limited(v:V,max:number):V{
  const length=magnitude(v)
  return length>max?plus([0,0,0],v,max/length):v
}
const cell=(n:number)=>Math.floor(n/16)
function boxDistance(p:V,b:Bounds) {
  let sum=0
  for(let i=0;i<3;i++){
    const d=Math.max(b.lo[i]-p[i],p[i]-b.hi[i],0)
    sum+=d*d
  }
  return Math.sqrt(sum)
}
// Slab intersection uses the entire step, including its endpoints.
function intersects(p:V,q:V,b:Bounds,pad:number){
  let t0=0,t1=1
  for(let i=0;i<3;i++){
    const v=q[i]-p[i], lo=b.lo[i]-pad-p[i],hi=b.hi[i]+pad-p[i]
    if(v===0){
      if(lo>0||hi<0)return false
    }else{
      t0=Math.max(t0,(v>0?lo:hi)/v)
      t1=Math.min(t1,(v>0?hi:lo)/v)
      if(t0>t1)return false
    }
  }
  return true
}
export class Airspace {
  private grid=new Map<number,Bounds[]>()
  constructor(solids:Bounds[]){
    for(const b of solids)
      for(let x=cell(b.lo[0]);x<=cell(b.hi[0]);x++)
        for(let z=cell(b.lo[2]);z<=cell(b.hi[2]);z++){
          const k=x*1024+z, list=this.grid.get(k)??[]
          list.push(b);this.grid.set(k,list)
        }
  }
  nearby(p:V,r:number):Bounds[]{
    const out=new Set<Bounds>()
    for(let x=cell(p[0]-r);x<=cell(p[0]+r);x++)
      for(let z=cell(p[2]-r);z<=cell(p[2]+r);z++)
        for(const box of this.grid.get(x*1024+z)??[])if(boxDistance(p,box)<=r)out.add(box)
    return [...out]
  }
  margin(p:V){
    // A horizontal spiral is unnecessary for this park: ground is always a candidate.
    let d=Infinity
    for(let i=0;i<3;i++)d=Math.min(d,p[i]-LIMITS.lo[i],LIMITS.hi[i]-p[i])
    for(let x=cell(p[0]-d);x<=cell(p[0]+d);x++)
      for(let z=cell(p[2]-d);z<=cell(p[2]+d);z++){
        const list=this.grid.get(x*1024+z)
        if(list)for(const box of list)d=Math.min(d,boxDistance(p,box))
      }
    return d-PAD
  }
  clear(a:V,b:V,pad=PAD){
    if(!a.every(Number.isFinite)||!b.every(Number.isFinite)||!Number.isFinite(pad)||pad<0)return false
    for(let i=0;i<3;i++)if(Math.min(a[i],b[i])<=LIMITS.lo[i]+pad||
      Math.max(a[i],b[i])>=LIMITS.hi[i]-pad)return false
    for(let x=cell(Math.min(a[0],b[0])-pad);x<=cell(Math.max(a[0],b[0])+pad);x++)
      for(let z=cell(Math.min(a[2],b[2])-pad);z<=cell(Math.max(a[2],b[2])+pad);z++){
        const list=this.grid.get(x*1024+z)
        if(list)for(const box of list)if(intersects(a,b,box,pad))return false
      }
    return true
  }
  plan(p:V,goal:V,search=statistics()):V[]{
    const room=PAD+.12
    if(this.clear(p,p,room)&&this.clear(goal,goal,room)){
      const route=rrtStar({clear:(a,b)=>this.clear(a,b,room)},p,goal,search)
      if(route.length)return route
    }
    return rrtStar(this,p,goal,search)
  }
  // Kept only for reproducing historical four-stop benchmark data.
  benchmarkRoute(p:V,goal:V):V[]{
    if(!this.clear(p,p)||!this.clear(goal,goal))return []
    // A near-wall start may have less than the planner's extra 15 cm.
    // Retain the full body and buffer on the first edge in that case.
    const initial=this.clear(p,p,PAD+.15)?PAD+.15:PAD
    if(this.clear(p,goal,initial))return [goal]
    const points:V[]=[p,goal,START,[5,4,24],[10,3.5,24],[16,3.5,24],[7,4,18],
      [0,5,18],[0,5.95,25],[0,4,30],[0,4,41],[-5,4,26],[-5,22,26],[-5,22,36],
      [0,20,0],[p[0],45,p[2]],[goal[0],45,goal[2]],[0,45,0]]
    const costs=points.map(()=>Infinity),from=points.map(()=>-1),used=new Set<number>()
    costs[0]=0
    while(true){
      let i=-1
      for(let k=0;k<points.length;k++)if(!used.has(k)&&costs[k]<(costs[i]??Infinity))i=k
      if(i<0)return []
      if(i===1)break
      used.add(i)
      for(let j=1;j<points.length;j++){
        if(used.has(j))continue
        const cost=costs[i]+distance(points[i],points[j])
        if(cost<costs[j]&&this.clear(points[i],points[j],i===0?initial:PAD+.15)){
          costs[j]=cost;from[j]=i
        }
      }
    }
    const route:V[]=[]
    for(let i=1;i>0;i=from[i])route.unshift(points[i])
    return route
  }
}

export class Flight {
  air:Airspace
  p:V=[...START]
  v:V=[0,0,0]
  yaw=0
  readonly gimbal=new Gimbal()
  rig=emptyRig()
  control=new Adaptive()
  gustScale=1
  get transporting(){return !!this.task.handling||this.rig.attached}
  get progress(){return Math.min(1,this.held/this.task.hold)}
  readonly strokes:V[][]=[]
  pitch=0
  roll=0
  mission=0
  private selected=MISSIONS[0]
  private monitor=new TaskMonitor(MISSIONS[0])
  time=0
  braking=false
  route:V[]=[]
  private motion?:Motion
  private motionStep=0
  private drawCount=0
  private waiting=false
  private stuck=0
  constructor(air:Airspace){this.air=air}
  get task(){return this.selected}
  get held(){return this.monitor.held}
  get complete(){return this.monitor.complete}
  get safe(){return this.monitor.safe}
  get phase(){return this.monitor.phase}
  get remaining(){return this.monitor.remaining(this.p)}
  get inside(){return this.remaining===0}
  get auto(){return this.waiting||this.route.length>0}
  get activeMotion(){return this.motion}
  get motionTime(){return this.motionStep*DT}
  reset(index=this.mission){
    if(!Number.isInteger(index)||!MISSIONS[index])throw new RangeError('Unknown mission')
    this.mission=index;this.p=[...START];this.v=[0,0,0];this.yaw=this.pitch=this.roll=0
    this.selected=MISSIONS[index]
    this.gimbal.reset(0)
    this.strokes.length=0
    this.rig=emptyRig();this.control=new Adaptive()
    this.monitor=new TaskMonitor(this.task)
    this.time=0;this.braking=false;this.manual()
  }
  // Start another skill in the same world, preserving pose, velocity and clock.
  select(index:number,hold=MISSIONS[index]?.hold){
    if(!Number.isInteger(index)||!MISSIONS[index])throw new RangeError('Unknown mission')
    if(!Number.isInteger(hold)||hold<1||hold>30)throw new RangeError('Invalid inspection duration')
    this.selectMission(index,{...MISSIONS[index],hold})
  }
  selectMission(index:number,task:Mission){
    if(!Number.isFinite(task.hold)||task.hold<.1||task.hold>120||!task.target.every(Number.isFinite))
      throw new RangeError('Invalid flight target')
    if(!this.safe)throw new Error('An unsafe episode must be reset')
    // A tracked orbit starts at the end of a sight-verified approach.
    // Keep that lock instead of slewing back to the fuselage heading.
    const keepLock=task.pattern&&task.focus&&this.selected.focus&&this.gimbal.locked&&
      distance(task.focus.center,this.selected.focus.center)<1e-7
    this.manual()
    this.mission=index
    this.selected=task
    this.control.previous=[0,0,0]
    if(!keepLock)this.gimbal.reset(this.yaw)
    if(task.trace?.drawing)this.strokes.push([[...this.p]])
    this.monitor=new TaskMonitor(this.task)
  }
  manual(){this.waiting=false;this.route=[];this.stuck=0;this.motion=undefined;this.motionStep=0}
  followMotion(path:Motion){
    if(!this.safe||this.complete||magnitude(this.v)>1e-8||distance(this.p,path.knots[0])>1e-7||
      distance(this.task.target,path.knots.at(-1)!)>1e-7||!Avoid.admissible(this.air,this.p,this.v))return false
    this.manual()
    this.motion=path
    this.route=drawMotion(path)
    this.drawCount=this.route.length
    return true
  }
  startAuto(){
    if(this.complete)this.select(this.mission)
    this.manual();this.waiting=true
  }
  follow(route:readonly V[]){
    if(!this.safe||this.complete||magnitude(this.v)>.03||
      !Avoid.admissible(this.air,this.p,this.v)||!this.monitor.reach.accepts(this.air,this.p,route))return false
    this.manual()
    this.route=route.map(p=>[...p])
    return true
  }
  // Return an explicit event for the display. Manual input always takes priority.
  step(input:V=[0,0,0],trackTask=true):'complete'|'blocked'|null{
    if(!input.every(Number.isFinite))throw new RangeError('Invalid velocity command')
    this.time+=DT
    let command=limited(input,10),event:'complete'|'blocked'|null=null
    if(magnitude(command)>.001)this.manual()
    if(this.waiting&&magnitude(this.v)<.03){
      this.waiting=false
      if(!this.follow(this.air.benchmarkRoute(this.p,this.task.target)))event='blocked'
    }
    const hold=this.auto&&this.phase==='Stay'?this.monitor.stay.command(this.air,this.p,this.v):null
    const curve=this.motion
    const t=this.motionTime
    let tracking=false
    if(hold)command=hold
    else if(curve&&this.motionStep*DT<curve.duration){
      const time=++this.motionStep*DT
      const target=positionAt(curve,time)
      const origin=this.transporting?positionAt(curve,t):this.p
      command=limited(plus([0,0,0],delta(target,origin),1/DT),curve.speed)
      tracking=true
      const remaining=Math.max(1,this.drawCount-Math.floor(time*this.drawCount/curve.duration))
      if(this.route.length>remaining)this.route.splice(0,this.route.length-remaining)
      if(Math.hypot(command[0],command[2])>.08){
        const error=Math.atan2(command[0],command[2])-this.yaw
        this.yaw+=clamp(Math.atan2(Math.sin(error),Math.cos(error)),-1.6*DT,1.6*DT)
      }
    }
    else if(!curve&&this.route.length){
      const to=delta(this.route[0],this.p),length=magnitude(to)
      if(length<.08&&magnitude(this.v)<.25&&this.route.length>1)this.route.shift()
      else{
        command=this.monitor.reach.command(this.p,this.route[0])
        const facingDock=this.task.name==='B4'&&this.route.length===1&&length<1.2
        if(facingDock||Math.hypot(to[0],to[2])>.9){
          const error=(facingDock?1.38:Math.atan2(to[0],to[2]))-this.yaw
          this.yaw+=clamp(Math.atan2(Math.sin(error),Math.cos(error)),-1.6*DT,1.6*DT)
        }
      }
    }
    const before=this.v
    const reduce=()=>limited(before,Math.max(0,magnitude(before)-BRAKE*DT))
    let v=!tracking&&magnitude(command)<.001?reduce():plus(before,limited(delta(command,before),ACC*DT))
    let reference:V|undefined
    let applied:V|undefined
    if(curve&&this.transporting){
      const ref=positionAt(curve,t)
      reference=positionAt(curve,this.motionTime)
      const wind=windForce(this.time,t,curve.duration-t).map(x=>x*this.gustScale) as V
      const mass=taskMass(this.rig,this.task.handling,this.progress)
      const raw=this.control.step(this.p,before,ref,reference,mass,wind,DT)
      applied=raw
      v=limited(raw,curve.speed)
      // The existing stop-to-stop planner requires a measured rest state.
      // Brake out only the last millimetres/s, never snap the position.
      if(!tracking&&magnitude(raw)<.02&&magnitude(delta(raw,before))<.001&&distance(this.p,ref)<.006)v=reduce()
    }
    // The next step and the straight-line braking segment must both fit.
    // This is a kinematic guard for this model, not an aircraft safety certificate.
    this.braking=!Avoid.admissible(this.air,this.p,v,DT)
    if(this.braking)v=reduce()
    const previous=this.p,next=plus(this.p,v,DT)
    if(Avoid.swept(this.air,this.p,next))this.p=next
    else v=[0,0,0]
    if(this.auto&&this.braking)this.stuck+=DT
    else this.stuck=0
    if(this.stuck>1){this.manual();event='blocked'}
    const [f,r]=localAxes(this.yaw)
    const a=delta(v,before)
    const tilt=(axis:V)=>clamp((a[0]*axis[0]+a[2]*axis[2])*.065/DT,-.38,.38)
    this.pitch+=(tilt(f)-this.pitch)*DT*7;this.roll+=(tilt(r)-this.roll)*DT*7
    this.v=v
    if(reference){
      // Freeze identification during speed limiting, safety overrides and
      // final braking. Their applied force is not the controller command.
      if(v===applied)this.control.measure(before,v,DT)
      this.control.record(this.p,reference)
    }
    const focus=this.task.focus
    const wasLocked=this.gimbal.locked
    if(focus)this.gimbal.track(this.air,this.p,focus,this.yaw,DT)
    if(focus&&this.task.pattern&&(!wasLocked||!this.gimbal.locked)){
      this.manual()
      return 'blocked'
    }
    const stroke=this.task.trace?.drawing&&this.strokes.at(-1)
    if(stroke&&distance(stroke.at(-1)!,this.p)>.035)stroke.push([...this.p])
    if(!trackTask&&!this.complete)this.monitor.stay.held=0
    // Never credit a pass through the destination before the last via point.
    if(trackTask&&!this.complete&&(!curve||this.motionStep*DT>=curve.duration)){
      // Count only full physics intervals with a centred, unobstructed view.
      if(focus&&(!wasLocked||!this.gimbal.locked))this.monitor.stay.held=0
      else if(!reference||this.held+DT+1e-9<this.task.hold||magnitude(v)<1e-8||!this.monitor.stay.canStart(this.air,this.p,v))
        this.monitor.observe(this.air,previous,this.p,v,DT)
      if(this.task.handling&&this.held>0&&!this.complete&&!armMotion(this).clear){
        this.monitor.safe=false
        this.manual()
        return 'blocked'
      }
      if(this.complete){
        if(this.task.handling)this.rig=this.task.handling.after
        if(stroke&&distance(stroke.at(-1)!,this.p)>1e-6)stroke.push([...this.p])
        this.manual();event='complete'
      }
      else if(!this.safe){this.manual();event='blocked'}
    }
    return event
  }
}
