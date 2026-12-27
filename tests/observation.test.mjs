import test from 'node:test'
import assert from 'node:assert/strict'
import { AgentRun } from '../src/agent.ts'
import { callTrace } from '../src/callTrace.ts'
import { observe } from '../src/observation.ts'
import { SceneContext } from '../src/sceneContext.ts'
import { generate, START } from '../src/world.ts'
import { runProgram } from '../src/program.ts'

const yard=new SceneContext(generate(2018))
const forklift=yard.find('forklift',START,40,1)[0]
const start=(scene,call,settings={},task='根据现场观测决定后续动作')=>
  AgentRun.start(scene,task,call,runProgram,true,false,settings)
const look=(args={})=>({name:'observe',args})
const finish={name:'finish_observation',args:{summary:'已读出视野结果'},finding:'画面已确认'}
const move=(point,more=true)=>({name:'fly_to',args:{point,hold_s:1,more}})
const settle=run=>{
  run.step()
  while(run.running&&run.flight.time<100)run.step()
  assert.ok(!run.running&&run.patrol.safe)
}

function room(wall=false){
  const parts=[],solids=[]
  function put(kind,x,z,w,h,d){
    parts.push({x,z,y:0,kind,w,h,d,id:0,color:0xf1bd21})
    solids.push({lo:[x-w/2,0,z-d/2],hi:[x+w/2,h,z+d/2]})
  }
  put('forklift',0,12,2,4,2)
  put('truck',0,-10,2,4,6)
  put('tree',12,0,2,5,2)
  put('container',0,99,2,4,6)
  if(wall)put('wall',0,6,6,8,.2)
  return new SceneContext({seed:1,density:1,tiles:[{x:0,z:0,parts}],solids})
}

test('camera respects range, bearing, elevation, occlusion and the distinction between map and sight',()=>{
  const clear=room(),blocked=room(true)
  const seen=(ctx,args={})=>observe(ctx,ctx.initial,args).visible.map(o=>o.kind)
  assert.deepEqual(seen(clear),['forklift'])
  assert.deepEqual(seen(clear,{yaw_deg:180}),['truck'])
  assert.deepEqual(seen(clear,{yaw_deg:90}),['tree'])
  assert.deepEqual(seen(clear,{pitch_deg:90}),[])
  assert.deepEqual(seen(blocked,{object_id:1}),['wall'])
  assert.ok(blocked.snapshot(blocked.initial).nearby.some(o=>o.kind==='forklift'))
  assert.equal(observe(clear,clear.initial,{object_id:1}).visible[0].screen[0],.5)
  assert.throws(()=>observe(clear,clear.initial,{object_id:1,pitch_deg:15}))
  assert.throws(()=>observe(clear,clear.initial,{yaw_deg:361}))
  assert.throws(()=>observe(clear,clear.initial,{object_id:88888}))
})
test('the same instruction with or without a line of sight dispatches different next actions',async()=>{
  for(const blocked of [false,true]){
    const run=await start(room(blocked),look())
    assert.equal(run.flight.time,0)
    assert.equal(run.patrol.visited.length,0)
    await run.requestNext(async(_,scene,history,opts)=>{
      assert.equal(opts.frame,undefined)
      assert.equal(opts.images,false)
      const c=history[0].result.camera
      assert.deepEqual(c.position,scene.state.position)
      return c.visible.some(o=>o.kind==='forklift')?move([0,4,3],false):finish
    })
    assert.equal(run.records.length,1)
    settle(run)
    assert.ok(run.patrol.complete)
    assert.equal(run.records[1].call.name,blocked?'finish_observation':'fly_to')
    assert.equal(run.patrol.visited.length,blocked?0:1)
    assert.equal(run.conclusion,blocked?finish.args.summary:'')
    assert.match(callTrace(run)[0].observation.body,/下一步/)
  }
})
test('actual final stop drives the sensor, only the current decision includes the opt-in JPEG',async()=>{
  let shots=0
  const frame='data:image/jpeg;base64,MOCK'
  const run=await start(yard,{name:'run_plan',args:{steps:[
    {op:'hover',seconds:.25},{op:'inspect',id:forklift.id,seconds:1,side:'west'}
  ],more:true}},{capture:c=>{shots++;assert.deepEqual(c.position,run.state.position);return frame}})
  assert.equal(run.feedback().length,0)
  settle(run)
  const camera=run.feedback()[0].result.camera
  assert.equal(camera.aim_id,forklift.id)
  assert.equal(camera.elapsed_s,run.state.elapsed_s)
  assert.equal(camera.visible[0].id,forklift.id)
  assert.equal(camera.yaw_deg,90)
  assert.equal(shots,0)
  await run.requestNext(async(_,__,history,opts)=>{
    assert.equal(opts.frame,frame)
    assert.ok(!JSON.stringify(history).includes(frame))
    return {name:'check_segment',args:{point:START},finding:'看见叉车'}
  })
  run.step()
  await run.requestNext(async(_,__,history,opts)=>{
    assert.equal(opts.frame,undefined)
    assert.equal(history[0].result.camera.aim_id,forklift.id)
    return {name:'return_home',args:{hold_s:1,more:false}}
  })
  settle(run)
  assert.equal(shots,1)
  assert.ok(run.patrol.complete)
  assert.equal(callTrace(run)[0].observation.frame,frame)
  const report=run.report(yard.park)
  assert.ok(!JSON.stringify(report).includes(frame))
  assert.equal(report.agent.calls[0].imageAttached,true)
  assert.equal(report.agent.feedback[1].call.finding,'看见叉车')
})
test('reports cannot replace a missing observation or an unfulfilled inspection goal',async()=>{
  const invalid=await start(yard,finish)
  assert.ok(invalid.error&&!invalid.patrol.complete)
  const run=await start(yard,look(),{},'巡检最近两辆叉车，各停留2秒，然后返回起点')
  assert.ok(run.goal)
  await run.requestNext(async()=>finish)
  run.step()
  assert.ok(run.error&&!run.patrol.complete)
  assert.equal(run.patrol.visited.length,0)
})
test('the opt-in eight call limit is enforced and sensor failures block transmission',async()=>{
  const run=await start(yard,look(),{limit:8})
  let calls=0
  for(let i=0;i<9;i++){
    await run.requestNext(async(_,__,___,opts)=>{calls++;assert.equal(opts.limit,8);return look()})
    run.step()
  }
  assert.equal(calls,7)
  assert.equal(run.records.length,8)
  assert.ok(run.error&&!run.patrol.complete)
  const fail=await start(yard,look(),{capture(){throw new Error('bad sensor')}})
  let invoked=false
  await fail.requestNext(async()=>{invoked=true;return finish})
  assert.ok(!invoked&&fail.error&&!fail.needsDecision)
})
test('an explicit first viewing side is checked before flight, including the corrected batch',async()=>{
  const task='先从西侧巡检离起点最近的一辆叉车，停稳 1 秒后观察。如果视野中有货车，就返回起点，否则报告观测结果。'
  const inspect=(side,more=true,hold_s=1)=>({name:'inspect_object',args:{id:forklift.id,side,hold_s,more}})
  for(const bad of [inspect('above'),inspect('west',false),inspect('west',true,.5),move([9.6,4,12.5])]){
    const run=await start(yard,bad,{},task)
    assert.ok(run.error)
    assert.equal(run.feedback()[0].result.issue.stage,'goal')
    assert.equal(run.patrol.missions.length,0)
    assert.equal(run.flight.time,0)
  }
  const run=await AgentRun.start(yard,task,move([9.6,4,12.5]),runProgram,true,true)
  await run.requestNext(async(_,__,___,opts)=>{
    assert.equal(opts.firstView.side,'west')
    return inspect('west')
  })
  settle(run)
  await run.requestNext(async(_,__,history,opts)=>{
    assert.equal(opts.firstView,undefined)
    const c=history.at(-1).result.camera
    assert.equal(c.aim_id,forklift.id)
    assert.ok(c.visible.some(o=>o.kind==='truck'))
    return {name:'return_home',args:{hold_s:1,more:false}}
  })
  settle(run)
  assert.ok(run.patrol.complete)
  assert.ok(run.state.position.every((v,i)=>v===START[i]))
})
