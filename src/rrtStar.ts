import { distance, LIMITS, plus, random, type V } from './world.ts'
import type { FreeSpace } from './skills.ts'

export type SearchStats={iterations:number,nodes:number,rewires:number,searches:number}
export function statistics():SearchStats{return {iterations:0,nodes:0,rewires:0,searches:0}}
type Node={p:V,parent:number,cost:number,children:Set<number>,tail:number}

function seedFor(a:V,b:V){
  let seed=0x525541
  for(const x of [...a,...b])seed=Math.imul(seed^Math.round(x*1000),16777619)
  return seed
}
function shortcut(space:FreeSpace,path:V[]){
  const result:V[]=[]
  for(let i=0;i<path.length-1;){
    let j=path.length-1
    while(j>i+1&&!space.clear(path[i],path[j]))j--
    result.push(path[j])
    i=j
  }
  return result
}

// Bounded, seeded 3-D RRT*. The root is omitted from the returned route.
// Rewiring changes the entire subtree, including previously accepted goal candidates.
export function rrtStar(space:FreeSpace,from:V,goal:V,stats=statistics()):V[]{
  if(!space.clear(from,from)||!space.clear(goal,goal))return []
  if(space.clear(from,goal))return [[...goal]]
  stats.searches++
  const rng=random(seedFor(from,goal))
  const span=distance(from,goal)
  const step=Math.max(3,Math.min(24,span*.19))
  const width=Math.max(9,Math.min(55,span*.42))
  const tree:Node[]=[{p:from,parent:-1,cost:0,children:new Set(),tail:Infinity}]
  const candidates:number[]=[]
  const budget=Math.min(4000,2200+Math.ceil(span*3))
  let stop=budget
  stats.nodes++
  function sample(i:number):V{
    const u=rng()
    if(u<.12)return goal
    const t=rng()
    const r=width*(u<.48?.36:u<.80?1:2.4)
    const p:V=[0,0,0]
    for(let k=0;k<3;k++){
      const lo=LIMITS.lo[k]+.91,hi=LIMITS.hi[k]-.91
      const a=from[k],b=goal[k]
      // Global support, a growing local box, and samples close to the chord.
      const center=a+(b-a)*t
      const w=k===1?r*.7:r
      const global=u>.965||i>budget*.65&&u>.85
      const min=global?lo:Math.max(lo,(u<.48?center:Math.min(a,b))-w)
      const max=global?hi:Math.min(hi,(u<.48?center:Math.max(a,b))+w)
      p[k]=min+(max-min)*rng()
    }
    return p
  }
  for(let i=0;i<stop;i++){
    stats.iterations++
    const q=sample(i)
    let nearest=0,dist2=Infinity
    for(let j=0;j<tree.length;j++){
      const p=tree[j].p
      const d=(q[0]-p[0])**2+(q[1]-p[1])**2+(q[2]-p[2])**2
      if(d<dist2){nearest=j;dist2=d}
    }
    if(dist2<1e-10)continue
    const base=tree[nearest]
    const d=Math.sqrt(dist2)
    const p=d>step?plus(base.p,plus(q,base.p,-1),step/d):q
    if(!space.clear(base.p,p))continue
    const n=tree.length
    const radius=Math.min(step*2.2,step*6*Math.cbrt(Math.log(n+1)/(n+1)))
    let parent=nearest,cost=base.cost+Math.min(d,step)
    const near:[number,number][]=[]
    for(let j=0;j<n;j++){
      const a=tree[j],b=a.p
      const squared=(p[0]-b[0])**2+(p[1]-b[1])**2+(p[2]-b[2])**2
      if(squared>radius*radius)continue
      const edge=Math.sqrt(squared)
      near.push([j,edge])
      if(a.cost+edge+1e-9<cost&&space.clear(b,p)){parent=j;cost=a.cost+edge}
    }
    tree.push({p,parent,cost,children:new Set(),tail:Infinity})
    tree[parent].children.add(n)
    stats.nodes++
    for(const [j,edge] of near){
      const node=tree[j]
      const change=cost+edge-node.cost
      if(change>=-1e-9||!space.clear(p,node.p))continue
      tree[node.parent].children.delete(j)
      tree[n].children.add(j)
      node.parent=n
      const pending=[j]
      while(pending.length){
        const next=tree[pending.pop()!]
        next.cost+=change
        for(const child of next.children)pending.push(child)
      }
      stats.rewires++
    }
    const tail=distance(p,goal)
    if((tail<=step*2.5||i%13===0)&&space.clear(p,goal)){
      tree[n].tail=tail
      candidates.push(n)
      stop=Math.min(stop,i+185)
    }
  }
  let best=-1,total=Infinity
  for(const i of candidates){
    const c=tree[i].cost+tree[i].tail
    if(c<total){best=i;total=c}
  }
  if(best<0)return []
  const path:V[]=[[...goal]]
  for(let j=best;j>=0;j=tree[j].parent)if(distance(tree[j].p,path.at(-1)!)>1e-8)path.push(tree[j].p)
  return shortcut(space,path.reverse())
}
