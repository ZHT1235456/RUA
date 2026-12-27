import {tokens} from './cargo-cases.mjs'
import {distance,START} from '../../src/world.ts'
import {slots} from '../../src/logistics.ts'

// Read the actual inventory snapshots, not model arguments or parsed goals.
export function inspectRun(run,spec){
  const events=run.patrol.events.filter(e=>e.action==='visit')
  const trace=[],queries=[],holds=[],issues=[]
  let rig=run.initialRig
  for(const r of run.records){
    if(r.call.name==='find_cargo'&&r.result?.cargo)queries.push(trace.length)
    for(const [i,m] of r.tasks.entries()){
      const e=events[r.start+i]
      if(!e)continue
      if(m.operation==='hover')holds.push({after:trace.length,held:e.held})
      if(!e.rig)continue
      if(rig.carrying&&!e.rig.carrying){
        const id=rig.carrying,dest=e.rig.places[id]
        if(!slots[dest]||distance(e.position,slots[dest].target)>.015||e.speed>1e-7)issues.push('交接位置或速度')
        trace.push({id,dest})
      }
      rig=e.rig
    }
    if(r.result?.cargo&&r.result.status==='completed'){
      if(r.result.cargo.length!==Object.keys(rig.places).length||
        r.result.cargo.some(item=>rig.places[item.id]!==item.pad))issues.push('复查库存与实测交付不符')
      queries.push(trace.length)
    }
  }
  const wanted=[],stock={...run.initialRig.places}
  for(const token of tokens(spec)){
    if(token.query){
      if(!queries.includes(wanted.length))issues.push('缺少第 '+wanted.length+' 次交付后的查询')
    }else if(token.hold){
      if(!holds.some(h=>h.after===wanted.length&&h.held+1e-6>=token.hold))issues.push('未按要求悬停')
    }else{
      wanted.push(token)
      stock[token.id]=token.dest
    }
  }
  const key=list=>list.map(t=>t.id+'→'+t.dest)
  const compare=list=>(spec.unordered?key(list).sort():key(list)).join(',')
  const {flight:f,patrol:p}=run
  if(compare(trace)!==compare(wanted))issues.push('交付明细')
  if(!p.complete||run.error)issues.push('未完成')
  if(!p.safe||events.some(e=>!e.safe))issues.push('安全状态')
  if(f.rig.carrying||f.rig.attached!==!!spec.keep)issues.push('夹爪或机械臂')
  if(Object.entries(stock).some(([id,pad])=>f.rig.places[id]!==pad))issues.push('最终库存')
  if(distance(f.p,spec.stay?slots[wanted.at(-1).dest].target:START)>.015)issues.push('最终位置')
  return {id:spec.id,pass:!issues.length,complete:p.complete,safe:p.safe,error:run.error,issues,
    trace:key(trace),queries,holds,places:f.rig.places,attached:f.rig.attached,simSeconds:+f.time.toFixed(3)}
}

export async function drive(run,next){
  for(let turn=0;turn<=run.limit;turn++){
    while(run.running&&run.flight.time<600)run.step()
    if(!run.needsDecision||run.flight.time>=600)break
    await run.requestNext(next)
    run.step()
  }
  return run
}
