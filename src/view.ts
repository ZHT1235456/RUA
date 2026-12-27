import * as T from 'three/webgpu'
import { backgroundRotation, equirectUV, normalWorldGeometry, texture, vec3, mix, smoothstep } from 'three/tsl'
import { Drone } from './drone'
import { Inspection } from './inspection'
import { BUFFER, HULL, clamp, localAxes, type Flight } from './flight.ts'
import { distance, plus, type Park, type V } from './world.ts'
import type { Library } from './materials'
import { Scenery } from './scenery'
import { RouteGuide } from './routeGuide.ts'
import { FlightInk } from './flightInk.ts'
import { TransportView } from './transportView.ts'
import { van, slots } from './logistics.ts'
import { CAMERA_HEIGHT, CAMERA_WIDTH, type CameraView } from './observation.ts'

const up=new T.Vector3(0,1,0)
const north=new T.Vector3(0,0,-1)
function point(v:V){return new T.Vector3(v[0],v[1],-v[2])}
class Inspector {
  group=new T.Group()
  private target=new T.Mesh(new T.SphereGeometry(1,18,12),
    new T.MeshBasicMaterial({color:0xffffff,wireframe:true,transparent:true,opacity:.62,depthTest:false}))
  private body=new T.Mesh(new T.SphereGeometry(HULL,16,10),
    new T.MeshBasicMaterial({color:0xffffff,wireframe:true,transparent:true,opacity:.34,depthTest:false}))
  private edges=new T.EdgesGeometry(new T.BoxGeometry())
  private lines=new T.LineBasicMaterial({color:0x121212,transparent:true,opacity:.66})
  private boxes:T.LineSegments[]=[]
  private path=new T.Line(new T.BufferGeometry(),new T.LineBasicMaterial({color:0xffffff,depthTest:false}))
  private last=-1
  constructor(){
    this.group.add(this.target,this.body,this.path)
    this.path.frustumCulled=false
    this.path.geometry.setAttribute('position',new T.BufferAttribute(new Float32Array(3*513),3))
  }
  update(f:Flight,enabled:boolean){
    this.group.visible=enabled
    if(!enabled)return
    this.target.visible=f.mission>=0
    this.target.position.copy(point(f.task.target));this.target.scale.setScalar(f.task.radius)
    this.body.position.copy(point(f.p))
    const coords=this.path.geometry.attributes.position
    ;[f.p,...f.route].forEach(([x,y,z],i)=>coords.setXYZ(i,x,y,-z))
    coords.needsUpdate=true
    this.path.geometry.setDrawRange(0,f.route.length+1)
    if(f.time>=this.last&&f.time-this.last<.2)return
    this.last=f.time
    const bounds=f.air.nearby(f.p,18)
    while(this.boxes.length<bounds.length){
      const box=new T.LineSegments(this.edges,this.lines)
      this.boxes.push(box);this.group.add(box)
    }
    this.boxes.forEach((box,i)=>{
      box.visible=!!bounds[i]
      if(!box.visible)return
      const {lo,hi}=bounds[i]
      const pad=2*(HULL+BUFFER)
      box.position.copy(point(plus(lo,hi))).multiplyScalar(.5)
      box.scale.set(hi[0]-lo[0]+pad,hi[1]-lo[1]+pad,hi[2]-lo[2]+pad)
    })
  }
}
export const CAMERAS=['跟随','第一视角','俯视']
export class View {
  private scene=new T.Scene()
  private camera=new T.PerspectiveCamera(58,1,.085,1800)
  private sensor?:{canvas:HTMLCanvasElement,target:T.CanvasTarget,camera:T.PerspectiveCamera}
  private sun=new T.DirectionalLight(0xffefdd,3.65)
  private lib:Library
  private drone=new Drone()
  private logistics:TransportView
  private workMix=0
  private rotorTime=0
  private viewer?:Inspection
  private chaseScale=.84
  private inspector=new Inspector()
  private guide=new RouteGuide()
  private ink=new FlightInk()
  private lens=new T.Quaternion()
  private lensMix=0
  private lastFlight?:Flight
  writing=false
  get inkVisible(){return this.ink.mesh.visible&&this.ink.mesh.geometry.drawRange.count>0}
  get centred(){
    const f=this.lastFlight
    if(!f?.task.focus||!f.gimbal.locked)return false
    const q=point(f.task.focus.center).project(this.camera)
    return Math.hypot(q.x,q.y)<.001&&Math.abs(q.z)<=1
  }
  guidance=true
  get guideVisible(){return this.guide.mesh.visible}
  private shade:T.Mesh<T.PlaneGeometry,T.MeshBasicMaterial>
  private projection:T.Mesh<T.PlaneGeometry,T.MeshBasicMaterial>
  private scenery:Scenery
  private lastStream=-1
  private shadowAnchor:V=[0,-100,0]
  private camLength=1
  private scale=1
  renderer:T.WebGPURenderer
  backend:string
  debug=false
  mode=0
  elevation=0
  azimuth=0
  quality='auto'
  get tiles(){return this.scenery.loaded}
  // Separate render destination, independent of the user's camera, HUD and
  // window. The virtual gimbal uses the exact pose sampled by observe().
  capture(view:CameraView){
    if(this.backend!=='WebGPU')throw new Error('当前设备暂不支持机载画面')
    if(!this.sensor){
      const canvas=document.createElement('canvas')
      const target=new T.CanvasTarget(canvas)
      target.setSize(CAMERA_WIDTH,CAMERA_HEIGHT,false)
      const camera=new T.PerspectiveCamera(view.vertical_fov_deg,CAMERA_WIDTH/CAMERA_HEIGHT,.085,1800)
      this.sensor={canvas,target,camera}
    }
    const {camera,canvas,target}=this.sensor
    camera.position.copy(point(view.position))
    camera.rotation.set(view.pitch_deg*Math.PI/180,-view.yaw_deg*Math.PI/180,0,'YXZ')
    const original=this.renderer.getCanvasTarget()
    const overlays=[this.drone.group,this.guide.mesh,this.ink.mesh,this.inspector.group,this.shade,this.projection]
    const visibility=overlays.map(obj=>obj.visible)
    try{
      for(const obj of overlays)obj.visible=false
      this.renderer.setCanvasTarget(target)
      this.renderer.render(this.scene,camera)
      const frame=canvas.toDataURL('image/jpeg',.84)
      if(!frame.startsWith('data:image/jpeg;base64,')||frame.length>350000)throw new Error('无法生成机载画面')
      return frame
    }finally{
      this.renderer.setCanvasTarget(original)
      overlays.forEach((obj,i)=>{obj.visible=visibility[i]})
    }
  }
  inspect(){
    this.viewer??=new Inspection(this.drone)
    this.viewer.attach()
    return this.viewer
  }
  leaveInspection(){
    this.viewer?.detach()
    this.scene.add(this.drone.group)
  }
  zoomChase(delta:number){
    this.chaseScale=clamp(this.chaseScale*Math.exp(delta*.00085),.665,1.3)
  }
  constructor(renderer:T.WebGPURenderer,world:Park,lib:Library){
    this.renderer=renderer;this.lib=lib
    this.logistics=new TransportView(lib.soft)
    this.backend='isWebGPUBackend' in renderer.backend?'WebGPU':'WebGL 2'
    const dir=backgroundRotation.mul(normalWorldGeometry).xyz.mul(vec3(1,2.1,1)).normalize()
    const sky=texture(lib.sky,equirectUV(dir)).rgb.mul(vec3(.65,1.05,1.47))
    this.scene.backgroundNode=mix(vec3(.597,.723,.839),sky,smoothstep(-.012,.13,dir.y))
    this.scene.backgroundRotation.y=1.24
    this.scene.environment=lib.sky
    this.scene.environmentIntensity=.28
    this.scene.fog=new T.FogExp2(0xcbddec,.00275)
    this.scene.add(new T.HemisphereLight(0xcadfff,0xf3e1d3,.75))
    renderer.shadowMap.enabled=true
    renderer.shadowMap.type=T.PCFShadowMap
    const sun=this.sun
    sun.castShadow=true
    const shadow=sun.shadow
    shadow.mapSize.set(2048,2048)
    Object.assign(shadow.camera,{left:-53,right:53,top:53,bottom:-53,near:1,far:230})
    shadow.camera.updateProjectionMatrix()
    shadow.normalBias=.045;shadow.bias=-.00018;shadow.radius=1.3
    shadow.autoUpdate=false
    this.scene.add(sun,sun.target)
    const floor=new T.Mesh(new T.PlaneGeometry(3000,3000),lib.concrete)
    floor.rotation.x=-Math.PI/2;floor.receiveShadow=true
    this.shade=new T.Mesh(new T.PlaneGeometry(1.4,1),lib.soft.clone())
    this.shade.rotation.x=-Math.PI/2
    this.projection=new T.Mesh(new T.PlaneGeometry(1.12,1.12).rotateX(-Math.PI/2),lib.projection)
    this.scenery=new Scenery(world,lib)
    this.scene.add(floor,this.shade,this.projection,this.scenery.root,this.drone.group,this.inspector.group,this.guide.mesh,this.ink.mesh,this.logistics.root)
    this.resize()
  }
  async prepare(f:Flight){
    // Let WebGPU build the park's pipelines asynchronously while the media
    // compositor plays the opening. The idle flight clock stays at zero.
    if(this.backend!=='WebGPU')return
    this.drone.pose(f,0)
    this.logistics.update(f)
    this.frame(f,0)
    await this.renderer.compileAsync(this.scene,this.camera)
    if(this.camera.aspect!==innerWidth/innerHeight)this.resize()
  }
  change(world:Park){
    this.scenery.dispose()
    this.scenery=new Scenery(world,this.lib)
    this.scene.add(this.scenery.root)
    this.lastStream=-1
    this.sun.shadow.needsUpdate=true
  }
  resize(){
    this.viewer?.invalidate()
    const w=innerWidth,h=innerHeight
    const s=this.quality==='auto'?this.scale:this.quality==='high'?1.2:.67
    const ratio=Math.min(devicePixelRatio,Math.sqrt(2260000/(w*h)))*s
    this.renderer.setPixelRatio(ratio)
    this.renderer.setSize(w,h,false)
    this.camera.aspect=w/h
    this.camera.updateProjectionMatrix()
  }
  adapt(fps:number){
    if(this.quality!=='auto')return
    const old=this.scale
    if(fps<44)this.scale=Math.max(.62,this.scale-.09)
    else if(fps>57)this.scale=Math.min(1,this.scale+.05)
    if(old!==this.scale)this.resize()
  }
  private frame(f:Flight,dt:number){
    const cam=this.camera,p=f.p
    if(f!==this.lastFlight){
      this.lastFlight=f;this.lensMix=this.workMix=0
    }
    const trace=f.task.trace
    this.writing=!!trace&&this.mode!==1&&(trace.drawing||trace.index>0||f.inside)
    this.ink.update(f.strokes,this.writing&&this.guidance)
    const yaw=f.yaw+this.azimuth
    const [forward,right]=localAxes(yaw)
    // In plan view cut away roofs that would otherwise hide the aircraft.
    const near=this.mode===2&&!this.writing?35.8:.085
    if(cam.near!==near){cam.near=near;cam.updateProjectionMatrix()}
    cam.up.copy(up)
    this.drone.group.visible=this.mode!==1
    if(trace&&this.writing){
      // Frame the whole number from the same north-up viewpoint, including
      // pen-up moves between digits. The drone moves relative to this frame.
      cam.position.copy(point(trace.center))
      const halfWidth=7*String(trace.value).length+2
      cam.position.y+=Math.max(13,halfWidth/cam.aspect)/Math.tan(cam.fov*Math.PI/360)
      cam.up.copy(north);cam.lookAt(point(trace.center))
    }else if(this.mode===2){
      cam.position.copy(point(p));cam.position.y+=38
      cam.up.copy(north);cam.lookAt(point(p))
    }else if(this.mode===1){
      cam.position.copy(point(p))
      cam.rotation.set(-.06+this.elevation,-yaw,0,'YXZ')
    }else{
      const d=this.chaseScale
      const desired=plus(plus(p,forward,-2.49*d),right,d*Math.min(1.13,.66*cam.aspect))
      desired[1]+=d*2.49*Math.tan(.366-this.elevation)
      // Pull the camera in before passing a wall or under a lintel.
      let a=0,b=1
      const dir=plus(desired,p,-1)
      if(f.air.clear(p,desired,.19))a=1
      else for(let k=0;k<8;k++){
        const center=(a+b)/2
        if(f.air.clear(p,plus(p,dir,center),.19))a=center
        else b=center
      }
      this.camLength=Math.min(a,this.camLength+dt*2.2)
      cam.position.copy(point(plus(p,dir,this.camLength)))
      cam.rotation.set((f.rig.attached?-.21:-.088)+this.elevation,-yaw,0,'YXZ')
      this.drone.group.visible=this.camLength*d>.43
    }
    if(this.mode===2||this.writing)this.lensMix=0
    else {
      if(f.task.focus){
        const remaining=f.activeMotion?f.activeMotion.duration-f.motionTime:0
        // A tracked orbit acquired its lock on the approach. Keep the
        // on-board view throughout the lap, including the first arc.
        this.lensMix=f.task.pattern&&f.gimbal.locked?1:T.MathUtils.smoothstep(1.5-remaining,0,1.35)
        this.lens.setFromEuler(new T.Euler(f.gimbal.pitch,-f.gimbal.yaw,0,'YXZ'))
      }else this.lensMix=Math.max(0,this.lensMix-dt*1.6)
      if(this.lensMix>0){
        cam.position.lerp(point(p),this.lensMix)
        cam.quaternion.slerp(this.lens,this.lensMix)
        if(cam.position.distanceTo(point(p))<.95)this.drone.group.visible=false
      }
    }
    // Keep both jaws and the deck visible during a handoff. First person
    // and the user's plan view always keep their own camera.
    if(this.mode!==0||this.writing)this.workMix=0
    else if(f.task.handling||f.rig.used){
      const remaining=f.activeMotion?f.activeMotion.duration-f.motionTime:0
      const inBay=p[2]<6.1&&p[0]>15&&p[0]<31&&p[2]>2.6||Math.abs(p[0]-van.x)<1.17&&p[2]<6.1&&p[2]>van.z-2
      const approach=f.task.handling?T.MathUtils.smoothstep(2.2-remaining,0,1.5):0
      const exit=inBay?1-T.MathUtils.smoothstep(p[2],4.55,6.1):0
      this.workMix=Math.max(this.workMix-dt*1.1,approach,exit)
    }else this.workMix=Math.max(0,this.workMix-dt*1.1)
    if(this.workMix>0){
      const aim=point(p);aim.y-=.65
      const eye=point(p).add(new T.Vector3(Math.abs(p[0]-van.x)<1.4 ? .76 : 1.03,.08,-2.08))
      const q=new T.Quaternion().setFromRotationMatrix(new T.Matrix4().lookAt(eye,aim,up))
      cam.position.lerp(eye,this.workMix);cam.quaternion.slerp(q,this.workMix)
      if(this.workMix>.5)this.drone.group.visible=true
    }
  }
  render(f:Flight,dt:number,shot?:T.PerspectiveCamera){
    const p=f.p
    if(this.lastStream>f.time||f.time-this.lastStream>.22){
      this.lastStream=f.time
      if(this.scenery.update(p,this.quality==='eco'?60:90))this.sun.shadow.needsUpdate=true
    }
    if(distance(p,this.shadowAnchor)>13){
      this.shadowAnchor=[...p]
      this.sun.position.set(p[0]-56,p[1]+66,69-p[2])
      this.sun.target.position.copy(point(p))
      this.sun.shadow.needsUpdate=true
    }
    // Keep the rotors turning while the aircraft hovers after recording ends.
    this.rotorTime+=dt
    this.drone.pose(f,this.rotorTime)
    this.logistics.update(f)
    if(f.task.handling&&f.held>0)this.sun.shadow.needsUpdate=true
    this.frame(f,dt)
    let under=0
    for(const b of f.air.nearby(p,10)){
      if(p[0]>=b.lo[0]&&p[0]<=b.hi[0]&&p[2]>=b.lo[2]&&p[2]<=b.hi[2]&&b.hi[1]<p[1])
        under=Math.max(under,b.hi[1])
    }
    // Reserved cargo collision volumes are not surfaces for ground shadows.
    for(const {position:[x,y,z]} of Object.values(slots)){
      if(Math.abs(p[0]-x)<.16&&Math.abs(p[2]-z)<.12&&Math.abs(under-y-.11)<.001)under=y-.108
    }
    const sheltered=p[0]>14&&p[0]<48&&p[2]>-3&&p[2]<45&&p[1]<12.28||
      Math.abs(p[0]-van.x)<1.35&&p[2]>van.z-2&&p[2]<van.z+4.3&&p[1]<van.roof
    this.projection.visible=!sheltered
    this.shade.material.opacity=clamp(1-(p[1]-under)*.095,0,1)
    this.shade.position.set(p[0],under+(sheltered ? .003 : .05),-p[2])
    const h=p[1]-under
    this.projection.material.opacity=clamp(.76-.039*h,0,.66)
    this.projection.position.set(p[0]+h*56/66,under+.054,-p[2]-h*69/66)
    this.projection.rotation.y=-f.yaw
    this.inspector.update(f,this.debug)
    this.guide.update(f,this.camera,this.writing?2:this.mode,innerHeight,this.guidance&&this.lensMix<.5)
    this.renderer.info.reset()
    this.renderer.render(this.scene,shot??this.camera)
    const goal=point(f.task.target).project(this.camera)
    const facing=goal.z>=0&&goal.z<=1
    const x=facing?goal.x:-goal.x,y=facing?goal.y:-goal.y
    const off=!facing||Math.abs(x)>.91||Math.abs(y)>.76
    const stretch=off?1/Math.max(.0001,Math.abs(x)/.91,Math.abs(y)/.76):1
    return {left:(x*stretch+1)*50,top:(1-y*stretch)*50,off,angle:Math.atan2(-y,x)}
  }
}
