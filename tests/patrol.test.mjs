import test from 'node:test'
import assert from 'node:assert/strict'
import { Airspace, Flight, DT, magnitude } from '../src/flight.ts'
import { Avoid, Reach, Stay, ball, box, intersection } from '../src/skills.ts'
import { decide, POLICIES, travelModel } from '../src/policy.ts'
import { Patrol } from '../src/patrol.ts'
import { generate, START, MISSIONS, distance, plus } from '../src/world.ts'
import { estimate, features } from '../src/travel.ts'

function runToEnd(run,limit=90){
  const f=run.flight,end=f.time+limit
  while(run.active&&f.time<end){
    const before=f.p,t=f.time
    run.step()
    assert.ok(Math.abs((f.time-t)-DT)<1e-8)
    assert.ok(distance(before,f.p)<=10*DT+1e-9,'teleport')
    assert.ok(f.air.clear(before,f.p))
    assert.ok(Avoid.admissible(f.air,f.p,f.v))
  }
  assert.equal(run.status,'complete')
  assert.ok(run.safe)
}

test('Reach needs a free continuous path terminating in the goal',()=>{
  const air=new Airspace([{lo:[-1,0,2],hi:[1,7,3]}])
  const reach=new Reach(intersection(ball([0,4,6],1),box([-1,3,5],[1,5,7])))
  assert.ok(!reach.accepts(air,START,[]))
  assert.ok(!reach.accepts(air,START,[[0,4,6]]))
  assert.ok(!reach.accepts(air,START,[[3,4,6]]))
  assert.ok(reach.accepts(air,START,[[3,4,0],[3,4,6],[0,4,6]]))
  assert.ok(!air.clear(START,[0,NaN,3]))
  assert.ok(!Avoid.admissible(air,START,[Infinity,0,0]))
  assert.throws(()=>new Flight(air).step([NaN,0,0]),RangeError)
})

test('Stay precondition checks the entire stopping envelope and curtails outward motion',()=>{
  const air=new Airspace([])
  const hold=new Stay(ball(START,1),2)
  assert.equal(hold.command(air,[.995,4,0],[.5,0,0]),null)
  assert.equal(hold.command(air,START,[.501,0,0]),null)
  assert.deepEqual(hold.command(air,[.995,4,0],[-.5,0,0]),[0,0,0])
  const f=new Flight(air)
  f.p=[.98,4,0];f.v=[.5,0,0]
  const stop=Avoid.stop(f.p,f.v)
  for(let i=0;i<240;i++){
    const a=f.p
    f.step(hold.command(air,f.p,f.v))
    hold.update(air,a,f.p,f.v,DT)
    assert.ok(Avoid.stop(f.p,f.v)[0]<=stop[0]+1e-10)
    assert.ok(hold.goal.covers(a,f.p))
  }
  assert.equal(magnitude(f.v),0)
  assert.equal(hold.complete,true)
  hold.update(air,f.p,[1.1,4,0],[0,0,0],DT)
  assert.equal(hold.held,0)
})

test('the controller hands off to a braking Stay and stays stationary until visit',()=>{
  const f=new Flight(new Airspace(generate(2018).solids))
  const run=new Patrol(f,'fixed',[0])
  while(f.phase==='Reach'&&f.time<12)run.step()
  assert.equal(f.phase,'Stay')
  const bound=distance(f.p,Avoid.stop(f.p,f.v)),p=f.p
  for(let i=0;i<20;i++)run.step()
  assert.equal(magnitude(f.v),0)
  assert.ok(distance(p,f.p)<=bound+1e-9)
  const stopped=f.p
  runToEnd(run)
  assert.deepEqual(f.p,stopped)
  assert.deepEqual(run.events.map(e=>e.action),['begin','Reach','Stay','visit','complete'])
})

test('all policies execute exactly four visits in one continuous episode',()=>{
  for(const seed of [2018,2022]){
    const world=generate(seed)
    for(const policy of Object.keys(POLICIES)){
      const f=new Flight(new Airspace(world.solids)),run=new Patrol(f,policy)
      runToEnd(run)
      const result=run.report()
      assert.deepEqual([...result.visited].sort(),MISSIONS.map(t=>t.name).sort())
      assert.equal(result.events.filter(e=>e.action==='Stay').length,4)
      assert.equal(result.events.filter(e=>e.action==='visit').length,4)
      assert.equal(result.decision_ms.length,4)
      if(policy==='fixed')assert.deepEqual(result.visited,result.requested)
      if(policy==='learned')assert.equal(result.events[1].plan.candidates,24)
      assert.deepEqual(result.events.filter(e=>e.action==='visit').map(e=>e.held),
        run.visited.map(i=>MISSIONS[i].hold))
      assert.ok(result.events.every((e,i,a)=>!i||e.t>=a[i-1].t))
      assert.equal(run.step(),null)
    }
  }
})

test('starting in motion settles in place and does not reset time or position',()=>{
  const f=new Flight(new Airspace(generate(2022).solids))
  for(let i=0;i<110;i++)f.step([0,0,5])
  const p=f.p,time=f.time
  const run=new Patrol(f,'learned',[0,2])
  assert.equal(run.status,'settling')
  assert.equal(run.timings.length,0)
  assert.equal(f.time,time)
  assert.deepEqual(f.p,p)
  runToEnd(run)
  assert.equal(run.events[1].speed,0)
  assert.ok(run.events[1].position[2]>p[2])
  assert.ok(Math.abs(run.elapsed-f.time+time)<1e-8)
})

test('manual override resets only the unfinished dwell, resume preserves visited targets',()=>{
  const f=new Flight(new Airspace(generate(2018).solids))
  const run=new Patrol(f,'fixed',[0,1])
  while((run.visited.length<1||f.phase!=='Stay'||f.held<.4)&&f.time<30)run.step()
  assert.deepEqual(run.visited,[0])
  assert.ok(f.held>.39)
  run.step([0,0,.4])
  assert.equal(run.status,'manual')
  assert.equal(f.auto,false)
  for(let i=0;i<400;i++)run.step()
  assert.equal(f.held,0)
  assert.deepEqual(run.visited,[0])
  const p=f.p,t=f.time
  run.resume()
  assert.deepEqual(f.p,p)
  assert.equal(f.time,t)
  runToEnd(run)
  assert.deepEqual(run.visited,[0,1])
  assert.ok(f.time-t>=MISSIONS[1].hold-1e-8)
})

test('a blocked target cannot be skipped and an unsafe start never becomes success',()=>{
  const target=MISSIONS[3].target
  const f=new Flight(new Airspace([{lo:plus(target,[-1,-1,-1]),hi:plus(target,[1,1,1])}]))
  const blocked=new Patrol(f)
  assert.equal(blocked.status,'blocked')
  assert.equal(f.auto,false)
  assert.deepEqual(blocked.visited,[])
  blocked.resume()
  assert.equal(blocked.status,'blocked')
  f.p=[0,.2,0]
  const unsafe=new Patrol(f)
  unsafe.resume()
  assert.equal(unsafe.status,'unsafe')
  assert.equal(unsafe.safe,false)
  assert.equal(unsafe.complete,false)
  assert.throws(()=>new Patrol(f,'fixed',[0,0]),RangeError)
  assert.throws(()=>new Patrol(f,'fixed',[]),RangeError)
  assert.throws(()=>new Patrol(f,'missing'),RangeError)
})

test('at-rest starts inside a target require only the dwell duration',()=>{
  const f=new Flight(new Airspace([]))
  f.p=plus(MISSIONS[0].target,[.7,0,0])
  const p=f.p
  const run=new Patrol(f,'learned',[0])
  assert.equal(run.events[1].plan.seconds,2)
  runToEnd(run)
  assert.deepEqual(f.p,p)
  assert.ok(Math.abs(run.elapsed-2)<1e-8)
})

test('model uses stop costs and ranks all complete geometric chains',()=>{
  const air=new Airspace(generate(2022).solids)
  const t=route=>estimate(travelModel.weights,features(START,route))
  assert.ok(t([[0,4,5],[0,4,10]])>t([[0,4,10]]))
  const proposal=decide(air,START,[0,1,2,3],'learned')
  const fixed=decide(air,START,[0,1,2,3],'fixed')
  assert.equal(proposal.candidates,24)
  assert.ok(proposal.seconds<=fixed.seconds)
  const plan=decide(air,[1,4,0],[0,1,2,3],'learned')
  assert.ok(new Reach(ball(MISSIONS[plan.order[0]].target,1)).accepts(air,[1,4,0],plan.route))
})

test('C2 handoff replans from its actual stop instead of reusing the centre-to-centre path',()=>{
  const air=new Airspace(generate(40025,2).solids)
  const f=new Flight(air)
  f.p=[.42339,11.7513,21.31722]
  const run=new Patrol(f,'fixed',[1,2])
  while(!run.visited.length&&run.active&&f.time<15)run.step()
  assert.deepEqual(run.visited,[1])
  const stopped=f.p
  const nominal=air.benchmarkRoute(MISSIONS[1].target,MISSIONS[2].target)
  const actual=air.benchmarkRoute(stopped,MISSIONS[2].target)
  assert.notDeepEqual(actual,nominal)
  run.step()
  assert.deepEqual(f.route,actual)
  assert.deepEqual(run.events.filter(e=>e.action==='Reach')[1].position,stopped)
  runToEnd(run)
})
