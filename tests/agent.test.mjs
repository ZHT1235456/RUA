import test from 'node:test'
import assert from 'node:assert/strict'
import { AgentRun } from '../src/agent.ts'
import { SceneContext, compile } from '../src/sceneContext.ts'
import { runProgram } from '../src/program.ts'
import { generate, START, distance } from '../src/world.ts'
import { callTrace } from '../src/callTrace.ts'

const scene=new SceneContext(generate(2018))
const task='私有任务文本，不得直接写入导出文件'
const launch=call=>AgentRun.start(scene,task,call,runProgram)
const program=(code,more=false)=>({name:'run_program',args:{code,more}})
const fly=(point,more=false)=>({name:'fly_to',args:{point,hold_s:2,more}})
function leg(run){
  run.step()
  while(run.running&&run.flight.time<800)run.step()
  assert.ok(run.flight.time<800)
  assert.deepEqual(run.flight.v,[0,0,0])
}

test('snapshots contain measured state and bounded representatives, while queries can search every tile',()=>{
  const snapshot=scene.snapshot(scene.initial)
  assert.ok(scene.objects.length>1000)
  assert.ok(snapshot.nearby.length<=25)
  assert.equal(snapshot.counts.forklift,2)
  assert.equal(snapshot.nearby.find(x=>x.kind==='forklift').id,scene.find('forklift',START,100,1)[0].id)
  assert.ok(scene.find('truck',[380,4,390],200,5).length>0)
  assert.ok(!JSON.stringify(snapshot).includes('B4'))
  assert.notEqual(new SceneContext(generate(2022,2)).objects.length,scene.objects.length)
  assert.throws(()=>scene.object(0))
  assert.throws(()=>scene.find('unsupported',START,20,1))
})

test('real guest code defines a function, chooses nearby forklifts, and returns to the start',async()=>{
  const run=await launch(program('const scan=tool("scan",o=>inspect(o.id,2)); for(const o of find("forklift").slice(0,2))scan(o);home()'))
  assert.deepEqual(run.records[0].tools,['scan'])
  assert.equal(run.patrol.requested.length,3)
  assert.ok(run.patrol.missions[0].title.includes('叉车'))
  assert.ok(run.patrol.missions[1].title.includes('叉车'))
  assert.notEqual(run.patrol.missions[0].title,run.patrol.missions[1].title)
  leg(run)
  assert.ok(run.patrol.safe&&run.patrol.complete)
  assert.ok(distance(run.flight.p,START)<.35)
  assert.equal(run.feedback()[0].result.held_s,5)
  const report=run.report(scene.park)
  assert.equal(report.missions.length,3)
  assert.equal(JSON.stringify(report).includes(task),false)
  assert.ok(report.samples.every(row=>row[16]===1))
  assert.equal(run.needsDecision,false)
})

test('program arithmetic, conditions, repeated coordinates and more than four goals use actual local planning',async()=>{
  const run=await launch(program('const path=[]; for(let i=0;i<6;i++) if(state.position[1]>1)path.push([Math.sin(i)*2,8,i*3]);route(path,.5);hover(1);home()'))
  assert.equal(run.patrol.missions.length,8)
  assert.deepEqual(run.patrol.missions[6].target,run.patrol.missions[5].target)
  leg(run)
  assert.equal(run.patrol.visited.length,8)
  assert.ok(run.patrol.safe&&run.patrol.complete)
})

test('queries update the next model turn; no phantom visit or duplicate generation while paused',async()=>{
  const run=await launch({name:'search_objects',args:{kind:'forklift'}})
  assert.ok(run.needsDecision)
  assert.equal(run.flight.time,0)
  let respond,requests=0
  const request=run.requestNext(async(instruction,snapshot,history)=>{
    requests++
    assert.equal(instruction,task)
    assert.equal(history[0].result.objects.length,2)
    assert.equal(snapshot.seed,2018)
    assert.equal(history[0].result.visited,0)
    return new Promise(resolve=>{respond=resolve})
  })
  await run.requestNext(async()=>{requests++})
  assert.equal(requests,1)
  respond({name:'inspect_object',args:{id:scene.find('forklift',START,100,1)[0].id,side:'auto',hold_s:2,more:true}})
  await request
  assert.equal(run.patrol.status,'waiting')
  assert.equal(run.records.length,1)
  leg(run)
  assert.equal(run.patrol.visited.length,1)
  assert.ok(run.needsDecision)
  const sample=run.state
  await run.requestNext(async(_,snapshot,history)=>{
    assert.deepEqual(snapshot.state,sample)
    assert.equal(history[1].result.held_s,2)
    assert.deepEqual(history[1].result.recent,[{held_s:2,position:sample.position,elapsed_s:sample.elapsed_s}])
    return {name:'return_home',args:{hold_s:1,more:false}}
  })
  leg(run)
  assert.equal(run.records.length,3)
  assert.equal(run.needsDecision,false)
  assert.ok(run.patrol.complete)
})

test('check_route can report obstructions and a later request can select any other safe point',async()=>{
  const run=await launch({name:'check_route',args:{point:[31,12.4,21]}})
  assert.equal(run.feedback()[0].result.reachable,false)
  await run.requestNext(async()=>fly([12.75,26,-24.25]))
  leg(run)
  assert.ok(run.patrol.complete)
  assert.equal(run.patrol.missions.length,1)
  assert.deepEqual(run.patrol.missions[0].target,[12.75,26,-24.25])
})

test('a rejected action rejects the whole batch before any movement',async()=>{
  for(const call of [fly([0,200,0]),fly([31,12.4,21]),fly([NaN,4,0]),
    program('flyTo([0,8,0]);flyTo([0,-4,0])'),program('inspect(9999999)'),
    program('for(let i=0;i<129;i++)hover(1)'),program('hover(-1)'),
    {name:'stop_task',args:{}}]){
    const run=await AgentRun.start(scene,task,call,runProgram,true,false)
    leg(run)
    assert.ok(run.error&&!run.running&&!run.needsDecision&&!run.patrol.complete)
    assert.deepEqual(run.flight.p,START)
    assert.equal(run.flight.time,0)
    assert.equal(run.patrol.missions.length,0)
    assert.ok(callTrace(run)[0].failed)
  }
  assert.throws(()=>compile(scene,START,[{op:'unknown',seconds:1}]))
})

test('the guest has no host IPC, OS, browser or fetch bindings, and a loop cannot hang the mission',async()=>{
  const evaluate=code=>runProgram({state:scene.initial,objects:[],code})
  const output=await evaluate('if([typeof process,typeof require,typeof fetch,typeof document,typeof window,typeof __TAURI_INTERNALS__].every(x=>x==="undefined"))hover(1)')
  assert.equal(output.actions.length,1)
  await assert.rejects(evaluate('while(true){}'))
  await assert.rejects(evaluate('function f(){f()} f()'))
  await assert.rejects(evaluate('const a=new ArrayBuffer(100000000);home()'))
  await assert.rejects(evaluate('import fs from "fs"'))
  assert.equal((await evaluate('home()')).actions.length,1)
})

test('no automatic retries on provider failure or continuation after the fourth request',async()=>{
  const run=await launch(fly([0,6,3],true))
  leg(run)
  let requests=0
  for(let i=0;i<6;i++)await run.requestNext(async()=>{requests++;throw '网络异常'})
  assert.equal(requests,1)
  assert.ok(run.error&&!run.patrol.complete&&!run.needsDecision)
  const call={name:'search_objects',args:{kind:'truck'}}
  const limited=await launch(call)
  for(let i=0;i<6;i++){await limited.requestNext(async()=>call);limited.step()}
  assert.equal(limited.records.length,4)
  assert.ok(limited.error&&!limited.needsDecision&&!limited.patrol.complete)
})
