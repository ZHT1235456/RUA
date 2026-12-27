import { reject } from './diagnostic.ts'
import { clearSight } from './gimbal.ts'
import { emptyRig, rigInfo, service, serviceClear, serviceRoute, isVan, isPickingRack, handlingOp, type Rig, type HandlingAction } from './logistics.ts'
import { MAX_SPEED } from './trajectory.ts'
import { patternPoints,patternTitle,type FlightPattern } from './flightPattern.ts'
import { Airspace, HULL, BUFFER } from './flight.ts'
import { START, LIMITS, distance, type Kind, type Park, type V, type Mission } from './world.ts'

export const nouns:Record<Kind,string>={
  block:'构件',wall:'墙体',office:'办公楼',roof:'屋顶',road:'道路',container:'集装箱',
  pallet:'托盘',truck:'货车',shelf:'货架',bridge:'连廊',tree:'树木',dock:'装卸口',
  forklift:'叉车',stairs:'楼梯',lamp:'路灯',barrier:'护栏',vent:'通风口'
}
export type Entity={id:number,kind:Kind,center:V,size:V,color:string,label:string}
export type Viewpoint='auto'|'above'|'below'|'east'|'west'|'north'|'south'
const faces={above:[1,1],below:[1,-1],east:[0,1],west:[0,-1],north:[2,1],south:[2,-1]} as const
export function inspectionPoint(obj:Entity,side:Exclude<Viewpoint,'auto'>){
  const [axis,sign]=faces[side],p:V=[...obj.center]
  p[axis]+=sign*(obj.size[axis]/2+2.25)
  if(axis!==1)p[1]=Math.max(3,p[1])
  return p
}
export const round=(v:number)=>Math.round(v*1000)/1000
export const vector=(p:number[])=>p.map(round) as V
export function point(p:unknown):p is V {
  return Array.isArray(p)&&p.length===3&&p.every((v,i)=>Number.isFinite(v)&&v>LIMITS.lo[i]&&v<LIMITS.hi[i])
}
export function seconds(s:unknown):s is number{
  return typeof s==='number'&&Number.isFinite(s)&&s>=.1&&s<=120
}
export type State={position:V,velocity:V,elapsed_s:number,yaw_rad:number,margin_m:number}
export const DEFAULT_STATE={position:START,velocity:[0,0,0] as V,elapsed_s:0,yaw_rad:0}

export class SceneContext {
  readonly park:Park
  readonly air:Airspace
  readonly objects:Entity[]=[]
  readonly counts:Partial<Record<Kind,number>>={}
  constructor(park:Park,air=new Airspace(park.solids)){
    this.park=park;this.air=air
    for(const tile of park.tiles)for(const part of tile.parts){
      const {x,y,z,h,w,d,kind,color}=part
      const center=vector([x,y+h/2,z])
      if(!point(center))continue
      const id=this.objects.length+1
      const label=isVan(part)?'货车 · 车厢 A–D':isPickingRack(part)?
        (x===20?'仓库货架 S1 / S2':'仓库货架 S3 / S4'):nouns[kind]+(kind==='dock'?' '+part.id+' 号':'')
      this.objects.push({id,kind,center,size:vector([w,h,d]),color:'#'+color.toString(16).padStart(6,'0'),label})
      this.counts[kind]=(this.counts[kind]??0)+1
    }
  }
  find(kind:string,near:V,radius:number,limit:number,offset=0){
    if(kind!=='all'&&!Object.hasOwn(nouns,kind))reject('parameters','物体类型必须使用场景 counts 中的英文类别')
    if(!point(near)||!Number.isFinite(radius)||radius<=0||radius>1600||
      !Number.isInteger(offset)||offset<0||!Number.isInteger(limit)||limit<1||limit>32)
      reject('parameters','查询中心、半径或分页参数无效')
    return this.objects.filter(o=>(kind==='all'||o.kind===kind)&&distance(o.center,near)<=radius)
      .sort((a,b)=>distance(a.center,near)-distance(b.center,near)).slice(offset,offset+limit)
  }
  snapshot(state:State,rig=emptyRig()){
    // Include both nearby objects and representatives of less frequent categories.
    const close=this.find('all',state.position,1600,8)
    const examples=Object.keys(this.counts).flatMap(kind=>this.find(kind,state.position,1600,1))
    return {seed:this.park.seed,density:this.park.density,limits:LIMITS,home:START,
      clearance_m:HULL+BUFFER,state,counts:this.counts,rig:rigInfo(rig),nearby:[...new Set([...close,...examples])]}
  }
  get initial():State{return {...DEFAULT_STATE,margin_m:round(this.air.margin(START))}}
  object(id:number,action?:number){
    const obj=this.objects[id-1]
    if(!Number.isInteger(id)||!obj)reject('parameters','物体编号不存在，请用 find 获取当前园区的编号',action)
    return obj
  }
  // Generate inspection positions from the actual bounding box. Reject a
  // requested side when it has no route, rather than silently changing it.
  viewpoint(id:number,side:Viewpoint,from:V,action?:number){
    const obj=this.object(id)
    const candidates:V[]=[]
    for(const direction of Object.keys(faces) as (keyof typeof faces)[]){
      if(side!=='auto'&&direction!==side)continue
      const p=inspectionPoint(obj,direction)
      if(point(p)&&this.air.clear(p,p)&&clearSight(this.air,vector(p),obj))candidates.push(vector(p))
    }
    const target=candidates.sort((a,b)=>distance(from,a)-distance(from,b))
      .find(p=>this.air.plan(from,p).length)
    if(!target)reject('route','物体 #'+id+' 的指定方向没有找到视线无遮挡的观察位，请检查方向或使用 auto',action)
    return target
  }
}

export type Action=
  |HandlingAction
  |FlightPattern
  |{op:'inspectNearest',kind:string,count:number,seconds:number,side:Viewpoint}
  |{op:'flyTo',point:V,seconds:number,speed?:number}
  |{op:'flyPath',points:V[],speed?:number,seconds:number}
  |{op:'inspect',id:number,side:Viewpoint,seconds:number}
  |{op:'home',seconds:number,speed?:number}
  |{op:'hover',seconds:number}

export function compile(scene:SceneContext,from:V,actions:Action[],offset=0,initial:Rig=emptyRig()):Mission[]{
  if(!Array.isArray(actions)||!actions.length||actions.length+offset>128)
    reject('parameters','每份计划至少一个动作，整个任务最多 128 个动作')
  let origin=from
  let rig=initial
  let waypoints=0
  const result:Mission[]=[]
  function emit(a:Action){
    const ordinal=offset+result.length+1
    if(ordinal>128)reject('parameters','展开后的动作数量超过 128',ordinal)
    if(a&&handlingOp(a.op)){
      const work=service(rig,a as HandlingAction,ordinal)
      if(!serviceClear(scene.park.solids,work.target))reject('route','机械臂伸展空间受阻，不能装卸',ordinal)
      const via=serviceRoute(origin,work.target)
      const last=via.at(-1)
      if(last&&!scene.air.clear(last,work.target))reject('route','货位入口受阻，无法进出',ordinal)
      result.push({name:'P'+String(ordinal).padStart(2,'0'),...work,operation:a.op,radius:.09,via,speed:3.8})
      origin=work.target;rig=work.handling.after
      return
    }
    if(a&&(a.op==='orbit'||a.op==='survey'||a.op==='perimeter')){
      const [entry,...path]=patternPoints(a,ordinal)
      const obj=a.op==='orbit'&&a.id!==undefined?scene.object(a.id,ordinal):undefined
      const focus=obj?{center:[...obj.center] as V,size:[...obj.size] as V}:undefined
      if(path.some((p,i)=>!scene.air.clear(i?path[i-1]:entry,p)))
        reject('route','指定航线经过障碍物或越界，请改变中心、高度或范围',ordinal)
      if(focus&&path.some(p=>!clearSight(scene.air,p,focus)))
        reject('route','绕飞时目标会被遮挡，请调整半径或高度',ordinal)
      waypoints+=path.length
      if(waypoints+offset+actions.length>256)reject('limit','单批路径点过多，请拆分任务',ordinal)
      if(focus||distance(origin,entry)>.001){
        emit({op:'flyTo',point:entry,seconds:.25})
        const approach=result.at(-1)!
        approach.title=patternTitle(a)+' · 进入航线'
        approach.speed=a.speed
        // Acquire the optical axis before the first arc. The entry leg
        // itself is not an inspection of the object.
        if(focus)approach.focus=focus
      }
      if(offset+result.length>=128)reject('limit','展开后的动作数量超过 128',ordinal)
      const target=path.pop()!
      result.push({name:'P'+String(offset+result.length+1).padStart(2,'0'),title:patternTitle(a),
        operation:a.op,radius:.35,hold:a.seconds??.25,speed:a.speed,via:path,target,pattern:structuredClone(a),
        ...(obj?{focus,objectId:obj.id}:{})})
      origin=target
      return
    }
    if(!a||!('seconds' in a)||!seconds(a.seconds))reject('parameters','停留时间应为 0.1 至 120 秒',ordinal)
    if(a.op==='inspectNearest'){
      if(!Number.isInteger(a.count)||a.count<1||a.count>32||!Object.hasOwn(nouns,a.kind))
        reject('parameters','inspectNearest 需要场景英文类别和 1 至 32 的整数数量',ordinal)
      // Resolve the whole group at entry, before moving to its first member.
      const objects=scene.find(a.kind,origin,1600,a.count)
      if(objects.length!==a.count)
        reject('goal','要求 '+a.count+' 个'+nouns[a.kind as Kind]+'，园区只有 '+objects.length+' 个，无法满足数量要求',ordinal)
      for(const o of objects)emit({op:'inspect',id:o.id,seconds:a.seconds,side:a.side})
      return
    }
    let target:V,title:string
    if((a.op==='flyTo'||a.op==='home')&&a.speed!==undefined&&(!Number.isFinite(a.speed)||a.speed<.5||a.speed>MAX_SPEED))
      reject('parameters','速度上限应为 0.5 至 6.8 m/s',ordinal)
    switch(a.op){
      case 'flyPath':{
        if(!Array.isArray(a.points)||!a.points.length||a.points.length>32||a.points.some(p=>!point(p)))
          reject('parameters','flyPath 需要 1 至 32 个范围内的 [东, 高, 北] 坐标',ordinal)
        if(a.speed!==undefined&&(!Number.isFinite(a.speed)||a.speed<.5||a.speed>MAX_SPEED))
          reject('parameters','速度上限应为 0.5 至 6.8 m/s',ordinal)
        if(a.points.some(p=>!scene.air.clear(p,p)))reject('route','指定航点位于障碍物或安全缓冲区内',ordinal)
        waypoints+=a.points.length-1
        if(waypoints+offset+actions.length>256)reject('limit','单批路径点过多，请拆分任务',ordinal)
        target=a.points.at(-1)!;title='连续航线';break
      }
      case 'flyTo':target=a.point;title='坐标飞行';break
      case 'hover':target=origin;title='原地悬停';break
      case 'home':target=START;title='返回起点';break
      case 'inspect':
        title=scene.object(a.id,ordinal).label+' #'+a.id
        target=scene.viewpoint(a.id,a.side,origin,ordinal);break
      default:reject('parameters','未知仿真动作',ordinal)
    }
    if(!point(target))reject('parameters','坐标应为边界内的 [东, 高, 北] 三个数值',ordinal)
    if(!scene.air.clear(target,target))reject('route','目标落在障碍物或安全缓冲区内，请选择净空充足的坐标',ordinal)
    const exit=serviceRoute(origin,target)
    origin=[...target]
    const obj=a.op==='inspect'?scene.object(a.id):undefined
    result.push({name:'P'+String(ordinal).padStart(2,'0'),title,target:origin,radius:.35,hold:a.seconds,operation:a.op,
      ...(exit.length&&a.op!=='flyPath'?{via:exit}:{}),
      ...((a.op==='flyTo'||a.op==='home')&&a.speed!==undefined?{speed:a.speed}:{}),
      ...(a.op==='flyPath'?{via:a.points.slice(0,-1).map((p):V=>[...p]),speed:a.speed??MAX_SPEED}:{}),
      ...(obj?{objectId:obj.id,focus:{center:[...obj.center] as V,size:[...obj.size] as V}}:{})})
  }
  for(const action of actions)emit(action)
  return result
}
