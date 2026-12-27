import type { Flight } from './flight.ts'
import { dock, slots } from './logistics.ts'
import type { V } from './world.ts'

// Body axes are +X right, +Y up, +Z aft. The socket face is in airframe
// millimetres. Joint coordinates are in metres relative to the receiver.
export const socket:V=[0,-98,64]
export const receiver:V=[0,socket[1]/1000-.012,socket[2]/1000]
export const shoulderY=-.054, foldedY=-.182, gripOffset=.15
const ramp=(x:number,a:number,b:number)=>{
  const u=Math.max(0,Math.min(1,(x-a)/(b-a)))
  return u*u*(3-2*u)
}
type Pose=Pick<Flight,'p'|'pitch'|'roll'|'yaw'|'task'|'progress'|'complete'|'rig'>

// Inverse of the YXZ body rotation. The worker uses the same joint solution as
// the renderer, without pulling a Three.js scene into each planning worker.
function localGrip(f:Pose,[x,h,north]:V):V{
  const dx=x-f.p[0],dy=h+gripOffset-f.p[1],dz=f.p[2]-north
  const s=Math.sin(f.yaw),c=Math.cos(f.yaw),u=c*dx+s*dz,w=c*dz-s*dx
  const v=Math.cos(f.pitch)*dy-Math.sin(f.pitch)*w
  return [
    Math.cos(f.roll)*u-Math.sin(f.roll)*v,
    Math.sin(f.roll)*u+Math.cos(f.roll)*v-receiver[1],
    Math.sin(f.pitch)*dy+Math.cos(f.pitch)*w-receiver[2]
  ]
}

// The camera and yoke sweep fits inside a 146 mm sphere about the bearing
// (94 mm below the origin). The skids stop 217 mm below the origin.
const underside=.240
function clearance(f:Pose,lift:number,wrist:V,elbow:V,turn:number){
  const up=Math.cos(f.pitch)*Math.cos(f.roll)
  if(lift>=.65){
    // The last part of the lift is a straight, aligned insertion.
    return up>=Math.cos(.04)&&Math.hypot(f.p[0]-dock[0],f.p[1]-dock[1],f.p[2]-dock[2])<=.015
  }
  const drop=-receiver[1]-wrist[1],jointDrop=-receiver[1]-elbow[1]
  // The 47 mm wrist cap must be below the entire gimbal sweep before
  // allowing wrist rotation. Include the lateral reach of both open jaws.
  const tilt=turn?2*Math.sqrt(Math.max(0,1-up*up)):0
  if(!(drop-.047-.215*tilt>underside&&drop>jointDrop&&jointDrop>=.215))return false
  // A 38 mm radius contains each link section. Only the part of the
  // lower link above the clear plane can come near the skids or camera.
  const t=Math.max(0,Math.min(1,(underside+.038-jointDrop)/(drop-jointDrop)))
  return Math.abs(elbow[0]+(wrist[0]-elbow[0])*t)<=.070&&receiver[2]+wrist[2]*t>=.040
}

export function armMotion(f:Pose){
  const p=f.progress
  const action=!f.complete&&p>0?f.task.handling?.action:undefined
  const mounting=action?.op==='attachArm'||action?.op==='detachArm'
  const handling=action?.op==='loadCargo'||action?.op==='unloadCargo'
  const engaged=mounting?(action.op==='attachArm'?p>=.5:p<.5):f.rig.attached
  const lift=mounting?ramp(Math.min(p,1-p),.045,.47):0
  const touch=action?.op==='loadCargo'?p:1-p
  const closure=handling?ramp(touch,.37,.5):Number(!!f.rig.carrying)
  const extension=handling?ramp(touch,.05,.37)*(1-ramp(touch,.5,.94)):0
  const turn=ramp(extension,.1,.72)
  const wrist:V=[0,foldedY,0]
  if(handling&&extension>0){
    const slot=action.op==='loadCargo'?f.rig.places[action.id]:action.destination
    const target=localGrip(f,slots[slot].position)
    for(let i=0;i<3;i++)wrist[i]+=(target[i]-wrist[i])*extension
  }
  // The elbow hinge stays in the aft plane between the two skids.
  const elbow:V=[.068-.016*extension,(wrist[1]+shoulderY)/2+.012*(1-extension),0]
  return {action,engaged,lift,touch,closure,turn,wrist,elbow,clear:clearance(f,lift,wrist,elbow,turn)}
}
