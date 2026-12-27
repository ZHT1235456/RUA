import type { Airspace } from './flight.ts'
import { plus, type V } from './world.ts'

export type Focus={center:V,size:V}
export type Angles={yaw:number,pitch:number}
export const radians=Math.PI/180

export function lookAt(p:V,center:V,heading:number):Angles{
  const [x,y,z]=plus(center,p,-1),plane=Math.hypot(x,z)
  return {yaw:plane>.001?Math.atan2(x,z):heading,pitch:Math.atan2(y,plane)}
}

// A clear flight to an observation point does not imply a clear view. Check
// the optical axis as far as the near face of the target, without hull padding.
// Geometry in the object catalogue is rounded to millimetres.
export function clearSight(air:Airspace,p:V,focus:Focus){
  const v=plus(focus.center,p,-1)
  const ratios=v.map((x,i)=>Math.abs(2*x/focus.size[i]))
  const scale=Math.max(...ratios)
  if(!Number.isFinite(scale)||scale<=1)return false
  const t=1-1/scale
  const gap=.002/Math.abs(v[ratios.indexOf(scale)])
  return t>gap&&air.clear(p,plus(p,v,t-gap),0)
}

const wrap=(x:number)=>Math.atan2(Math.sin(x),Math.cos(x))
const advance=(x:number,delta:number,rate:number)=>x+Math.max(-rate,Math.min(rate,delta))

// Stabilised gimbal, absolute angles in the simulation frame. A new mission
// starts at the body heading so worker and live flight use the same initial pose.
export class Gimbal {
  yaw=0
  pitch=-.06
  locked=false
  reset(heading:number){
    this.yaw=heading
    this.pitch=-.06
    this.locked=false
  }
  track(air:Airspace,p:V,focus:Focus,heading:number,dt:number){
    const target=lookAt(p,focus.center,heading)
    const rate=dt*135*radians
    this.yaw=advance(this.yaw,wrap(target.yaw-this.yaw),rate)
    this.pitch=advance(this.pitch,target.pitch-this.pitch,rate)
    this.locked=Math.abs(wrap(target.yaw-this.yaw))<1e-7&&Math.abs(target.pitch-this.pitch)<1e-7&&clearSight(air,p,focus)
  }
}
