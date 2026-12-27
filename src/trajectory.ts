import { distance, plus, type Mission, type V } from './world.ts'
import { BUFFER, HULL, DT, type Airspace } from './flight.ts'
import { statistics, type SearchStats } from './rrtStar.ts'
import { Avoid } from './skills.ts'
import { reject } from './diagnostic.ts'
import type { FlightPattern } from './flightPattern.ts'

export const MAX_SPEED=6.8
export type Piece={control:V[],start:number,duration:number}
export type Motion={
  knots:V[],pieces:Piece[],duration:number,length:number,speed:number,stats:SearchStats
}
const zero=():V=>[0,0,0]
const scale=(v:V,s:number):V=>[v[0]*s,v[1]*s,v[2]*s]
const sub=(a:V,b:V):V=>plus(a,b,-1)
function split(control:V[]){
  const left:V[]=[],right:V[]=[]
  let row=control
  while(row.length){
    left.push(row[0]);right.unshift(row.at(-1)!)
    row=row.slice(1).map((p,i)=>scale(plus(p,row[i]),.5))
  }
  return [left,right]
}

// A chord expanded by a ball is convex. If it contains every Bézier control
// point it contains the entire polynomial, including between physics ticks.
export function certified(space:Airspace,control:V[],depth=0):boolean{
  const a=control[0],b=control.at(-1)!
  const d=sub(b,a)
  const dd=d[0]*d[0]+d[1]*d[1]+d[2]*d[2]
  let bound=0
  for(let i=1;i<control.length-1;i++){
    const r=sub(control[i],a)
    const t=dd?Math.max(0,Math.min(1,(r[0]*d[0]+r[1]*d[1]+r[2]*d[2])/dd)):0
    bound=Math.max(bound,distance(control[i],plus(a,d,t)))
  }
  if(space.clear(a,b,HULL+BUFFER+bound))return true
  if(depth>=12||!space.clear(a,a)||!space.clear(b,b))return false
  const [left,right]=split(control)
  return certified(space,left,depth+1)&&certified(space,right,depth+1)
}

export function derivative(points:V[],duration:number){
  return points.slice(1).map((p,i)=>scale(sub(p,points[i]),(points.length-1)/duration))
}
function normBound(control:V[],depth=3):number{
  if(!depth)return Math.max(...control.map(p=>Math.hypot(...p)))
  const [a,b]=split(control)
  return Math.max(normBound(a,depth-1),normBound(b,depth-1))
}
export function positionAt(path:Motion,t:number):V{
  if(t<=0)return [...path.knots[0]]
  if(t>=path.duration)return [...path.knots.at(-1)!]
  let lo=0,hi=path.pieces.length
  while(lo+1<hi){
    const mid=(lo+hi)>>1
    if(t<path.pieces[mid].start)hi=mid
    else lo=mid
  }
  const piece=path.pieces[lo],p=piece.control
  const u=(t-piece.start)/piece.duration,v=1-u
  const a=v**5,b=5*u*v**4,c=10*u*u*v**3,d=10*u**3*v*v,e=5*u**4*v,f=u**5
  const value=(k:number)=>a*p[0][k]+b*p[1][k]+c*p[2][k]+d*p[3][k]+e*p[4][k]+f*p[5][k]
  return [value(0),value(1),value(2)]
}
export function drawMotion(path:Motion){
  const n=Math.min(512,Math.max(1,Math.ceil(path.duration*5),path.pieces.length*5))
  return Array.from({length:n},(_,i)=>positionAt(path,path.duration*(i+1)/n))
}
function assignTimes(path:Motion,factor:number){
  path.duration=0
  for(const piece of path.pieces){
    piece.start=path.duration
    piece.duration*=factor
    path.duration+=piece.duration
  }
}
function checkStops(space:Airspace,path:Motion){
  // The controller uses chord-average velocities at fixed time steps.
  let p=path.knots[0]
  let length=0
  for(let step=1;step<=Math.ceil(path.duration/DT);step++){
    const q=positionAt(path,step*DT),v=scale(sub(q,p),1/DT)
    if(!Avoid.admissible(space,p,v,DT))return false
    length+=distance(p,q)
    p=q
  }
  path.length=length
  return true
}

// Each interior knot shares its velocity and acceleration on both sides.
// Shrink the adjacent tangents together if the polynomial cuts a corner.
export function smoothPath(space:Airspace,knots:V[],speed=MAX_SPEED,stats=statistics(),action?:number,pattern?:FlightPattern):Motion{
  if(!Number.isFinite(speed)||speed<.5||speed>MAX_SPEED)reject('parameters','速度上限应为 0.5 至 6.8 m/s',action)
  if(!knots.length||knots.length>129||knots.some((p,i)=>!space.clear(i?knots[i-1]:p,p)))
    reject('route','路径包含受阻航段或超出航点预算',action)
  knots=knots.filter((p,i)=>i===0||distance(p,knots[i-1])>1e-8)
  const path:Motion={knots,pieces:[],duration:0,length:0,speed,stats}
  const lengths=knots.slice(1).map((p,i)=>distance(p,knots[i]))
  if(!lengths.length)return path
  let times=lengths.map(len=>Math.max(.2,1.5*len/speed,Math.sqrt(5.8*len/5)))
  // A lap has many short arcs. Budget acceleration from the two ends of
  // the entire run, not from rest on every arc. Leave room for radial
  // acceleration and apply the derivative bounds to the fitted curve below.
  let rates:number[]=[]
  if(pattern?.op==='orbit'){
    const n=lengths.length,r=pattern.radius,ds=2*Math.PI*r*(pattern.turns??1)/n
    const cruise=Math.min(speed,Math.sqrt(3.5*r))
    const speeds=knots.map((_,i)=>Math.min(cruise,Math.sqrt(2*3*ds*Math.min(i,n-i))))
    times=lengths.map((_,i)=>2*ds/(speeds[i]+speeds[i+1]))
    rates=speeds.map(v=>(pattern.clockwise===false?-v:v)/r)
  }
  const accelerations=knots.map(zero)
  const tangents=knots.map((p,i):V=>{
    if(!i||i===knots.length-1)return zero()
    if(pattern){
      // At a rectangular corner a zero tangent keeps both adjoining
      // quintics on their exact lines. A circle has a common tangent and
      // centripetal acceleration at each interior knot, even across laps.
      if(pattern.op!=='orbit')return zero()
      const w=rates[i]
      const r=sub(p,pattern.center)
      accelerations[i]=scale(r,-w*w)
      return [w*r[2],0,-w*r[0]]
    }
    const u=scale(sub(p,knots[i-1]),1/lengths[i-1])
    const v=scale(sub(knots[i+1],p),1/lengths[i])
    return scale(plus(u,v),.55*Math.min(lengths[i-1]/times[i-1],lengths[i]/times[i]))
  })
  function piece(i:number):Piece{
    const a=knots[i],b=knots[i+1],h=times[i]/5
    const v=tangents[i],w=tangents[i+1]
    const k=times[i]*times[i]/20
    return {start:0,duration:times[i],control:[a,plus(a,v,h),plus(plus(a,v,2*h),accelerations[i],k),
      plus(plus(b,w,-2*h),accelerations[i+1],k),plus(b,w,-h),b]}
  }
  let fit=false
  for(let pass=0;pass<9;pass++){
    path.pieces=times.map((_,i)=>piece(i))
    const shrink=new Set<number>()
    for(const [i,p] of path.pieces.entries()){
      if(!certified(space,p.control)){shrink.add(i);shrink.add(i+1)}
    }
    if(!shrink.size){fit=true;break}
    if(pattern)reject('route','指定图形未通过曲线净空检查，请调整高度或范围',action)
    for(const i of shrink)tangents[i]=scale(tangents[i],pass>=6?0:.45)
  }
  if(!fit)reject('route','曲线未通过连续净空检查，请调整途经点',action)
  let factor=1
  for(const p of path.pieces){
    const v=derivative(p.control,p.duration),a=derivative(v,p.duration)
    factor=Math.max(factor,normBound(v)/speed,Math.sqrt(normBound(a)/5.5))
  }
  assignTimes(path,factor)
  for(let pass=0;;pass++){
    if(path.duration>480)reject('limit','该段飞行超过 480 秒，请拆分航线',action)
    if(checkStops(space,path))break
    if(pass===6)reject('route','沿曲线制动时净空不足，请调整途经点',action)
    assignTimes(path,1.3)
  }
  return path
}

export function planMotion(space:Airspace,from:V,task:Mission,action?:number):Motion{
  const stats=statistics(),knots:V[]=[[...from]]
  if(task.pattern)return smoothPath(space,[...knots,...(task.via??[]),task.target],task.speed,stats,action,task.pattern)
  for(const point of [...(task.via??[]),task.target]){
    const start=knots.at(-1)!
    const route=space.plan(start,point,stats)
    if(!route.length)reject('route','RRT* 在搜索预算内未找到通路，请调整途经点或观察方向',action)
    if(distance(route.at(-1)!,point)>1e-8||route.some((q,i)=>!space.clear(i?route[i-1]:start,q)))
      reject('simulation','规划结果与目标或场景不一致',action)
    knots.push(...route)
  }
  return smoothPath(space,knots,task.speed,stats,action)
}
