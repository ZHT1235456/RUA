import test from 'node:test'
import assert from 'node:assert/strict'
import { Airspace, DT, Flight } from '../src/flight.ts'
import { Patrol } from '../src/patrol.ts'
import { SkillCue } from '../src/skillCue.ts'
import { generate } from '../src/world.ts'

const park=new Airspace(generate(2018).solids)

test('idle and free flight stay quiet, and Reach is transient even on a long leg',()=>{
  const f=new Flight(park),cue=new SkillCue()
  f.reset(3)
  for(const input of [[0,0,0],[0,0,2],[0,0,0]]){
    f.step(input);cue.update(f)
    assert.equal(cue.name,null)
  }
  f.startAuto()
  f.step();cue.update(f)
  assert.equal(cue.name,'Reach')
  for(let i=0;i<2/DT;i++){f.step();cue.update(f)}
  assert.ok(f.auto)
  assert.equal(cue.name,null)
  f.manual();f.step();cue.update(f)
  assert.equal(cue.name,null)
})

test('B4 shows one cue per event, and completion clears the hold timer',()=>{
  const f=new Flight(park),cue=new SkillCue(),seen=[]
  f.startAuto()
  for(let i=0;!f.complete&&i<10/DT;i++){
    f.step();cue.update(f)
    if(cue.name!==seen.at(-1))seen.push(cue.name)
    if(cue.name==='Stay')assert.ok(f.held>0&&!f.complete)
  }
  assert.ok(f.complete)
  assert.deepEqual(seen,['Reach',null,'Avoid',null,'Stay',null])
})

test('manual takeover dismisses the cue, then every resumed or new patrol leg can announce itself',()=>{
  const f=new Flight(park),cue=new SkillCue(),run=new Patrol(f)
  const step=()=>{run.step();cue.update(f)}
  step()
  assert.equal(cue.name,'Reach')
  run.takeOver();step()
  assert.equal(cue.name,null)
  run.resume()
  for(let i=0;i<120&&cue.name!=='Reach';i++)step()
  assert.equal(cue.name,'Reach')
  for(let i=0;i<10/DT&&cue.name!=='Stay';i++)step()
  assert.equal(cue.name,'Stay')
  run.takeOver();step()
  assert.equal(cue.name,null)
  run.resume()
  for(let i=0;!run.visited.length&&i<5/DT;i++)step()
  assert.equal(run.visited.length,1)
  step()
  assert.equal(cue.name,'Reach')
  assert.equal(f.task.name,'B5')
})

test('manual emergency braking is visible before the proximity warning and clears at rest',()=>{
  const f=new Flight(new Airspace([])),cue=new SkillCue()
  let early=false
  for(let i=0;i<4/DT;i++){
    f.step(i<1.6/DT?[0,-4.6,0]:[0,0,0])
    cue.update(f)
    if(f.braking){
      assert.equal(cue.name,'Avoid')
      if(cue.margin>.6)early=true
    }
  }
  assert.ok(early&&cue.margin<.6)
  assert.equal(cue.name,null)
})

test('small margin changes cannot keep restarting a warning, but a new approach can',()=>{
  const f=new Flight(new Airspace([])),cue=new SkillCue()
  const read=(height,time)=>{
    f.p=[0,height,0];f.time=time;cue.update(f)
    return cue.name
  }
  assert.equal(read(1.48,0),'Avoid')
  assert.equal(read(1.51,.2),'Avoid')
  assert.equal(read(1.47,1.6),null)
  assert.equal(read(1.52,1.7),null)
  assert.equal(read(1.49,1.8),null)
  assert.equal(read(1.7,2),null)
  assert.equal(read(1.48,3),'Avoid')
})
