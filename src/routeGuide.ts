import * as T from 'three/webgpu'
import { positionAt, type Motion } from './trajectory.ts'
import { distance } from './world.ts'
import type { Flight } from './flight.ts'

const smooth=(x:number)=>T.MathUtils.smoothstep(x,0,1)
const SEGMENTS=128

// Time indexes the active polynomial even on a loop or a self-intersection.
// The arc table lets the display crop in metres, independent of flight speed.
export class ArcTable {
  readonly path:Motion
  readonly distances:Float64Array
  readonly step:number
  constructor(path:Motion){
    this.path=path
    const n=Math.max(1,Math.ceil(path.duration*30))
    this.step=path.duration/n
    this.distances=new Float64Array(n+1)
    let prev=path.knots[0]
    for(let i=1;i<=n;i++){
      const p=positionAt(path,this.step*i)
      this.distances[i]=this.distances[i-1]+distance(p,prev)
      prev=p
    }
  }
  get length(){return this.distances[this.distances.length-1]}
  progress(t:number){
    if(t<=0)return 0
    if(t>=this.path.duration)return this.length
    const index=t/this.step,i=Math.min(Math.floor(index),this.distances.length-2)
    return T.MathUtils.lerp(this.distances[i],this.distances[i+1],index-i)
  }
  at(s:number){
    const d=this.distances
    let a=0,b=d.length-1
    if(s<=0)return this.path.knots[0]
    if(s>=this.length)return this.path.knots.at(-1)!
    while(b-a>1){
      const mid=(a+b)>>1
      if(d[mid]<=s)a=mid
      else b=mid
    }
    return positionAt(this.path,this.step*(a+(s-d[a])/(d[b]-d[a])))
  }
}

// One repeating tile. Increasing texture Y follows the direction of travel.
// A soft graphite edge keeps the white light legible over concrete and sky.
function arrowTexture(){
  const tile=document.createElement('canvas')
  tile.width=256;tile.height=512
  const c=tile.getContext('2d')!
  const base=c.createLinearGradient(0,0,256,0)
  for(const [x,alpha] of [[0,0],[.2,.08],[.42,.3],[.5,.48],[.58,.3],[.8,.08],[1,0]])
    base.addColorStop(x,'rgba(5,8,10,'+alpha+')')
  c.fillStyle=base;c.fillRect(0,0,256,512)
  const beam=c.createLinearGradient(0,0,0,512)
  for(const [y,alpha] of [[0,.48],[.26,.74],[.4,.98],[.55,.92],[.75,.34],[1,.48]])
    beam.addColorStop(y,'rgba(255,255,255,'+alpha+')')
  c.fillStyle=beam;c.fillRect(122,0,12,512)
  const tail=c.createLinearGradient(0,36,0,268)
  tail.addColorStop(0,'rgba(255,255,255,0)')
  tail.addColorStop(1,'rgba(255,255,255,.48)')
  c.fillStyle=tail;c.beginPath()
  c.moveTo(122,36);c.lineTo(134,36);c.lineTo(169,248);c.lineTo(128,286);c.lineTo(87,248);c.fill()
  c.beginPath();c.moveTo(65,222);c.lineTo(128,283);c.lineTo(191,222)
  c.lineJoin='round';c.lineCap='round'
  c.shadowColor='#0009';c.shadowBlur=16
  c.lineWidth=42;c.strokeStyle='rgba(12,14,15,.6)';c.stroke()
  c.shadowColor='rgba(255,255,255,.8)';c.shadowBlur=22
  c.lineWidth=27;c.strokeStyle='#fff';c.stroke()
  const map=new T.CanvasTexture(tile)
  map.colorSpace=T.SRGBColorSpace
  map.flipY=false
  map.wrapT=T.RepeatWrapping
  map.anisotropy=4
  return map
}

export class RouteGuide {
  readonly mesh:T.Mesh<T.BufferGeometry,T.MeshBasicMaterial>
  private arc?:ArcTable
  private positions=new T.BufferAttribute(new Float32Array((SEGMENTS+1)*6),3).setUsage(T.DynamicDrawUsage)
  private uv=new T.BufferAttribute(new Float32Array((SEGMENTS+1)*4),2).setUsage(T.DynamicDrawUsage)
  private rgba=new T.BufferAttribute(new Float32Array((SEGMENTS+1)*8).fill(1),4).setUsage(T.DynamicDrawUsage)
  private centers=Array.from({length:SEGMENTS+1},()=>new T.Vector3())
  private screen=Array.from({length:SEGMENTS+1},()=>new T.Vector2())
  private pixels=new Float64Array(SEGMENTS+1)
  private opacity=new Float32Array(SEGMENTS+1)
  constructor(map=arrowTexture()){
    const geometry=new T.BufferGeometry()
    geometry.setAttribute('position',this.positions)
    geometry.setAttribute('uv',this.uv)
    geometry.setAttribute('color',this.rgba)
    const indices=[]
    for(let i=0;i<SEGMENTS*2;i+=2)indices.push(i,i+1,i+2,i+1,i+3,i+2)
    geometry.setIndex(indices)
    geometry.setDrawRange(0,0)
    const material=new T.MeshBasicMaterial({map,vertexColors:true,transparent:true,depthWrite:false,
      depthTest:true,side:T.DoubleSide,forceSinglePass:true,fog:false,toneMapped:false})
    this.mesh=new T.Mesh(geometry,material)
    this.mesh.name='Upcoming flight path'
    this.mesh.frustumCulled=false
    this.mesh.matrixAutoUpdate=false
    this.mesh.visible=false
    this.mesh.renderOrder=4
  }
  update(f:Flight,cam:T.PerspectiveCamera,mode:number,height:number,enabled:boolean){
    const mesh=this.mesh,path=f.activeMotion
    mesh.visible=false
    if(!path||!path.duration||!enabled||f.braking||f.phase!=='Reach')return
    if(this.arc?.path!==path)this.arc=new ArcTable(path)
    const arc=this.arc,flown=arc.progress(f.motionTime)
    const gap=mode===2?1.25:.82
    const look=Math.min(arc.length-flown,11+Math.hypot(...f.v)*1.15)
    const span=look-gap
    if(span<.08)return
    const scale=T.MathUtils.clamp(height/930,.68,1.32)
    const focal=height*.5*cam.projectionMatrix.elements[5]
    const n=Math.min(SEGMENTS,Math.max(24,Math.ceil(span/.115)))
    cam.updateMatrixWorld()
    mesh.matrix.copy(cam.matrixWorld)
    mesh.matrixWorldNeedsUpdate=true
    const strength=smooth(span/2.2)*(.48+.52*smooth(f.motionTime/.22))
    let count=0
    for(let i=0;i<=n;i++){
      const ahead=gap+span*i/n
      const xyz=arc.at(flown+ahead)
      const p=this.centers[count].set(xyz[0],xyz[1],-xyz[2]).applyMatrix4(cam.matrixWorldInverse)
      // In cockpit view an axial route projects to one point. Drop the near
      // end into the lower field of view and converge to the real path ahead.
      if(mode===1)p.y-=.38*(1-smooth(ahead/12))
      if(mode===2)p.z=Math.min(p.z,-cam.near-.1)
      if(p.z>=-cam.near-.015){
        if(count)break
        continue
      }
      const q=this.screen[count].set(p.x,p.y).multiplyScalar(-focal/p.z)
      const step=count?q.distanceTo(this.screen[count-1]):0
      if(count&&step<.08&&i!==n)continue
      this.pixels[count]=count?this.pixels[count-1]+step:0
      this.opacity[count]=strength*smooth((ahead-gap)/.9)*smooth((look-ahead)/Math.min(span*.46,3.8))
      count++
    }
    if(count<2||this.pixels[count-1]<4)return

    // Build a camera-facing strip with a pixel-scaled width. It keeps true
    // scene depth, so a building or the drone itself can occlude the guide.
    const length=this.pixels[count-1]
    const travel=f.time*.94+flown*.065
    const phase=travel%1
    const pitch=66*scale
    for(let i=0;i<count;i++){
      const a=this.screen[Math.max(0,i-1)],b=this.screen[Math.min(count-1,i+1)]
      const p=this.centers[i],s=this.pixels[i]
      const dx=b.x-a.x,dy=b.y-a.y
      const pulse=(.5+.5*Math.cos(Math.PI*2*(s/pitch/4-travel*.43)))**4
      let width=(mode===2?19:22)*scale*(1-.24*s/length)*(1+pulse*.16)
      // Bound the inner edge by the projected radius of curvature. A tight
      // hairpin seen almost edge-on must not fold the arrow back on itself.
      if(i>0&&i<count-1){
        const c=this.screen[i]
        const cross=Math.abs((c.x-a.x)*dy-(c.y-a.y)*dx)
        if(cross>1e-6){
          const radius=(s-this.pixels[i-1])*(this.pixels[i+1]-s)*Math.hypot(dx,dy)/(2*cross)
          width=Math.min(width,Math.max(.9,radius*.95))
        }
      }
      const k=-p.z*width/(focal*Math.max(.001,Math.hypot(dx,dy)))
      const alpha=this.opacity[i]*smooth(s/(18*scale))*smooth((length-s)/(30*scale))*(.86+.14*pulse)
      const j=i*2,v=s/pitch-phase
      this.positions.setXYZ(j,p.x-dy*k,p.y+dx*k,p.z)
      this.positions.setXYZ(j+1,p.x+dy*k,p.y-dx*k,p.z)
      this.uv.setXY(j,0,v);this.uv.setXY(j+1,1,v)
      this.rgba.setW(j,alpha);this.rgba.setW(j+1,alpha)
    }
    this.positions.needsUpdate=this.uv.needsUpdate=this.rgba.needsUpdate=true
    mesh.geometry.setDrawRange(0,(count-1)*6)
    mesh.visible=true
  }
}
