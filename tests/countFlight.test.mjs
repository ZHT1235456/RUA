import test from 'node:test'
import assert from 'node:assert/strict'
import { AgentRun } from '../src/agent.ts'
import { generate, START, distance } from '../src/world.ts'
import { SceneContext, compile } from '../src/sceneContext.ts'
import { readGoal } from '../src/inspectionGoal.ts'
import { compileCount } from '../src/countFlight.ts'
import { callTrace } from '../src/callTrace.ts'
import { Flight } from '../src/flight.ts'
import { lookAt, clearSight } from '../src/gimbal.ts'
import { planMotion } from '../src/trajectory.ts'
import { runProgram } from '../src/program.ts'

const instruction='巡检所有叉车。之后按照叉车的数量来规划飞行轨迹。比如有“3”辆叉车，就按照“3”来飞行'
const two=new SceneContext(generate(2018))
function third(){
  const park=generate(2018)
  park.tiles[0].parts.push({kind:'forklift',x:-3,y:0,z:-8,w:1.55,h:2.42,d:3.5,color:1,id:0})
  park.solids.push({lo:[-3.775,0,-9.75],hi:[-2.225,2.42,-6.25]})
  return new SceneContext(park)
}
const all=(count=2,more=true)=>({name:'run_plan',args:{steps:[{op:'inspectNearest',kind:'forklift',count,side:'auto',seconds:2}],more}})
const draw={name:'fly_count',args:{kind:'forklift'}}
const start=(scene,call,task=instruction,repair=false)=>AgentRun.start(scene,task,call,runProgram,true,repair)
function settle(run){
  run.step()
  while(run.running&&run.flight.time<200)run.step()
  assert.ok(!run.running&&run.patrol.safe)
}

test('a numerical example is not an order to fly a constant or a licence to drop the second step',async()=>{
  assert.equal(readGoal(instruction,two).count,2)
  assert.equal(readGoal(instruction,third()).count,3)
  assert.equal(readGoal('巡检所有叉车，之后根据叉车的数量飞出对应的数字。',two).traceCount,true)
  assert.equal(readGoal('巡检所有的叉车，每辆停留三秒，最后返航。',two).home,true)
  assert.equal(readGoal('巡检所有叉车，不要按数量飞出数字。',two),undefined)
  assert.equal(readGoal('巡检所有叉车和货车，按总数飞出数字。',two),undefined)
  for(const call of [all(2,false),draw,{name:'run_program',args:{code:'inspectNearest("forklift",2);flyPath([[0,24,5],[1,24,4]])',more:false}}]){
    const run=await start(two,call)
    assert.ok(run.error)
    assert.equal(run.flight.time,0)
    assert.equal(run.patrol.complete,false)
  }
  const run=await start(two,all())
  settle(run)
  await run.requestNext(async()=>({name:'finish_observation',args:{summary:'完成'}}))
  run.step()
  assert.ok(run.error.includes('fly_count')&&!run.patrol.complete)
})

for(const n of [2,3])test('the measured distinct inspection count writes '+n+' through every knot of the actual stroke',async()=>{
  const scene=n===2?two:third()
  const run=await start(scene,all(n))
  settle(run)
  assert.equal(run.patrol.status,'waiting')
  assert.equal(run.flight.strokes.length,0)
  const visits=run.patrol.events.filter(e=>e.action==='visit')
  assert.equal(visits.length,n)
  for(const event of visits){
    const {id,yaw_deg,pitch_deg}=event.sight
    const obj=scene.object(id)
    assert.equal(obj.kind,'forklift')
    assert.equal(event.held,2)
    assert.ok(clearSight(scene.air,event.position,obj))
    const {yaw,pitch}=lookAt(event.position,obj.center,0)
    assert.ok(Math.abs(Math.sin(yaw-yaw_deg*Math.PI/180))<1e-6)
    assert.ok(Math.abs(pitch-pitch_deg*Math.PI/180)<1e-6)
  }
  await run.requestNext(async(_,__,history,context)=>{
    assert.equal(context.countFlight,'forklift')
    assert.deepEqual(history[0].result.inspected_ids,visits.map(e=>e.sight.id))
    return draw
  })
  settle(run)
  assert.equal(run.error,'')
  assert.ok(run.patrol.complete)
  const {missions,motions}=run.patrol
  const digit=missions.at(-1),from=missions.at(-2)
  assert.equal(digit.trace.value,n)
  assert.equal(from.trace.drawing,false)
  const [stroke]=run.flight.strokes
  assert.equal(run.flight.strokes.length,1)
  assert.ok(stroke.length>400&&stroke.every(p=>Math.abs(p[1]-digit.trace.center[1])<1e-7))
  assert.ok(distance(from.target,stroke[0])<1e-7)
  assert.ok(distance(digit.target,stroke.at(-1))<1e-7)
  let j=0
  for(const knot of motions.at(-1).knots){
    while(j<stroke.length&&distance(stroke[j],knot)>.07)j++
    assert.ok(j<stroke.length,'missed '+knot)
  }
  // Independently distinguish the two glyphs by the end of their bottom stroke.
  assert.ok(n===2?stroke.at(-1)[0]>stroke[0][0]+9:Math.abs(stroke.at(-1)[0]-stroke[0][0])<1)
  assert.match(callTrace(run)[0].details,/镜头已对准/)
  assert.ok(callTrace(run)[1].result.includes('已飞写数字 '+n))
})

test('an early final call can be corrected without counting the rejected plan or replaying a visit',async()=>{
  const run=await start(two,all(2,false),instruction,true)
  assert.ok(run.repairing)
  assert.equal(run.patrol.visited.length,0)
  await run.requestNext(async(_,__,history,context)=>{
    assert.equal(context.countFlight,'forklift')
    assert.equal(history[0].result.issue.stage,'goal')
    assert.equal(history[0].result.inspected_ids,undefined)
    return all()
  })
  settle(run)
  assert.equal(run.patrol.status,'waiting')
  await run.requestNext(async()=>({name:'finish_observation',args:{summary:'巡检完成'}}))
  run.step()
  assert.ok(run.repairing&&!run.patrol.complete)
  await run.requestNext(async(_,__,history,context)=>{
    assert.equal(history.length,3)
    assert.equal(history[1].result.inspected_ids.length,2)
    assert.equal(context.countFlight,'forklift')
    return draw
  })
  settle(run)
  assert.ok(run.patrol.complete&&!run.error)
  assert.equal(run.patrol.events.filter(e=>!!e.sight).length,2)
  assert.equal(run.records.length,4)
  assert.equal(run.flight.task.trace.value,2)
})

test('repeated inspections do not replace a missing vehicle, including on a later model turn',async()=>{
  const run=await start(two,{name:'run_program',args:{code:'const o=find("forklift")[0];inspect(o);inspect(o)',more:true}})
  settle(run)
  assert.equal(run.feedback()[0].result.inspected_ids.length,1)
  await run.requestNext(async()=>draw)
  run.step()
  assert.match(run.error,/1 \/ 2/)
  assert.ok(!run.patrol.complete&&!run.flight.strokes.length)
})

test('auto rejects a blocked optical axis and a lost lock restarts the full dwell',()=>{
  const park=generate(2018)
  // A thin screen between a free west observation point and the body.
  park.solids.push({lo:[7.9,0,11],hi:[8,5,14]})
  const scene=new SceneContext(park),obj=scene.find('forklift',START,100,1)[0]
  const west=[6.575,3,12.5]
  assert.ok(scene.air.clear(west,west))
  assert.ok(!clearSight(scene.air,west,obj))
  assert.throws(()=>scene.viewpoint(obj.id,'west',START))
  assert.ok(clearSight(scene.air,scene.viewpoint(obj.id,'auto',west),obj))
  const f=new Flight(two.air)
  const [task]=compile(two,START,[{op:'inspect',id:obj.id,side:'west',seconds:1}])
  f.p=[...task.target]
  f.selectMission(0,task)
  assert.ok(f.followMotion(planMotion(f.air,f.p,task)))
  for(let i=0;i<140;i++)f.step()
  assert.ok(f.gimbal.locked&&f.held>.2&&!f.complete)
  f.gimbal.yaw+=Math.PI
  f.step()
  assert.ok(!f.gimbal.locked&&f.held===0)
  for(let i=0;i<165;i++)f.step()
  assert.ok(!f.complete)
  for(let i=0;i<200;i++)f.step()
  assert.ok(f.complete&&f.gimbal.locked&&f.held===1)
})

test('ten confirmed targets write independent strokes for 1 and 0, with no drawn transfer',()=>{
  const objects=two.objects.filter(o=>o.kind==='truck').slice(0,10)
  const local={objects,park:two.park,air:two.air}
  const tasks=compileCount(local,START,{kind:'truck',inspectedIds:objects.map(o=>o.id)},10)
  assert.deepEqual(tasks.map(t=>t.trace.drawing),[false,true,false,true])
  assert.ok(tasks.every(t=>t.trace.value===10))
  assert.ok(tasks[1].target[0]<tasks[2].target[0])
  assert.deepEqual(tasks[2].target,tasks[3].target)
})
