// Exercise the two mission formats and the actual flight loop without a cloud request.
import assert from 'node:assert/strict'
import { AgentRun } from '../src/agent.ts'
import { SceneContext } from '../src/sceneContext.ts'
import { runProgram } from '../src/program.ts'
import { generate, START, distance } from '../src/world.ts'

const seeds=[1,7,42,106,2018,2024,2026,4321,9204,712305]
const densities=[0,1,2]
let flights=0,ticks=0,pairs=0
const targets=new Set(),thirdTruckTargets=new Set()

for(const seed of seeds)for(const density of densities){
  const scene=new SceneContext(generate(seed,density))
  // The loading van and the next nearest truck are fixed. Keep both two-vehicle
  // checks and include the third truck so the observation point varies by park.
  for(const [kind,noun,count] of [['forklift','叉车',2],['truck','货车',2],['truck','货车',3]]){
    const instruction=`找到距离起点最近的${count===2?'两':'三'}辆${noun}，分别检查三秒，然后返回起点。`
    const ordered=scene.objects.filter(o=>o.kind===kind)
      .sort((a,b)=>distance(a.center,START)-distance(b.center,START)).slice(0,count)
    const calls=[
      {name:'run_plan',args:{steps:[
        {op:'inspectNearest',kind,count,seconds:3,side:'auto'},
        {op:'home',seconds:1}
      ],more:false}},
      {name:'run_program',args:{code:`inspectNearest("${kind}", ${count}, 3)\nhome()`,more:false}}
    ]
    let samples
    for(const call of calls){
      const label=JSON.stringify({seed,density,kind,count,tool:call.name})
      const run=await AgentRun.start(scene,instruction,call,runProgram,true,false)
      assert.equal(run.error,'',label+' '+run.error)
      assert.equal(run.flight.time,0,label)
      assert.deepEqual(run.patrol.visited,[],label)
      const evidence=run.records[0].preview
      assert.equal(evidence.actions,count+1,label)
      assert.ok(evidence.goal&&evidence.min_margin_m>=0,label)
      assert.deepEqual(run.patrol.missions.slice(0,count).map(m=>m.objectId),ordered.map(o=>o.id),label)
      assert.deepEqual(run.patrol.missions.at(-1).target,START,label)
      targets.add(JSON.stringify(run.patrol.missions.map(m=>m.target)))
      if(kind==='truck'&&count===3)thirdTruckTargets.add(JSON.stringify(run.patrol.missions[2].target))
      let steps=0
      while(run.running&&steps<=evidence.ticks){run.step();steps++}
      assert.equal(steps,evidence.ticks,label)
      assert.equal(run.error,'',label+' '+run.error)
      assert.ok(run.patrol.safe&&run.patrol.complete,label)
      assert.equal(run.patrol.visited.length,count+1,label)
      assert.equal(Number(run.flight.time.toFixed(3)),evidence.duration_s,label)
      if(samples)assert.deepEqual(run.samples,samples,label)
      samples=run.samples
      ticks+=steps
      flights++
    }
    pairs++
  }
}
assert.ok(thirdTruckTargets.size>1,'The third truck must have different observation points across scenes')
assert.ok(targets.size>2,'The tested scenes must include different target locations')
console.log(JSON.stringify({scenes:seeds.length*densities.length,flights,matching_pairs:pairs,
  target_groups:targets.size,ticks,cloud_requests:0}))
