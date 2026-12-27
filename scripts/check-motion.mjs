import {writeFileSync} from 'node:fs'
import {AgentRun} from '../src/agent.ts'
import {SceneContext} from '../src/sceneContext.ts'
import {generate} from '../src/world.ts'
import {runProgram} from '../src/program.ts'
import {motionCases,infeasible} from '../tests/fixtures/motion-cases.mjs'
import {expectedObject,referencePoints,measureFlight} from '../tests/fixtures/motion-check.mjs'

const plan=(steps,more=false)=>({name:'run_plan',args:{more,steps}})
const home={op:'home',seconds:1}
const finish={name:'finish_observation',args:{summary:'已按要求留在观察位。'}}
const fly=(point,seconds=.25)=>({op:'flyTo',point,seconds})

export function referenceCalls(ctx,spec,legacy=false){
  const calls=[]
  let steps=[],last
  for(const s of spec.steps){
    if(s.branch){
      calls.push(plan(steps,true))
      steps=[]
    }else if(s.pattern){
      if(legacy){
        const [entry,...rest]=referencePoints(s)
        steps.push(fly(entry),{op:'flyPath',points:rest,speed:spec.speed??6.8,seconds:s.hold??.25})
      }else{
        const {pattern:op,hold,track,...args}=s
        if(track)args.id=expectedObject(ctx,{kind:track,side:'above',rank:1}).id
        steps.push({op,...args,speed:spec.speed??6.8,seconds:hold??.25})
      }
    }else if(s.home)steps.push({op:'home',seconds:Math.max(1,s.hold)})
    else if(s.kind){
      const object=expectedObject(ctx,s)
      last=object.point
      steps.push({op:'inspect',id:object.id,seconds:s.hold,side:s.side})
    }else if(s.offset)steps.push(fly(last.map((n,i)=>n+s.offset[i]),s.hold))
    else if(s.points)steps.push({op:'flyPath',points:s.points,speed:spec.speed??6.8,seconds:s.hold})
    else steps.push(fly(s.point,Math.max(.25,s.hold)))
  }
  calls.push(steps.length?plan(steps):finish)
  return calls
}

export async function replay(ctx,spec,calls,repair=false){
  const [first,...rest]=calls
  const run=await AgentRun.start(ctx,spec.instruction,first,runProgram,true,repair)
  return measureFlight(run,spec,async()=>rest.shift()??{name:'stop_task',args:{reason:'测试动作结束'}})
}

function mutations(ctx,spec,calls){
  const first=calls[0],p=first.args.steps
  const bad=[['只返航',[plan([home])]]]
  if(calls.length===2){
    bad.push(['错误分支',[first,spec.stay?plan([home]):finish]])
    if(spec.steps.length>3)bad.push(['跳过中途停靠',[first,plan([home])]])
    bad.push(['提前决策',[plan([...p,home])]])
    return bad
  }
  if(p.length>1&&p.at(-1).op==='home')bad.push(['漏返航',[plan(p.slice(0,-1))]])
  if(spec.stay)bad.push(['多返航',[plan([...p,home])]])
  const j=p.findIndex(s=>s.seconds>=1&&s.op!=='home')
  if(j>=0)bad.push(['少停留',[plan(p.map((s,i)=>i===j?{...s,seconds:.1}:s))]])
  if(p.length>=3&&p[1].op!=='home'&&!spec.steps[0].pattern)bad.push(['漏停靠',[plan([p[0],...p.slice(2)])]])
  if(p.length>=3&&p[1].op!=='home'&&JSON.stringify(p[0])!==JSON.stringify(p[1])&&!spec.steps[0].pattern)
    bad.push(['顺序颠倒',[plan([p[1],p[0],...p.slice(2)])]])
  const s=p[0]
  if(s.op==='flyTo'){
    const [x,y,z]=s.point
    bad.push(['位置偏移',[plan([fly([x+1,y,z],s.seconds),...p.slice(1)])]])
  }else if(s.op==='inspect'){
    bad.push(['换观察侧',[plan([{...s,side:s.side==='west'?'above':'west'},...p.slice(1)])]])
    bad.push(['坐标到位但镜头未对准',[plan([fly(expectedObject(ctx,spec.steps[0]).point,s.seconds),...p.slice(1)])]])
  }else if(s.op==='flyPath'){
    bad.push(['漏经过点',[plan([{...s,points:s.points.slice(1)},...p.slice(1)])]])
    bad.push(['每点都停',[plan([...s.points.map(point=>fly(point,s.seconds)),...p.slice(1)])]])
  }
  const shape=spec.steps[0]
  if(shape.pattern){
    if(shape.track)bad.push(['未跟踪镜头',[plan([{...s,id:undefined},...p.slice(1)])]])
    if(shape.pattern==='survey')bad.push(['测线方向错误',[plan([{...s,axis:s.axis==='north-south'?'east-west':'north-south'},...p.slice(1)])]])
    if(s.op!=='flyTo'){
      const shifted=structuredClone(s)
      shifted.center[0]+=1
      bad.push(['位置偏移',[plan([shifted,...p.slice(1)])]])
    }
    const altered=shape.pattern==='survey'?{...shape,spacing:shape.spacing*2}:{...shape,clockwise:!shape.clockwise}
    bad.push(['改变航线方向或行距',referenceCalls(ctx,{...spec,steps:[altered,...spec.steps.slice(1)]},s.op==='flyTo')])
    const smaller={...shape,...(shape.pattern==='orbit'?{radius:shape.radius*.8}:{width:shape.width*.75})}
    bad.push(['缩小范围',referenceCalls(ctx,{...spec,steps:[smaller,...spec.steps.slice(1)]},s.op==='flyTo')])
  }
  return bad
}

export async function battery(seed=2018,density=1,legacy=false){
  const ctx=new SceneContext(generate(seed,density))
  const good=[],bad=[],invalid=[],obstructed=[]
  for(const spec of motionCases){
    const calls=referenceCalls(ctx,spec,legacy)
    const flight=await replay(ctx,spec,calls)
    good.push(flight)
    // A fixed coordinate may land on a newly generated vehicle. Record
    // those as grounded separately, never as a successful flight.
    const occupied=spec.steps.flatMap(s=>s.points??(s.point?[s.point]:[])).find(p=>!ctx.air.clear(p,p))
    if(occupied&&!flight.complete&&flight.seconds===0&&flight.samples===0&&flight.error.includes('净空'))
      obstructed.push({id:spec.id,point:occupied})
    for(const [reason,actions] of mutations(ctx,spec,calls)){
      const r=await replay(ctx,spec,actions)
      bad.push({id:spec.id,reason,blocked:!r.complete,visits:r.visits.length,error:r.error})
    }
  }
  for(const [id,instruction] of infeasible){
    const r=await replay(ctx,{id,instruction,steps:[{home:true,point:[0,4,0],hold:1}]},[plan([home])])
    invalid.push({id,blocked:!r.complete,error:r.error})
  }
  const summary={seed,density,valid:good.length,passed:good.filter(g=>g.pass).length,
    faults:bad.length,missed:bad.filter(b=>!b.blocked).length,impossible:invalid.length,falseSuccess:invalid.filter(b=>!b.blocked).length}
  summary.grounded=obstructed.length
  return {summary,obstructed,good,bad,invalid}
}

if(import.meta.main){
  const results=await battery(+(process.argv[3]||2018),+(process.argv[4]||1),process.argv.includes('--legacy'))
  if(process.argv[2])writeFileSync(process.argv[2],JSON.stringify(results,null,2)+'\n')
  console.log(results.summary)
  for(const item of results.good)if(!item.pass)console.log(results.obstructed.some(s=>s.id===item.id)?'grounded':'failed',item.id,item.error)
  console.log('false positives', [...new Set([...results.bad,...results.invalid].filter(b=>!b.blocked).map(b=>b.id))].join(','))
  if(results.summary.valid!==results.summary.passed+results.summary.grounded||results.summary.missed||results.summary.falseSuccess)process.exitCode=1
}
