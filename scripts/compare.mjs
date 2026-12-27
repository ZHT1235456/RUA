// Pair by world AND starting point, keeping incomplete runs in the denominators.
import { readFileSync } from 'node:fs'
import { POLICIES } from '../src/policy.ts'

const path=process.argv[2]??new URL('../docs/patrol.jsonl',import.meta.url)
const rows=readFileSync(path,'utf8').trim().split(/\r?\n/).map(line=>JSON.parse(line))
const cases=new Map()
for(const row of rows){
  const key=JSON.stringify([row.seed,row.density,row.start])
  if(!cases.has(key))cases.set(key,new Map())
  const group=cases.get(key)
  if(!Object.hasOwn(POLICIES,row.policy)||group.has(row.policy))throw new Error('Unexpected policy or duplicate '+key)
  group.set(row.policy,row)
}
const round=n=>Number(n.toFixed(6))
const mean=values=>values.length?round(values.reduce((sum,n)=>sum+n,0)/values.length):null
const success=row=>row.safe&&row.status==='complete'&&row.visited.length===row.requested.length&&
  row.requested.every(id=>row.visited.includes(id))
for(const policy of Object.keys(POLICIES)){
  let wins=0,ties=0,losses=0
  const slower=[],times=[],timings=[],deltas=[]
  for(const group of cases.values()){
    const row=group.get(policy),model=group.get('learned')
    if(!row||!model)throw new Error('Compare requires all four policies for each start')
    timings.push(...row.decision_ms)
    if(!success(row))continue
    times.push(row.elapsed_s)
    if(!success(model)||policy==='learned')continue
    const d=round(row.elapsed_s-model.elapsed_s)
    deltas.push(d)
    if(d>0)wins++
    else if(d===0)ties++
    else{
      losses++
      slower.push({seed:row.seed,density:row.density,slower_by_s:-d})
    }
  }
  timings.sort((a,b)=>a-b)
  const quantile=q=>timings[Math.ceil(q*timings.length)-1]??null
  console.log(JSON.stringify({policy,scenarios:cases.size,success:times.length,mean_success_s:mean(times),
    decision_median_ms:quantile(.5),decision_p95_ms:quantile(.95),
    learned_vs_policy:policy==='learned'?undefined:{
      paired_successes:deltas.length,wins,ties,losses,mean_saved_s:mean(deltas),slower
    }}))
}
