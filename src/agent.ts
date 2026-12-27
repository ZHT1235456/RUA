import { Experiment } from './experiment.ts'
import { point, round, SceneContext, vector, type Action, type Entity, type State, type Viewpoint } from './sceneContext.ts'
import { preview, type ProgramRunner } from './runIsolated.ts'
import { describe, problem, reject, type Diagnostic } from './diagnostic.ts'
import { PlaybackGuard, capture, type Pose, type BatchInput, type Evidence, type Routing, type Trial } from './preflight.ts'
import { cargoList, sameRig, type Rig } from './logistics.ts'
import { readDeliveryGoal, verifyDelivery, deliveryLabel, type DeliveryGoal } from './deliveryGoal.ts'
import { flightRequirements, motionLabel, type MotionGoal } from './motionGoal.ts'
import { verifyMotionGoal } from './motionCheck.ts'
import { goalLabel, verifyGoal, verifyObservation, type ObservationGoal, type InspectionGoal } from './inspectionGoal.ts'
import { observe, type Aim, type CameraView, type Capture } from './observation.ts'
import { distance, type Kind, type Mission, type Park, type V } from './world.ts'

export type Call=ToolCall & {finding?:string}
type ToolCall=
  |{name:'attach_arm'|'detach_arm',args:{more:boolean}}
  |{name:'find_cargo',args:Record<string,never>}
  |{name:'load_cargo',args:{id:string,more:boolean}}
  |{name:'unload_cargo',args:{destination:string,more:boolean}}
  |{name:'fly_count',args:{kind:Kind}}
  |{name:'observe',args:Aim}
  |{name:'finish_observation',args:{summary:string}}
  |{name:'search_objects',args:{kind:string,near?:V,radius?:number,offset?:number}}
  |{name:'check_segment',args:{from?:V,point:V}}
  |{name:'check_route',args:{point:V,via?:V[],speed_mps?:number}}
  |{name:'fly_path',args:{points:V[],speed_mps?:number,hold_s:number,more:boolean}}
  |{name:'inspect_object',args:{id:number,side:Viewpoint,hold_s:number,more:boolean}}
  |{name:'fly_to',args:{point:V,hold_s:number,speed_mps?:number,more:boolean}}
  |{name:'return_home',args:{hold_s:number,speed_mps?:number,more:boolean}}
  |{name:'run_plan',args:{steps:Action[],more:boolean}}
  |{name:'run_program',args:{code:string,more:boolean}}
  |{name:'stop_task',args:{reason?:string}}

export type Result={
  status:'completed'|'read'|'rejected'|'stopped',visited:number,elapsed_s:number,
  position:V,safe:boolean,held_s:number,objects?:Entity[],reachable?:boolean,length_m?:number,detail?:string
  issue?:Diagnostic
  routing?:Routing
  camera?:CameraView
  cargo?:ReturnType<typeof cargoList>
  inspected_ids?:number[]
  knots?:V[]
  recent?:{position:V,held_s:number,elapsed_s:number}[]
}
export type Observation={call:Call,result:Result}
export type Settings={limit?:4|8,capture?:Capture,resume?:Pose,gustScale?:number}
export type Planner=(instruction:string,scene:ReturnType<SceneContext['snapshot']>,history:Observation[],
  context?:{limit:4|8,images:boolean,frame?:string,firstView?:ObservationGoal,countFlight?:Kind})=>Promise<Call>
export type RecordEntry={call:Call,start:number,tasks:Mission[],tools:string[],more:boolean,result?:Result,preview?:Evidence,frame?:string}
type Prepared=RecordEntry&{trial?:Trial}

export const planError=(error:unknown)=>typeof error==='string'&&error?error:'未能获取有效指令，已停止调度'
export const MAX_REQUESTS=4
export const MAX_CORRECTIONS=2

export function continuing(run:Experiment,scene:SceneContext){
  if(run instanceof AgentRun&&run.scene===scene&&run.flight.rig.used&&run.patrol.safe&&
    !run.running&&run.flight.v.every(v=>v===0)&&!run.flight.braking)return capture(run.flight)
}

export class AgentRun extends Experiment {
  readonly records:RecordEntry[]=[]
  readonly scene:SceneContext
  readonly online:boolean
  private readonly instruction:string
  readonly initialRig:Rig
  private readonly execute:ProgramRunner
  private busy=false
  private ready?:Prepared
  private guard?:PlaybackGuard
  private readonly repair:boolean
  private corrections=0
  readonly limit:4|8
  private readonly capture?:Capture
  get conclusion(){
    const last=this.records.at(-1)
    return this.patrol.complete&&last?.call.name==='finish_observation'?last.call.args.summary:''
  }
  readonly goal?:InspectionGoal
  readonly delivery?:DeliveryGoal
  readonly motionGoal?:MotionGoal
  readonly observationGoal?:ObservationGoal
  get repairing(){return this.records.at(-1)?.result?.status==='rejected'&&!this.error&&this.patrol.status==='waiting'}
  error=''

  private constructor(scene:SceneContext,instruction:string,execute:ProgramRunner,online:boolean,repair:boolean,settings:Settings){
    super(scene.air,'fixed',null)
    if(settings.resume){
      const pose=structuredClone(settings.resume)
      Object.assign(this.flight,{p:pose.p,yaw:pose.yaw,rig:pose.rig})
      this.flight.control.state=pose.estimate
    }
    this.initialRig=structuredClone(this.flight.rig)
    this.flight.gustScale=settings.gustScale??1
    this.scene=scene
    this.instruction=instruction
    this.execute=execute
    this.online=online
    this.limit=settings.limit===8?8:MAX_REQUESTS
    this.capture=online?settings.capture:undefined
    this.repair=online&&repair
    this.delivery=online?readDeliveryGoal(instruction,this.initialRig):undefined
    if(online&&!this.delivery){
      const {goal,observation,motion}=flightRequirements(instruction,scene,this.flight.p)
      this.goal=goal
      this.observationGoal=observation
      this.motionGoal=motion
    }
  }
  static async start(scene:SceneContext,instruction:string,call:Call,execute:ProgramRunner,online=true,repair=online,settings:Settings={}){
    const run=new AgentRun(scene,instruction,execute,online,repair,settings)
    const first=await run.prepare(call)
    run.accept(first)
    return run
  }
  get state():State{
    const f=this.flight
    return {position:vector(f.p),velocity:vector(f.v),elapsed_s:round(f.time),
      yaw_rad:round(f.yaw),margin_m:round(f.air.margin(f.p))}
  }
  private result(status:Result['status'],values:Partial<Result>={}):Result{
    const state=this.state
    return {status,visited:0,elapsed_s:state.elapsed_s,held_s:0,position:state.position,safe:this.patrol.safe,...values}
  }
  private async prepare(call:Call):Promise<Prepared>{
    const start=this.patrol.missions.length
    // A query counts only after the real inventory was read. Neither a
    // rejected batch nor a guest program's predicted stock is an observation.
    const delivery=this.delivery&&{...this.delivery,observed:this.records.flatMap(r=>
      r.result?.cargo?[r.start+r.tasks.length]:[])}
    const entry:Prepared={call,start,tasks:[],tools:[],more:'more' in call.args&&call.args.more===true}
    const scene=this.scene,from=this.flight.p
    let motion=this.motionGoal
    if(motion?.condition){
      // Bind a branch to the measured first view. Later camera calls cannot
      // replace it with an unrelated, more convenient picture.
      const view=this.records.find(r=>r.tasks.length&&r.result?.camera)?.result?.camera
      if(view){
        const {kind}=motion.condition
        const seen=view.visible.some(o=>o.kind===kind)
        motion={...motion,condition:{...motion.condition,seen}}
      }
    }
    let actions:BatchInput['actions']|undefined
    try{
      if(this.delivery){
        const expected=this.patrol.missions.findLast(m=>m.handling)?.handling?.after??this.initialRig
        if(!sameRig(this.flight.rig,expected))reject('environment','当前库存与已完成的装卸记录不一致，已停止调度')
      }
      switch(call.name){
        case 'attach_arm':actions=[{op:'attachArm'}];break
        case 'detach_arm':actions=[{op:'detachArm'}];break
        case 'load_cargo':actions=[{op:'loadCargo',id:call.args.id}];break
        case 'unload_cargo':actions=[{op:'unloadCargo',destination:call.args.destination}];break
        case 'find_cargo':
          entry.result=this.result('read',{cargo:cargoList(this.flight.rig,from)})
          entry.more=true
          break
        case 'fly_count':{
          if(this.goal&&(!this.goal.traceCount||this.goal.kind!==call.args.kind))
            reject('goal','数字飞行的物体类别和任务不一致')
          // Only completed, sight-verified visits are eligible. Never take
          // a number or a list of purported inspections from model arguments.
          const inspectedIds=this.patrol.events.flatMap(e=>e.action==='visit'&&e.sight?[e.sight.id]:[])
          actions={kind:call.args.kind,inspectedIds}
          break
        }
        case 'observe':
          entry.result=this.result('read',{camera:observe(scene,this.state,call.args,this.flight.rig)})
          entry.more=true
          break
        case 'finish_observation':{
          if(this.observationGoal&&!this.patrol.visited.length)reject('goal','尚未到达指定观察位，不能结束任务')
          const latest=this.records.findLast(r=>r.result?.camera||r.result?.cargo)?.result
          if(!latest||latest.elapsed_s!==this.state.elapsed_s||distance(latest.position,this.state.position)>.001)
            reject('goal','缺少当前位置的实际观测，请先观察')
          if(!call.args.summary?.trim()||call.args.summary.length>240)reject('parameters','观测结果需为 1 至 240 字')
          verifyGoal(this.goal,this.patrol.missions,false)
          verifyMotionGoal(motion,this.patrol.missions,false,true)
          verifyDelivery(delivery,this.patrol.missions,false)
          entry.result=this.result('completed',{detail:'模型判读 · '+call.args.summary})
          break
        }
        case 'search_objects':{
          const {kind,near,radius,offset}=call.args
          entry.result=this.result('read',{objects:scene.find(kind,near??from,radius??1600,16,offset)})
          entry.more=true
          break
        }
        case 'check_segment':{
          const {from:a=from,point:b}=call.args
          if(!point(a)||!point(b))reject('parameters','线段坐标超出边界')
          entry.result=this.result('read',{reachable:scene.air.clear(a,b),length_m:round(distance(a,b))})
          entry.more=true
          break
        }
        case 'check_route':{
          const {point:target,via=[],speed_mps:speed}=call.args
          if(!point(target))reject('parameters','坐标超出边界')
          try{
            const check=await preview(scene,this.flight,[{op:'flyPath',points:[...via,target],speed,seconds:.25}])
            const {routing}=check.evidence
            entry.result=this.result('read',{reachable:true,length_m:routing.length_m,routing,
              knots:check.motions[0].knots.slice(1,17).map(vector)})
          }catch(error){
            const issue=problem(error)
            if(!['route','simulation'].includes(issue.stage))throw error
            entry.result=this.result('read',{reachable:false,length_m:0,detail:describe(issue)})
          }
          entry.more=true
          break
        }
        case 'fly_path':
          actions=[{op:'flyPath',points:call.args.points,speed:call.args.speed_mps,seconds:call.args.hold_s}]
          break
        case 'inspect_object':
          actions=[{op:'inspect',id:call.args.id,side:call.args.side??'auto',seconds:call.args.hold_s}]
          break
        case 'fly_to':
          actions=[{op:'flyTo',point:call.args.point,seconds:call.args.hold_s,speed:call.args.speed_mps}]
          break
        case 'return_home':
          actions=[{op:'home',seconds:call.args.hold_s,speed:call.args.speed_mps}]
          break
        case 'run_plan':
          actions=call.args.steps
          break
        case 'run_program':{
          const output=await this.execute({code:call.args.code,objects:scene.objects,state:this.state,rig:this.flight.rig})
          entry.tools=output.tools
          actions=output.actions
          break
        }
        case 'stop_task':
          entry.result=this.result('stopped',{detail:call.args.reason?'模型停止 · '+call.args.reason:'模型已停止任务'})
          break
        default:reject('parameters','未注册的工具')
      }
      if(actions){
        if(entry.more&&this.records.length+1>=this.limit)
          reject('parameters','本轮为最后一次请求，无法继续调度')
        entry.trial=await preview(scene,this.flight,actions,{prior:this.patrol.missions,goal:this.goal,more:entry.more,delivery,motion})
        if(!start&&this.observationGoal)verifyObservation(this.observationGoal,scene,entry.trial.tasks,entry.more)
        entry.tasks=entry.trial.tasks
        for(const task of entry.tasks){
          Object.freeze(task.target)
          if(task.focus){Object.freeze(task.focus.center);Object.freeze(task.focus.size);Object.freeze(task.focus)}
          if(task.trace){Object.freeze(task.trace.center);Object.freeze(task.trace)}
          if(task.pattern){Object.freeze(task.pattern.center);Object.freeze(task.pattern)}
          if(task.handling){
            Object.freeze(task.handling.action);Object.freeze(task.handling.after.places)
            Object.freeze(task.handling.after);Object.freeze(task.handling)
          }
          if(task.via){for(const p of task.via)Object.freeze(p);Object.freeze(task.via)}
          Object.freeze(task)
        }
        Object.freeze(entry.tasks)
        entry.preview=entry.trial.evidence
        if(this.goal&&!entry.more)entry.preview.goal=goalLabel(this.goal)
        if(this.delivery&&!entry.more)entry.preview.goal=deliveryLabel(this.delivery)
        if(motion&&!entry.more)entry.preview.goal=[entry.preview.goal,motionLabel(motion)].filter(Boolean).join(' · ')
      }
    }catch(error){
      const issue=problem(error)
      entry.tasks=[]
      entry.result=this.result('rejected',{detail:describe(issue),issue})
      entry.more=false
    }
    return entry
  }
  private accept(prepared:Prepared){
    const {trial,...entry}=prepared
    this.records.push(entry)
    if(entry.result?.status==='stopped'||entry.result?.status==='rejected'){
      const issue=entry.result.issue
      if(issue&&issue.stage!=='environment'&&this.repair&&this.corrections<MAX_CORRECTIONS&&
        this.records.length<this.limit&&this.patrol.safe){
        this.corrections++
        // A rejected attempt consumes a request, but commits no motion or visit.
        this.patrol.dispatch([],true)
        return
      }
      this.error=entry.result.detail??'执行中断'
      return
    }
    if(entry.call.name==='finish_observation'){
      this.patrol.finishObservation()
      return
    }
    if(entry.tasks.length){
      try{
        if(!trial)reject('environment','缺少预演结果')
        this.guard=new PlaybackGuard(trial,this.flight)
      }catch(error){
        this.error=describe(problem(error))
        entry.result=this.result('rejected',{detail:this.error})
        return
      }
    }
    this.patrol.dispatch(entry.tasks,entry.more,trial?.motions)
    if(entry.tasks.length&&entry.start===0&&!this.samples.length)this.sample()
    this.cue.update(this.flight)
    this.checkLimit()
  }
  private checkLimit(){
    if(this.patrol.status==='waiting'&&this.records.length>=this.limit)
      this.error='达到本次请求上限，任务未完成'
  }
  feedback():Observation[]{
    return this.records.flatMap(r=>r.result?[{call:r.call,result:r.result}]:[])
  }
  get needsDecision(){
    return this.online&&this.patrol.status==='waiting'&&!this.busy&&!this.ready&&!this.error
  }
  async requestNext(planner:Planner){
    if(!this.needsDecision)return
    this.busy=true
    try{
      const history=this.feedback()
      if(!this.patrol.safe||history.length!==this.records.length||history.length>=this.limit)
        throw new Error('Invalid feedback')
      const last=this.records.at(-1)!
      const camera=last.result?.camera
      if(camera&&this.capture){
        try{last.frame=this.capture(camera)}
        catch{throw '机载画面生成失败，已停止本轮请求'}
      }
      const reply=await planner(this.instruction,this.scene.snapshot(this.state,this.flight.rig),history,{
        limit:this.limit,images:!!this.capture,frame:last.frame,firstView:this.patrol.visited.length?undefined:this.observationGoal,
        countFlight:this.goal?.traceCount?this.goal.kind:undefined
      })
      this.ready=await this.prepare(reply)
    }catch(error){this.error=planError(error)}
    finally{this.busy=false}
  }
  override step(){
    // Never commit a network result while the simulation is paused.
    if(this.ready){
      const entry=this.ready
      this.ready=undefined
      this.accept(entry)
    }
    super.step()
    const last=this.records.at(-1)
    if(!last||last.result)return
    if(this.guard&&this.flight.task.pattern&&this.flight.task.focus&&!this.flight.gimbal.locked){
      this.guard=undefined
      this.error='绕飞期间镜头失去目标，已停止调度'
      if(this.patrol.status!=='blocked')this.patrol.stopUnverified()
    }
    if(this.guard&&!this.guard.matches(this.flight.p,!this.running)){
      this.guard=undefined
      this.error='实时飞行与预演轨迹不一致，已停止调度'
      this.patrol.stopUnverified()
    }
    if(!this.running){
      this.guard=undefined
      const events=this.patrol.events.filter(e=>e.action==='visit').slice(last.start)
      if((this.motionGoal||this.goal||this.observationGoal)&&!this.error&&this.patrol.safe&&this.patrol.status!=='blocked'&&
        (events.length!==last.tasks.length||last.tasks.some((m,i)=>{
          const e=events[i]
          return !e.safe||e.target!==m.name||e.speed>1e-6||e.held+1e-6<m.hold||distance(e.position,m.target)>.015||
            (m.objectId!==undefined&&e.sight?.id!==m.objectId)
        }))){
        this.error='实际到达、停稳或镜头对准记录与预演不一致，已停止调度'
        this.patrol.stopUnverified()
      }
      const expected=this.patrol.missions.findLast(m=>m.handling)?.handling?.after
      if(!this.error&&this.patrol.safe&&this.patrol.status!=='blocked'&&expected&&(!sameRig(this.flight.rig,expected)||last.tasks.some((m,i)=>{
        const actual=events[i]?.rig
        return m.handling&&(!actual||!sameRig(actual,m.handling.after))
      }))){
        this.error='实际装卸记录与预演库存不一致，已停止调度'
        this.patrol.stopUnverified()
      }
      const inspected=[...new Set(events.flatMap(e=>e.sight?[e.sight.id]:[]))]
      const ok=!this.error&&events.length===last.tasks.length&&this.patrol.safe&&this.patrol.status!=='blocked'
      const held=events.reduce((sum,e)=>sum+e.held,0)
      last.result=this.result(ok?'completed':'rejected',{visited:events.length,held_s:round(held),
        ...(ok&&inspected.length?{inspected_ids:inspected}:{}),
        recent:events.slice(-8).map(e=>({position:vector(e.position),held_s:e.held,elapsed_s:round(e.t)})),
        ...(!ok?{detail:this.error||'控制器未能完成本段飞行'}:{})})
      if(ok&&last.more&&this.online&&!last.tasks.at(-1)?.handling){
        const id=last.tasks.at(-1)?.objectId
        const condition=this.motionGoal?.condition
        const view=observe(this.scene,this.state,{object_id:id},this.flight.rig)
        last.result.camera=view
        if(condition&&!last.start&&view.truncated&&!view.visible.some(o=>o.kind===condition.kind)){
          this.error='首个视野的目标列表不完整，无法确认分支条件，已停在观察位'
          this.patrol.stopUnverified()
        }
      }
      // The user's requested mid-route inventory is sampled only after the
      // controller has stopped and committed the last unload in this batch.
      if(ok&&last.more&&this.delivery&&last.tasks.at(-1)?.operation==='unloadCargo'&&
        (last.call.name==='run_plan'||last.call.name==='unload_cargo')){
        const drops=this.patrol.missions.filter(m=>m.operation==='unloadCargo').length
        if(this.delivery.checks.some(c=>c.query&&c.after===drops))
          last.result.cargo=cargoList(this.flight.rig,this.flight.p)
      }
      this.checkLimit()
    }
  }
  override report(world:Pick<Park,'seed'|'density'>){
    return {...super.report(world),trajectories:this.patrol.motions,agent:{model:this.online?'deepseek-flash':'offline',
      corrections:this.corrections,requestLimit:this.limit,calls:this.records.map(r=>({call:r.call,tools:r.tools,actions:r.tasks.map(t=>t.name),preview:r.preview,
        imageAttached:!!r.frame})),
      feedback:this.feedback(),stopped:!!this.error||['unsafe','blocked'].includes(this.patrol.status)}}
  }
}
