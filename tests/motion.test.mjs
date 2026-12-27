import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {AgentRun} from '../src/agent.ts'
import {SceneContext,compile} from '../src/sceneContext.ts'
import {generate,START,distance} from '../src/world.ts'
import {readMotionGoal} from '../src/motionGoal.ts'
import {readObservationGoal} from '../src/inspectionGoal.ts'
import {patternPoints} from '../src/flightPattern.ts'
import {motionExamples} from '../src/motionExamples.ts'
import {derivative,planMotion,positionAt} from '../src/trajectory.ts'
import {runProgram} from '../src/program.ts'
import {callTrace} from '../src/callTrace.ts'
import {motionCases,infeasible} from './fixtures/motion-cases.mjs'
import {measureFlight} from './fixtures/motion-check.mjs'
import {battery,referenceCalls,replay} from '../scripts/check-motion.mjs'

const scene=new SceneContext(generate(2018))
const spec=id=>motionCases.find(c=>c.id===id)
const plan=(steps,more=false)=>({name:'run_plan',args:{steps,more}})
const home={op:'home',seconds:1}
const recorded=file=>JSON.parse(readFileSync(new URL('../docs/motion/'+file+'.json',import.meta.url),'utf8'))
const start=(text,call,repair=false)=>AgentRun.start(scene,text,call,runProgram,true,repair)
function finishBatch(run){
  while(run.running&&run.flight.time<500)run.step()
  assert.ok(!run.running,'unbounded flight')
}

test('60 flight instructions, mutated plans and impossible tasks in three parks',async()=>{
  assert.equal(new Set(motionCases.map(c=>c.id)).size,60)
  for(const [seed,density] of [[2018,1],[609,0],[2026,2]]){
    const {summary,good,bad,invalid,obstructed}=await battery(seed,density)
    const grounded=seed===2026?['shuttle','split-speed']:[]
    assert.equal(summary.valid,60)
    assert.equal(summary.passed,60-grounded.length)
    assert.deepEqual(obstructed.map(s=>s.id),grounded)
    assert.deepEqual(good.filter(s=>!s.pass).map(s=>s.id),grounded)
    assert.ok(good.every(s=>s.safe&&(s.pass?s.samples>0:!s.complete&&!s.visits.length&&s.seconds===0)))
    assert.equal(invalid.length,16)
    assert.ok(bad.length>=330)
    assert.deepEqual([...bad,...invalid].filter(r=>!r.blocked||!r.error),[])
    const ctx=new SceneContext(generate(seed,density))
    for(const [id,text] of infeasible)assert.ok(readMotionGoal(text,ctx)?.issue,'missed '+id)
    for(const c of motionCases){
      const g=readMotionGoal(c.instruction,ctx,START,readObservationGoal(c.instruction,ctx))
      assert.ok(g,c.id)
      assert.equal(!!g.issue,grounded.includes(c.id),c.id+' '+g.issue)
    }
    assert.deepEqual(good.find(s=>s.id==='track-vent').locked,good.find(s=>s.id==='track-vent').trackingTicks)
    if(!grounded.length)assert.deepEqual(good.find(s=>s.id==='split-speed').legSpeeds,[4,1.5])
  }
})

test('recorded tool sequences replay with zero network access, incomplete prefix stays incomplete',async()=>{
  const successful=new Set()
  let attempts=0
  for(const file of ['live-retest','live-extra']){
    const data=recorded(file)
    attempts+=data.attempts
    assert.equal(data.attempts,data.results.reduce((n,s)=>n+s.calls.length,0))
    for(const row of data.results){
      const c=spec(row.id)
      assert.equal(c.instruction,row.instruction)
      const [first,...rest]=row.calls
      const run=await start(c.instruction,first,true)
      const r=await measureFlight(run,c,async()=>rest.shift()??{name:'stop_task',args:{reason:'测试调用额度已到'}})
      assert.equal(rest.length,0)
      assert.equal(r.pass,row.pass,JSON.stringify(r))
      assert.deepEqual(r.visits,row.visits,c.id)
      if(row.pass){
        successful.add(c.id)
        assert.deepEqual(run.feedback().map(o=>o.result.status),row.feedback.map(o=>o.status))
      }else{
        assert.equal(row.id,'revisit')
        assert.ok(!r.complete&&r.visits.length===2)
        // Explicitly label the third call as a local completion of a recorded
        // prefix. It is never counted as another successful provider run.
        const suffix=referenceCalls(scene,c)[0].args.steps.slice(2)
        const completed=await replay(scene,c,[...row.calls,plan(suffix)])
        assert.ok(completed.pass,JSON.stringify(completed))
        assert.deepEqual(completed.visits.map(v=>v.id),[99,137,99,undefined])
      }
    }
  }
  assert.equal(successful.size,23)
  assert.equal(attempts+recorded('live-before').attempts+recorded('live-invalid').attempts,48)
})

test('every menu example matches its instruction, including the offline program without a goal parser',async()=>{
  assert.equal(motionExamples.filter(e=>e.program).length,12)
  for(const e of motionExamples){
    const c=spec(e.id)
    assert.equal(e.instruction,c.instruction)
    if(!e.program){assert.ok(c.steps.some(s=>s.branch));continue}
    const call={name:'run_program',args:{more:false,code:e.program}}
    const offline=await AgentRun.start(scene,'',call,runProgram,false,false)
    const r=await measureFlight(offline,c)
    assert.ok(r.pass,JSON.stringify(r))
    const online=await replay(scene,c,[call])
    assert.ok(online.pass,JSON.stringify(online))
    assert.deepEqual(online.visits,r.visits)
  }
})

test('requested limits survive a corrected multi-batch flight and its return',async()=>{
  const c=spec('split-speed')
  const run=await start(c.instruction,{name:'fly_to',args:{point:[0,4,22],hold_s:3,speed_mps:6.8,more:true}},true)
  finishBatch(run)
  assert.equal(run.records[0].preview.peak_mps,4)
  const elapsed=run.flight.time
  await run.requestNext(async()=>({name:'finish_observation',args:{summary:'已返航'}}))
  run.step()
  assert.ok(run.repairing)
  assert.equal(run.flight.time,elapsed)
  await run.requestNext(async()=>({name:'return_home',args:{hold_s:2,speed_mps:6.8,more:false}}))
  run.step()
  finishBatch(run)
  assert.ok(run.patrol.complete,run.error)
  assert.equal(run.records.at(-1).preview.peak_mps,1.5)
  assert.deepEqual(run.patrol.missions.map(m=>m.speed),[4,1.5])
  assert.match(callTrace(run).at(-1).evidence,/最高速度 1\.5 m\/s/)
})

test('a clear destination cannot excuse a ceiling violation on a generated detour',async()=>{
  const text='全程限高 6 米，飞到 [0,5,22] 停留 2 秒，返航。'
  const run=await start(text,plan([{op:'flyPath',points:[[0,9,8],[0,5,22]],seconds:2},home]))
  assert.match(run.error,/限高/)
  assert.equal(run.flight.time,0)
  assert.equal(run.patrol.missions.length,0)
})

test('fly-through requires real passing velocity and rejects a dead stop at a U-turn',async()=>{
  const text='连续飞过 [0,4,12]、[0,4,6]，中间不停，在终点悬停 2 秒。'
  const run=await start(text,plan([{op:'flyPath',points:[[0,4,12],[0,4,6]],seconds:2}]))
  assert.match(run.error,/途经点停住/)
  assert.equal(run.flight.time,0)
  assert.equal(run.patrol.complete,false)
})

test('flying to coordinates alone cannot replace a locked, verified camera stop',async()=>{
  const c=spec('two-sides')
  const run=await start(c.instruction,referenceCalls(scene,c)[0])
  while(run.running&&!run.patrol.visited.length)run.step()
  const event=run.patrol.events.find(e=>e.action==='visit')
  assert.ok(event.sight)
  delete event.sight
  finishBatch(run)
  assert.ok(!run.patrol.complete&&!run.needsDecision)
  assert.match(run.error,/镜头对准记录/)
  assert.equal(run.feedback()[0].result.status,'rejected')
})

test('mixed phrasing keeps the right reference frame, direction and repeated subject',()=>{
  const mixed=readMotionGoal('先下降两米，向北飞七米，再飞到（0，16，10），往西移动 4.5 米。',scene,[0,10,3])
  assert.deepEqual(mixed.stages.map(m=>m.at),[[0,8,3],[0,8,10],[0,16,10],[-4.5,16,10]])
  const sides=readMotionGoal('从西侧检查最近的叉车 2 秒，再换到东侧复查 3 秒，然后返航。',scene)
  assert.deepEqual(sides.stages.map(m=>[m.focus?.side,m.hold]),[['west',2],['east',3],[undefined,.1]])
  const reverse=readMotionGoal('去程限速 3 米/秒，依次飞到 [0,16,0]、[0,16,12]，每站悬停 2 秒，回程限速 1 米/秒，沿原航点逆序返航。',scene)
  assert.deepEqual(reverse.stages.map(m=>m.speed),[3,3,1,1])
  for(const text of ['不要飞到 [0,4,8]。','比如飞到 [0,4,8]。','如果有叉车，就向北飞 12 米。','飞到屋顶附近悬停 5 秒。','把货物搬到 [0,4,12]。'])
    assert.equal(readMotionGoal(text,scene),undefined,text)
})

test('a tracked orbit cannot silently lose its subject or circle behind an obstruction',async()=>{
  const c=spec('track-bridge')
  const [orbit,back]=referenceCalls(scene,c)[0].args.steps
  const wrong=await start(c.instruction,plan([{...orbit,id:undefined},back]))
  assert.ok(wrong.error&&wrong.flight.time===0)
  const hidden=scene.find('office',START,1600,1)[0]
  const blocked=await start('',plan([{...orbit,id:hidden.id,center:[31,26,-28],radius:24}]))
  assert.match(blocked.error,/遮挡/)
  const run=await start(c.instruction,plan([orbit,back]))
  while(run.running&&run.flight.task.operation!=='orbit')run.step()
  while(run.running&&run.flight.motionTime<4)run.step()
  assert.equal(run.flight.gimbal.locked,true)
  run.flight.gimbal.yaw+=Math.PI
  run.step()
  assert.ok(!run.patrol.complete)
  assert.match(run.error,/镜头失去目标/)
  assert.equal(run.patrol.status,'blocked')
  finishBatch(run)
  assert.ok(run.patrol.safe&&Math.hypot(...run.flight.v)===0)
  assert.equal(run.feedback().at(-1).result.status,'rejected')
  assert.ok(!run.patrol.events.some(e=>e.action==='resume'))
})

test('circle polynomials are C2 across laps with bounded speed, acceleration and radial error',()=>{
  for(const [radius,speed,turns] of [[1,.5,1],[6,6.8,2],[24,5,1],[9,4,4]]){
    const center=[0,26,10],shape={op:'orbit',center,radius,turns,speed,clockwise:false}
    const points=patternPoints(shape)
    assert.equal(points.length,32*turns+1)
    assert.deepEqual(points[0],points.at(-1))
    const [task]=compile(scene,points[0],[shape])
    const path=planMotion(scene.air,points[0],task)
    let lastV=[0,0,0],lastA=[0,0,0]
    for(const p of path.pieces){
      const v=derivative(p.control,p.duration),a=derivative(v,p.duration)
      assert.ok(distance(v[0],lastV)<1e-7)
      assert.ok(distance(a[0],lastA)<1e-7)
      lastV=v.at(-1);lastA=a.at(-1)
    }
    assert.ok(Math.hypot(...lastV)<1e-7&&Math.hypot(...lastA)<1e-7)
    let p=points[0],v=[0,0,0]
    const dt=1/120
    for(let i=1;i*dt<path.duration+2*dt;i++){
      const q=positionAt(path,i*dt),next=q.map((x,j)=>(x-p[j])/dt)
      assert.ok(Math.abs(distance(q,center)-radius)<Math.max(.05,.005*radius))
      assert.ok(Math.hypot(...next)<=speed+1e-6)
      assert.ok(distance(next,v)/dt<5.5+1e-5)
      v=next;p=q
    }
  }
})

test('north-south coverage includes both extreme lines and respects row and speed limits',()=>{
  const survey={op:'survey',center:[0,25,16],width:22,depth:28,spacing:6,axis:'north-south'}
  const route=patternPoints(survey)
  assert.deepEqual(route[0],[-11,25,2])
  assert.deepEqual(route.at(-1),[11,25,30])
  assert.equal(route.length,10)
  for(let i=0;i<route.length;i+=2){
    assert.equal(route[i][0],route[i+1][0])
    assert.equal(Math.abs(route[i][2]-route[i+1][2]),28)
    if(i)assert.equal(route[i][0]-route[i-2][0],5.5)
  }
  for(const bad of [{spacing:0},{spacing:NaN},{axis:'diagonal'},{speed:.3},{width:70,spacing:1},{seconds:121},{center:[0,0,0]}]){
    assert.throws(()=>patternPoints({...survey,...bad}))
  }
  assert.throws(()=>patternPoints({op:'orbit',center:[0,20,0],radius:3,turns:1.5}))
  assert.throws(()=>patternPoints({op:'orbit',center:[0,20,0],radius:3,id:-1}))
})

test('the first real view determines the branch even after a separate camera query',async()=>{
  const c=spec('visible-route')
  const [first,correct]=referenceCalls(scene,c)
  const run=await start(c.instruction,first,true)
  finishBatch(run)
  assert.ok(run.feedback()[0].result.camera.visible.some(o=>o.kind==='truck'))
  await run.requestNext(async()=>({name:'observe',args:{pitch_deg:90}}))
  run.step()
  assert.ok(!run.feedback()[1].result.camera.visible.some(o=>o.kind==='truck'))
  await run.requestNext(async()=>plan([home]))
  run.step()
  assert.ok(run.repairing&&!run.patrol.complete)
  assert.equal(run.patrol.visited.length,1)
  await run.requestNext(async()=>correct)
  run.step()
  finishBatch(run)
  assert.equal(run.error,'')
  assert.ok(run.patrol.complete)
  assert.equal(run.patrol.visited.length,3)
})

test('a speed clause preserves all-object coverage and the standalone home action',async()=>{
  const text='全程限速 2 米/秒，检查所有叉车，每辆停留 2 秒，然后返回起点。'
  const visit={op:'inspectNearest',kind:'forklift',count:2,seconds:2,side:'east'}
  const wrong=await start(text,plan([{...visit,count:1},home]))
  assert.match(wrong.error,/缺少/)
  assert.equal(wrong.flight.time,0)
  const run=await start(text,plan([visit,home]))
  finishBatch(run)
  assert.ok(run.patrol.complete,run.error)
  assert.deepEqual(run.feedback()[0].result.inspected_ids,[99,100])
  assert.ok(run.records[0].preview.peak_mps>0&&run.records[0].preview.peak_mps<=2)
  assert.match(run.records[0].preview.goal,/全部.*限速/)
  assert.ok(run.patrol.missions.every(m=>m.speed===2))
  const direct=readMotionGoal('全程限速两米每秒，直接返航并悬停三秒。',scene,[0,4,8])
  assert.equal(direct.speed,2)
  assert.deepEqual(direct.stages,[{at:START,home:true,hold:3}])
})

test('checking a route cannot count as flying it, and a wrong retry cannot erase earlier visits',async()=>{
  const c=spec('stations')
  const run=await start(c.instruction,{name:'check_route',args:{point:[0,4,44]}},true)
  const steps=referenceCalls(scene,c)[0].args.steps
  assert.equal(run.feedback()[0].result.reachable,true)
  assert.equal(run.flight.time,0)
  await run.requestNext(async()=>plan(steps.slice(0,2),true))
  run.step()
  finishBatch(run)
  assert.equal(run.patrol.visited.length,2)
  await run.requestNext(async()=>plan(steps))
  run.step()
  assert.ok(run.repairing)
  await run.requestNext(async()=>plan(steps.slice(2)))
  run.step()
  finishBatch(run)
  assert.ok(run.patrol.complete,run.error)
  assert.equal(run.patrol.visited.length,4)
})
