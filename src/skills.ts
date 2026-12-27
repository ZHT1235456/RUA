import { distance, plus, type Mission, type V } from './world.ts'

// Regions are closed. A positive value is inside. Composite margins give a
// conservative interior radius, not an exact Euclidean distance to a composite.
export type Region = {
  margin(p:V):number
  covers(a:V,b:V):boolean
}
export function ball(center:V,radius:number):Region {
  if(!center.every(Number.isFinite)||!Number.isFinite(radius)||radius<=0)throw new Error('Invalid ball')
  center=[...center]
  const margin=(p:V)=>radius-distance(center,p)
  return {margin,covers:(a,b)=>margin(a)>=0&&margin(b)>=0}
}
export function box(lo:V,hi:V):Region {
  if(!lo.every(Number.isFinite)||!hi.every(Number.isFinite)||lo.some((x,i)=>!(x<hi[i])))throw new Error('Invalid box extents')
  lo=[...lo];hi=[...hi]
  const margin=(p:V)=>Math.min(...p.map((x,i)=>Math.min(x-lo[i],hi[i]-x)))
  return {margin,covers:(a,b)=>margin(a)>=0&&margin(b)>=0}
}
export function intersection(a:Region,b:Region):Region {
  return {
    margin:p=>Math.min(a.margin(p),b.margin(p)),
    covers:(p,q)=>a.covers(p,q)&&b.covers(p,q)
  }
}
export function union(a:Region,b:Region):Region {
  // Do not assume a segment between two components stays in their union.
  // Accept only pieces certified by a single component. Fail closed at depth 8.
  function covers(p:V,q:V,depth=0):boolean {
    if(a.covers(p,q)||b.covers(p,q))return true
    if(depth>=8)return false
    const mid:V=[(p[0]+q[0])/2,(p[1]+q[1])/2,(p[2]+q[2])/2]
    if(Math.max(a.margin(mid),b.margin(mid))<0)return false
    return covers(p,mid,depth+1)&&covers(mid,q,depth+1)
  }
  return {margin:p=>Math.max(a.margin(p),b.margin(p)),covers}
}

export const HOLD_SPEED=.5
export const BRAKE=7
export type FreeSpace={clear(a:V,b:V):boolean}
export type SkillPhase='Reach'|'Stay'|'complete'|'unsafe'

// Avoid is an invariant, so a caller cannot turn it off by choosing another skill.
// With straight-line braking the stopping distance is |v|² / (2 * BRAKE).
export const Avoid={
  stop(p:V,v:V,coast=0):V{
    return plus(p,v,coast+Math.hypot(...v)/(2*BRAKE))
  },
  admissible(space:FreeSpace,p:V,v:V,dt=0):boolean{
    return Number.isFinite(dt)&&dt>=0&&p.every(Number.isFinite)&&v.every(Number.isFinite)&&
      space.clear(p,Avoid.stop(p,v,dt))
  },
  swept(space:FreeSpace,a:V,b:V):boolean{
    return a.every(Number.isFinite)&&b.every(Number.isFinite)&&space.clear(a,b)
  }
}

export class Reach {
  readonly goal:Region
  constructor(goal:Region){this.goal=goal}
  remaining(p:V){return Math.max(0,-this.goal.margin(p))}
  inside(p:V){return this.goal.margin(p)>=0}
  // A polyline is a geometric witness only. The controller checks actual motion too.
  accepts(space:FreeSpace,start:V,route:readonly V[]):boolean{
    if(!route.length||!this.inside(route[route.length-1]))return false
    return route.every((p,i)=>Avoid.swept(space,i?route[i-1]:start,p))
  }
  command(p:V,waypoint:V):V{
    const to=plus(waypoint,p,-1)
    const length=Math.hypot(...to)
    if(length===0)return [0,0,0]
    const speed=Math.min(6.8,Math.sqrt(2*4.1*length),length*3)
    return plus([0,0,0],to,speed/length)
  }
}

export class Stay {
  readonly goal:Region
  readonly seconds:number
  held=0
  constructor(goal:Region,seconds:number){
    if(!Number.isFinite(seconds)||seconds<=0)throw new RangeError('Invalid dwell time')
    this.goal=goal;this.seconds=seconds
  }
  canStart(space:FreeSpace,p:V,v:V){
    return Math.hypot(...v)<=HOLD_SPEED&&this.goal.covers(p,Avoid.stop(p,v))&&
      Avoid.admissible(space,p,v)
  }
  // A zero velocity request applies the controller's straight-line brake.
  // Every residual stopping segment is contained in the previous one.
  command(space:FreeSpace,p:V,v:V):V|null{
    return this.canStart(space,p,v)?[0,0,0]:null
  }
  get complete(){return this.held>=this.seconds}
  update(space:FreeSpace,a:V,b:V,v:V,dt:number){
    if(!Number.isFinite(dt)||dt<=0)throw new RangeError('Invalid step duration')
    // Never credit an interval whose start was outside, even if its endpoint is inside.
    const valid=this.goal.covers(a,b)&&this.canStart(space,b,v)&&
      distance(a,b)<=HOLD_SPEED*dt+1e-10&&Avoid.swept(space,a,b)
    this.held=valid?this.held+dt:0
    if(this.held+1e-9>=this.seconds)this.held=this.seconds
  }
}

export class TaskMonitor {
  readonly reach:Reach
  readonly stay:Stay
  safe=true
  constructor(task:Mission,region=ball(task.target,task.radius)){
    this.reach=new Reach(region)
    this.stay=new Stay(region,task.hold)
  }
  get goal(){return this.reach.goal}
  get seconds(){return this.stay.seconds}
  get held(){return this.stay.held}
  get complete(){return this.safe&&this.stay.complete}
  get phase():SkillPhase{
    if(!this.safe)return 'unsafe'
    if(this.complete)return 'complete'
    return this.held>0?'Stay':'Reach'
  }
  remaining(p:V){return this.reach.remaining(p)}
  // A velocity is constant over one position update. Only count entire
  // intervals inside the goal. A safety failure invalidates the episode.
  observe(space:FreeSpace,a:V,b:V,velocity:V|number,dt:number){
    if(this.complete||!this.safe)return
    const speed=typeof velocity==='number'?velocity:Math.hypot(...velocity)
    if(!Number.isFinite(speed)||speed<0||!Avoid.swept(space,a,b)){
      this.safe=false;this.stay.held=0
      return
    }
    if(speed>HOLD_SPEED){this.stay.held=0;return}
    const v:V=typeof velocity==='number'?[(b[0]-a[0])/dt,(b[1]-a[1])/dt,(b[2]-a[2])/dt]:velocity
    this.stay.update(space,a,b,v,dt)
  }
}
