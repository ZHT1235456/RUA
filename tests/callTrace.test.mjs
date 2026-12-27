import test from 'node:test'
import assert from 'node:assert/strict'
import { Airspace } from '../src/flight.ts'
import { generate, START } from '../src/world.ts'
import { Experiment } from '../src/experiment.ts'
import { AgentRun } from '../src/agent.ts'
import { SceneContext } from '../src/sceneContext.ts'
import { runProgram } from '../src/program.ts'
import { callTrace, issueLabel } from '../src/callTrace.ts'

const air=new Airspace(generate(2018).solids)
test('standby has no flight, call, route, clock, recording or planned stops even after stepping',()=>{
  const start=Experiment.standby(air)
  assert.equal(start.patrol.status,'idle')
  for(let i=0;i<600;i++){
    start.step()
    start.patrol.step()
  }
  assert.deepEqual(start.flight.p,START)
  assert.ok(!start.running&&!start.flight.auto&&!start.patrol.complete)
  assert.equal(start.flight.time,0)
  assert.equal(start.cue.name,null)
  for(const items of [start.samples,start.patrol.events,start.patrol.requested,
    start.patrol.forecast,start.flight.route,callTrace(start)])assert.deepEqual(items,[])
})

test('program trace shows actual code and per-action results, with no future visits counted',async()=>{
  const ctx=new SceneContext(generate(2018))
  const code='const custom=tool("巡检",()=>flyTo([2,8,0],3));custom();home()'
  const run=await AgentRun.start(ctx,'',{name:'run_program',args:{code,more:false}},runProgram)
  const [entry]=callTrace(run)
  assert.equal(entry.name,'run_program')
  assert.equal(entry.summary,'坐标飞行')
  assert.equal(entry.label,'坐标飞行 等 2 个动作')
  assert.equal(entry.code,code)
  assert.match(entry.parameters,/巡检/)
  assert.ok(!entry.details.includes('✓'))
  while(run.running&&run.flight.time<90)run.step()
  const [done]=callTrace(run)
  assert.match(done.result,/完成 2 个动作 · 已停留 4 秒 · 安全检查通过/)
  assert.equal(done.details.match(/✓/g).length,2)
})
test('a tool keeps its exact identifier for details and a plain-language label for the flight',async()=>{
  const ctx=new SceneContext(generate(2018))
  const run=await AgentRun.start(ctx,'',{name:'find_cargo',args:{}},runProgram)
  const [item]=callTrace(run)
  assert.equal(item.name,'find_cargo')
  assert.equal(item.summary,'寻找货物')
  assert.equal(item.label,'寻找货物')
  assert.equal(item.parameters,'{}')
  assert.equal(item.failed,true)
  assert.equal(item.result,'请先安装机械臂，再寻找货物')
  assert.match(item.diagnostic,/attach_arm/)
  assert.equal(item.diagnostic,run.records[0].result.detail)
  const local=await AgentRun.start(ctx,'',{name:'run_program',args:{code:'findCargo()',more:false}},runProgram,false,false)
  assert.equal(issueLabel(local.records[0].result.issue,'offline'),item.result)
  assert.match(local.error,/attachArm\(\)/)
})
test('static benchmark flights never masquerade as model tool calls',()=>{
  assert.deepEqual(callTrace(new Experiment(air)),[])
})
