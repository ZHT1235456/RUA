import { round, vector, type Entity, type SceneContext, type State } from './sceneContext.ts'
import { reject } from './diagnostic.ts'
import { lookAt, radians } from './gimbal.ts'
import type { V } from './world.ts'
import { emptyRig, type Rig } from './logistics.ts'

export const CAMERA_WIDTH=768, CAMERA_HEIGHT=432
const cols=96,rows=54,range=80,fov=58
export type Aim={object_id?:number,yaw_deg?:number,pitch_deg?:number}
export type Sighting={
  id:number,kind:Entity['kind'],center:V,distance_m:number,coverage_pct:number,screen:[number,number]
}
export type CameraView={
  position:V,elapsed_s:number,yaw_deg:number,pitch_deg:number,vertical_fov_deg:number,range_m:number,
  aim_id?:number,visible:Sighting[],truncated:boolean
}
export type Capture=(camera:CameraView)=>string
type Surface={lo:V,hi:V,object?:Entity,hits:number,sx:number,sy:number,nearest:number}

// Join the physical surfaces to their scene IDs. Extra fittings occlude rays
// even when they have no ID. Non-solid dock markers never seal an open bay.
function surfaces(scene:SceneContext,p:V,rig:Rig){
  const boxes=new Map<string,Surface>()
  const assemblies=new Map<string,Surface[]>()
  for(const {lo,hi,ownerCenter,slot} of scene.air.nearby(p,range)){
    if(slot&&!Object.values(rig.places).includes(slot))continue
    const center=vector(lo.map((v,i)=>(v+hi[i])/2)),size=vector(lo.map((v,i)=>hi[i]-v))
    const surface={lo,hi,hits:0,sx:0,sy:0,nearest:range}
    boxes.set(center+'|'+size,surface)
    if(ownerCenter){
      const key=ownerCenter.join()
      if(!assemblies.has(key))assemblies.set(key,[])
      assemblies.get(key)!.push(surface)
    }
  }
  for(const obj of scene.objects){
    if(obj.kind==='road'||obj.kind==='dock')continue
    if(Math.abs(obj.center[0]-p[0])>range+obj.size[0]/2||Math.abs(obj.center[2]-p[2])>range+obj.size[2]/2)continue
    const surface=boxes.get(obj.center+'|'+obj.size)
    if(surface)surface.object=obj
    if(obj.kind==='shelf'||obj.kind==='truck')
      for(const part of assemblies.get(obj.center.join())??[])part.object=obj
  }
  return [...boxes.values()]
}

// Physical line of sight uses uninflated boxes, not aircraft clearance.
function trace(boxes:Surface[],p:V,d:V){
  let best=range,hit:Surface|undefined
  outer:for(const box of boxes){
    let near=.085,far=best
    for(let i=0;i<3;i++){
      const lo=box.lo[i]-p[i],hi=box.hi[i]-p[i],v=d[i]
      if(Math.abs(v)<1e-10){
        if(lo>0||hi<0)continue outer
      }else{
        near=Math.max(near,(v<0?hi:lo)/v)
        far=Math.min(far,(v<0?lo:hi)/v)
        if(near>far)continue outer
      }
    }
    if(near<best){best=near;hit=box}
  }
  if(hit)hit.nearest=Math.min(hit.nearest,best)
  return hit
}

export function observe(scene:SceneContext,state:State,aim:Aim={},rig=emptyRig()):CameraView{
  const p=state.position
  let yaw=aim.yaw_deg??Math.atan2(Math.sin(state.yaw_rad),Math.cos(state.yaw_rad))/radians
  let pitch=aim.pitch_deg??-12
  if(aim.object_id!==undefined){
    if(aim.yaw_deg!==undefined||aim.pitch_deg!==undefined)reject('parameters','指定观察对象时无需再指定角度')
    const angles=lookAt(p,scene.object(aim.object_id).center,yaw*radians)
    yaw=angles.yaw/radians
    pitch=angles.pitch/radians
  }
  if(!Number.isFinite(yaw)||!Number.isFinite(pitch)||yaw< -180||yaw>360||Math.abs(pitch)>90)
    reject('parameters','方位角范围为 -180 至 360 度，仰角范围为 -90 至 90 度')
  yaw=round((yaw+360)%360)%360
  pitch=round(pitch)
  const sy=Math.sin(yaw*radians),cy=Math.cos(yaw*radians)
  const sp=Math.sin(pitch*radians),cp=Math.cos(pitch*radians)
  const pixel=2*Math.tan(fov*radians/2)/rows
  const boxes=surfaces(scene,p,rig)
  // Pixel centres in a 16:9 pinhole camera. Only the first hit on each ray
  // receives credit. A requested focus is not proof of visibility.
  for(let j=0;j<rows;j++)for(let i=0;i<cols;i++){
    const u=(i+.5-cols/2)*pixel,v=(rows/2-j-.5)*pixel,s=1/Math.hypot(u,v,1)
    const forward=cp-v*sp
    const box=trace(boxes,p,[(forward*sy+u*cy)*s,(sp+v*cp)*s,(forward*cy-u*sy)*s])
    if(box){box.hits++;box.sx+=i+.5;box.sy+=j+.5}
  }
  // The walls and deck share one physical truck ID, even through its open rear.
  const byObject=new Map<number,Surface>()
  for(const b of boxes)if(b.object&&b.hits){
    const first=byObject.get(b.object.id)
    if(!first)byObject.set(b.object.id,b)
    else{
      first.hits+=b.hits;first.sx+=b.sx;first.sy+=b.sy
      first.nearest=Math.min(first.nearest,b.nearest)
    }
  }
  const seen=[...byObject.values()].filter(b=>b.hits>=2).sort((a,b)=>
    Number(b.object!.id===aim.object_id)-Number(a.object!.id===aim.object_id)||b.hits-a.hits||a.nearest-b.nearest)
  const visible=seen.slice(0,16).map((b):Sighting=>{
    const {id,kind,center}=b.object!
    return {id,kind,center,distance_m:round(b.nearest),coverage_pct:round(b.hits*100/(cols*rows)),
      screen:[round(b.sx/b.hits/cols),round(b.sy/b.hits/rows)]}
  })
  return {position:[...p],elapsed_s:state.elapsed_s,yaw_deg:yaw,pitch_deg:pitch,vertical_fov_deg:fov,range_m:range,
    ...(aim.object_id===undefined?{}:{aim_id:aim.object_id}),visible,truncated:seen.length>visible.length}
}
