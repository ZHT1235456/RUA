import {AgentRun} from '../src/agent.ts'
import {SceneContext} from '../src/sceneContext.ts'
import {generate,plus} from '../src/world.ts'
import {DT} from '../src/flight.ts'
import {BASE_KG} from '../src/logistics.ts'
import {Adaptive} from '../src/adaptive.ts'
import {runProgram} from '../src/program.ts'
import {pathToFileURL} from 'node:url'
import assert from 'node:assert/strict'

const round=x=>Number(x.toFixed(6))

// Replay the same measured reference, mass-transfer schedule and winds with
// identification enabled/disabled. A blind baseline cannot be assumed to
// reach the pickup tolerance, so this compares tracking, not success rates.
export async function compare(){
  const scene=new SceneContext(generate(2018))
  const code='attachArm(); loadCargo(findCargo().filter(o=>o.kind==="shelf").sort((a,b)=>b.mass_kg-a.mass_kg)[0]); unloadCargo("A"); detachArm(); home()'
  const run=await AgentRun.start(scene,'',{name:'run_program',args:{code,more:false}},runProgram,false)
  const samples=[]
  const control=run.flight.control,step=control.step.bind(control)
  control.step=(p,v,ref,next,mass,wind,dt)=>{
    samples.push({ref,next,mass,wind})
    return step(p,v,ref,next,mass,wind,dt)
  }
  while(run.running&&run.flight.time<150)run.step()
  assert.ok(run.patrol.complete&&run.patrol.safe,run.error)
  assert.equal(run.flight.rig.places.C03,'A')
  assert.ok(samples.length>3000)
  function replay(adapt,load,gust){
    const controller=new Adaptive()
    controller.enabled=adapt
    let p=samples[0].ref,v=[0,0,0]
    for(const {ref,next,mass,wind} of samples){
      const before=v
      v=controller.step(p,v,ref,next,load?mass:BASE_KG,gust?wind:[0,0,0],DT)
      controller.measure(before,v,DT)
      p=plus(p,v,DT)
      controller.record(p,next)
    }
    return {rms_m:round(controller.rms),peak_m:round(controller.peak)}
  }
  const comparison=[]
  for(const [load,gust] of [[true,false],[false,true],[true,true]]){
    const fixed=replay(false,load,gust),adaptive=replay(true,load,gust)
    assert.ok(adaptive.rms_m<fixed.rms_m&&adaptive.peak_m<fixed.peak_m)
    comparison.push({load,gust,fixed,adaptive})
  }
  return {seed:2018,hz:1/DT,transport_ticks:samples.length,
    masses_kg:[...new Set(samples.map(f=>round(f.mass)))],
    max_wind_N:round(Math.max(...samples.map(f=>Math.hypot(...f.wind)))),
    comparison,flight:{safe:run.patrol.safe,complete:run.patrol.complete,seconds:round(run.flight.time),
      rms_m:round(control.rms),peak_m:round(control.peak),minimum_margin_m:run.records[0].preview.min_margin_m}}
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url)console.log(JSON.stringify(await compare(),null,2))
