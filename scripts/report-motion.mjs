// Rebuild the field guide and self-contained telemetry viewer. Offline only.
import {readFileSync,writeFileSync} from 'node:fs'
import assert from 'node:assert/strict'
import {AgentRun} from '../src/agent.ts'
import {generate} from '../src/world.ts'
import {SceneContext} from '../src/sceneContext.ts'
import {readMotionGoal} from '../src/motionGoal.ts'
import {runProgram} from '../src/program.ts'
import {motionCases,infeasible} from '../tests/fixtures/motion-cases.mjs'
import {measureFlight} from '../tests/fixtures/motion-check.mjs'
import {referenceCalls} from './check-motion.mjs'
import {groups} from './motion-catalog.mjs'

const folder=new URL('../docs/motion/',import.meta.url)
const read=name=>JSON.parse(readFileSync(new URL(name+'.json',folder),'utf8'))
const save=(name,data)=>writeFileSync(new URL(name,folder),data)
const ctx=new SceneContext(generate(2018))
const rounded=n=>Math.round(n*100)/100
const after=[...read('live-retest').results,...read('live-extra').results]
const before=read('live-before').results
const reference=read('reference-after').good
const items=[]
const guide=['# 飞行指令手册','',
  '默认园区使用种子 2018、标准密度，起点为 [0, 4, 0]。坐标按 [东向距离, 离地高度, 北向距离] 排列，单位为米。直接复制表中指令即可使用。',
  '','[交互回放](flights.html)可按任务切换轨迹、速度和高度。[测试说明](README.md)列出了云端请求、工具回放和本地验证的区别。',
  '','用时取自参考计划的实际仿真时钟，不含网络等待。表中“已完成”仅表示有一次完整的 DeepSeek 调用记录通过了测量。其余指令也经过本地控制器验证。',
  '','更换园区后请以实际净空为准。种子 2026 的高密度园区内，一辆货车占用了 [0, 4, 22] 和 [0, 4, 24] 附近的空间，“去程快回程慢”和“低空往返三趟”会在起飞前停止。','']

async function trace(spec,calls,source,stored){
  const [first,...rest]=calls
  // Before-fix tool output has no trajectory-level goal contract. Only use
  // its replay if it reproduces the original telemetry, including duration.
  const old=source==='before'
  const run=await AgentRun.start(ctx,old?'':spec.instruction,first,runProgram,true,true)
  const track=[]
  let tick=0
  const r=await measureFlight(run,spec,async()=>rest.shift()??{name:'stop_task',args:{reason:'记录止于第二次调用'}},(f,v)=>{
    if(tick++%12===0)track.push([...f.p.map(rounded),rounded(v),f.mission])
  })
  assert.equal(rest.length,0)
  assert.equal(r.pass,stored.pass,spec.id+' '+source+' '+r.issues)
  assert.deepEqual(r.visits,stored.visits)
  if(source!=='after'||spec.steps[0].pattern!=='orbit'){
    assert.equal(r.seconds,stored.seconds,spec.id+' duration')
    assert.ok(Math.abs(r.distance-stored.distance)<.01,spec.id+' distance')
    assert.ok(Math.abs(r.maxSpeed-stored.maxSpeed)<.01,spec.id+' peak speed')
  }
  const stops=run.patrol.events.filter(e=>e.action==='visit').map((v,i)=>({
    t:rounded(v.t),held:v.held,title:run.patrol.missions[i].title,id:v.sight?.id,
    speed:run.patrol.motions[i].speed,point:v.position.map(rounded)
  }))
  const cap=spec.steps.map(s=>s.speed).filter(Boolean)
  return {track,stops,cap:cap.length?cap:undefined,seconds:r.seconds,distance:r.distance,peak:r.maxSpeed,
    clearance:r.minClearance,height:r.maxHeight,issues:r.issues,pattern:r.pattern,branch:r.branch,
    locked:r.locked,trackingTicks:r.trackingTicks,pass:r.pass,tools:calls.map(c=>c.name)}
}

for(const group of groups){
  guide.push('## '+group.title,'','| 用途 | 可复制的指令 | 仿真用时 | 云端实测 |','| --- | --- | ---: | --- |')
  for(const [id,title] of group.items){
    const spec=motionCases.find(c=>c.id===id)
    assert.ok(spec,id)
    const original=before.find(r=>r.id===id)
    const revised=after.find(r=>r.id===id)
    const ref=reference.find(r=>r.id===id)
    const runs={local:await trace(spec,referenceCalls(ctx,spec),'local',ref)}
    if(original)runs.before=await trace(spec,original.calls,'before',original)
    if(revised)runs.after=await trace(spec,revised.calls,'after',revised)
    const item={title,id,category:group.title,text:spec.instruction,speed:spec.speed,ceiling:spec.ceiling,runs}
    items.push(item)
    guide.push('| ['+title+'](flights.html#'+id+') | '+spec.instruction+' | '+ref.seconds.toFixed(1)+' 秒 | '+
      (revised?.pass?'已完成':revised?'请求用完，未完成':'未调用')+' |')
  }
  guide.push('')
}
assert.equal(new Set(items.map(c=>c.id)).size,motionCases.length)
guide.push('## 起飞前应当拦下的指令','','以下指令用于验证提示与拒飞。默认园区中可以在发出生成请求之前识别。','',
  '| 指令 | 本地检查结果 |','| --- | --- |')
for(const [,text] of infeasible){
  const issue=readMotionGoal(text,ctx)?.issue
  assert.ok(issue,text)
  guide.push('| '+text+' | '+issue+' |')
}
save('instructions.md',guide.join('\n')+'\n')
const solids=ctx.park.solids.filter(b=>b.lo[0]<100&&b.hi[0]>-100&&b.lo[2]<100&&b.hi[2]>-100)
  .map(b=>[...b.lo,...b.hi].map(rounded))
const payload=JSON.stringify({items,solids}).replace(/</g,'\\u003c')
const template=readFileSync(new URL('motion-viewer.html',import.meta.url),'utf8')
const viewer=readFileSync(new URL('motion-viewer.js',import.meta.url),'utf8')
save('flights.html',template.replace('<!--MEASURED_DATA-->',()=>payload).replace('/* VIEWER */',()=>viewer))
console.log(items.length,'commands,',items.reduce((n,i)=>n+Object.keys(i.runs).length,0),'traces,',solids.length,'local solids')
