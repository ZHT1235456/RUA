import test from 'node:test'
import assert from 'node:assert/strict'
import { Experiment } from '../src/experiment.ts'
import { Airspace, DT } from '../src/flight.ts'
import { generate, MISSIONS } from '../src/world.ts'

const park=generate(2018)
const air=new Airspace(park.solids)

function finish(exp){
  for(let i=0;exp.running&&i<90/DT;i++)exp.step()
  assert.equal(exp.running,false)
}

test('an explicitly started offline run visits all four stops and ends its recording',()=>{
  const exp=new Experiment(air)
  assert.equal(exp.patrol.policy,'learned')
  assert.ok(exp.patrol.active&&exp.flight.auto)
  assert.equal(exp.cue.name,'Reach')
  assert.equal(exp.samples[0][0],0)
  finish(exp)
  const report=exp.report(park)
  const run=report.patrols[0]
  assert.equal(run.status,'complete')
  assert.deepEqual(run.visited,['B4','B5','C2','A1'])
  assert.ok(run.safe&&report.samples.every(row=>row[15]===1&&row[16]===1))
  assert.deepEqual(run.events.map(e=>e.action),['begin',...run.visited.flatMap(()=>['Reach','Stay','visit']),'complete'])
  assert.ok(Math.abs(run.elapsed_s-report.samples.at(-1)[0])<.00001)
  assert.equal(exp.cue.name,null)
  assert.deepEqual(exp.flight.v,[0,0,0])
  const last=[exp.flight.time,...exp.flight.p,exp.samples.length]
  for(let i=0;i<5/DT;i++)exp.step()
  assert.deepEqual([exp.flight.time,...exp.flight.p,exp.samples.length],last)
})

test('every single-target experiment also runs without a separate start command',()=>{
  for(const [i,target] of MISSIONS.entries()){
    const exp=new Experiment(air,'fixed',i)
    assert.equal(exp.patrol.current,i)
    finish(exp)
    assert.deepEqual(exp.patrol.visited,[i])
    assert.ok(exp.flight.complete&&exp.patrol.safe)
    const report=exp.report(park)
    assert.equal(report.task.name,target.name)
    assert.deepEqual(report.patrols,[])
    assert.ok(report.samples.every(row=>row[14]===i&&row[15]===0))
  }
})

test('a blocked command triggers braking and a single autonomous replan from the stop',()=>{
  const exp=new Experiment(new Airspace([]),'fixed',0)
  // Inject a stale waypoint below the floor after route validation.
  exp.flight.route=[[0,-1,0]]
  finish(exp)
  const events=exp.patrol.events
  assert.deepEqual(events.map(e=>e.action),['begin','Reach','blocked','resume','Reach','Stay','visit','complete'])
  assert.deepEqual(events[2].position,events[4].position)
  assert.equal(events[4].speed,0)
  assert.ok(exp.patrol.safe&&exp.samples.every(row=>row[2]>.9))
})

test('a persistent obstruction never starts an endless retry or counts a skipped station',()=>{
  const exp=new Experiment(new Airspace([]))
  for(let i=0;exp.running&&i<20/DT;i++){
    exp.flight.route=[[0,-1,0]]
    exp.step()
  }
  assert.equal(exp.running,false)
  assert.equal(exp.patrol.status,'blocked')
  assert.equal(exp.patrol.events.filter(e=>e.action==='resume').length,1)
  assert.deepEqual(exp.patrol.visited,[])
  assert.deepEqual(exp.flight.v,[0,0,0])
})

test('an unsafe start is terminal and cannot be counted as a visit',()=>{
  const exp=new Experiment(new Airspace([{lo:[-1,3,-1],hi:[1,5,1]}]))
  exp.step()
  assert.equal(exp.patrol.status,'unsafe')
  assert.equal(exp.running,false)
  assert.equal(exp.samples.length,1)
  assert.equal(exp.samples[0][16],0)
  assert.deepEqual(exp.patrol.visited,[])
})
