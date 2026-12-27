import { parseArgs } from 'node:util'
import { generate, random, START } from '../src/world.ts'
import { Flight, Airspace } from '../src/flight.ts'
import { Patrol } from '../src/patrol.ts'
import { POLICIES } from '../src/policy.ts'

const {values}=parseArgs({options:{
  seed:{type:'string',default:'2018'},count:{type:'string',default:'1'},
  density:{type:'string',default:'1'},start:{type:'string',default:'default'},
  policy:{type:'string',default:'all'},trace:{type:'boolean',default:false}
}})
const seed=Number(values.seed),count=Number(values.count)
if(!Number.isInteger(seed)||seed<0||seed+count>4294967296||!Number.isInteger(count)||
   count<1||count>10000||!['0','1','2','all'].includes(values.density)||
   !['default','sample'].includes(values.start)||
   !(values.policy==='all'||Object.hasOwn(POLICIES,values.policy))){
  throw new Error('Invalid --seed, --count, --density, --start or --policy')
}
const densities=values.density==='all'?[0,1,2]:[Number(values.density)]
const policies=values.policy==='all'?Object.keys(POLICIES):[values.policy]
const summary=new Map(policies.map(key=>[key,{success:0,total:0,times:[],decisions:[]}]))
const round=x=>Number(x.toFixed(5))
function position(world){
  if(values.start==='default')return [...START]
  // Reject only points overlapping a static obstacle or a boundary. Never
  // condition sampling on whether a policy or the path planner succeeds.
  const r=random(world.seed^Math.imul(6739,world.density+1))
  const air=new Airspace(world.solids)
  for(let i=0;i<100;i++){
    const p=[round(r()*12-6),round(2+r()*20),round(r()*56-12)]
    if(air.clear(p,p,1.1))return p
  }
  throw new Error('No clear start sampled')
}
function trial(world,p,policy){
  // Separate caches prevent later policies from benefiting from earlier queries.
  const f=new Flight(new Airspace(world.solids))
  f.p=[...p]
  const patrol=new Patrol(f,policy)
  let min=f.air.margin(f.p),brakes=0
  while(patrol.active&&f.time<240){
    patrol.step()
    min=Math.min(min,f.air.margin(f.p))
    if(f.braking)brakes++
  }
  const result=patrol.report()
  const s=summary.get(policy)
  s.total++
  s.decisions.push(...result.decision_ms)
  if(patrol.complete&&patrol.safe){
    s.success++;s.times.push(result.elapsed_s)
  }else process.exitCode=1
  const {events,...brief}=result
  console.log(JSON.stringify({seed:world.seed,density:world.density,start:p,...brief,
    min_sampled_margin_m:round(min),brake_ticks:brakes,
    predicted_s:events.find(e=>e.plan)?.plan.seconds,events:values.trace?events:undefined}))
}
for(let i=0;i<count;i++){
  for(const d of densities){
    const world=generate(seed+i,d),p=position(world)
    // Rotate order to share JIT warm-up and garbage collection effects.
    for(let j=0;j<policies.length;j++)trial(world,p,policies[(i+d+j)%policies.length])
  }
}
for(const [policy,{success,total,times,decisions}] of summary){
  decisions.sort((a,b)=>a-b)
  const p=q=>decisions.length?decisions[Math.ceil(decisions.length*q)-1]:null
  console.error(JSON.stringify({policy,success,total,
    mean_success_s:times.length?round(times.reduce((a,b)=>a+b,0)/times.length):null,
    decision_median_ms:p(.5),decision_p95_ms:p(.95)}))
}
