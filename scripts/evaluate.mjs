import { generate, MISSIONS } from '../src/world.ts'
import { Airspace, Flight, DT } from '../src/flight.ts'
import { parseArgs } from 'node:util'

const {values}=parseArgs({options:{
  seed:{type:'string',default:'2018'},count:{type:'string',default:'1'},
  density:{type:'string',default:'1'}
}})
const seed=Number(values.seed),count=Number(values.count),density=Number(values.density)
if(!Number.isSafeInteger(seed)||seed<0||seed>4294967295||!Number.isSafeInteger(count)||
   count<1||count>10000||![0,1,2].includes(density)){
  throw new Error('seed 0…4294967295, count 1…10000, density 0/1/2')
}
const round=x=>Number(x.toFixed(5))
for(let n=0;n<count;n++){
  const park=generate((seed+n)>>>0,density)
  const air=new Airspace(park.solids)
  const f=new Flight(air)
  for(let i=0;i<MISSIONS.length;i++){
    f.reset(i)
    f.startAuto()
    let minMargin=air.margin(f.p),firstEntry=null,event=null,brakeTicks=0
    for(let tick=0;tick<60/DT&&!event;tick++){
      event=f.step()
      minMargin=Math.min(minMargin,air.margin(f.p))
      if(f.inside&&firstEntry===null)firstEntry=round(f.time)
      if(f.braking)brakeTicks++
    }
    const result={seed:park.seed,density,task:f.task.name,status:event??'timeout',
      elapsed_s:round(f.time),reach_s:firstEntry,stay_s:round(f.held),
      avoid:f.safe,min_sampled_margin_m:round(minMargin),brake_ticks:brakeTicks}
    console.log(JSON.stringify(result))
    if(event!=='complete')process.exitCode=1
  }
}
