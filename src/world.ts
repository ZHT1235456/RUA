// Coordinates in metres: east, height above the apron, north. Three's -Z is north.
import { logisticsBounds, rackRow, van, type Handling } from './logistics.ts'
import type { FlightPattern } from './flightPattern.ts'
export type V = [number, number, number]
export type Bounds = { lo: V; hi: V; ownerCenter?:V; slot?:string }
export type Kind = 'block' | 'wall' | 'office' | 'roof' | 'road' | 'container' |
  'pallet' | 'truck' | 'shelf' | 'bridge' | 'tree' | 'dock' | 'forklift' | 'stairs' | 'lamp' | 'barrier' | 'vent'
export type Part = { kind: Kind; x: number; y: number; z: number; w: number; h: number; d: number; color: number; id: number }
export type Tile = { x: number; z: number; parts: Part[] }
export type Mission = {
  name:string; title:string; target:V; radius:number; hold:number; operation?:string
  objectId?:number; focus?:{center:V,size:V}; via?:V[]; speed?:number
  trace?:{value:number;index:number;center:V;drawing:boolean}
  handling?:Handling
  pattern?:FlightPattern
}
export const START: V = [0, 4, 0]
export const MISSIONS: Mission[] = [
  { name:'B4', title:'装卸口', target:[11.45,3.4,18], radius:1.35, hold:2 },
  { name:'C2', title:'连廊下方', target:[-1,4,33], radius:1.4, hold:2 },
  { name:'B5', title:'仓库内部', target:[24,4,24], radius:1.4, hold:3 },
  { name:'A1', title:'屋面', target:[-21,21,36], radius:1.8, hold:3 },
]
export const LIMITS: Bounds = {lo:[-500,0,-500],hi:[500,100,500]}
export const distance = (a: V,b: V) => Math.hypot(a[0]-b[0],a[1]-b[1],a[2]-b[2])
export const plus = (p: V, v: V, s=1):V => [p[0]+s*v[0],p[1]+s*v[1],p[2]+s*v[2]]
export function random(seed: number) {
  let x=seed|0
  return () => {
    x=(x+0x6d2b79f5)|0
    let t=Math.imul(x^(x>>>15),1|x)
    t=(t+Math.imul(t^(t>>>7),61|t))^t
    return ((t^(t>>>14))>>>0)/4294967296
  }
}
export const containers=[0x9f4532,0x2b6572,0x355576,0x9d4337,0x425f5b,0xc09557,0x346388,0x893d34]
const clads=[0x9baab6,0xe1e1d7,0x9caaa9,0x94a4b1,0xb4c2c8,0x8893a3,0xcdcbc1]
const metal=0x526271, concrete=0xa09e98
export type Park = { tiles: Tile[]; solids: Bounds[]; seed: number; density:number }

export function generate(seed: number,density=1):Park {
  const tiles:Tile[]=[],solids:Bounds[]=[]
  let parts:Part[]=[]
  function add(kind:Kind,x:number,y:number,z:number,w:number,h:number,d:number,
               color:number, id=0,solid=true) {
    parts.push({kind,x,y,z,w,h,d,color,id})
    if(solid)solids.push({lo:[x-w/2,y,z-d/2],hi:[x+w/2,y+h,z+d/2]})
  }
  function stack(x:number,z:number,height:number,r:()=>number,first?:number) {
    for(let l=0;l<height;l++)
      add('container',x,l*2.61,z,2.46,2.61,6.07,
        (l===0&&first!==undefined)?first:containers[Math.floor(r()*containers.length)],Math.floor(r()*10000))
  }
  // Additional occupied volumes for fittings modelled by the renderer.
  function fitting(x:number,y:number,z:number,w:number,h:number,d:number){
    solids.push({lo:[x-w/2,y,z-d/2],hi:[x+w/2,y+h,z+d/2]})
  }
  function building(x:number,z:number,w:number,d:number,h:number,c:number,office=false) {
    add(office?'office':'wall',x,0,z,w,h,d,c)
    add('roof',x,h,z,w+.55,.35,d+.55,metal)
    for(let i=0;i<3;i++)add('block',x+(i-1)*w*.21,h+.35,z+d*.17,3.4,1.35,2.5,0xbfc4c3)
  }
  function truck(x:number,z:number,c:number,reverse=0){
    add('truck',x,0,z,2.85,3.95,8.6,c,reverse)
  }
  function tree(x:number,z:number,h:number,id:number){
    add('tree',x,0,z,h*.51,h,h*.51,0x64784b,id)
  }
  function pack(x:number,z:number,h:number,id=0){
    add('pallet',x,0,z,1.28,h,1.12,id%3===0?0xbd9163:0xd5ac80,id)
  }
  // The central logistics block has permanent inspection bays. The contents of
  // the storage lanes can vary without closing the three access corridors.
  const r=random(seed)
  tiles.push({x:0,z:0,parts})
  add('road',0,.008,0,17,.012,100,0xc5c3bd,0,false)
  add('block',31,0,21,34,.99,48,concrete)
  add('wall',47.85,.99,21,.3,11.3,48,0xb1b9bc)
  for (const z of [-3,45])add('wall',31,.99,z,34,11.3,.25,0xc4cacc)
  add('roof',31,12.28,21,35,.42,49,0x778694)
  add('wall',14,5.95,21,.35,6.34,48,0xc4cbd0)
  add('roof',11.6,7,21,5.2,.2,48,0x717d85)
  fitting(9.18,6.59,21,.34,.41,48)
  fitting(10.26,6.58,21,.16,.16,48)
  for(let i=0;i<=8;i++){
    add('wall',14,1,-3+i*6,.4,5,1.25,0xa5afb5)
    if(i===8)break
    const z=i*6
    const open=[1,2,3,4,6].includes(i)
    if(!open)add('wall',14.1,1,z,.28,5,4.78,0x8f9eab)
    add('dock',13.74,1,z,.1,5.8,5,0x283242,i+1,false)
    fitting(24,10.56,z,21,.6,.42)
    fitting(13.74,5.79,z,.2,.22,5)
    for(const s of [-1,1]){
      add('block',13.45,0,z+s*2.45,.21,1.85,.21,0xe5a229)
      fitting(13.51,0,z+s*2.1,.25,1.27,.26)
      fitting(11.92,5.86,z+s*2.43,3.8,1.14,.11)
    }
    for(const x of [20,28,36,43]){
      add('shelf',x,1,z-2.75,5.2,6.2,1.42,0x415b72,i,z-2.75!==rackRow.z||!rackRow.centres.includes(x))
    }
    add('block',30,12.7,z,4,1.4,2.8,0xc2c3be,i)
    add('vent',15.3,12.7,z,1.36,1.41,1.36,0xaeb8bd)
  }
  add('truck',17.65,1,18,8.6,3.95,2.85,0xe9e5dd,2)
  for(const i of [0,1,2,3,4])pack(11.5+1.42*(i%2),10+Math.floor(i/2)*1.48,1.05+r()*.85,i)
  add('forklift',9.6,0,12.5,1.55,2.42,3.5,0xe29a25)
  add('forklift',11,0,35,1.55,2.42,3.5,0xe19721,1)
  // Independent container rows give the centre lane a consistent silhouette.
  for(let i=0;i<7;i++)for(let j=0;j<(i===0?3:2);j++){
    if(i>1&&r()>.44+density*.23)continue
    stack(-8.65-i*2.64,12.4+j*6.23,i<3&&j===0?[2,3,2][i]:1+Math.floor(r()*3),r,i===0?0x357276:undefined)
  }
  for(let i=0;i<3;i++)pack(-6.52,16+i*1.34,1.1+r(),i)
  for(let i=0;i<4;i++)pack(-9.72-i*1.38,8.22,1.0+r(),i)
  add('barrier',-7.89,0,8.33,1.89,1.12,.19,0xf3af31)
  building(-28,39,29,19,17,0x80919f)
  fitting(-28,17.35,29.74,29,1.24,.09)
  fitting(-16.22,17.35,33,.41,2.78,.43)
  add('stairs',-14.7,0,28.25,8.8,16.8,2.45,0x8995a2)
  add('bridge',.25,7.55,33,27.8,3.65,4.1,0x697784)
  for(const x of [-10.27,10.27])for(const z of [31.3,34.7]){
    add('block',x,0,z,.67,7.6,.67,0x657383)
    add('block',x,0,z,1.15,1.35,1.15,concrete,42)
  }
  building(-39,4,16,40,10,0xb4b4ae)
  building(-28,-32,27,24,11.4,0xb1b4ba)
  building(31,-28,25,34,16,0xb8c5ce,true)
  truck(3,-21,0xc6d5de,1)
  truck(-7,45,0xf0efe4,1)
  // Some seeds put a parked lorry across the direct C2 approach.
  const traffic=random(seed^13494)
  if(traffic()<density*.5)add('truck',traffic()*2-1,0,23+traffic()*3,8.6,3.95,2.85,0xd9d6c6,2)
  for(let i=0;i<3;i++)truck(10.4+i*3.28,50.05,clads[i],1)
  for(let i=0;i<4;i++)tree(-14.8-i*7.4,52,7.3+r()*2,i)
  for(let i=0;i<5;i++)tree(-11,-8-i*7,6+r()*2,i)
  add('truck',van.x,0,van.z,2.85,3.95,8.6,0xe3e8e8,1,false)
  // 100 m cells use independent PRNG streams. Loading order cannot change a layout.
  for(let ix=-5;ix<=5;ix++)for(let iz=-5;iz<=5;iz++){
    if(ix===0&&iz===0)continue
    const cx=ix*100,cz=iz*100
    parts=[]
    tiles.push({x:cx,z:cz,parts})
    const rand=random(seed ^ Math.imul(32719,ix) ^ Math.imul(99877,iz))
    const choose=(a:number[])=>a[Math.floor(rand()*a.length)]
    add('road',cx,.008,cz,17,.012,100,0xc5c3bd,0,false)
    add('road',cx,.008,cz-44,100,.012,11,0xc5c3bd,1,false)
    for(const side of [-1,1]){
      const x=cx+side*30
      const type=rand()
      if(type<.26){
        for(let lane=0;lane<4;lane++)
          for(let j=0;j<6;j++)if(rand()<.4+.24*density)
            stack(x+(lane-1.5)*5.5,cz-25+j*11,1+Math.floor(rand()*3),rand)
        truck(cx+side*13,cz+20,choose(clads),ix%2?1:0)
      }else{
        const office=type>.77
        const h=office?16+Math.floor(rand()*5)*4:8+Math.floor(rand()*4)*2
        const depth=33+Math.floor(rand()*18)
        building(x,cz-8,27,depth,h,choose(clads),office)
        if(office)for(let j=0;j<6;j++)tree(cx+side*12,cz-31+j*8,6+rand()*3,j)
        else truck(cx+side*12.4,cz-15,choose(clads),1)
        if(rand()<.47)building(x,cz+32,23,16,7+rand()*7,choose(clads))
        else for(let j=0;j<4;j++)truck(x-9+j*5,cz+31,choose(clads),j%2)
      }
      add('lamp',cx+side*10,0,cz+34,.24,9,.24,metal)
      for(let j=0;j<4;j++)tree(x-12+j*8,cz+46,5+rand()*3,j)
    }
    if(rand()<.23) add('bridge',cx,9,cz,34,2.9,3.4,0x7c8993)
  }
  solids.push(...logisticsBounds())
  return {tiles,solids,seed,density}
}
