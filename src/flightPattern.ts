import {reject} from './diagnostic.ts'
import {LIMITS,type V} from './world.ts'
import {MAX_SPEED} from './trajectory.ts'

type Settings={center:V,speed?:number,seconds?:number}
export type FlightPattern=Settings&(
  |{op:'orbit',radius:number,clockwise?:boolean,turns?:number,id?:number}
  |{op:'perimeter',width:number,depth:number,clockwise?:boolean}
  |{op:'survey',width:number,depth:number,spacing:number,axis?:'east-west'|'north-south'}
)
export const circleDivisions=32
export function patternTitle(p:FlightPattern){
  const direction=p.op!=='survey'&&p.clockwise===false?'逆时针':'顺时针'
  if(p.op==='orbit')return direction+'绕飞 '+(p.turns??1)+' 圈 · 半径 '+p.radius+' m'+(p.id?' · 锁定 #'+p.id:'')
  if(p.op==='perimeter')return direction+'矩形环飞 · '+p.width+' × '+p.depth+' m'
  const ns=p.axis==='north-south'
  return (ns?'南北向':'东西向')+'蛇形覆盖 · '+(Math.ceil((ns?p.width:p.depth)/p.spacing)+1)+' 条测线'
}

// All shapes have a separate entry leg. Do not interpolate a 3D approach
// tangent through the first point of a level survey.
export function patternPoints(p:FlightPattern,ordinal?:number):V[]{
  const valid=(v:number)=>Number.isFinite(v)&&v>0
  if(!Array.isArray(p.center)||p.center.length!==3||
    p.center.some((n,i)=>!Number.isFinite(n)||n<=LIMITS.lo[i]||n>=LIMITS.hi[i]))
    reject('parameters','请指定中心坐标 [东,离地高度,北]',ordinal)
  if(p.speed!==undefined&&(!Number.isFinite(p.speed)||p.speed<.5||p.speed>MAX_SPEED))
    reject('parameters','速度上限应为 0.5 至 6.8 m/s',ordinal)
  if(p.seconds!==undefined&&(!Number.isFinite(p.seconds)||p.seconds<.1||p.seconds>120))
    reject('parameters','终点停留应为 0.1 至 120 秒',ordinal)
  if(p.op!=='survey'&&p.clockwise!==undefined&&typeof p.clockwise!=='boolean')
    reject('parameters','clockwise 必须为布尔值',ordinal)
  const [x,y,z]=p.center
  if(p.op==='orbit'){
    const n=p.turns??1
    if(p.id!==undefined&&(!Number.isInteger(p.id)||p.id<=0))
      reject('parameters','请指定有效的镜头跟踪目标编号',ordinal)
    if(!Number.isInteger(n)||n<1||n>4||!valid(p.radius)||p.radius<1)
      reject('parameters','绕飞半径至少 1 米，圈数应为 1 至 4 的整数',ordinal)
    const sign=p.clockwise===false?-1:1
    return Array.from({length:circleDivisions*n+1},(_,i)=>{
      const angle=sign*2*Math.PI*(i%circleDivisions)/circleDivisions
      return [x+p.radius*Math.sin(angle),y,z+p.radius*Math.cos(angle)]
    })
  }
  if(!valid(p.width)||!valid(p.depth)||Math.min(p.width,p.depth)<1)
    reject('parameters','矩形的东西宽度和南北长度都应至少为 1 米',ordinal)
  const west=x-p.width/2,east=x+p.width/2,south=z-p.depth/2,north=z+p.depth/2
  if(p.op==='perimeter'){
    const corners:V[]=[[west,y,south],[west,y,north],[east,y,north],[east,y,south],[west,y,south]]
    return p.clockwise===false?corners.reverse():corners
  }
  if(p.axis!==undefined&&p.axis!=='east-west'&&p.axis!=='north-south')
    reject('parameters','测线方向应为 east-west 或 north-south',ordinal)
  const ns=p.axis==='north-south',span=ns?p.width:p.depth
  if(p.op!=='survey'||!valid(p.spacing)||p.spacing<.5||span/p.spacing>63)
    reject('parameters','行距至少 0.5 米，每次最多覆盖 64 条测线',ordinal)
  // Include both edges and never exceed the requested distance between rows.
  const intervals=Math.ceil(span/p.spacing)
  const rows:V[]=[]
  for(let i=0;i<=intervals;i++){
    const row=(ns?west:south)+span*i/intervals
    if(ns)rows.push([row,y,i%2?north:south],[row,y,i%2?south:north])
    else rows.push([i%2?east:west,y,row],[i%2?west:east,y,row])
  }
  return rows
}
