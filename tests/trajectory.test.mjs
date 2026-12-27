import test from 'node:test'
import assert from 'node:assert/strict'
import { Airspace, DT } from '../src/flight.ts'
import { START, distance, generate } from '../src/world.ts'
import { statistics } from '../src/rrtStar.ts'
import { smoothPath, certified, positionAt, derivative, planMotion } from '../src/trajectory.ts'
import { AgentRun } from '../src/agent.ts'
import { runProgram } from '../src/program.ts'
import { SceneContext } from '../src/sceneContext.ts'
import { callTrace } from '../src/callTrace.ts'
import { Avoid } from '../src/skills.ts'

const goal=[0,4,33]
const park=new SceneContext(generate(2022))
const flying=(points,speed=4,hold=1)=>({name:'fly_path',args:{points,speed_mps:speed,hold_s:hold,more:false}})
const launch=(call,scene=park)=>AgentRun.start(scene,'',call,runProgram,true,false)
function advance(run){
  run.step()
  while(run.running&&run.flight.time<200)run.step()
  assert.ok(run.patrol.complete&&run.patrol.safe,run.error)
  assert.equal(run.error,'')
}
function continuity(path){
  let incoming=[0,0,0],previous=path.knots[0]
  for(const p of path.pieces){
    const v=derivative(p.control,p.duration),a=derivative(v,p.duration)
    assert.deepEqual(p.control[0],previous)
    assert.ok(distance(v[0],incoming)<1e-8)
    assert.ok(Math.hypot(...a[0])<1e-8&&Math.hypot(...a.at(-1))<1e-8)
    incoming=v.at(-1)
    previous=p.control.at(-1)
  }
  assert.ok(Math.hypot(...incoming)<1e-8)
  assert.deepEqual(previous,path.knots.at(-1))
}
test('RRT* rewires a seeded tree and reproduces a safe 3D detour through staggered walls',()=>{
  const air=new Airspace([{lo:[-5,0,4],hi:[1,19,6]},{lo:[-1,0,12],hi:[5,19,15]}])
  const stats=statistics()
  const route=air.plan(START,goal,stats)
  assert.ok(!air.clear(START,goal)&&route.length>1&&stats.nodes>2&&stats.rewires>0)
  assert.deepEqual(air.plan(START,goal),route)
  assert.ok(route.every((p,i)=>air.clear(i?route[i-1]:START,p)))
  const motion=planMotion(air,START,{target:goal})
  assert.deepEqual(motion.knots,[START,...route])
  continuity(motion)
  assert.ok(motion.pieces.every(p=>certified(air,p.control)))
  let prev=START
  for(let tick=1;tick<=Math.ceil(motion.duration/DT);tick++){
    const p=positionAt(motion,tick*DT)
    assert.ok(Avoid.admissible(air,prev,p.map((v,i)=>(v-prev[i])/DT),DT))
    prev=p
  }
  const free=planMotion(new Airspace([]),START,{target:goal})
  assert.equal(free.stats.iterations,0)
  assert.equal(free.pieces.length,1)
  assert.ok(Math.abs(free.length-33)<1e-6)
})
test('polynomial smoothing contracts colliding tangents and preserves C2 joins',()=>{
  const air=new Airspace([{lo:[-2,0,3.5],hi:[-1.4,6,5]}])
  const knots=[START,[0,4,8],[8,4,8]]
  const unguarded=smoothPath(new Airspace([]),knots,4)
  assert.equal(certified(air,unguarded.pieces[0].control),false)
  const path=smoothPath(air,knots,4)
  assert.ok(path.pieces.every(p=>certified(air,p.control)))
  assert.ok(Math.hypot(...derivative(path.pieces[0].control,path.pieces[0].duration).at(-1))>.01)
  continuity(path)
  assert.deepEqual(positionAt(path,path.pieces[1].start),knots[1])
  assert.deepEqual(positionAt(path,path.duration),knots.at(-1))
})
test('an obstructed segment, successful planning query and actual flight use the same geometry',async()=>{
  const run=await launch({name:'check_segment',args:{point:goal}})
  assert.equal(run.feedback()[0].result.reachable,false)
  await run.requestNext(async()=>({name:'check_route',args:{point:goal,speed_mps:4}}))
  run.step()
  const read=run.feedback()[1].result
  assert.equal(read.reachable,true)
  assert.ok(read.length_m>33&&read.routing.rewires>0&&read.routing.nodes>0)
  assert.deepEqual(read.knots.at(-1),goal)
  assert.equal(run.flight.time,0)
  assert.deepEqual(run.samples,[])
  await run.requestNext(async(_,snapshot,history)=>{
    assert.equal(history.length,2)
    assert.equal(snapshot.state.elapsed_s,0)
    return flying([goal])
  })
  advance(run)
  assert.deepEqual(run.records[2].preview.routing,read.routing)
  assert.match(callTrace(run)[2].evidence,/RRT\*.*五次多项式/)
  assert.equal(run.report(park.park).trajectories.length,1)
})
test('direct, plan and sandbox path tools agree and fly through knots without early dwell on a closed loop',async()=>{
  const points=[[2,8,0],[2,8,8],[0,8,8],START]
  const runs=await Promise.all([
    launch(flying(points,3)),
    launch({name:'run_plan',args:{steps:[{op:'flyPath',points,speed:3,seconds:1}],more:false}}),
    launch({name:'run_program',args:{code:'const a=offset(start,[2,4,0]);if(distance(a,start)>1)flyPath([a,[2,8,8],[0,8,8],start],3,1)',more:false}})
  ])
  for(const run of runs){
    assert.equal(run.error,'')
    const path=run.patrol.motions[0]
    continuity(path)
    assert.deepEqual(path.knots,[START,...points])
    let prevSpeed=[0,0,0],through=false
    while(run.running&&run.flight.time<90){
      run.step()
      const {p,v,time,held}=run.flight
      if(time+1e-8<path.duration)assert.equal(held,0)
      if(distance(p,points[1])<.03&&Math.hypot(...v)>.1)through=true
      assert.ok(Math.hypot(...v)<=3+1e-7)
      assert.ok(distance(prevSpeed,v)/DT<=5.5+1e-6)
      prevSpeed=v
    }
    assert.ok(through&&run.patrol.safe&&run.patrol.complete)
    assert.equal(run.patrol.visited.length,1)
    assert.equal(run.feedback()[0].result.held_s,1)
    assert.deepEqual(run.samples,runs[0].samples)
  }
})
test('a sealed wall or invalid waypoint rejects the whole batch without motion',async()=>{
  const wall=new SceneContext({seed:1,density:1,tiles:[],solids:[{lo:[-500,0,5],hi:[500,100,6]}]})
  for(const call of [flying([[0,4,10]]),flying([[1,4,3],[0,4,5]]),flying([]),flying([START],7),
    flying([START],.2),flying([[1,2]]),flying(Array(33).fill(START))]){
    const run=await launch(call,wall)
    assert.ok(run.error)
    assert.equal(run.flight.time,0)
    assert.equal(run.patrol.missions.length,0)
    assert.equal(run.samples.length,0)
  }
})
