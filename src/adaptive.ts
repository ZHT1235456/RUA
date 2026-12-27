import { BASE_KG, ARM_KG, CAPACITY_KG } from './logistics.ts'
import { plus, distance, type V } from './world.ts'

// Translational simulation in SI units. The controller never reads the
// simulated true mass or wind. It identifies them from thrust and velocity.
const G=9.81
const norm=(v:V)=>Math.hypot(...v)
const zero=():V=>[0,0,0]
const scale=(v:V,k:number):V=>[v[0]*k,v[1]*k,v[2]*k]
function bound(v:V,max:number){const n=norm(v);return n>max?scale(v,max/n):v}
export const initialEstimate=()=>({mass:BASE_KG,wind:zero()})
export type Estimate=ReturnType<typeof initialEstimate>
export type Reference={p:V,v:V,nextV:V}
export function command(s:Estimate,p:V,v:V,r:Reference,dt:number){
  const ff=scale(plus(r.nextV,r.v,-1),1/dt)
  const pd=plus(plus(ff,plus(r.p,p,-1),20),plus(r.v,v,-1),8)
  const desired=bound(pd,7.5)
  desired[1]+=G
  const thrust=plus(scale(desired,s.mass),s.wind,-1)
  return bound(thrust,58)
}

// Measured acceleration determines a vertical equivalent mass. Vertical
// wind enters that estimate; mass and vertical gust are not independently
// identifiable from one acceleration sample. No update in near free fall.
export function identify(s:Estimate,force:V,before:V,after:V,dt:number){
  const a=scale(plus(after,before,-1),1/dt)
  const specific=G+a[1]
  if(specific>3){
    const correction=(force[1]-specific*s.mass)/specific
    s.mass=Math.max(BASE_KG-.2,Math.min(BASE_KG+ARM_KG+CAPACITY_KG+.25,
      s.mass+(1-Math.exp(-dt/.072))*correction))
  }
  for(const i of [0,2]){
    const residual=s.mass*a[i]-force[i]
    s.wind[i]+=(1-Math.exp(-dt/.1))*(Math.max(-8,Math.min(8,residual))-s.wind[i])
  }
}
export function plant(v:V,force:V,mass:number,gust:V,dt:number):V{
  const a=scale(plus(force,gust),1/mass)
  a[1]-=G
  return plus(v,a,dt)
}

// Smooth pulses in newtons. Deterministic phase allows exact worker replay.
export function windForce(t:number,travel:number,remaining:number):V{
  const edge=Math.min(1,Math.max(0,Math.min(travel,remaining)/.8))
  const pulse=(s:number)=>Math.max(0,Math.sin(s))**2
  const a=pulse(t*1.48+.6),b=pulse(t*2.18-1.2)
  return scale([4.6*a-2.6*b,.48*b-.28*a,3.3*b-2.7*a],edge*edge*(3-2*edge))
}

export class Adaptive {
  state=initialEstimate()
  enabled=true
  previous=zero()
  gust=zero()
  force=zero()
  mass=BASE_KG
  error=0
  peak=0
  sum=0
  ticks=0
  get rms(){return Math.sqrt(this.sum/Math.max(1,this.ticks))}
  step(p:V,v:V,ref:V,next:V,mass:number,wind:V,dt:number){
    const nextV=scale(plus(next,ref,-1),1/dt)
    this.force=command(this.state,p,v,{p:ref,v:this.previous,nextV},dt)
    this.previous=nextV
    const output=plant(v,this.force,mass,wind,dt)
    this.gust=wind;this.mass=mass
    return output
  }
  measure(before:V,actual:V,dt:number){
    if(this.enabled)identify(this.state,this.force,before,actual,dt)
  }
  record(p:V,ref:V){
    this.error=distance(p,ref)
    this.peak=Math.max(this.peak,this.error)
    this.sum+=this.error**2
    this.ticks++
  }
}
