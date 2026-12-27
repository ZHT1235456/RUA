import * as T from 'three/webgpu'
import { mix, screenUV, vec2, vec3 } from 'three/tsl'
import type { Drone } from './drone'

// A neutral photographic environment with two broad softboxes and a strip
// light. Specular reflections respond to the actual surface normals and camera.
export function lightTent(){
  const w=512,h=256,pixels=new Uint16Array(w*h*4)
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const u=x/w,v=y/h
    const panel=(cx:number,cy:number,rx:number,ry:number)=>{
      const edge=Math.max(Math.abs(u-cx)/rx,Math.abs(v-cy)/ry)
      return Math.min(1,Math.max(0,(1-edge)*15))
    }
    const floor=.27+.13*Math.cos(v*4*Math.PI)
    const base=v<.47?floor:.09+.42*(v-.47)
    const key=panel(.18,.68,.1,.17)*4.5
    const fill=panel(.6,.65,.042,.168)*3.5
    const rim=panel(.855,.62,.098,.027)*6+panel(.46,.83,.18,.065)*2.8
    const i=4*(y*w+x)
    pixels[i]=T.DataUtils.toHalfFloat(base+key+.72*fill+.89*rim)
    pixels[i+1]=T.DataUtils.toHalfFloat(base+key+.87*fill+.97*rim)
    pixels[i+2]=T.DataUtils.toHalfFloat(base*1.16+.97*key+fill+rim)
    pixels[i+3]=T.DataUtils.toHalfFloat(1)
  }
  const t=new T.DataTexture(pixels,w,h,T.RGBAFormat,T.HalfFloatType)
  t.mapping=T.EquirectangularReflectionMapping
  t.magFilter=T.LinearFilter;t.minFilter=T.LinearFilter;t.needsUpdate=true
  return t
}

function contact(){
  const canvas=document.createElement('canvas')
  canvas.width=canvas.height=512
  const c=canvas.getContext('2d')!
  c.translate(256,256)
  function shade(x:number,z:number,w:number,h:number,opacity:number){
    c.save();c.translate(x,z);c.scale(w,h)
    const grad=c.createRadialGradient(0,0,0,0,0,1)
    grad.addColorStop(0,'rgba(7,15,25,'+opacity+')')
    grad.addColorStop(1,'rgba(7,15,25,0)')
    c.fillStyle=grad;c.fillRect(-1,-1,2,2);c.restore()
  }
  shade(0,0,245,198,.35)
  for(const i of [-1,1]){
    shade(i*64,0,26,92,.36)
    for(const j of [-1,1]){
      shade(i*64,j*51,22,27,.63);shade(i*64,j*51,10,17,.94)
    }
  }
  const mat=new T.MeshBasicMaterial({map:new T.CanvasTexture(canvas),transparent:true,depthWrite:false})
  const mesh=new T.Mesh(new T.PlaneGeometry(1.2,1.2),mat)
  mesh.rotation.x=-Math.PI/2
  mesh.position.y=-.2168
  return mesh
}

const views=[[.558,.337],[0,.078],[Math.PI,.3],[Math.PI,Math.PI/2-.001]]
export class Inspection {
  readonly scene=new T.Scene()
  private drone:Drone
  private camera=new T.PerspectiveCamera(32,1,.012,10)
  private shadow=new T.Mesh(new T.PlaneGeometry(4,4),
    new T.ShadowMaterial({opacity:.24,color:0x181818,depthWrite:false}))
  private shade=contact()
  private key=new T.DirectionalLight(0xfff4e6,2.18)
  private center=new T.Vector3()
  private azimuth=0
  private elevation=0
  private zoom=1
  private phase=0
  private dirty=true
  spinning=false
  preset=0
  constructor(drone:Drone){
    this.drone=drone
    this.scene.environment=lightTent()
    this.scene.environmentIntensity=.84
    const rad=screenUV.sub(vec2(.5,.55)).mul(vec2(1.1,.88)).length().mul(1.35).clamp()
    this.scene.backgroundNode=mix(vec3(.81),vec3(.36),rad)
    this.scene.add(new T.HemisphereLight(0xeaf4ff,0xb1c2dc,.52))
    this.key.position.set(1.4,2.8,-1.5)
    this.key.castShadow=true
    const map=this.key.shadow
    map.mapSize.set(2048,2048)
    Object.assign(map.camera,{left:-.82,right:.82,bottom:-.82,top:.82,near:2,far:5})
    map.camera.updateProjectionMatrix()
    map.autoUpdate=false;map.bias=-.00012;map.normalBias=.0007;map.radius=10
    this.scene.add(this.key,this.key.target)
    const edge=new T.DirectionalLight(0xc5defe,1.7)
    edge.position.set(-1.85,.92,1.3)
    this.shadow.position.y=-.2172;this.shadow.rotation.x=-Math.PI/2
    this.shadow.receiveShadow=true
    this.scene.add(edge,this.shadow,this.shade)
  }
  attach(){
    this.scene.add(this.drone.group)
    this.drone.group.visible=true
    this.drone.group.traverse(o=>{
      if(o instanceof T.Mesh)o.castShadow=!o.material.transparent
    })
    this.spinning=false;this.phase=0
    this.key.shadow.needsUpdate=true
    this.setView(0)
  }
  detach(){
    this.drone.group.traverse(o=>o.castShadow=false)
    this.drone.group.removeFromParent()
  }
  setView(index:number){
    this.preset=index
    ;[this.azimuth,this.elevation]=views[index]
    this.zoom=1;this.center.set(0,-.018,0);this.dirty=true
  }
  toggle(){
    this.spinning=!this.spinning
    this.key.shadow.needsUpdate=true;this.dirty=true
  }
  drag(dx:number,dy:number,pan:boolean){
    if(pan){
      const speed=this.camera.position.distanceTo(this.center)*.57/innerHeight
      const offset=new T.Vector3(-dx*speed,dy*speed,0).applyQuaternion(this.camera.quaternion)
      this.center.add(offset).clampLength(0,.48)
    }else{
      this.preset=-1
      this.azimuth+=dx*.0065
      this.elevation=T.MathUtils.clamp(this.elevation+dy*.006,-1.54,1.5698)
    }
    this.dirty=true
  }
  magnify(delta:number){
    this.zoom=T.MathUtils.clamp(this.zoom*Math.exp(delta*.001),.36,1.8)
    this.dirty=true
  }
  draw(renderer:T.WebGPURenderer,dt:number){
    const cam=this.camera,aspect=innerWidth/innerHeight
    if(!this.spinning&&!this.dirty&&cam.aspect===aspect)return
    cam.aspect=aspect;cam.updateProjectionMatrix()
    const top=Math.pow(Math.abs(Math.sin(this.elevation)),5)
    const d=this.zoom*Math.max(1.49+top*.56,2.40/aspect)
    const horizontal=d*Math.cos(this.elevation)
    cam.position.set(horizontal*Math.sin(this.azimuth),d*Math.sin(this.elevation),
      -horizontal*Math.cos(this.azimuth)).add(this.center)
    cam.lookAt(this.center)
    const ground=T.MathUtils.smoothstep(cam.position.y,-.2,-.08)
    this.shade.material.opacity=ground;this.shadow.material.opacity=.15*ground
    if(this.spinning)this.phase+=dt
    this.drone.preview(this.phase,this.spinning)
    const tone=renderer.toneMapping,exposure=renderer.toneMappingExposure
    try{
      renderer.toneMapping=T.ACESFilmicToneMapping
      renderer.toneMappingExposure=.96
      renderer.info.reset()
      renderer.render(this.scene,cam)
    }finally{
      renderer.toneMapping=tone;renderer.toneMappingExposure=exposure
    }
    this.dirty=false
  }
  invalidate(){this.dirty=true}
}
