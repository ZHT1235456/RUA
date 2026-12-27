// No production instruction matching is imported here. Compare measured
// controller samples, arrival events and locked camera IDs to hand-written
// expectations. A model summary or predicted path never earns a visit.
import {START,distance} from '../../src/world.ts'
import {DT} from '../../src/flight.ts'

export function expectedObject(ctx,step){
  const o=ctx.objects.filter(o=>o.kind===step.kind)
    .sort((a,b)=>distance(a.center,START)-distance(b.center,START))[step.rank-1]
  const p=o.center.slice()
  const [i,s]={east:[0,1],west:[0,-1],above:[1,1],below:[1,-1],north:[2,1],south:[2,-1]}[step.side]
  p[i]+=s*(o.size[i]/2+2.25)
  if(i!==1)p[1]=Math.max(3,p[1])
  return {id:o.id,point:p}
}

export function referencePoints(step){
  const [x,y,z]=step.center
  if(step.pattern==='orbit'){
    return Array.from({length:16*step.turns+1},(_,i)=>{
      const a=2*Math.PI*i/16*(step.clockwise?1:-1)
      return [x+step.radius*Math.sin(a),y,z+step.radius*Math.cos(a)]
    })
  }
  const w=step.width/2,d=step.depth/2
  if(step.pattern==='perimeter'){
    const corners=[[x-w,y,z-d],[x-w,y,z+d],[x+w,y,z+d],[x+w,y,z-d],[x-w,y,z-d]]
    return step.clockwise?corners:corners.reverse()
  }
  const ns=step.axis==='north-south'
  const intervals=Math.ceil((ns?step.width:step.depth)/step.spacing)
  return Array.from({length:intervals+1},(_,i)=>{
    if(ns){
      const at=x-w+i*step.width/intervals
      return [[at,y,z-(i%2?-d:d)],[at,y,z+(i%2?-d:d)]]
    }
    const at=z-d+i*step.depth/intervals
    return [[x-(i%2?-w:w),y,at],[x+(i%2?-w:w),y,at]]
  }).flat()
}

function checkPattern(step,samples){
  const [x,y,z]=step.center
  const metrics={}
  if(step.pattern==='orbit'){
    const inRing=p=>Math.abs(p[1]-y)<.08&&Math.abs(Math.hypot(p[0]-x,p[2]-z)-step.radius)<Math.max(.15,.015*step.radius)
    let angle=0,best=0,last
    for(const {p} of samples){
      if(!inRing(p)){last=undefined;angle=0;continue}
      const a=Math.atan2(p[0]-x,p[2]-z)
      if(last!==undefined){
        const change=Math.atan2(Math.sin(a-last),Math.cos(a-last))
        angle=Math.max(0,angle+(step.clockwise?1:-1)*change)
        best=Math.max(best,angle)
      }
      last=a
    }
    metrics.turns=+(best/(Math.PI*2)).toFixed(3)
    metrics.ok=best>=Math.PI*2*step.turns-.008&&best<=Math.PI*2*(step.turns+.03)
    return metrics
  }
  const points=referencePoints(step)
  // No corner was prescribed as the entry. Accept rotations of a perimeter
  // and either direction for the first east-west sweep.
  const choices=step.pattern==='perimeter'?points.slice(0,4).map((_,k)=>points.map((_,i)=>points[(k+i)%4])):
    [[1,1],[-1,1],[1,-1],[-1,-1]].map(([a,b])=>points.map(p=>[x+(p[0]-x)*a,y,z+(p[2]-z)*b]))
  metrics.edges=0
  metrics.ok=false
  for(const route of choices){
    let index=0,previous=0,bound=0
    for(const [i,to] of route.entries()){
      while(index<samples.length&&distance(samples[index].p,to)>.04)index++
      if(index===samples.length)break
      while(index+1<samples.length&&distance(samples[index+1].p,to)<=distance(samples[index].p,to))index++
      if(i){
        const normal=route[i-1][0]===to[0]?0:2
        for(let j=previous;j<=index;j++){
          const p=samples[j].p
          bound=Math.max(bound,Math.abs(y-p[1]),Math.abs(x-p[0])-step.width/2,Math.abs(z-p[2])-step.depth/2,
            Math.abs(p[normal]-to[normal]))
        }
      }
      previous=index++
      if(i>=metrics.edges){
        metrics.edges=i
        metrics.deviation=+bound.toFixed(4)
      }
      if(i===route.length-1&&bound<.09)metrics.ok=true
    }
    if(metrics.ok)break
  }
  return metrics
}

export async function measureFlight(run,spec,next,trace){
  let min=Infinity,peak=0,high=0,length=0
  const samples=[],f=run.flight,ctx=run.scene
  const tracking=spec.steps.find(s=>s.track)
  const target=tracking&&expectedObject(ctx,{kind:tracking.track,side:'above',rank:1})
  let locked=0,trackingTicks=0
  trace?.(f,0)
  function tick(){
    const t=f.time,p=f.p
    run.step()
    if(f.time===t)return
    const v=distance(p,f.p)/DT
    peak=Math.max(peak,v);high=Math.max(high,f.p[1]);length+=distance(p,f.p)
    min=Math.min(min,f.air.margin(f.p))
    samples.push({p:f.p,v,t:f.time})
    trace?.(f,v)
    if(target&&f.task.operation==='orbit'){
      trackingTicks++
      const center=ctx.object(target.id).center
      const [x,y,z]=center.map((n,i)=>n-f.p[i])
      const {pitch,yaw}=f.gimbal
      const cosine=(x*Math.sin(yaw)*Math.cos(pitch)+y*Math.sin(pitch)+z*Math.cos(yaw)*Math.cos(pitch))/Math.hypot(x,y,z)
      if(f.gimbal.locked&&f.task.objectId===target.id&&cosine>1-1e-9)locked++
    }
  }
  for(let i=0;i<=run.limit;i++){
    while(run.running&&f.time<900)tick()
    if(!run.needsDecision||run.error||f.time>=900)break
    await run.requestNext(next)
    tick()
  }
  const events=run.patrol.events.filter(e=>e.action==='visit')
  const issues=[]
  if(tracking&&(!trackingTicks||locked!==trackingTicks))issues.push('跟拍中断')
  if(!run.patrol.complete||run.error)issues.push('未完成')
  if(!run.patrol.safe||min<0||events.some(e=>!e.safe||e.speed>1e-5))issues.push('净空或停稳')
  if(spec.speed&&peak>spec.speed+1e-5)issues.push('超速')
  if(spec.ceiling&&high>spec.ceiling+1e-5)issues.push('超高')
  let start=0,pattern,branch,last=START
  const legSpeeds=[]
  for(const step of spec.steps){
    if(step.branch){
      const view=run.records.find(r=>r.result?.camera)?.result?.camera
      branch=view?{visible:[...new Set(view.visible.map(o=>o.kind))],truncated:view.truncated}:null
      if(!branch||branch.visible.includes(step.branch)!==step.seen)issues.push('观测条件')
      continue
    }
    if(step.pattern){
      pattern=checkPattern(step,samples)
      if(!pattern.ok)issues.push('覆盖几何')
      if(step.hold&&!(events.at(-1)?.held+1e-6>=step.hold))issues.push('结束停留')
      continue
    }
    const obj=step.kind?expectedObject(ctx,step):undefined
    const point=step.offset?last.map((n,i)=>n+step.offset[i]):obj?.point??step.point??step.points.at(-1)
    last=point
    const ordinal=events.findIndex((e,j)=>j>=start&&distance(point,e.position)<.02&&
      (!obj||e.sight?.id===obj.id)&&e.held+1e-6>=step.hold)
    if(ordinal<0){issues.push(obj?'镜头方向、对象或时长':'停靠点、顺序或时长');continue}
    if(step.speed){
      const from=events[start-1]?.t??0,to=events[ordinal].t
      let max=0
      for(const {v,t} of samples)if(t>from+1e-6&&t<=to+1e-6)max=Math.max(max,v)
      legSpeeds.push(+max.toFixed(4))
      if(max>step.speed+1e-5)issues.push('航段超速')
    }
    if(step.points){
      const t0=events[start-1]?.t??0,t1=events[ordinal].t
      let index=0
      for(const {p,v,t} of samples){
        if(t<t0||t>t1||distance(p,step.points[index])>.04)continue
        if(index<step.points.length-1&&v<.05)issues.push('经过点停车')
        if(++index===step.points.length)break
      }
      if(index<step.points.length||ordinal>start)issues.push('连续经过点')
    }
    start=ordinal+1
  }
  if(spec.detour&&(!run.patrol.motions.some(m=>m.knots.length>2)))issues.push('缺少绕障段')
  if(spec.stay&&run.patrol.missions.some(m=>m.operation==='home'))issues.push('误返航')
  if(spec.steps.at(-1).home&&distance(f.p,START)>.015)issues.push('终点')
  if(!spec.steps.some(t=>t.pattern)&&start!==events.length)issues.push('多余停靠')
  return {id:spec.id,pass:!issues.length,complete:run.patrol.complete,safe:run.patrol.safe,
    issues:[...new Set(issues)],error:run.error,pattern,branch,
    ...(tracking?{locked,trackingTicks}:{}),...(legSpeeds.length?{legSpeeds}:{}),
    seconds:+f.time.toFixed(3),distance:+length.toFixed(3),maxSpeed:+peak.toFixed(4),maxHeight:+high.toFixed(3),
    minClearance:samples.length?+min.toFixed(4):null,samples:samples.length,
    visits:events.map(e=>({p:e.position.map(x=>Object.is(+x.toFixed(3),-0)?0:+x.toFixed(3)),hold:e.held,...(e.sight?{id:e.sight.id}:{})}))}
}
