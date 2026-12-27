import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {AgentRun,continuing} from '../src/agent.ts'
import {deliveryLabel,readDeliveryGoal,verifyDelivery} from '../src/deliveryGoal.ts'
import {emptyRig,service} from '../src/logistics.ts'
import {runProgram} from '../src/program.ts'
import {SceneContext} from '../src/sceneContext.ts'
import {distance,generate,START} from '../src/world.ts'

const previous=JSON.parse(readFileSync(new URL('../docs/multi-cargo/cloud-report.json',import.meta.url),'utf8'))
const task=previous.instruction
const scene=new SceneContext(generate(2018))
const attach={op:'attachArm'},detach={op:'detachArm'},home={op:'home',seconds:1}
const load=id=>({op:'loadCargo',id}),drop=destination=>({op:'unloadCargo',destination})
const move=(id,pad)=>[load(id),drop(pad)]
const first=move('C01','A'),second=move('C02','B'),third=move('C03','C')
const plan=(steps,more=false)=>({name:'run_plan',args:{steps,more}})
const start=(call,text=task,repair=false,resume)=>AgentRun.start(scene,text,call,runProgram,true,repair,{limit:8,resume})
function fly(run){
  run.step()
  while(run.running&&run.flight.time<300)run.step()
  assert.ok(!run.running&&run.patrol.safe)
}
async function next(run,call){
  assert.ok(run.needsDecision,run.error)
  await run.requestNext(async()=>call)
  fly(run)
}

test('replay all three recorded model calls locally and verify the individual stops',async()=>{
  const [mount,find,deliver]=previous.calls.map(({name,more,steps})=>({name,args:{more,steps}}))
  const run=await start(mount)
  fly(run)
  await next(run,find)
  await next(run,deliver)
  assert.ok(run.patrol.complete,run.error)
  assert.deepEqual(run.flight.rig,previous.rig)
  assert.ok(distance(run.flight.p,START)<.01)
  const visits=run.patrol.events.filter(e=>e.action==='visit')
  assert.equal(visits.length,previous.visits)
  for(const [i,{id,to,seconds}] of previous.deliveries.entries()){
    const pick=visits[2*i+1],place=visits[2*i+2]
    assert.equal(pick.rig.carrying,id)
    assert.equal(place.rig.carrying,null)
    assert.equal(place.rig.places[id],to)
    assert.equal(place.t,seconds)
  }
  assert.equal(run.records.at(-1).preview.goal,'依次交付 C01→A、C02→B、C03→C')
})

test('missing, swapped, reordered and extra boxes are rejected atomically before takeoff',async()=>{
  for(const [transfers,reason] of [
    [[],/尚未交付/],[first,/C02→B、C03→C/],[[...first,...second],/C03→C/],
    [[...first,...move('C02','C'),...move('C03','B')],/C02→B/],
    [[...first,...third,...second],/下一件应为 C02→B/],
    [[...first,...second,...third,...move('C01','S1')],/额外搬运/]
  ]){
    const run=await start(plan([attach,...transfers,detach,home]))
    assert.match(run.error,reason)
    assert.equal(run.feedback()[0].result.issue.stage,'goal')
    assert.ok(!run.patrol.complete)
    assert.equal(run.flight.time,0)
    assert.equal(run.patrol.missions.length,0)
    assert.deepEqual(run.flight.rig,emptyRig())
  }
})

test('a rejected intermediate batch commits nothing, and repairs can split between pickup and drop',async()=>{
  const run=await start(plan([attach,...first],true),task,true)
  fly(run)
  const before=structuredClone(run.flight.rig),time=run.flight.time
  await next(run,{name:'load_cargo',args:{id:'C03',more:true}})
  assert.ok(run.repairing)
  assert.match(run.feedback().at(-1).result.issue.message,/C02→B/)
  assert.deepEqual(run.flight.rig,before)
  assert.equal(run.flight.time,time)
  await next(run,{name:'load_cargo',args:{id:'C02',more:true}})
  const heldTime=run.flight.time
  await next(run,{name:'unload_cargo',args:{destination:'C',more:true}})
  assert.ok(run.repairing)
  assert.equal(run.flight.rig.carrying,'C02')
  assert.equal(run.flight.time,heldTime)
  await next(run,{name:'unload_cargo',args:{destination:'B',more:true}})
  await next(run,plan([...third,detach,home]))
  assert.ok(run.patrol.complete,run.error)
  assert.equal(run.patrol.visited.length,9)
  assert.deepEqual(run.flight.rig,previous.rig)
})

test('a model summary cannot mark missing deliveries complete, and run_program shares the checks',async()=>{
  const run=await start(plan([attach,...first],true),task,true)
  fly(run)
  await next(run,{name:'find_cargo',args:{}})
  await next(run,{name:'finish_observation',args:{summary:'三件货物均已完成交付'}})
  assert.ok(run.repairing&&!run.patrol.complete)
  assert.match(run.feedback().at(-1).result.issue.message,/C02→B、C03→C/)
  const program=code=>({name:'run_program',args:{more:false,code}})
  await next(run,program('loadCargo("C02"); unloadCargo("B"); detachArm(); home()'))
  assert.ok(run.repairing)
  assert.equal(run.flight.rig.places.C02,'S2')
  await next(run,program('loadCargo("C02"); unloadCargo("B"); loadCargo("C03"); unloadCargo("C"); detachArm(); home()'))
  assert.ok(run.patrol.complete,run.error)
  assert.deepEqual(run.flight.rig,previous.rig)
})

test('pairing alone allows route reordering, then a new task can return all three from the measured truck inventory',async()=>{
  const run=await start(plan([attach,...third,...first,...second]),'先装上机械臂，再把仪表箱、备件箱、工具箱分别放入货车 A、B、C')
  fly(run)
  assert.ok(run.patrol.complete,run.error)
  assert.deepEqual(run.flight.rig.places,previous.rig.places)
  const back=await start(plan([...move('C01','S1'),...move('C02','S2'),...move('C03','S3'),detach,home]),
    '将货车 A、B、C 中的 C01 至 C03 依次送回货架 S1–S3，拆臂并返航',false,continuing(run,scene))
  fly(back)
  assert.ok(back.patrol.complete,back.error)
  assert.deepEqual(back.flight.rig.places,emptyRig().places)
  assert.deepEqual(run.flight.rig.places,previous.rig.places)
})

function verify(text,steps,more=false,initial=emptyRig()){
  const goal=readDeliveryGoal(text,initial)
  assert.ok(goal,text)
  let rig=initial
  const missions=steps.map(a=>{
    if(a.op==='home')return {operation:a.op}
    const {handling}=service(rig,a)
    rig=handling.after
    return {operation:a.op,handling}
  })
  verifyDelivery(goal,missions,more)
}

test('explicit clauses, lists, source pads and named cargo keep their pairings',()=>{
  const complete=[attach,...first,...second,...third]
  for(const text of ['先把 C01 装到 A，再把 C02 装到 B，最后把 C03 装到 C',
    '将 Ｃ０１，ｃ０２，C03 按顺序装入车厢 A，B，C','按 仪表箱、备件箱、工具箱 的顺序放入 A、B、C',
    '把货架 S1、S2、S3 上的箱子依次送到货车 A、B、C']){
    verify(text,complete)
    assert.throws(()=>verify(text,[attach,...first,...third,...second]),/下一件/)
    assert.throws(()=>verify(text,[attach,...first,...move('C02','C')],true),/不能交付/)
  }
  assert.throws(()=>verify('把 C01、C02 分别放入 A、B、C',complete),/不匹配/)
  assert.throws(()=>verify('把货车的 C01、C02 分别放入 A、B',[attach,...first,...second]),/来源/)
  verify('把 C04 电气箱放回仓库货架 S4',[attach,...move('C04','S4')])
  assert.equal(readDeliveryGoal('装上机械臂，查询货物'),undefined)
  assert.equal(readDeliveryGoal('如果箱子在货架上就装车'),undefined)
  assert.equal(deliveryLabel(readDeliveryGoal('将C01至C03分别放入A到C')),'交付 C01→A、C02→B、C03→C')
})

test('counts use distinct boxes and a requested detach or return must follow the last drop',()=>{
  for(const text of ['把货架上的所有箱子装车','将货架的三件货物送进车厢','把货架上的3个箱子搬到车厢']){
    assert.throws(()=>verify(text,[attach,...first,...second]),/尚未交付/)
    verify(text,[attach,...second,...first,...third])
  }
  assert.throws(()=>verify('搬运两件货物到车厢',[attach,...first,...move('C01','B')]),/待交付/)
  assert.throws(()=>verify(task,[attach,...first,detach],true),/全部交付后/)
  assert.throws(()=>verify(task,[attach,...first,home],true),/全部交付后/)
  assert.throws(()=>verify(task,[attach,...first,...second,...third,home]),/卸下机械臂/)
  assert.throws(()=>verify(task,[attach,...first,...second,...third,detach]),/返回起点/)
  const held=service(service(emptyRig(),attach).handling.after,load('C01')).handling.after
  verify('把当前夹持的 C01 放入车厢 A，再把 C02 送到 B',[drop('A'),...second],false,held)
})

test('an incorrect live handoff invalidates completion even if the flight path matched',async()=>{
  const run=await start(plan([attach,...first,...second,...third,detach,home]))
  while(run.running&&run.patrol.visited.length<3)run.step()
  const event=run.patrol.events.findLast(e=>e.action==='visit')
  assert.equal(event.rig.places.C01,'A')
  event.rig.places.C01='S1'
  fly(run)
  assert.match(run.error,/实际装卸记录/)
  assert.equal(run.patrol.status,'blocked')
  assert.equal(run.feedback().at(-1).result.status,'rejected')
})
