import test from 'node:test'
import assert from 'node:assert/strict'
import { Airspace, Flight, DT, BUFFER, HULL, magnitude } from '../src/flight.ts'
import { START, MISSIONS, generate, plus, distance, random } from '../src/world.ts'
import { TaskMonitor, ball, box, intersection, union } from '../src/skills.ts'

test('composed goals never bridge a gap in the middle of a hold interval',()=>{
  const left=ball([-2,4,0],1.5),right=box([1,3,-1],[4,5,1])
  const a=[-2,4,0],b=[2,4,0]
  const split=union(left,right)
  assert.equal(split.covers(a,b),false)
  const connected=union(ball([-1,4,0],1.5),ball([1,4,0],1.5))
  assert.equal(connected.covers(a,b),true)
  const limited=intersection(connected,box([-3,2,-1],[1,6,1]))
  assert.equal(limited.covers(a,b),false)
  assert.ok(limited.covers(a,[.8,4,0]))
  const monitor=new TaskMonitor(MISSIONS[0],split)
  monitor.observe(new Airspace([]),a,b,.4,10)
  assert.equal(monitor.held,0)
  assert.equal(monitor.complete,false)
})

test('a safety violation precludes later completion in the same episode',()=>{
  const task=MISSIONS[0]
  const monitor=new TaskMonitor(task)
  const air=new Airspace([{lo:[1,0,1],hi:[2,10,5]}])
  monitor.observe(air,START,task.target,5,4)
  monitor.observe(air,task.target,task.target,0,3)
  assert.ok(!monitor.safe&&!monitor.complete)
})

test('park generation is repeatable and density changes obstacle count',()=>{
  const a=generate(2018)
  assert.deepEqual(a,generate(2018))
  assert.notDeepEqual(a.solids,generate(2019).solids)
  assert.ok(generate(2018,0).solids.length<generate(2018,2).solids.length)
})

test('a swept segment detects a thin crossing between two clear endpoints',()=>{
  const obstacle={lo:[-1,0,7.9],hi:[1,10,7.94]}
  const air=new Airspace([obstacle]),end=[0,4,14]
  assert.ok(air.margin(START)>0&&air.margin(end)>0)
  assert.equal(air.clear(START,end),false)
  assert.equal(air.clear(end,START),false)
  assert.equal(air.clear([2,4,0],[2,4,13]),true)
  assert.equal(air.clear(START,[0,.8,1]),false)
  assert.equal(air.clear(START,[499.5,50,0]),false)
  assert.equal(air.clear(START,[0,100,0]),false)
})

test('hold requires continuous time at low speed inside the goal',()=>{
  const f=new Flight(new Airspace([]))
  f.p=[...f.task.target]
  const half=Math.round(f.task.hold/2/DT)
  for(let i=0;i<half;i++)f.step()
  assert.ok(Math.abs(f.held-f.task.hold/2)<1e-8)
  f.p[0]+=f.task.radius+.01;f.step()
  assert.equal(f.held,0)
  f.p=[...f.task.target];f.v=[0,0,1];f.step()
  assert.equal(f.held,0)
  f.v=[0,0,0]
  for(let i=0;i<2*half-1;i++)assert.equal(f.step(),null)
  assert.equal(f.complete,false)
  assert.equal(f.step(),'complete')
  assert.equal(f.held,f.task.hold)
  assert.equal(f.step(),null)
  f.reset();assert.equal(f.complete,false);assert.equal(f.held,0)
})

test('continuous commands toward wall and ground brake within the allowed region',()=>{
  const air=new Airspace([{lo:[-10,0,14],hi:[10,10,14.1]}])
  const f=new Flight(air)
  for(const command of [[0,0,10],[0,-9,0]]){
    f.reset()
    let braked=false
    for(let i=0;i<600;i++){
      const before=f.p
      f.step(command)
      braked||=f.braking
      assert.ok(air.clear(before,f.p))
      assert.ok(air.margin(f.p)>=0)
    }
    assert.ok(braked)
    assert.ok(air.margin(f.p)<.04)
  }
})

test('all four tasks complete from spawn without leaving free space across seeds and densities',()=>{
  for(const seed of [0,2018,17,91235,4294967295]){
    for(const density of [0,1,2]){
      const air=new Airspace(generate(seed,density).solids)
      const flight=new Flight(air)
      for(let i=0;i<MISSIONS.length;i++){
        flight.reset(i);flight.startAuto()
        for(let j=0;j<3600;j++){
          const before=flight.p
          const event=flight.step()
          assert.ok(air.clear(before,flight.p))
          assert.ok(air.margin(flight.p)>=0)
          if(event)break
        }
        assert.ok(flight.complete,'seed '+seed+' density '+density+' '+flight.task.name)
        assert.ok(flight.inside&&magnitude(flight.v)<=.5&&!flight.auto)
      }
    }
  }
})

test('manual input wins and unavailable routes return blocked',()=>{
  const f=new Flight(new Airspace([]))
  f.startAuto();f.step();assert.ok(f.auto)
  f.step([1,0,0]);assert.ok(!f.auto)
  const p=f.task.target
  f.air=new Airspace([{lo:plus(p,[-1,-1,-1]),hi:plus(p,[1,1,1])}])
  f.reset();f.startAuto()
  assert.equal(f.step(),'blocked')
  assert.ok(!f.auto&&!f.complete)
  assert.equal(distance(f.p,START),0)
})

test('C2 gets a different path when the approach is occupied',()=>{
  const clear=new Airspace(generate(2018,1).solids)
  const occupied=new Airspace(generate(2022,1).solids)
  const target=MISSIONS[1].target
  assert.ok(clear.clear(START,target))
  assert.ok(!occupied.clear(START,target))
  const route=occupied.plan(START,target)
  assert.ok(route.length>1)
  assert.deepEqual(route.at(-1),target)
})

test('spatial hash returns the same Euclidean margin as a full scan',()=>{
  const park=generate(724)
  const air=new Airspace(park.solids)
  const r=random(120)
  for(let i=0;i<100;i++){
    const p=[r()*980-490,r()*98+1,r()*980-490]
    let d=Math.min(500-Math.abs(p[0]),p[1],100-p[1],500-Math.abs(p[2]))
    for(const b of park.solids)
      d=Math.min(d,Math.hypot(...p.map((n,k)=>Math.max(0,n-b.hi[k],b.lo[k]-n))))
    assert.ok(Math.abs(air.margin(p)-(d-HULL-BUFFER))<1e-8)
  }
})
