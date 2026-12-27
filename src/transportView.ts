import * as T from 'three/webgpu'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import type { Flight } from './flight.ts'
import { bodyPose } from './airframe.ts'
import { armMotion, foldedY, gripOffset, receiver, shoulderY } from './armMotion.ts'
import { dock, slots, parcels, toolTop, van } from './logistics.ts'
import type { V } from './world.ts'

const dark=0x23292d, graphite=0x394249, steel=0x9ea8ae, white=0xeae9df, amber=0xe3a029
const up=new T.Vector3(0,1,0)
const satin=new T.MeshStandardMaterial({vertexColors:true,roughness:.55,metalness:.25})
const mix=T.MathUtils.lerp
const ramp=(p:number,a:number,b:number)=>T.MathUtils.smoothstep(p,a,b)
const position=([x,,z]:V,y:number)=>new T.Vector3(x,y,-z)
const fingerBottom=.163
const stored=position(dock,toolTop+.38)
const halfTurn=new T.Quaternion(0,1,0,0)

// One draw per rigid assembly, with the rails, pivots and jaws animated
// separately. Local dimensions are metres throughout.
class Assembly{
  private parts:T.BufferGeometry[]=[]
  private piece(g:T.BufferGeometry,color:number,x:number,y:number,z:number){
    const tone=new T.Color(color),count=g.attributes.position.count
    const attribute=new T.BufferAttribute(new Float32Array(count*3),3)
    for(let i=0;i<count;i++)attribute.setXYZ(i,tone.r,tone.g,tone.b)
    this.parts.push(g.translate(x,y,z).setAttribute('color',attribute))
  }
  box(x:number,y:number,z:number,w:number,h:number,d:number,color:number){
    this.piece(new T.BoxGeometry(w,h,d),color,x,y,z)
  }
  pin(x:number,y:number,z:number,r:number,d:number,color:number){
    this.piece(new T.CylinderGeometry(r,r,d,20).rotateX(Math.PI/2),color,x,y,z)
  }
  build(parent:T.Group){
    const mesh=new T.Mesh(mergeGeometries(this.parts),satin)
    mesh.castShadow=true;mesh.receiveShadow=true
    parent.add(mesh)
    for(const p of this.parts)p.dispose()
    return mesh
  }
}
function sign(text:string,w:number,h:number){
  if(typeof document==='undefined')return new T.Group()
  const canvas=document.createElement('canvas')
  canvas.width=512;canvas.height=160
  const c=canvas.getContext('2d')!
  c.fillStyle='#20282d';c.fillRect(0,0,512,160)
  c.fillStyle='#f4f3eb';c.font='bold 114px Consolas';c.textBaseline='middle';c.textAlign='center'
  c.fillText(text,256,88,462)
  const map=new T.CanvasTexture(canvas)
  map.colorSpace=T.SRGBColorSpace;map.anisotropy=4
  return new T.Mesh(new T.PlaneGeometry(w,h),new T.MeshStandardMaterial({map,roughness:.84}))
}
function fixtures(root:T.Group){
  // Tool drawers, top tray and lift rails are an ordinary shop cabinet.
  const [x,,n]=dock,z=-n,b=new Assembly()
  b.box(x,1.34,z,1.44,.64,.86,graphite)
  b.box(x,toolTop-.025,z,1.52,.05,.92,steel)
  for(const i of [-1,1])for(let k=0;k<4;k++){
    b.box(x+i*.351,1.118+k*.148,z-.437,.68,.134,.023,0x3d5a6a)
    b.box(x+i*.351,1.149+k*.148,z-.458,.526,.018,.02,steel)
  }
  const name=sign('ARM',.31,.088)
  name.position.set(x,1.57,z-.482);name.rotation.y=Math.PI;root.add(name)
  for(const [key,{position:[x,y,n],kind}] of Object.entries(slots)){
    const cargoSide=kind==='truck'
    const label=sign(key,cargoSide ? .26 : .363,cargoSide ? .119 : .128)
    if(cargoSide){
      // Recessed lashing strips and a stencilled bay code on the van floor.
      label.position.set(x+.53,van.deck+.008,-n)
      label.rotation.set(-Math.PI/2,0,Math.PI)
      for(const s of [-1,1])b.box(x,van.deck+.005,-n+s*.61,1.97,.008,.021,white)
    }else{
      label.rotation.y=Math.PI
      label.position.set(x,y-.185,-n-.268)
      for(const s of [-1,1])b.box(x+s*.92,y-.11,-n+.41,.022,.006,1.27,white)
    }
    root.add(label)
  }
  b.build(root)
}
function cargo(id:string,index:number){
  const g=new T.Group(),a=new Assembly()
  const color=[0xb88c55,0x647d80,0xcd8329,0x416e9d][index]
  a.box(0,0,0,.28,.206,.2,color)
  a.box(0,.087,0,.284,.035,.204,graphite)
  a.box(0,.105,0,.253,.008,.182,color)
  for(const i of [-1,1]){
    a.box(i*.092,0,0,.012,.216,.212,dark)
    a.box(i*.092,.055,.107,.027,.033,.006,steel)
    a.box(i*.14,.012,0,.006,.07,.1,dark)
    const label=sign(id,.128,.044)
    label.position.set(0,.01,i*.104);if(i<0)label.rotation.y=Math.PI
    g.add(label)
  }
  const top=sign(id,.14,.046);top.position.y=.11;top.rotation.x=-Math.PI/2;g.add(top)
  a.build(g)
  return g
}
function link(parent:T.Group){
  const s=new Assembly()
  for(const i of [-1,1]){
    s.box(0,.5,i*.021,.018,.96,.014,steel)
    s.box(0,.25,i*.021,.032,.5,.021,graphite)
    s.box(0,.465,i*.021,.035,.035,.024,amber)
  }
  s.box(0,.24,0,.023,.39,.028,dark)
  s.box(0,.75,0,.014,.46,.014,graphite)
  return s.build(parent)
}
function span(m:T.Object3D,a:T.Vector3,b:T.Vector3){
  const dir=b.clone().sub(a)
  m.position.copy(a)
  m.scale.y=dir.length()
  m.quaternion.setFromUnitVectors(up,dir.normalize())
}
function joint(parent:T.Group){
  const a=new Assembly()
  a.pin(0,0,0,.030,.072,graphite)
  for(const i of [-1,1]){
    a.pin(0,0,i*.039,.025,.006,steel)
    a.pin(0,0,i*.045,.016,.006,amber)
    a.pin(0,0,i*.049,.007,.003,dark)
  }
  return a.build(parent)
}

export class TransportView{
  readonly root=new T.Group()
  readonly arm=new T.Group()
  readonly boxes=parcels.map((o,i)=>cargo(o.id,i))
  private upper=link(this.arm)
  private lower=link(this.arm)
  private shoulder=joint(this.arm)
  private elbow=joint(this.arm)
  private wrist=new T.Group()
  private claws:T.Mesh[]=[]
  private lift:T.Mesh
  private posts:T.Mesh
  private shadows:T.Mesh[]
  private socketPose=new T.Object3D()
  private target=new T.Vector3()
  private inverse=new T.Quaternion()
  private workLight=new T.PointLight(0xfff2dd,0,4.4,2)
  constructor(soft:T.MeshBasicMaterial){
    fixtures(this.root)
    const contact=new T.PlaneGeometry(.48,.35).rotateX(-Math.PI/2)
    this.shadows=this.boxes.map(()=>new T.Mesh(contact,soft))
    this.root.add(this.arm,...this.boxes,...this.shadows,this.workLight)
    const elevator=new Assembly(),rails=new Assembly()
    // Lift from underneath the folded gripper. No forks pass through the skids.
    elevator.box(0,-.014,0,.64,.028,.54,graphite)
    for(const i of [-1,1]){
      rails.box(i*.34,.5,0,.11,1,.32,graphite)
      rails.box(i*.34,.5,.166,.062,.97,.015,steel)
      elevator.box(i*.34,-.014,0,.15,.028,.36,dark)
      elevator.box(0,-.014,i*.27,.64,.018,.008,amber)
    }
    this.lift=elevator.build(this.root);this.posts=rails.build(this.root)
    const mount=new Assembly()
    mount.box(0,0,0,.084,.024,.052,dark)
    mount.box(0,-.018,0,.09,.012,.044,amber)
    for(const s of [-1,1])mount.box(0,-.031,s*.032,.038,.022,.008,steel)
    mount.build(this.arm)
    this.arm.add(this.wrist)
    this.shoulder.position.y=shoulderY
    const bar=new Assembly()
    bar.box(0,0,0,.386,.045,.091,graphite)
    bar.box(0,.026,0,.086,.042,.082,dark)
    bar.box(0,0,.05,.318,.018,.014,steel)
    for(const s of [-1,1]){
      bar.box(s*.19,0,0,.012,.044,.096,amber)
      const claw=new Assembly()
      claw.box(0,-.021,0,.04,.054,.108,steel)
      claw.box(0,-.095,0,.022,.118,.074,amber)
      claw.box(-s*.013,-.13,0,.012,.066,.081,dark)
      this.claws.push(claw.build(this.wrist))
    }
    bar.build(this.wrist)
  }
  update(f:Flight){
    const pose=armMotion(f)
    const {action:a,engaged,lift,touch,closure,turn}=pose
    const socketPose=this.socketPose
    bodyPose(socketPose,f)
    socketPose.position.add(this.target.fromArray(receiver).applyQuaternion(socketPose.quaternion))
    const travel=engaged?1:lift
    const alignment=ramp(travel,0,.65)
    this.arm.position.lerpVectors(stored,socketPose.position,alignment)
    this.arm.position.y=mix(stored.y,socketPose.position.y,travel)
    this.arm.quaternion.slerpQuaternions(halfTurn,socketPose.quaternion,alignment)
    this.workLight.position.copy(position(f.p,f.p[1]+.46))
    this.workLight.position.x+=.7
    this.workLight.position.z-=1.23
    this.workLight.intensity=f.transporting?4:0
    const y=mix(stored.y,socketPose.position.y,lift)+foldedY-fingerBottom
    this.lift.position.copy(position(dock,y))
    this.posts.position.copy(position(dock,toolTop));this.posts.scale.y=y-toolTop-.015
    const wrist=this.wrist
    wrist.position.fromArray(pose.wrist)
    wrist.quaternion.copy(halfTurn)
    if(turn)wrist.quaternion.slerp(this.inverse.copy(this.arm.quaternion).invert(),turn)
    this.elbow.position.fromArray(pose.elbow)
    span(this.upper,this.shoulder.position,this.elbow.position)
    span(this.lower,this.elbow.position,this.wrist.position)
    for(const [j,m] of this.claws.entries())m.position.x=(j?1:-1)*mix(.187,.162,closure)
    for(const [i,box] of this.boxes.entries()){
      const id=parcels[i].id
      const transferred=a?.op==='loadCargo'?a.id===id:a?.op==='unloadCargo'&&f.rig.carrying===id
      if(transferred?touch>=.5:f.rig.carrying===id){
        box.quaternion.multiplyQuaternions(this.arm.quaternion,wrist.quaternion)
        box.position.copy(wrist.position).applyQuaternion(this.arm.quaternion).add(this.arm.position)
        box.position.add(this.target.set(0,-gripOffset,0).applyQuaternion(box.quaternion))
        this.shadows[i].visible=false
      }else{
        const place=transferred&&a?.op==='unloadCargo'?a.destination:f.rig.places[id]
        const [x,y,n]=slots[place].position
        box.position.set(x,y,-n)
        box.quaternion.identity()
        this.shadows[i].position.set(x,y-.106,-n)
        this.shadows[i].visible=true
      }
    }
  }
}
