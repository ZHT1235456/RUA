import test from 'node:test'
import assert from 'node:assert/strict'
import { AgentRun } from '../src/agent.ts'
import { SceneContext, compile } from '../src/sceneContext.ts'
import { runProgram } from '../src/program.ts'
import { readGoal } from '../src/inspectionGoal.ts'
import { callTrace } from '../src/callTrace.ts'
import { Experiment } from '../src/experiment.ts'
import { generate, START } from '../src/world.ts'
import { Airspace } from '../src/flight.ts'
import { rehearse, capture } from '../src/preflight.ts'

const scene=new SceneContext(generate(2018))
const instruction='找到距离起点最近的两辆叉车，分别巡检三秒，然后返回起点。'
const program=(code,more=false)=>({name:'run_program',args:{code,more}})
const plan=(steps,more=false)=>({name:'run_plan',args:{steps,more}})
const group={op:'inspectNearest',kind:'forklift',count:2,seconds:3,side:'auto'}
const home={op:'home',seconds:1}
const valid=plan([group,home])
const boot=(call,prompt=instruction,auto=true)=>AgentRun.start(scene,prompt,call,runProgram,true,auto)
function fly(run){
  run.step()
  while(run.running&&run.flight.time<240)run.step()
  assert.ok(run.flight.time<240)
}

test('the verified structured plan and two-line program have identical visits and physics samples',async()=>{
  const run=await boot(valid)
  const js=await boot(program('inspectNearest("forklift",2,3);home()'))
  for(const trial of [run,js]){
    const evidence=trial.records[0].preview
    assert.ok(evidence.ticks>120&&evidence.min_margin_m>=0)
    assert.equal(evidence.actions,3)
    assert.match(evidence.goal,/叉车/)
    assert.equal(trial.flight.time,0)
    assert.deepEqual(trial.patrol.visited,[])
    assert.equal(trial.samples.length,1)
    assert.equal(trial.feedback().length,0)
    assert.throws(()=>trial.patrol.missions[0].target[0]=888)
    fly(trial)
    assert.equal(trial.error,'')
    assert.ok(trial.patrol.safe&&trial.patrol.complete)
    assert.equal(Number(trial.flight.time.toFixed(3)),evidence.duration_s)
    assert.equal(trial.feedback()[0].result.visited,3)
    assert.ok(callTrace(trial)[0].evidence.includes('已核对'))
  }
  assert.deepEqual(run.samples,js.samples)
})

test('the local inspector understands the stock task and leaves unsupported intent explicitly unchecked',async()=>{
  const local=readGoal('请编写程序，找到园区里离起点最近的两辆叉车，依次在旁边停留 2 秒，然后返回起点。',scene)
  assert.equal(local.count,2)
  assert.equal(local.seconds,2)
  assert.deepEqual(local.ids,scene.find('forklift',START,1600,2).map(o=>o.id))
  assert.equal(readGoal('不要去最近的两辆叉车，每辆停留3秒。',scene),undefined)
  assert.equal(readGoal('若遇到障碍，巡检最近的两辆叉车，每辆停留3秒。',scene),undefined)
  const run=await boot(program('home()'),'自定义任务')
  assert.equal(run.records[0].preview.goal,undefined)
  assert.doesNotMatch(callTrace(run)[0].evidence,/已核对最近/)
})

test('rejects missing, duplicated, wrong, short or non-returning plans with zero movement',async()=>{
  const near=scene.find('forklift',START,1600,2)
  const inspect={op:'inspect',id:near[0].id,seconds:3,side:'auto'}
  for(const steps of [[home],[inspect,inspect,home],[{...group,seconds:2},home],[group],
    [{...group,count:3},home],[{...inspect,id:scene.find('truck',START,1600,1)[0].id},home]]){
    const run=await boot(plan(steps))
    assert.ok(run.repairing)
    assert.equal(run.feedback()[0].result.issue.stage,'goal')
    assert.equal(run.flight.time,0)
    assert.deepEqual(run.flight.p,START)
    assert.deepEqual(run.patrol.missions,[])
    assert.equal(run.records[0].preview,undefined)
    assert.deepEqual(run.samples,[])
  }
})

test('syntax error and missing goal feed back to a mock model, then a valid plan is committed once',async()=>{
  const run=await boot(program('home();\nconst x=;'))
  assert.ok(run.needsDecision)
  let requests=1
  await run.requestNext(async(_,snapshot,history)=>{
    requests++
    assert.equal(history[0].result.issue.stage,'syntax')
    assert.equal(history[0].result.issue.line,2)
    assert.deepEqual(snapshot.state.position,START)
    return program('home()')
  })
  run.step()
  assert.ok(run.needsDecision)
  assert.equal(run.records.length,2)
  await run.requestNext(async(_,state,history)=>{
    requests++
    assert.equal(state.state.elapsed_s,0)
    assert.equal(history[1].result.issue.stage,'goal')
    assert.equal(history[1].result.visited,0)
    return valid
  })
  assert.deepEqual(run.samples,[])
  assert.equal(run.patrol.requested.length,0)
  fly(run)
  assert.equal(run.error,'')
  assert.equal(requests,3)
  assert.equal(run.report(scene.park).agent.corrections,2)
  assert.deepEqual(run.feedback().map(f=>f.result.status),['rejected','rejected','completed'])
  assert.equal(run.patrol.complete,true)
  assert.deepEqual(run.patrol.visited,[0,1,2])
  assert.ok(callTrace(run)[0].failed&&!callTrace(run)[0].details)
})

test('recovery cannot exceed the two-repair or four-total request limits and respects opt-out',async()=>{
  const bad=program('misspelled()')
  for(const run of [await boot(bad),await boot({name:'search_objects',args:{kind:'forklift'}})]){
    for(let n=0;n<8;n++){
      await run.requestNext(async()=>bad)
      run.step()
    }
    assert.equal(run.records.filter(r=>r.result?.status==='rejected').length,3)
    assert.ok(run.error&&!run.running&&!run.needsDecision)
    assert.ok(run.records.length<=4&&run.flight.time===0)
  }
  for(const run of [await boot(bad,instruction,false),await boot({name:'stop_task',args:{}}),
    await AgentRun.start(scene,'',bad,runProgram,false)]){
    assert.ok(!run.needsDecision&&run.error)
    await run.requestNext(async()=>assert.fail('unexpected model call'))
  }
})

test('preflight for the next batch uses the exact previous stop and verifies cumulative requirements',async()=>{
  const run=await boot(plan([group],true))
  assert.equal(run.records[0].preview.goal,undefined)
  fly(run)
  assert.ok(run.needsDecision)
  // Quintic tracking now reaches the exact endpoint. Inject a small measured
  // offset between batches so this test still checks a non-nominal handoff.
  assert.deepEqual(run.flight.p,run.patrol.missions[1].target)
  run.flight.p[0]+=.0123456
  const prior=capture(run.flight)
  assert.notDeepEqual(prior.p,run.patrol.missions[1].target)
  await run.requestNext(async()=>plan([home]))
  assert.deepEqual(capture(run.flight),prior)
  fly(run)
  assert.equal(run.error,'')
  assert.ok(run.patrol.complete&&run.patrol.safe)
  assert.deepEqual(run.patrol.motions[2].knots[0],prior.p)
  assert.match(run.records[1].preview.goal,/返航/)
})

test('stale snapshots and a changed live trajectory fail closed',async()=>{
  const run=await boot(plan([group],true))
  fly(run)
  await run.requestNext(async()=>plan([home]))
  run.flight.p[2]+=.1
  run.step()
  assert.match(run.error,/状态已变化/)
  assert.equal(run.patrol.missions.length,2)
  const live=await boot(valid)
  live.step()
  live.flight.p[0]+=.05
  fly(live)
  assert.match(live.error,/不一致/)
  assert.ok(!live.patrol.complete&&!live.needsDecision)
})

test('geometric acceptance alone cannot bypass an actual controller failure',()=>{
  const air=new Airspace([])
  const start=Experiment.standby(air)
  const tasks=compile(scene,START,[home])
  air.plan=()=>[[0,-1,0],START]
  assert.throws(()=>rehearse({pose:capture(start.flight),tasks,solids:[]},air),e=>e.diagnostic?.stage==='simulation')
  assert.equal(start.flight.time,0)
})

test('common formatting and object arguments are resolved without an extra model turn',async()=>{
  const code=['```javascript','inspect(find("forklift")[0],2);','home();','```'].join('\n')
  const run=await boot(program(code),'')
  assert.ok(run.records[0].preview)
  assert.equal(run.patrol.requested.length,2)
  assert.ok(!run.needsDecision)
})
