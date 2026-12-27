import { reject } from './diagnostic.ts'
import { compile, nouns, type Action, type SceneContext } from './sceneContext.ts'
import { LIMITS, type Kind, type V } from './world.ts'

export type CountRequest={kind:Kind,inspectedIds:number[]}

// Single strokes, viewed with north up. Coordinates are in a 10 × 16 m
// writing box. The normal polynomial planner connects these ordered knots.
const digits:ReadonlyArray<ReadonlyArray<[number,number]>>=[
  [[5,16],[8,15.2],[9.6,12.5],[10,8],[9.6,3.5],[8,.8],[5,0],[2,.8],[.4,3.5],[0,8],[.4,12.5],[2,15.2],[5,16]],
  [[1.5,12],[5.8,16],[5.8,0]],
  [[0,12],[1,14.4],[3.4,15.9],[6.7,15.9],[9.1,14.5],[10,12],[9.3,9.7],[7,7.3],[.65,.7],[0,0],[1,0],[10,0]],
  [[.3,13.6],[2.3,15.4],[5.4,16],[8.4,15.2],[9.8,12.7],[9.3,10.5],[7,8.6],[4.4,8.2],[7,7.9],[9.4,6.1],[10,3.8],[8.8,1.4],[5.5,0],[2.2,.5],[0,2.5]],
  [[7.5,0],[7.5,16],[.4,5.4],[0,4.8],[1,4.8],[10,4.8]],
  [[9.6,16],[1.2,16],[.4,8.3],[3.4,9.4],[6.6,9.4],[9.2,7.9],[10,5],[9,2],[6.3,.2],[2.7,.3],[0,2.4]],
  [[9,15],[6.2,16],[3.4,15.3],[1.2,12.7],[.2,9],[0,5.3],[1.2,1.9],[4,0],[7.5,.5],[9.7,3],[9.7,6.5],[7,9],[3.3,9],[.1,6.2]],
  [[0,16],[9,16],[10,16],[9.5,15],[2,0]],
  [[5,8],[1.4,10],[.4,12.4],[1.6,15],[5,16],[8.4,15],[9.6,12.4],[8.6,10],[5,8],[1.2,6],[0,3.6],[1.4,1],[5,0],[8.6,1],[10,3.6],[8.8,6],[5,8]],
  [[1,1],[3.8,0],[6.6,.7],[8.8,3.3],[9.8,7],[10,10.7],[8.8,14.1],[6,16],[2.5,15.5],[.3,13],[.3,9.5],[3,7],[6.7,7],[9.9,9.8]]
]

export function compileCount(scene:SceneContext,from:V,request:CountRequest,offset:number){
  const {kind,inspectedIds}=request
  if(!Object.hasOwn(nouns,kind))reject('parameters','飞行计数需要明确的物体类别')
  const ids=new Set(inspectedIds)
  const all=scene.objects.filter(o=>o.kind===kind)
  const count=all.filter(o=>ids.has(o.id)).length
  if(!count||count!==all.length)
    reject('goal','已检查 '+count+' / '+all.length+' 个'+nouns[kind]+'，请先检查所有目标，more=true')
  const text=String(count)
  if(offset+text.length*2>128)reject('limit','剩余动作额度不足以飞完数字')
  const half=(text.length-1)*7
  // Keep the whole word on a free horizontal plane above the local roofs.
  // The flight to the first point can still require RRT* under a canopy.
  const bound=(x:number,axis:number,gap:number)=>Math.max(LIMITS.lo[axis]+gap,Math.min(LIMITS.hi[axis]-gap,x))
  const x=bound(from[0],0,half+9),z=bound(from[2],2,12)
  let h=Math.max(20,from[1])
  for(const b of scene.park.solids){
    if(b.hi[0]<x-half-9||b.lo[0]>x+half+9||b.hi[2]<z-12||b.lo[2]>z+12)continue
    h=Math.max(h,Math.ceil(b.hi[1])+5)
  }
  if(h>=LIMITS.hi[1]-1)reject('route','当前区域上空没有足够的数字飞行净空')
  const actions:Action[]=[]
  for(const [i,ch] of [...text].entries()){
    const points=digits[Number(ch)].map(([u,v]):V=>[x-half+i*14+u-5,h,z+v-8])
    actions.push({op:'flyTo',point:points[0],seconds:.25},
      {op:'flyPath',points:points.slice(1),speed:4.8,seconds:.6})
  }
  const tasks=compile(scene,from,actions,offset)
  for(const [i,t] of tasks.entries()){
    const index=Math.floor(i/2),drawing=i%2===1
    t.title=drawing?'飞写数字 '+text[index]:'前往数字 '+text[index]+' 的起笔点'
    t.trace={value:count,index,center:[x,h,z],drawing}
  }
  return tasks
}
