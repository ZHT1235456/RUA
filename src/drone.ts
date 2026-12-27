import * as T from 'three/webgpu'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { bodyPose, cameraAxis, finishes, hubs, makeCamera, makeFrame, makeYoke, pivot, type Vec } from './airframe.ts'
import { propellers } from './rotor.ts'
import type { Flight } from './flight.ts'

function markings(){
  const sheet=document.createElement('canvas')
  sheet.width=1024;sheet.height=1024
  const c=sheet.getContext('2d')!
  const write=(s:string,x:number,y:number,size:number,ink='#26303a',face='Arial')=>{
    c.textAlign='center';c.textBaseline='middle'
    c.font='bold '+size+'px '+face;c.fillStyle=ink;c.fillText(s,x,y)
  }
  write('RUA',406,139,272)
  c.fillStyle='#232c36';c.fillRect(749,47,6,166)
  write('Q4',874,146,131)
  write('SURVEY   /   04',512,340,90,'#455261','Consolas')
  for(let i=0;i<82;i++)c.fillRect(170+8.4*i,409,2+(i*13)%5,56)
  c.fillStyle='#273848'
  c.beginPath();c.moveTo(512,786);c.lineTo(640,1004)
  c.lineTo(512,951);c.lineTo(384,1004);c.closePath();c.fill()
  const map=new T.CanvasTexture(sheet)
  map.colorSpace=T.SRGBColorSpace;map.anisotropy=8
  const planes:T.BufferGeometry[]=[]
  function print(line:number,p:Vec,w:number,h:number,tilt=0){
    const g=new T.PlaneGeometry(w,h).rotateX(-Math.PI/2+tilt).translate(...p)
    const uv=g.attributes.uv
    for(let i=0;i<uv.count;i++)uv.setY(i,1-(line+1-uv.getY(i))*.25)
    planes.push(g)
  }
  print(0,[0,93.56,56],106,26.5)
  print(1,[0,93.56,85],53,13.25)
  print(3,[0,86.68,-73],75,18.75,-.0294)
  const material=new T.MeshStandardMaterial({map,roughness:.57,transparent:true,depthWrite:false})
  const mesh=new T.Mesh(mergeGeometries(planes),material)
  mesh.receiveShadow=true
  return mesh
}

export class Drone {
  readonly group=new T.Group()
  private readonly mount=new T.Group()
  private readonly pod=new T.Group()
  private readonly yaw=new T.Quaternion()
  private readonly up=new T.Vector3(0,1,0)
  private readonly rotors:ReturnType<ReturnType<typeof propellers>>[]=[]
  constructor(){
    const mat=finishes(),rotor=propellers()
    this.group.name='RUA Q4'
    this.group.scale.setScalar(.001)
    this.group.add(makeFrame(mat))
    if(typeof document!=='undefined')this.group.add(markings())
    this.mount.position.set(...pivot)
    this.pod.position.set(...cameraAxis)
    this.pod.add(makeCamera(mat))
    this.mount.add(makeYoke(mat),this.pod)
    this.group.add(this.mount)
    const angles=[.35,-.34,-.475,.24]
    for(const [i,{x,y,z,spin}] of hubs.entries()){
      const assembly=rotor(spin,angles[i])
      assembly.rotor.position.set(x,y,z)
      this.group.add(assembly.rotor)
      this.rotors.push(assembly)
    }
  }
  private turn(t:number,running:boolean){
    this.rotors.forEach((prop,i)=>prop.spin(t*(171+i*1.61),running))
  }
  pose(f:Flight,rotorTime=f.time){
    bodyPose(this.group,f)
    const aim=f.task?.focus?f.gimbal:undefined
    this.yaw.setFromAxisAngle(this.up,-(aim?.yaw??f.yaw))
    this.mount.quaternion.copy(this.group.quaternion).invert().multiply(this.yaw)
    this.pod.rotation.x=aim?.pitch??-.06
    this.turn(rotorTime,true)
  }
  preview(time:number,running:boolean,pitch=-.08,yaw=0){
    this.group.position.set(0,0,0);this.group.quaternion.identity()
    this.mount.rotation.y=yaw;this.pod.rotation.x=pitch
    this.turn(time,running)
  }
}
