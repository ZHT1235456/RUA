import {AgentRun} from '../src/agent.ts'
import {SceneContext} from '../src/sceneContext.ts'
import {generate} from '../src/world.ts'
import {runProgram} from '../src/program.ts'
import {cases,impossible,tokens} from '../tests/fixtures/cargo-cases.mjs'
import {drive,inspectRun} from '../tests/fixtures/cargo-check.mjs'
import {writeFileSync} from 'node:fs'

const scene=new SceneContext(generate(2018))
export function callsFor(spec,steps=tokens(spec)){
  const calls=[]
  let moves=[{op:'attachArm'}]
  function flush(more){
    if(moves.length)calls.push({name:'run_plan',args:{steps:moves,more}})
    moves=[]
  }
  for(const step of steps){
    if(step.query){
      const afterDrop=moves.at(-1)?.op==='unloadCargo'
      flush(true)
      if(!afterDrop)calls.push({name:'find_cargo',args:{}})
    }else if(step.hold)moves.push({op:'hover',seconds:step.hold})
    else moves.push({op:'loadCargo',id:step.id},{op:'unloadCargo',destination:step.dest})
  }
  if(!spec.keep)moves.push({op:'detachArm'})
  if(!spec.stay)moves.push({op:'home',seconds:1})
  flush(false)
  return calls
}

export async function replay(spec,calls=callsFor(spec)){
  const [first,...rest]=calls
  const run=await AgentRun.start(scene,spec.instruction,first,runProgram,true,false,{limit:8})
  await drive(run,async()=>rest.shift()??{name:'stop_task',args:{reason:'测试动作耗尽'}})
  return inspectRun(run,spec)
}

function variants(spec){
  const steps=tokens(spec)
  const wrong=[['漏搬最后一箱',steps.slice(0,-1)]]
  const idx=steps.findIndex(t=>t.query||t.hold)
  if(idx>=0)wrong.push(['跳过查询或悬停',steps.filter((_,i)=>i!==idx)])
  if(!spec.unordered&&steps[0].id&&steps[1]?.id&&steps[0].id!==steps[1].id)
    wrong.push(['前两件乱序',[steps[1],steps[0],...steps.slice(2)]])
  if(steps[0].id&&steps[1]?.id&&steps[0].dest!==steps[1].dest)
    wrong.push(['交换货位',[{...steps[0],dest:steps[1].dest},{...steps[1],dest:steps[0].dest},...steps.slice(2)]])
  if(steps[0].id&&steps[1]?.id&&steps[0].id!==steps[1].id)
    wrong.push(['交换箱号，保持货位顺序',[{...steps[0],id:steps[1].id},{...steps[1],id:steps[0].id},...steps.slice(2)]])
  const extra=['C01','C02','C03'].find(id=>!steps.some(t=>t.id===id))
  if(extra&&steps[0].id)wrong.push(['换成别的箱子',[{...steps[0],id:extra},...steps.slice(1)]])
  const plan=wrong.filter(([,s])=>s.some(t=>!t.query)||!spec.stay).map(([name,s])=>[name,callsFor(spec,s)])
  if(spec.keep)plan.push(['错误拆臂',callsFor({...spec,keep:false})])
  if(spec.stay)plan.push(['错误返航',callsFor({...spec,stay:false})])
  if(spec.instruction.includes('否则'))plan.push(['错误分支',callsFor(spec,[...steps.slice(0,-1),{...steps.at(-1),dest:'A'}])])
  return plan
}

export async function battery(){
  const good=[],faults=[],blocked=[]
  for(const spec of cases){
    good.push(await replay(spec))
    for(const [name,calls] of variants(spec)){
      const result=await replay(spec,calls)
      faults.push({id:spec.id,name,blocked:!result.complete,reason:result.error})
    }
  }
  for(const [id,instruction] of impossible){
    const spec={id,instruction,route:'1A 2B'}
    const result=await replay(spec)
    blocked.push({id,blocked:!result.complete,reason:result.error})
  }
  const summary={valid:good.length,passed:good.filter(g=>g.pass).length,
    faults:faults.length,missed:faults.filter(f=>!f.blocked).length,
    impossible:blocked.length,falseSuccess:blocked.filter(b=>!b.blocked).length}
  return {summary,good,faults,blocked}
}

if(import.meta.main){
  const out=await battery()
  if(process.argv[2])writeFileSync(process.argv[2],JSON.stringify(out,null,2)+'\n')
  console.log(out.summary)
  for(const g of out.good)if(!g.pass)console.log(g.id,g.error,g.issues)
  for(const f of [...out.faults,...out.blocked])if(!f.blocked)console.log('false success',f.id,f.name??'')
  if(out.summary.valid!==out.summary.passed||out.summary.missed||out.summary.falseSuccess)process.exitCode=1
}
