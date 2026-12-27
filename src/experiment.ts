import { Flight, DT, HULL, BUFFER, magnitude, type Airspace } from './flight.ts'
import { Patrol } from './patrol.ts'
import { travelModel, type Policy } from './policy.ts'
import { SkillCue } from './skillCue.ts'
import type { Park } from './world.ts'
import { taskMass } from './logistics.ts'

// One autonomous run owns both execution and recording. Rendering and camera
// controls can observe the run but supply no pilot commands.
export class Experiment {
  readonly flight:Flight
  readonly patrol:Patrol
  readonly cue=new SkillCue()
  readonly samples:number[][]=[]
  private steps=0
  private retried=false

  static standby(air:Airspace){return new Experiment(air,'learned',null)}
  constructor(air:Airspace,policy:Policy='learned',target?:number|null){
    this.flight=new Flight(air)
    this.patrol=new Patrol(this.flight,policy,typeof target==='number'?[target]:target)
    if(target===null){
      this.flight.selectMission(-1,{name:'Q4',title:'起点待命',target:[...this.flight.p],radius:.35,hold:1})
      return
    }
    this.cue.update(this.flight)
    this.sample()
  }
  get single(){return this.patrol.requested.length===1}
  get running(){
    return this.patrol.active||(this.patrol.status==='blocked'&&magnitude(this.flight.v)>0)
  }
  step(){
    if(!this.running)return
    const run=this.patrol
    const event=run.step()
    this.cue.update(this.flight)
    if(++this.steps%12===0||event||!this.running)this.sample()
    if(event==='visit')this.retried=false
    // Replan a blocked leg once from the real stopping position. Never
    // advance past an unvisited target or retry an unsafe episode.
    // A tracked arc has to be continuous. Restarting halfway could never
    // recover footage already missed while the lens was off target.
    if(event==='blocked'&&!(this.flight.task.pattern&&this.flight.task.focus)&&
      run.current!==null&&!this.retried&&run.events.at(-1)?.action==='blocked'){
      this.retried=true
      run.resume()
    }
  }
  protected sample(){
    const f=this.flight
    this.samples.push([f.time,...f.p,...f.v,f.yaw,+f.auto,f.remaining,f.held,f.air.margin(f.p),
      +f.braking,+f.complete,f.mission,this.single&&!this.patrol.guided?0:1,+this.patrol.safe,
      taskMass(f.rig,f.task.handling,f.progress),f.control.state.mass,...f.control.gust,...f.control.state.wind,
      f.transporting?f.control.error:0].map(x=>Math.round(x*1e5)/1e5))
  }
  report(world:Pick<Park,'seed'|'density'>){
    return {
      version:2,seed:world.seed,density:world.density,task:this.flight.task,dt:DT,interval:12*DT,
      missions:this.patrol.missions,patrols:this.single&&!this.patrol.guided?[]:[this.patrol.report()],model:this.single||this.patrol.guided?undefined:travelModel,
      hull:HULL,buffer:BUFFER,columns:['time_s','east_m','height_m','north_m','ve','vh','vn',
        'yaw_rad','auto','reach_m','held_s','margin_m','braking','complete','mission_index',
        'patrol_id','safe','mass_kg','estimated_mass_kg','gust_east_N','gust_up_N','gust_north_N',
        'estimated_wind_east_N','estimated_wind_up_N','estimated_wind_north_N','tracking_error_m'],samples:this.samples,
      transport:{rig:this.flight.rig,rms_m:this.flight.control.rms,peak_m:this.flight.control.peak,gust_scale:this.flight.gustScale}
    }
  }
}
