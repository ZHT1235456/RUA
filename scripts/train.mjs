import { writeFileSync } from 'node:fs'
import { parseArgs } from 'node:util'
import { Airspace, DT, Flight } from '../src/flight.ts'
import { generate, MISSIONS, random } from '../src/world.ts'
import { estimate, features, knots } from '../src/travel.ts'

const {values}=parseArgs({options:{
  seed:{type:'string',default:'10000'},count:{type:'string',default:'60'}
}})
const seed=Number(values.seed),count=Number(values.count)
if(!Number.isInteger(seed)||seed<0||!Number.isInteger(count)||count<3||count>1000||
   seed+count+12>4294967296)throw new Error('Expected uint32 seed and count between 3 and 1000')

// Training labels are measured flight times up to the start of the successful
// dwell, not distance estimates from the same planner.
function collect(first,n){
  const rows=[]
  let rejected=0,alreadyInside=0
  for(let i=0;i<n;i++){
    const world=generate(first+i,i%3),r=random((first+i)^0x6b1436af)
    const air=new Airspace(world.solids)
    const f=new Flight(air)
    for(let j=0;j<24;j++){
      const target=Math.floor(r()*MISSIONS.length),goal=MISSIONS[target].target
      // Short terminal approaches, ground-level lanes and elevated starts.
      const scale=j%3===0?.2+r()*8:0
      const p=scale?goal.map(x=>x+(r()*2-1)*scale):
        [r()*14-7,2+r()*(j%3===1?4:24),r()*65-15]
      if(!air.clear(p,p,1.1)){rejected++;continue}
      f.reset(target);f.p=p
      // Staying in place has zero travel time by construction, with no
      // regression call. Keep these cases out of both motion datasets.
      if(f.inside){alreadyInside++;continue}
      const route=air.benchmarkRoute(p,goal)
      if(!f.follow(route)){rejected++;continue}
      for(let k=0;k<60/DT;k++)if(f.step())break
      if(!f.complete||!f.safe){rejected++;continue}
      rows.push({x:features(p,route),y:f.time-f.task.hold})
    }
  }
  return {rows,rejected,alreadyInside}
}

// Ridge regression via Cholesky factorization of the small normal matrix.
function fit(rows,lambda){
  const n=rows[0].x.length
  const a=Array.from({length:n},()=>new Float64Array(n))
  const b=new Float64Array(n)
  for(const {x,y} of rows){
    for(let i=0;i<n;i++){
      b[i]+=x[i]*y
      for(let j=0;j<=i;j++)a[i][j]+=x[i]*x[j]
    }
  }
  for(let i=0;i<n;i++){
    if(i>0)a[i][i]+=lambda
    for(let j=0;j<=i;j++){
      let s=a[i][j]
      for(let k=0;k<j;k++)s-=a[i][k]*a[j][k]
      a[i][j]=j===i?Math.sqrt(s):s/a[j][j]
    }
    for(let k=0;k<i;k++)b[i]-=a[i][k]*b[k]
    b[i]/=a[i][i]
  }
  for(let i=n-1;i>=0;i--){
    for(let k=i+1;k<n;k++)b[i]-=a[k][i]*b[k]
    b[i]/=a[i][i]
  }
  if(!b.every(Number.isFinite))throw new Error('Ill-conditioned regression')
  return Array.from(b,x=>Number(x.toFixed(10)))
}
const train=collect(seed,count),valid=collect(seed+count,12),lambda=.001
const weights=fit(train.rows,lambda)
const errors=valid.rows.map(({x,y})=>Math.abs(estimate(weights,x)-y)).sort((a,b)=>a-b)
const model={
  version:1,kind:'travel-time-ridge',knots,weights,lambda,
  train:{firstSeed:seed,seeds:count,examples:train.rows.length,rejected:train.rejected,alreadyInside:train.alreadyInside},
  validation:{firstSeed:seed+count,seeds:12,examples:errors.length,rejected:valid.rejected,
    alreadyInside:valid.alreadyInside,
    maeSeconds:Number((errors.reduce((a,b)=>a+b,0)/errors.length).toFixed(6)),
    p95Seconds:Number(errors[Math.ceil(errors.length*.95)-1].toFixed(6))}
}
writeFileSync(new URL('../src/travel-model.json',import.meta.url),JSON.stringify(model,null,2)+'\n')
console.log(JSON.stringify(model,null,2))
