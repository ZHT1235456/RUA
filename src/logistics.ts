import { reject } from './diagnostic.ts'
import type { Bounds, Part, V } from './world.ts'

export const BASE_KG=2.4, ARM_KG=.42, CAPACITY_KG=1
// All coordinates are east, height, north. The pallet beams and van floor
// carry the boxes. The flight targets are offset from the support surfaces.
export const rackRow={centres:[20,28],z:3.25,deck:1.83,upper:4.83}
export const van={x:9.75,z:-.5,deck:1.09,roof:3.81}
export const isPickingRack=(p:Part)=>p.kind==='shelf'&&p.z===rackRow.z&&rackRow.centres.includes(p.x)
export const isVan=(p:Part)=>p.kind==='truck'&&p.x===van.x&&p.z===van.z
export const toolTop=1.7
export const dock:V=[16,3.32,3.56]
export const parcels=[
  {id:'C01',name:'仪表箱',mass_kg:.32},
  {id:'C02',name:'备件箱',mass_kg:.62},
  {id:'C03',name:'工具箱',mass_kg:.92},
  {id:'C04',name:'电气箱',mass_kg:.46}
]
export type SlotKind='shelf'|'truck'
export type Slot={kind:SlotKind,position:V,target:V}
function slot(kind:SlotKind,x:number,z:number):Slot{
  const deck=kind==='shelf'?rackRow.deck:van.deck
  const mm=(n:number)=>Math.round(n*1000)/1000
  return {kind,position:[x,mm(deck+.108),mm(z)],target:[x,mm(deck+1.49),mm(z)]}
}
export const slots:Record<string,Slot>=Object.fromEntries([
  ...rackRow.centres.flatMap((x,i)=>[-1,1].map((d,j)=>['S'+(i*2+j+1),slot('shelf',x+d*1.275,rackRow.z+.43)])),
  ...['A','B','C','D'].map((key,i)=>[key,slot('truck',van.x,van.z+3.5-1.35*i)])
])
export const placeLabel=(key:string)=>(slots[key].kind==='shelf'?'仓库货架 ':'货车车厢 ')+key
export const freeSlots=(rig:Rig)=>Object.keys(slots).filter(key=>!Object.values(rig.places).includes(key))
export function logisticsBounds():Bounds[]{
  const result:Bounds[]=[]
  let ownerCenter:V|undefined
  function box(x:number,z:number,bottom:number,top:number,w:number,d:number){
    const part:Bounds={lo:[x-w/2,bottom,z-d/2],hi:[x+w/2,top,z+d/2]}
    if(ownerCenter)part.ownerCenter=ownerCenter
    result.push(part)
    return part
  }
  // A tool cabinet with a retractable quick-release fixture in the aisle.
  box(dock[0],dock[2],.99,toolTop,1.52,.92)
  box(dock[0],dock[2],toolTop,2.13,.88,.52)
  const row=rackRow
  for(const x of row.centres){
    ownerCenter=[x,4.1,row.z]
    box(x,row.z,1,row.deck,5.2,1.42)
    box(x,row.z,row.upper,7.2,5.2,1.42)
    box(x,row.z-.678,row.deck,row.upper,5.2,.064)
    for(const dx of [-2.55,0,2.55])box(x+dx,row.z,row.deck,row.upper,.1,1.42)
  }
  // Open rear faces north. Keep cab, header, rolled door, floor and both
  // flanks solid. Do not remove the vehicle from the obstacle index.
  const {x,z,deck,roof}=van
  ownerCenter=[x,1.975,z]
  box(x,z,0,deck,2.85,8.6)
  box(x,z-3.17,deck,3.95,2.96,2.39)
  box(x,z+1.06,roof,3.95,2.7,6.42)
  for(const side of [-1,1])box(x+side*1.3,z+1.06,deck,roof,.2,6.43)
  // Reserve box volumes even when empty, so inventory updates never
  // invalidate a path or require rebuilding the static spatial index.
  ownerCenter=undefined
  for(const [key,{position:[cx,y,cz]}] of Object.entries(slots))box(cx,cz,y-.108,y+.11,.3,.22).slot=key
  return result
}

export function serviceClear(solids:Bounds[],point:V){
  const [x,y,z]=point
  const match=Object.values(slots).find(s=>s.target.every((v,i)=>v===point[i]))
  if(!match&&!dock.every((v,i)=>v===point[i]))return false
  const floor=match?match.position[1]-.108:toolTop
  const width=match ? .3 : .46
  return !solids.some(b=>{
    if(b.hi[1]<=floor+1e-6||b.lo[1]>=y||b.lo[0]>x+width||b.hi[0]<x-width||b.lo[2]>z+width||b.hi[2]<z-width)return false
    const size=match?[.3,.218,.22]:[.88,.43,.52]
    // Only the box being handled or the arm's own resting fixture is allowed.
    return !(Math.abs(b.lo[1]-floor)<1e-6&&Math.abs(b.lo[0]+size[0]/2-x)<1e-6&&
      Math.abs(b.lo[2]+size[2]/2-z)<1e-6&&size.every((v,i)=>Math.abs(b.hi[i]-b.lo[i]-v)<1e-6))
  })
}

// Pull straight out of a bay before turning. The complete exit and entry
// legs, like the route between them, still pass through the motion planner.
export function serviceRoute(from:V,to:V):V[]{
  const threshold=(p:V):V=>[p[0],p[1],6]
  const same=(p:V,q:V)=>Math.hypot(p[0]-q[0],p[1]-q[1],p[2]-q[2])<.02
  if(same(from,to))return []
  const targets=[dock,...Object.values(slots).map(s=>s.target)]
  const start=targets.find(p=>same(p,from)),end=targets.find(p=>same(p,to))
  const via:V[]=[]
  if(start&&end&&start[0]===van.x&&end[0]===van.x)return []
  const rear:V=[van.x,van.deck+1.49,4.85]
  if(start?.[0]===van.x)via.push(rear)
  if(start)via.push(threshold(start))
  if(!start&&from[0]<8&&end)via.push([6.8,3.32,6])
  if(start&&to[0]<8&&!end)via.push([6.8,3.32,6])
  if(end)via.push(threshold(end))
  if(end?.[0]===van.x)via.push(rear)
  return via
}

export type Rig={attached:boolean,carrying:string|null,places:Record<string,string>,used:boolean}
export const emptyRig=():Rig=>({attached:false,carrying:null,places:{C01:'S1',C02:'S2',C03:'S3',C04:'D'},used:false})
export type HandlingAction=
  |{op:'attachArm'|'detachArm'}
  |{op:'loadCargo',id:string}
  |{op:'unloadCargo',destination:string}
export type Handling={action:HandlingAction,after:Rig}
export const handlingOp=(op:string)=>['attachArm','detachArm','loadCargo','unloadCargo'].includes(op)
export function parcel(id:string|null){
  return parcels.find(o=>o.id===id)
}
export function carriedKg(rig:Rig){return (rig.attached?ARM_KG:0)+(parcel(rig.carrying)?.mass_kg??0)}
export function available(rig:Rig){
  return !rig.attached?['attach_arm']:rig.carrying?['find_cargo','unload_cargo']:['find_cargo','load_cargo','detach_arm']
}
export function rigInfo(rig:Rig){
  return {attached:rig.attached,carrying:rig.carrying,load_kg:Number(carriedKg(rig).toFixed(3)),
    capacity_kg:CAPACITY_KG,available:available(rig),dock,free_pads:freeSlots(rig)}
}
export function cargoList(rig:Rig,from:V){
  if(!rig.attached)reject('goal','请先调用 attach_arm 安装机械臂，再寻找货物')
  return parcels.filter(o=>rig.places[o.id]).map(o=>{
    const pad=rig.places[o.id],{kind,position}=slots[pad]
    return {...o,pad,kind,position:[...position] as V,distance_m:Number(Math.hypot(...position.map((n,i)=>n-from[i])).toFixed(3))}
  }).sort((a,b)=>a.distance_m-b.distance_m)
}
export function rigLabel(rig:Rig){
  return !rig.attached?'机械臂已卸下':rig.carrying?'夹持 '+rig.carrying+' · '+parcel(rig.carrying)!.mass_kg.toFixed(2)+' kg':'机械臂已安装 · 空夹爪'
}

// Pure transition. Planning gets a copy. Only a completed service visit
// commits its own transition to the live aircraft.
export function service(rig:Rig,a:HandlingAction,ordinal?:number){
  const after:Rig={...rig,used:true,places:{...rig.places}}
  let target=dock,title='',hold=2.4
  switch(a.op){
    case 'attachArm':
      if(rig.attached)reject('goal','已装有机械臂，不能重复安装',ordinal)
      after.attached=true;title='安装机械臂';break
    case 'detachArm':
      if(!rig.attached)reject('goal','尚未安装机械臂',ordinal)
      if(rig.carrying)reject('goal','机械臂仍在夹持货物，必须先卸货',ordinal)
      after.attached=false;title='卸下机械臂';break
    case 'loadCargo':{
      if(!rig.attached)reject('goal','装货前须先安装机械臂',ordinal)
      if(rig.carrying)reject('goal','夹爪已占用，必须先卸货',ordinal)
      const item=parcel(a.id)
      if(!item||!rig.places[a.id])reject('parameters','没有这个可用货物，请使用 find_cargo 查询',ordinal)
      if(item.mass_kg>CAPACITY_KG)reject('goal','货物超过机械臂额定载荷',ordinal)
      target=slots[rig.places[a.id]].target
      after.carrying=a.id
      delete after.places[a.id]
      title=placeLabel(rig.places[a.id])+' · 取出 '+item.id+' '+item.name;hold=3.2;break
    }
    case 'unloadCargo':{
      if(!rig.attached||!rig.carrying)reject('goal','夹爪内没有可卸的货物',ordinal)
      if(typeof a.destination!=='string'||!Object.hasOwn(slots,a.destination))reject('parameters','请选择空闲的仓库货架 S1–S4 或货车车厢 A–D',ordinal)
      if(Object.values(rig.places).includes(a.destination))reject('goal','目标货位已占用，不能叠放',ordinal)
      target=slots[a.destination].target
      after.places[rig.carrying]=a.destination
      after.carrying=null
      title='放入 '+rig.carrying+' → '+placeLabel(a.destination);hold=3.2;break
    }
    default:reject('parameters','未知机械臂动作',ordinal)
  }
  return {title,target:[...target] as V,hold,handling:{action:a,after}}
}
export function taskMass(rig:Rig,handling:Handling|undefined,progress:number){
  // Load transfers when the latch closes or the box reaches its support.
  return BASE_KG+carriedKg(handling&&progress>=.5?handling.after:rig)
}
export function sameRig(a:Rig,b:Rig){
  return a.attached===b.attached&&a.carrying===b.carrying&&a.used===b.used&&parcels.every(o=>a.places[o.id]===b.places[o.id])
}
