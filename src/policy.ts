import type { Airspace } from './flight.ts'
import { ball, Reach } from './skills.ts'
import { distance, MISSIONS, type V } from './world.ts'
import { estimate, features, knots } from './travel.ts'
import model from './travel-model.json' with {type:'json'}

export const POLICIES={
  learned:'预测用时最短',distance:'最短航程',nearest:'就近优先',fixed:'固定顺序'
}
export type Policy=keyof typeof POLICIES
export const travelModel=model
if(model.version!==1||model.knots.join()!==knots.join())throw new Error('Incompatible travel model')

type Leg={index:number;route:V[];length:number;seconds:number;direct:number}
export type Decision={
  order:number[]
  route:V[]
  seconds:number
  length:number
  candidates:number
}
const targets=MISSIONS.map(m=>new Reach(ball(m.target,m.radius)))

function leg(air:Airspace,start:V,index:number):Leg|null{
  const target=MISSIONS[index]
  if(targets[index].inside(start)&&air.clear(start,start)){
    return {index,route:[start],seconds:target.hold,length:0,direct:0}
  }
  const route=air.benchmarkRoute(start,target.target)
  if(!targets[index].accepts(air,start,route))return null
  const length=route.reduce((sum,p,i)=>sum+distance(i?route[i-1]:start,p),0)
  const seconds=estimate(model.weights,features(start,route))+target.hold
  return {index,route,seconds,length,direct:distance(start,target.target)}
}

// Each generated park has immutable static geometry. Only centre-to-centre
// edges may be reused. A real departure always starts at the observed position.
const cache=new WeakMap<Airspace,Map<number,Leg|null>>()
function between(air:Airspace,i:number,j:number){
  let edges=cache.get(air)
  if(!edges){edges=new Map();cache.set(air,edges)}
  const key=i*MISSIONS.length+j
  if(!edges.has(key))edges.set(key,leg(air,MISSIONS[i].target,j))
  return edges.get(key)!
}

export function validateRequest(policy:Policy,remaining:readonly number[]){
  if(!Object.hasOwn(POLICIES,policy))throw new RangeError('Unknown patrol policy')
  if(!remaining.length||remaining.some(i=>!Number.isInteger(i)||!MISSIONS[i])||
    new Set(remaining).size!==remaining.length)throw new RangeError('Invalid patrol targets')
}

// There are at most four targets (24 permutations). Reject every ordering
// with a missing geometric edge. Only the first leg is committed to execution.
export function decide(air:Airspace,start:V,remaining:readonly number[],policy:Policy):Decision|null{
  validateRequest(policy,remaining)
  const proposals:Decision[]=[]
  function extend(prefix:Leg[],todo:readonly number[]){
    if(!todo.length){
      proposals.push({
        order:prefix.map(l=>l.index),route:prefix[0].route,
        seconds:prefix.reduce((sum,l)=>sum+l.seconds,0),
        length:prefix.reduce((sum,l)=>sum+l.length,0),candidates:0
      })
      return
    }
    const prev=prefix.at(-1)
    const edges=(policy==='fixed'?todo.slice(0,1):todo)
      .map(i=>prev?between(air,prev.index,i):leg(air,start,i))
    if(policy==='nearest')edges.sort((a,b)=>(a?.direct??Infinity)-(b?.direct??Infinity))
    for(const edge of edges){
      if(!edge)continue
      extend([...prefix,edge],todo.filter(i=>i!==edge.index))
      if(policy==='nearest'&&proposals.length)return
    }
  }
  extend([],remaining)
  if(!proposals.length)return null
  if(policy==='learned')proposals.sort((a,b)=>a.seconds-b.seconds)
  if(policy==='distance')proposals.sort((a,b)=>a.length-b.length)
  return {...proposals[0],candidates:proposals.length}
}
