import test from 'node:test'
import assert from 'node:assert/strict'
import {AgentRun,continuing} from '../src/agent.ts'
import {SceneContext} from '../src/sceneContext.ts'
import {generate,START,distance} from '../src/world.ts'
import {runProgram} from '../src/program.ts'
import {callTrace} from '../src/callTrace.ts'
import {available,emptyRig,dock,slots,BASE_KG,ARM_KG,cargoList,serviceClear,toolTop,van} from '../src/logistics.ts'
import {deliveryExample} from '../src/delivery.ts'
import {observe} from '../src/observation.ts'
import {compare} from '../scripts/check-transport.mjs'
import {command,initialEstimate,identify} from '../src/adaptive.ts'

const scene=new SceneContext(generate(2018))
const attach={op:'attachArm'},detach={op:'detachArm'}
const load=(id='C03')=>({op:'loadCargo',id})
const unload=(destination='A')=>({op:'unloadCargo',destination})
const plan=(...steps)=>({name:'run_plan',args:{steps,more:false}})
const mount=(more=true)=>({name:'attach_arm',args:{more}})
const find={name:'find_cargo',args:{}}
const start=(call,task='',settings={},ctx=scene)=>AgentRun.start(ctx,task,call,runProgram,true,false,settings)
const delivery='安装机械臂，寻找货物，把最重的一件运到 A 区，卸货后卸下机械臂并返航。'
function settle(run){
  run.step()
  while(run.running&&run.flight.time<200)run.step()
  assert.ok(!run.running&&run.patrol.safe)
}
async function respond(run,call){
  await run.requestNext(async()=>call)
  settle(run)
}

test('capabilities follow completed visits, never worker previews or a pending model reply',async()=>{
  const run=await start(mount(),delivery)
  assert.deepEqual(available(run.flight.rig),['attach_arm'])
  assert.equal(run.flight.rig.attached,false)
  settle(run)
  assert.ok(run.needsDecision)
  assert.equal(run.flight.rig.attached,true)
  assert.ok(distance(run.flight.p,dock)<.015)
  assert.deepEqual(available(run.flight.rig),['find_cargo','load_cargo','detach_arm'])
  assert.ok(Math.abs(run.flight.control.state.mass-BASE_KG-ARM_KG)<.005)
  await run.requestNext(async(_,snapshot,history)=>{
    assert.equal(history[0].result.camera,undefined)
    assert.equal(snapshot.rig.attached,true)
    assert.equal(snapshot.rig.load_kg,.42)
    return find
  })
  assert.equal(run.records.length,1)
  settle(run)
  assert.equal(run.patrol.visited.length,1)
  await run.requestNext(async(_,snapshot,history)=>{
    const items=history[1].result.cargo
    assert.equal(items.length,4)
    assert.ok(items[1].distance_m>=items[0].distance_m)
    assert.deepEqual(snapshot.rig.free_pads,['S4','A','B','C'])
    return plan(load(items.sort((a,b)=>b.mass_kg-a.mass_kg)[0].id),unload(),detach,{op:'home',seconds:1})
  })
  assert.deepEqual(run.flight.rig.places,emptyRig().places)
  settle(run)
  assert.equal(run.error,'')
  assert.ok(run.patrol.complete&&distance(run.flight.p,START)<.01)
  assert.equal(run.flight.rig.places.C03,'A')
  assert.equal(run.flight.rig.attached,false)
  const visits=run.patrol.events.filter(e=>e.action==='visit'&&e.rig)
  assert.deepEqual(visits.map(e=>e.rig.carrying),[null,'C03',null,null])
  assert.ok(visits.every(e=>e.speed===0&&e.safe))
  assert.ok(callTrace(run)[1].details.includes('C03'))
  const report=run.report(scene.park)
  assert.equal(report.transport.rig.places.C03,'A')
  const mass=report.columns.indexOf('mass_kg')
  assert.ok(report.samples.some(r=>r[mass]===3.74))
  assert.ok(report.samples.every(r=>r.length===report.columns.length))
})

test('an invalid plan is atomic, including attempts to detach under load, double load and stack cargo',async()=>{
  for(const call of [find,plan(load()),plan(attach,attach),plan(detach),plan(attach,unload()),
    plan(attach,load(),detach),plan(attach,load(),load('C02')),plan(attach,load(),unload('S2')),
    plan(attach,load('C05')),plan(attach,load(),unload('roof')),plan(attach,load(),unload('constructor'))]){
    const run=await start(call)
    assert.ok(run.error,JSON.stringify(call))
    assert.deepEqual(run.flight.rig,emptyRig())
    assert.equal(run.flight.time,0)
    assert.equal(run.patrol.requested.length,0)
  }
  const unsafe=generate(2018)
  unsafe.solids.push({lo:[dock[0]-.08,toolTop+.47,dock[2]-.08],hi:[dock[0]+.08,toolTop+.49,dock[2]+.08]})
  const blocked=await start(mount(false),'',{},new SceneContext(unsafe))
  assert.match(blocked.error,/伸展空间受阻/)
  assert.equal(blocked.flight.time,0)
})

test('an explicit delivery cannot finish upon mounting, carrying, dropping at the wrong place or omitting return',async()=>{
  for(const call of [mount(false),plan(attach,load()),plan(attach,load(),unload('B'),detach,{op:'home',seconds:1}),
    plan(attach,load('C01'),unload(),detach,{op:'home',seconds:1}),plan(attach,load(),unload()),plan(attach,load(),unload(),detach)]){
    const run=await start(call,delivery)
    assert.ok(run.error&&!run.patrol.complete)
    assert.equal(run.flight.time,0)
  }
})

test('a new command in the same scene preserves measured pose, cargo custody and estimator, without mutating the prior run',async()=>{
  const run=await start(plan(attach,load('C02')))
  settle(run)
  const resume=continuing(run,scene)
  assert.ok(resume)
  assert.equal(continuing(run,new SceneContext(generate(2019))),undefined)
  const next=await start({name:'unload_cargo',args:{destination:'B',more:true}},'',{resume})
  assert.deepEqual(next.flight.p,run.flight.p)
  assert.deepEqual(next.flight.control.state,run.flight.control.state)
  assert.deepEqual(available(next.flight.rig),['find_cargo','unload_cargo'])
  settle(next)
  assert.equal(next.error,'')
  assert.equal(next.flight.rig.places.C02,'B')
  assert.equal(run.flight.rig.carrying,'C02')
  await respond(next,find)
  assert.ok(next.feedback().at(-1).result.cargo.some(o=>o.id==='C02'&&o.pad==='B'))
  await respond(next,{name:'finish_observation',args:{summary:'备件箱位于车厢 B'}})
  assert.ok(next.patrol.complete)
  assert.equal(next.patrol.visited.length,1)
})

test('the program sandbox submits the same validated operations as the direct tools',async()=>{
  const guest=code=>({name:'run_program',args:{code,more:false}})
  const denied=await start(guest('findCargo()'))
  assert.match(denied.error,/机械臂/)
  const run=await start(guest('attachArm();loadCargo(findCargo().find(o=>o.id==="C01"));unloadCargo("B");detachArm()'))
  const second=await start(plan(attach,load("C01"),unload('B'),detach))
  settle(run);settle(second)
  assert.equal(run.error,'')
  assert.equal(run.flight.rig.places.C01,'B')
  assert.ok(run.patrol.complete&&second.patrol.complete)
  assert.deepEqual(run.samples,second.samples)
  assert.ok(run.records[0].tools.includes('findCargo'))
})

test('the estimator is bounded at vanishing thrust and the paired controller replay improves all three conditions',async()=>{
  const s=initialEstimate()
  identify(s,[100,0,0],[0,0,0],[0,-9.81,0],1)
  assert.ok(Number.isFinite(s.mass)&&s.mass===BASE_KG)
  const zero=[0,0,0]
  const force=command(s,zero,zero,{p:[200,200,200],v:zero,nextV:zero},1/120)
  assert.ok(Math.hypot(...force)<=58.000001)
  const run=await compare()
  assert.equal(run.comparison.length,3)
  assert.ok(run.flight.peak_m<.05&&run.flight.minimum_margin_m>=0)
  assert.deepEqual(run.masses_kg,[2.4,2.82,3.74])
  assert.ok(run.comparison.every(c=>c.adaptive.rms_m<c.fixed.rms_m))
})

test('gust stress, all free truck slots and all three outbound loads stay within service tolerance in multiple generated parks',async()=>{
  for(const seed of [2018,2026])for(const id of ['C01','C02','C03'])for(const destination of ['A','B','C']){
    const ctx=new SceneContext(generate(seed,seed===2018?1:2))
    const run=await start(plan(attach,load(id),unload(destination),detach),'',{gustScale:1.35},ctx)
    settle(run)
    assert.equal(run.error,'')
    assert.ok(run.patrol.complete)
    assert.ok(run.flight.control.peak<.07)
    assert.equal(run.flight.rig.places[id],destination)
    assert.ok(distance(run.patrol.events.filter(e=>e.action==='visit')[2].position,slots[destination].target)<.015)
  }
})

test('the arm enters the shelf from its aisle and the truck only through the open rear',()=>{
  const {air}=scene
  for(const {kind,target,position} of Object.values(slots)){
    const [x,y,z]=target
    assert.ok(air.clear([x,y,6],target)&&serviceClear(scene.park.solids,target))
    assert.ok(!air.clear(target,[x+2,y,z]))
    assert.ok(!air.clear(target,[x,y+2,z]))
    assert.ok(!air.clear(target,position))
    assert.ok(!serviceClear([...scene.park.solids,
      {lo:[x-.1,y-1.1,z-.1],hi:[x+.1,y-1,z+.1]}],target))
    if(kind==='truck')assert.equal(x,van.x)
    else assert.ok(x>14)
  }
  const inventory=cargoList({...emptyRig(),attached:true},dock)
  assert.deepEqual(new Set(inventory.filter(i=>i.kind==='shelf').map(i=>i.id)),new Set(['C01','C02','C03']))
  assert.deepEqual(inventory.filter(i=>i.kind==='truck').map(i=>i.id),['C04'])
  for(const item of inventory)assert.deepEqual(item.position,slots[item.pad].position)
  const truck=scene.objects.find(o=>o.kind==='truck'&&o.center[0]===van.x)
  const rack=scene.objects.find(o=>o.kind==='shelf'&&o.label.includes('S3'))
  for(const o of [truck,rack]){
    const state={...scene.initial,position:[o.center[0],3.2,6.9]}
    const seen=observe(scene,state,{object_id:o.id}).visible.filter(v=>v.id===o.id)
    assert.equal(seen.length,1)
  }
})

test('both presets work on fresh stock and the reverse command can bring the same box back',async()=>{
  async function execute(source,previous){
    const resume=previous&&continuing(previous,scene)
    const preset=deliveryExample(source,resume?.rig)
    const run=await start({name:'run_program',args:{code:preset.program,more:false}},preset.instruction,{resume})
    assert.equal(run.error,'')
    settle(run)
    assert.ok(run.patrol.complete&&run.patrol.safe&&!run.flight.rig.attached)
    assert.ok(distance(run.flight.p,START)<.01)
    return run
  }
  const inbound=await execute('truck')
  assert.equal(inbound.flight.rig.places.C04,'S4')
  const out=await execute('shelf')
  assert.equal(out.flight.rig.places.C03,'A')
  const back=await execute('truck',out)
  assert.equal(back.initialRig.places.C03,'A')
  assert.deepEqual(back.flight.rig.places,emptyRig().places)
  assert.equal(out.flight.rig.places.C03,'A')
})

test('a shipment cannot be completed with the wrong source, wrong facility, occupied slot or a mere query',async()=>{
  const task='从货车里取出电气箱放回仓库货架'
  for(const call of [plan(attach,load('C03'),unload('S4')),plan(attach,load('C04'),unload('A')),
    plan(attach,load('C04'),unload('S3')),plan(attach,load('C03'),unload('D')),mount(false)]){
    const run=await start(call,task)
    assert.ok(run.error)
    assert.deepEqual(run.flight.rig,emptyRig())
    assert.equal(run.flight.time,0)
  }
  const good=await start(mount(),task)
  settle(good)
  await respond(good,find)
  const cargo=good.feedback().at(-1).result.cargo.find(item=>item.kind==='truck')
  await respond(good,plan(load(cargo.id),unload('S4')))
  assert.equal(good.error,'')
  assert.equal(good.flight.rig.places.C04,'S4')
  assert.ok(good.patrol.complete)
})
