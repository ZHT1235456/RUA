import { Flight, magnitude } from './flight.ts'
import { Avoid } from './skills.ts'
import { decide, validateRequest, type Decision, type Policy } from './policy.ts'
import { MISSIONS, type Mission, type V } from './world.ts'
import { planMotion, type Motion } from './trajectory.ts'
import { radians } from './gimbal.ts'
import type { Rig } from './logistics.ts'

export type Status='idle'|'settling'|'running'|'waiting'|'manual'|'blocked'|'unsafe'|'complete'
type Transition='begin'|'Reach'|'Stay'|'visit'|'manual'|'resume'|'blocked'|'timeout'|'unsafe'|'complete'
export type PatrolEvent={
  t:number
  action:Transition
  target:string|null
  position:V
  speed:number
  margin:number
  safe:boolean
  held:number
  rig?:Rig
  sight?:{id:number,yaw_deg:number,pitch_deg:number}
  plan?:{order:string[];seconds:number;length:number;candidates:number}
}
const round=(x:number)=>Number(x.toFixed(6))

export class Patrol {
  readonly flight:Flight
  readonly policy:Policy
  readonly requested:number[]
  readonly visited:number[]=[]
  readonly events:PatrolEvent[]=[]
  readonly timings:number[]=[]
  readonly startedAt:number
  private legStart=0
  private endedAt:number|null=null
  status:Status='settling'
  pending:number[]
  forecast:number[]
  current:number|null=null
  readonly missions:Mission[]
  readonly motions:Motion[]=[]
  private more=false
  private readonly name=(i:number)=>this.missions[i].name
  constructor(flight:Flight,policy:Policy='learned',request:number[]|null=MISSIONS.map((_,i)=>i)){
    const targets=request??[]
    this.missions=request===null?[]:MISSIONS
    if(request!==null)validateRequest(policy,targets)
    this.flight=flight;this.policy=policy;this.startedAt=flight.time
    this.requested=[...targets];this.pending=[...targets];this.forecast=[...targets]
    flight.manual()
    if(request===null){this.status='idle';return}
    this.log('begin')
    this.prepare()
  }
  get elapsed(){return (this.endedAt??this.flight.time)-this.startedAt}
  get active(){return this.status==='running'||this.status==='settling'}
  get complete(){return this.status==='complete'}
  get guided(){return this.missions!==MISSIONS}
  get safe(){return this.status!=='unsafe'&&this.flight.safe}
  get phase(){
    return this.status==='running'?this.flight.phase:this.status
  }
  private log(action:Transition,decision?:Decision){
    const f=this.flight
    const event:PatrolEvent={
      t:round(f.time),action,target:this.current===null?null:this.name(this.current),
      position:[...f.p],speed:round(magnitude(f.v)),margin:round(f.air.margin(f.p)),
      held:this.current===null?0:round(f.held),safe:this.safe
    }
    if(decision)event.plan={order:decision.order.map(this.name),seconds:round(decision.seconds),
      length:round(decision.length),candidates:decision.candidates}
    if(action==='visit'&&f.task.objectId!==undefined&&f.task.focus&&f.gimbal.locked)
      event.sight={id:f.task.objectId,yaw_deg:round((f.gimbal.yaw/radians%360+360)%360),pitch_deg:round(f.gimbal.pitch/radians)}
    if(action==='visit'&&f.task.handling)event.rig=structuredClone(f.rig)
    this.events.push(event)
  }
  private halt(reason:'blocked'|'timeout'|'unsafe'){
    this.flight.manual()
    this.status=reason==='unsafe'?'unsafe':'blocked'
    this.log(reason)
    if(this.status==='unsafe')this.endedAt=this.flight.time
  }
  private prepare():'unsafe'|'blocked'|null{
    const f=this.flight
    if(!f.safe||!Avoid.admissible(f.air,f.p,f.v)){this.halt('unsafe');return 'unsafe'}
    // An action chosen in flight must wait until braking has actually finished.
    if(magnitude(f.v)>1e-8)return null
    const before=performance.now()
    let next:Decision|null
    let motion:Motion|undefined
    if(this.guided){
      this.current=this.pending[0]
      f.selectMission(this.current,this.missions[this.current])
      // The worker computes each leg at the previous measured stop. The live
      // patrol receives these exact coefficients, never a second random tree.
      motion=this.motions[this.current]??=planMotion(f.air,f.p,f.task,this.current+1)
      next={order:[this.current],length:motion.length,seconds:motion.duration+f.task.hold,
        candidates:1,route:motion.knots.slice(1)}
    }else next=decide(f.air,f.p,this.pending,this.policy)
    this.timings.push(performance.now()-before)
    if(!next){this.halt('blocked');return 'blocked'}
    this.current=next.order[0];this.forecast=this.guided?[...this.pending]:next.order
    if(!this.guided)f.select(this.current)
    if(!(motion?f.followMotion(motion):f.follow(next.route))){this.halt('blocked');return 'blocked'}
    this.status='running'
    this.legStart=f.time
    this.log('Reach',next)
    return null
  }
  stopUnverified(){
    this.halt('blocked')
  }
  finishObservation(){
    if(!this.guided||!this.safe||this.status!=='waiting'||this.pending.length||this.visited.length!==this.requested.length)
      throw new Error('Invalid observation finish')
    this.more=false
    this.status='complete'
    this.endedAt=this.flight.time
    this.log('complete')
  }
  takeOver(){
    if(!this.active)return
    this.flight.manual();this.status='manual'
    this.log('manual')
  }
  dispatch(tasks:Mission[],more:boolean,planned?:Motion[]){
    if(!this.guided||!this.safe||this.pending.length||!['idle','waiting'].includes(this.status)||
       this.missions.length+tasks.length>128||(!tasks.length&&!more))throw new Error('Invalid dispatch')
    if(planned){
      if(planned.length!==tasks.length||this.motions.length!==this.missions.length)throw new Error('Invalid preflight motions')
      this.motions.push(...planned)
    }
    if(this.status==='idle')this.log('begin')
    this.pending=tasks.map((_,i)=>this.missions.length+i)
    this.missions.push(...tasks);this.requested.push(...this.pending)
    this.forecast=[...this.pending];this.more=more
    this.status=tasks.length?'settling':'waiting'
    if(tasks.length)this.prepare()
  }
  resume(){
    if(this.status!=='manual'&&this.status!=='blocked')return
    this.log('resume')
    this.current=null;this.status='settling'
    this.prepare()
  }
  // Event 'visit' closes only one target. A separate step commits the next
  // action, keeping the terminal state available for recording and auditing.
  step(input:V=[0,0,0]):'complete'|'visit'|'blocked'|'unsafe'|null{
    const f=this.flight
    if(this.complete||this.status==='unsafe'||this.status==='waiting'||this.status==='idle')return null
    if(magnitude(input)>.001)this.takeOver()
    if(this.status==='settling'){
      const failure=this.prepare()
      if(failure)return failure
    }
    const p=f.p,phase=f.phase
    const event=f.step(input,this.status==='running')
    if(!f.safe||!Avoid.swept(f.air,p,f.p)){
      this.halt('unsafe');return 'unsafe'
    }
    if(this.status!=='running')return null
    if(event==='blocked'||f.time-this.legStart>=(this.guided?480:60)&&!f.complete){
      this.halt(event==='blocked'?'blocked':'timeout');return 'blocked'
    }
    if(phase!==f.phase&&f.phase==='Stay')this.log('Stay')
    if(!f.complete)return null
    const target=this.current!
    this.visited.push(target)
    this.pending=this.pending.filter(i=>i!==target)
    this.forecast=this.forecast.filter(i=>i!==target)
    this.log('visit')
    if(!this.pending.length&&!this.more){
      this.status='complete';this.endedAt=f.time;this.log('complete')
      return 'complete'
    }
    this.current=null;this.status=this.pending.length?'settling':'waiting'
    return 'visit'
  }
  report(){
    return {
      policy:this.policy,status:this.status,requested:this.requested.map(this.name),
      visited:this.visited.map(this.name),elapsed_s:round(this.elapsed),safe:this.safe,
      decision_ms:this.timings.map(round),events:this.events
    }
  }
}
