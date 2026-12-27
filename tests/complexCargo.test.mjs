import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {AgentRun} from '../src/agent.ts'
import {callTrace} from '../src/callTrace.ts'
import {readDeliveryGoal} from '../src/deliveryGoal.ts'
import {runProgram} from '../src/program.ts'
import {SceneContext} from '../src/sceneContext.ts'
import {generate} from '../src/world.ts'
import {cases,impossible} from './fixtures/cargo-cases.mjs'
import {drive,inspectRun} from './fixtures/cargo-check.mjs'
import {battery} from '../scripts/check-deliveries.mjs'

const scene=new SceneContext(generate(2018))
const record=name=>JSON.parse(readFileSync(new URL('../docs/complex-cargo/'+name+'.json',import.meta.url),'utf8'))
const specFor=id=>cases.find(c=>c.id===id)

test('complex deliveries match measured stops and reject mutations, including skipped observations',async()=>{
  const {good,faults,blocked}=await battery()
  assert.equal(good.length,cases.length)
  assert.ok(faults.length>=133)
  assert.deepEqual(good.filter(r=>!r.pass),[])
  assert.deepEqual([...faults,...blocked].filter(r=>!r.blocked||!r.reason),[])
  for(const [id,text] of impossible)assert.ok(readDeliveryGoal(text)?.issue,id+' should be flagged before a paid request')
})

test('replay recorded DeepSeek calls without network access, including a rejected early finish',async()=>{
  for(const name of ['live-initial','live-revised','live-predicate']){
    const {attempts,results}=record(name)
    assert.equal(attempts,results.reduce((n,r)=>n+r.calls.length,0))
    for(const sample of results){
      const spec=specFor(sample.id)
      assert.equal(spec.instruction,sample.instruction)
      const [first,...rest]=sample.calls
      const run=await AgentRun.start(scene,spec.instruction,first,runProgram,true,true,{limit:sample.limit})
      await drive(run,async()=>rest.shift())
      const result=inspectRun(run,spec)
      assert.equal(rest.length,0)
      assert.ok(result.pass,JSON.stringify(result))
      assert.deepEqual(result.trace,sample.trace)
      assert.deepEqual(result.places,sample.places)
      assert.deepEqual(run.feedback().map(o=>o.result.status),sample.feedback.map(o=>o.status))
    }
  }
})

test('a fresh inventory after a stop can change the branch in the default four requests',async()=>{
  const spec=specFor('branch-after-drop')
  const saved=record('live-predicate').results[0]
  const [attach,find,unload,last]=saved.calls
  const run=await AgentRun.start(scene,spec.instruction,attach,runProgram,true,false)
  const pending=[find,unload,last]
  await drive(run,async(_,snapshot,history)=>{
    const stock=history.at(-1).result.cargo
    if(history.length===2)assert.equal(stock.find(c=>c.id==='C04').pad,'D')
    if(history.length===3){
      assert.equal(stock.find(c=>c.id==='C04').pad,'S4')
      assert.ok(snapshot.rig.free_pads.includes('D'))
      assert.ok(!stock.some(c=>c.pad==='D'))
      assert.match(callTrace(run).at(-1).details,/find_cargo.+复查库存/)
    }
    return pending.shift()
  })
  assert.equal(run.records.length,4)
  assert.ok(inspectRun(run,spec).pass)
  assert.equal(run.flight.rig.places.C03,'D')
})

test('a stale pre-drop query, a premature second pickup and a short hold all fail before flight',async()=>{
  const sample=record('live-predicate').results[0]
  const [attach,find,unload,last]=sample.calls
  const run=await AgentRun.start(scene,sample.instruction,attach,runProgram,true,false)
  const combined={name:'run_plan',args:{more:false,steps:[...unload.args.steps,...last.args.steps]}}
  const pending=[find,combined]
  await drive(run,async()=>pending.shift())
  assert.match(run.error,/重新读取库存/)
  assert.equal(run.patrol.visited.length,1)
  assert.equal(run.flight.rig.places.C04,'D')
  assert.ok(!run.records.at(-1).result.cargo)
  const pause=record('live-initial').results.find(r=>r.id==='pause')
  const steps=[{op:'attachArm'},...pause.calls.at(-1).args.steps]
  steps.find(s=>s.op==='hover').seconds=1.9
  const short=await AgentRun.start(scene,pause.instruction,{name:'run_plan',args:{steps,more:false}},runProgram,true,false)
  assert.match(short.error,/悬停 2 秒/)
  assert.equal(short.flight.time,0)
})
