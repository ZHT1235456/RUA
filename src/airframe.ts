import * as T from 'three/webgpu'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import type { Flight } from './flight.ts'
import { socket } from './armMotion.ts'

// Airframe dimensions are in mm. Forward is -Z. Only the root applies the
// conversion to the metre-based world used by the planner and flight model.
export type Vec=[number,number,number]
// Both roots use metres for position. Only the aircraft mesh is scaled from mm.
export function bodyPose(root:T.Object3D,f:Flight){
  root.position.set(f.p[0],f.p[1],-f.p[2])
  root.rotation.set(-f.pitch,-f.yaw,-f.roll,'YXZ')
}
type Section=[z:number,halfWidth:number,bottom:number,top:number]
const Y=new T.Vector3(0,1,0)
const pi=Math.PI
const porcelain=0xc7ced2, pearl=0xb0b9bf, ivory=0xd7dfe1, orange=0xf27011
const black=0x11161c, rubber=0x181c20, graphite=0x2c333a, charcoal=0x20262e
const silver=0xa7b1bd, nickel=0x737e89, alloy=0x434d57, copper=0xbe7133
const weave=0x454b52, iris=0x0c1726, blue=0x153552, green=0x126165, coating=0x1b466a
const mint=0x42ffd9, red=0xff3022, white=0xfff6e8

// A two-over-two twill in cylinder UVs. Mipmaps keep it quiet at flight scale.
function carbon(){
  const size=128,data=new Uint8Array(size*size*4)
  for(let y=0;y<size;y++)for(let x=0;x<size;x++){
    const u=(x+y+size)%size,v=(x-y+size)%size
    const warp=(Math.floor(u/16)+Math.floor(v/16))%4<2
    const t=warp?u:v
    const k=(.68+.32*Math.sin((t%16)*pi/16))*(warp?194:137)+Math.cos(t*pi)*8
    data.set([k,k,k,255],4*(y*size+x))
  }
  const map=new T.DataTexture(data,size,size)
  map.wrapS=map.wrapT=T.RepeatWrapping
  map.magFilter=T.LinearFilter;map.minFilter=T.LinearMipMapLinearFilter
  map.generateMipmaps=true;map.anisotropy=4;map.needsUpdate=true
  return map
}

export function finishes(){
  const surface=(roughness:number,metalness:number,envMapIntensity=1)=>
    new T.MeshStandardMaterial({vertexColors:true,roughness,metalness,envMapIntensity})
  const fibre=surface(.37,.26,1.35)
  fibre.map=carbon()
  return {
    shell:surface(.38,.12,1.05),moulded:surface(.48,.11),metal:surface(.31,.71,1.45),
    optics:surface(.15,.45,1.25),fibre,
    coating:new T.MeshPhysicalMaterial({vertexColors:true,roughness:.075,metalness:.38,
      envMapIntensity:1.85,clearcoat:1,clearcoatRoughness:.09,transparent:true,opacity:.49,depthWrite:false}),
    luminous:new T.MeshBasicMaterial({vertexColors:true,toneMapped:false}),
  }
}
export type Finishes=ReturnType<typeof finishes>
function finish(tint:number):keyof Finishes {
  if([porcelain,pearl,ivory,orange].includes(tint))return 'shell'
  if([silver,nickel,alloy,copper].includes(tint))return 'metal'
  if([iris,blue,green].includes(tint))return 'optics'
  if(tint===coating)return 'coating'
  if([mint,red,white].includes(tint))return 'luminous'
  return tint===weave?'fibre':'moulded'
}

// Rounded cross-sections along the fuselage, with continuous shoulders, a
// flattened crown and separately capped ends. Winding faces outward.
function loft(sections:Section[],power=.43){
  const pos:number[]=[],indices:number[]=[],n=40
  const curve=(v:number)=>Math.sign(v)*Math.pow(Math.abs(v),power)
  for(const [z,w,b,t] of sections){
    for(let i=0;i<n;i++){
      const a=2*pi*i/n
      pos.push(w*curve(Math.cos(a)),(b+t+(t-b)*curve(Math.sin(a)))/2,z)
    }
  }
  for(let j=0;j<sections.length-1;j++)for(let i=0;i<n;i++){
    const a=j*n+i,b=j*n+(i+1)%n
    indices.push(a,b,a+n,a+n,b,b+n)
  }
  for(const j of [0,sections.length-1]){
    const [z,w,b,t]=sections[j],base=pos.length/3
    pos.push(0,(b+t)/2,z)
    for(let i=0;i<n;i++){
      const a=2*pi*i/n
      pos.push(w*curve(Math.cos(a)),(b+t+(t-b)*curve(Math.sin(a)))/2,z)
      const u=base+i+1,v=base+(i+1)%n+1
      indices.push(base,j?u:v,j?v:u)
    }
  }
  const g=new T.BufferGeometry()
  g.setAttribute('position',new T.Float32BufferAttribute(pos,3))
  g.setIndex(indices);g.computeVertexNormals()
  return g
}

// One combined draw per surface for each rigid part of the aircraft.
class Kit {
  private parts=new Map<keyof Finishes,T.BufferGeometry[]>()
  add(shape:T.BufferGeometry,c:number,p:Vec=[0,0,0],rotation?:Vec){
    const kind=finish(c)
    if(rotation)shape.applyQuaternion(new T.Quaternion().setFromEuler(new T.Euler(...rotation)))
    shape.translate(...p)
    const g=shape.index?shape.toNonIndexed():shape
    const count=g.attributes.position.count
    if(!g.hasAttribute('uv'))g.setAttribute('uv',new T.BufferAttribute(new Float32Array(count*2),2))
    const tint=new T.Color(c),colors=new T.BufferAttribute(new Float32Array(count*3),3)
    for(let i=0;i<count;i++)colors.setXYZ(i,tint.r,tint.g,tint.b)
    g.setAttribute('color',colors)
    const run=this.parts.get(kind)??[]
    run.push(g);this.parts.set(kind,run)
  }
  panel(p:Vec,size:Vec,c:number,fillet=0,rotation?:Vec){
    this.add(fillet>0?new RoundedBoxGeometry(...size,fillet>=9?3:1,fillet):
      new T.BoxGeometry(...size),c,p,rotation)
  }
  shaft(a:Vec,b:Vec,r:number,c:number,end=r,n=16){
    const start=new T.Vector3(...a),axis=new T.Vector3(...b).sub(start)
    const d=axis.length(),mid=start.addScaledVector(axis,.5)
    const g=new T.CylinderGeometry(end,r,d,n)
    if(c===weave){
      const uv=g.attributes.uv
      for(let i=0;i<uv.count;i++)uv.setXY(i,uv.getX(i)*r*.31,uv.getY(i)*d*.05)
    }
    g.applyQuaternion(new T.Quaternion().setFromUnitVectors(Y,axis.normalize()))
    this.add(g,c,[mid.x,mid.y,mid.z])
  }
  barrel(x:number,y:number,z:number,r:number,h:number,c:number,end=r,n=24){
    this.add(new T.CylinderGeometry(end,r,h,n),c,[x,y,z])
  }
  screw(p:Vec,axis:Vec,r=3.2){
    const face=(d:number):Vec=>[p[0]+d*axis[0],p[1]+d*axis[1],p[2]+d*axis[2]]
    this.shaft(face(-.6),face(.75),r+.7,black,r+.7,12)
    this.shaft(face(.74),face(1.32),r,nickel,r*.89,12)
    this.shaft(face(1.31),face(1.45),r*.47,black,r*.47,6)
  }
  finish(materials:Finishes,name:string){
    const group=new T.Group()
    group.name=name
    for(const [kind,parts] of this.parts){
      const geo=mergeGeometries(parts)
      const mesh=new T.Mesh(geo,materials[kind])
      mesh.name=name+' / '+kind
      mesh.receiveShadow=kind!=='luminous'
      group.add(mesh)
    }
    return group
  }
}

function lens(k:Kit,p:Vec,r:number,side=-1){
  const [x,y,z]=p
  function ring(offset:number,depth:number,radius:number,c:number,end=radius){
    k.shaft([x,y,z+offset*r*side],[x,y,z+(offset+depth)*r*side],r*radius,c,r*end,32)
  }
  ring(0,.17,1,black,.96)
  ring(.17,.06,.96,nickel,.93)
  ring(.23,.026,.89,black)
  ring(.256,.012,.78,alloy)
  ring(.268,.014,.71,iris)
  ring(.282,.008,.58,blue)
  ring(.29,.009,.48,iris)
  ring(.299,.009,.31,0x04090f)
  if(r>10){
    // The cover glass is a shallow convex meniscus over the dark entrance
    // pupil. Its softbox reflections move independently of the ring beneath.
    const dome=new T.SphereGeometry(1,32,10,0,2*pi,0,pi/2)
    dome.scale(.707*r,.184*r,.707*r).rotateX(side*pi/2)
    k.add(dome,coating,[x,y,z+.31*r*side])
    for(let i=0;i<8;i++){
      const a=i*pi/4
      k.panel([x+Math.sin(a)*r*.383,y+Math.cos(a)*r*.383,z+.302*r*side],
        [.31*r,.075*r,.01*r],i%2?0x0a192c:0x111c29,0,[0,0,-a+.35])
    }
  }
  if(r>=30){
    for(let i=0;i<40;i++){
      const a=i*pi/20
      k.panel([x+Math.sin(a)*r*.848,y+Math.cos(a)*r*.848,z+.26*r*side],
        [.58,i%5?1.34:2.8,.5],i%5?alloy:nickel,0,[0,0,-a])
    }
  }
  // Partial reflections inside the optical stack, recessed inside the bezel.
  const arc=new T.TorusGeometry(.615*r,.034*r,5,22,1.45).rotateZ(.83)
  k.add(arc,green,[x,y,z+.31*r*side])
  const glint=new T.SphereGeometry(1,12,8).scale(.102*r,.034*r,.009*r).rotateZ(-.68)
  k.add(glint,0x90caef,[x-r*.312,y+r*.35,z+r*.318*side])
}

function fuselage(k:Kit){
  k.add(loft([
    [-212,65,-20,9],[-205,88,-34,10],[-172,108,-52,12],[-105,115,-62,11],
    [-22,109,-71,9],[81,112,-64,11],[156,110,-53,11],[204,92,-44,10],[214,70,-38,9]
  ],.51),graphite)
  k.add(loft([
    [-165,61,-59,-38],[-139,76,-68,-39],[-70,82,-79,-49],[59,85,-76,-47],
    [151,70,-65,-36],[188,68,-55,-31]
  ]),charcoal)
  // Wrap-around rubber belt between the two magnesium shells.
  k.add(loft([
    [-223,71,-18,20],[-217,96,-22,23],[-192,114,-20,24],[-131,123,-12,24],
    [-38,111,-6,22],[58,111,-7,20],[142,120,-9,20],[201,104,-16,18],[222,83,-14,17]
  ]),black)
  k.add(loft([
    [-224,73,17,32],[-219,97,14,44],[-205,110,11,55],[-178,119,9,68],
    [-136,125,8,74],[-75,118,7,77],[-34,114,7,78],[53,114,6,78],
    [108,119,5,76],[149,122,4,69],[190,115,2,59],[213,101,1,51],[224,82,3,45]
  ],.49),porcelain)

  // Crown fairing with a thin dark gasket, a shaped nose and a removable pack.
  k.add(loft([[-164,44,60,75],[-149,63,61,79],[-82,75,65,84],[-51,72,67,84],
    [-37,67,68,83]]),graphite)
  k.add(loft([[-162,41,65,76],[-145,60,70,80],[-86,72,73,86],[-52,68,78,87],
    [-38,61,78,84]]),pearl)
  // Crown vents follow the slope of the fairing. A moulded ridge protects
  // each shoulder without interfering with the propeller disk.
  for(const s of [-1,1]){
    k.add(loft([[-138,2.5,59,70],[-117,6.2,59,74],[-54,6.4,60,75],
      [67,6,60,75],[120,5,59,72],[147,2,56,65]]),ivory,[s*93,0,0])
    for(let i=0;i<5;i++){
      const z=-139+i*7
      k.panel([s*22,80.95+i*.68,z],[35,3.5,3.5],graphite,1.3,[-.09,0,-.028*s])
    }
    k.screw([s*63,93.38,32],[0,1,0],2.35)
    k.screw([s*63,93.38,143],[0,1,0],2.35)
    k.panel([s*64,64,-186],[25,3.5,13],orange,1.6,[-.406,0,-.086*s])
  }
  k.panel([0,64.2,168],[112,5,16],black,2,[.242,0,0])
  for(let i=-7;i<=7;i++)k.panel([i*7,66.6,168],[3,2.6,14],alloy,.9,[.242,0,0])
  k.panel([0,74,68],[158,20,183],black,9)
  k.panel([0,81,70],[152,17,179],alloy,7)
  k.panel([0,86,70],[147,14,174],pearl,6)
  k.panel([0,93.3,10],[142,1.1,12],orange)
  k.panel([0,93.3,20],[142,1.1,2.5],graphite)
  k.panel([0,94,125],[88,4,29],charcoal,2)
  k.barrel(25,96.5,125,10,2,nickel)
  k.barrel(25,97.7,125,8,1,black)
  k.barrel(25,98.4,125,5,1,mint)
  k.barrel(25,99,125,3.6,.7,black)
  for(let j=0;j<4;j++)k.panel([-32+j*12,96.7,125],[7,1.8,10],mint,.8)
  for(const s of [-1,1]){
    k.panel([s*77,78,77],[11,15,50],rubber,4)
    for(let j=0;j<7;j++)k.panel([s*78,86,59+j*6],[8,1.9,2],nickel,.7)
    // Side intake with staggered cooling fins and a raised edge around the opening.
    k.panel([s*111,31,-5],[7,37,119],pearl,3.4)
    k.panel([s*114,31,-5],[4,30,110],black,2)
    for(let j=0;j<12;j++)k.panel([s*116,31,-47+j*7.69],[3,24,3.5],alloy,.7,[.31,0,0])
    k.panel([s*112,6,0],[6,6,122],orange,2)
    k.panel([s*109,-24,0],[5,20,95],charcoal,2)
    for(let j=0;j<5;j++)k.panel([s*112,-25,-33+j*16],[2.8,12,7],black,.9)
    for(const z of [-63,62])k.screw([s*113,20,z],[s,0,0])
  }
  // Stereo vision bar in the nose and a recessed heat sink on the tail.
  k.panel([0,-2,-220],[160,44,21],rubber,9)
  k.panel([0,-2,-230],[144,35,7],iris,3)
  k.panel([0,1,-234],[60,6,2],graphite,1)
  for(const s of [-1,1]){
    lens(k,[s*52,-2,-233],14.8)
    k.panel([s*27,-12,-234],[19,3,1.5],white,.7)
    k.panel([s*84,31,-220],[17,6,4],orange,1,[0,.2*s,0])
  }
  k.panel([0,19,219],[166,53,17],pearl,8)
  k.panel([0,19,227],[157,45,7],charcoal,3)
  k.panel([0,21,230],[83,30,4],black,2)
  for(let i=-5;i<=5;i++)k.panel([i*7,21,232],[3.2,24,3],alloy,.6,[.08,0,0])
  for(const s of [-1,1]){
    lens(k,[s*59,20,230],13.2,1)
    k.screw([s*72,3,230],[0,0,1],2.2)
    k.panel([s*92,24,218],[13,22,4],orange,1.9,[0,s*.41,0])
    k.screw([s*81,-25,212],[0,0,1],3)
  }
  k.panel([0,-21,212],[119,29,14],black,5)
  k.panel([0,-19,220],[91,16,4],alloy,1.8)
  k.panel([0,-19,222],[87,12,3],rubber,1.4)
  for(let j=0;j<4;j++)k.panel([-26+j*17.5,-19,224],[12,5,1.5],mint,.5)
  k.panel([0,-73,15],[98,18,98],rubber,7)
  for(const s of [-1,1]){
    k.barrel(31*s,-84,21,15,5,alloy)
    k.barrel(31*s,-87,21,11,2,iris)
    k.barrel(31*s,-88,21,6,2,blue)
  }
  // The stem sits on the flat part of the belly, behind both down-facing lenses.
  k.panel([0,-87,48],[64,10,18],alloy,2)
  k.panel([0,socket[1]+3,socket[2]],[84,6,52],graphite,2)
}

// The motor origins lie on the propeller planes. Counter-rotating pairs
// are on diagonally opposite corners. Rear propellers sit above the front pair.
export const hubs=([-1,1] as const).flatMap(s=>([-1,1] as const).map(t=>({
  x:s*(t<0?282:292),y:t<0?98:120,z:t*(t<0?226:220),s,t,spin:s*t
})))
// Sweep radius includes the curved tip's chordwise offset from the blade axis.
export const rotorRadius=205.1

function boom(k:Kit,{s,t,x,y,z}:typeof hubs[number]){
  const root:Vec=[s*125,t<0?-3:11,t*125]
  const tip:Vec=[x,y-63,z]
  const at=(f:number,dy=0):Vec=>[
    root[0]+(x-root[0])*f,root[1]+(tip[1]-root[1])*f+dy,root[2]+(z-root[2])*f]
  const [u,v,w]=root
  // Hinge and latch. The clamp nests in a flared shoulder on the chassis.
  k.shaft([s*71,v-2,t*92],root,47,pearl,34,24)
  k.barrel(u,v,w,32,65,graphite,32)
  k.barrel(u,v+29,w,32.5,7,alloy)
  k.barrel(u,v-30,w,32,8,black)
  k.barrel(u,v+35,w,28,7,porcelain,25)
  k.barrel(u,v+39,w,17,3,alloy)
  k.screw([u,v+40,w],[0,1,0],7)
  k.screw([u,v-34,w],[0,-1,0],6)
  k.shaft(at(.08),at(.93),19,weave,16,28)
  k.shaft(at(.095),at(.28),27,graphite,24,24)
  k.shaft(at(.24),at(.30),25,alloy,24,24)
  k.shaft(at(.30),at(.355),23,orange,23,24)
  k.shaft(at(.355),at(.38),22.5,black,21,24)
  k.shaft(at(.71),at(.76),19,alloy,20,24)
  k.shaft(at(.76),at(.945),23,graphite,29,24)
  k.shaft(at(.787),at(.807),24,pearl,25,24)
  k.shaft(at(.824),at(.843),25,pearl,26,24)
  const wire=new T.CatmullRomCurve3([at(.12,-12),at(.28,-26),at(.53,-25),at(.78,-20),at(.9,-8)]
    .map(p=>new T.Vector3(...p)))
  k.add(new T.TubeGeometry(wire,14,3.8,8),rubber)
  k.shaft(at(.495,-4),at(.528,-4),23,black,23,20)

  // Stepped motor housing, light pipe, stator and bell vents.
  const base=y-65,light=t>0?red:mint
  k.barrel(x,base-20,z,29,17,black,42,32)
  k.barrel(x,base-31,z,16,7,alloy,29,32)
  k.barrel(x,base-34,z,12,3,light)
  k.barrel(x,base-2,z,43,21,graphite,45,32)
  k.barrel(x,base+10,z,44,5,light,44,32)
  k.barrel(x,base+15,z,46,6,black,46,32)
  k.barrel(x,base+19,z,45,4,nickel,42,32)
  k.barrel(x,base+23,z,37,7,black,37,32)
  k.barrel(x,base+34,z,41,17,charcoal,40,48)
  k.barrel(x,base+43,z,40,3,alloy,39,40)
  k.barrel(x,base+46,z,39,4,graphite,32,40)
  k.barrel(x,base+48,z,27,4,black,27)
  k.barrel(x,base+53,z,17,9,nickel,14)
  k.barrel(x,base+58,z,13,5,rubber,13)
  k.barrel(x,y-2,z,9.5,8.5,alloy,9.5)
  for(let j=0;j<16;j++){
    const a=j*pi/8,dx=Math.sin(a),dz=Math.cos(a)
    k.panel([x+dx*36,base+23,z+dz*36],[8,5,3],copper,0,[0,a,0])
    k.panel([x+dx*40.6,base+34,z+dz*40.6],[4.3,12,2.2],alloy,0,[0,a,.21])
    if(j%2===0)k.panel([x+dx*23.5,base+49,z+dz*23.5],[6,4,18],alloy,0,[0,a+.17,0])
    if(j%4===0)k.screw([x+dx*33,base+47,z+dz*33],[0,1,0],2.4)
  }
  // Outboard navigation window is visible from below and in the chase view.
  k.panel([x,base-6,z+t*42],[32,16,6],black,3)
  k.panel([x,base-6,z+t*45],[25,9,3],light,1.5)
  for(const sign of [-1,1])k.screw([x+sign*16,base-7,z+t*45],[0,0,t],1.7)
}

function chassis(k:Kit){
  for(const s of [-1,1]){
    // Reinforced, canted struts on rubber-isolated skid rails.
    const rail=150*s
    k.shaft([rail,-199,-161],[rail,-199,161],10.5,weave,10.5,20)
    for(const t of [-1,1]){
      const p:Vec=[79*s,-49,t*79]
      const foot:Vec=[rail,-196,t*122]
      const at=(u:number):Vec=>[p[0]+u*(foot[0]-p[0]),p[1]+u*(foot[1]-p[1]),p[2]+u*(foot[2]-p[2])]
      k.panel(p,[52,27,57],black,7)
      k.shaft(p,foot,14,weave,10,20)
      k.shaft(at(.025),at(.23),21,graphite,18,20)
      k.shaft(at(.23),at(.26),17,nickel,17,20)
      k.shaft(at(.78),foot,13,graphite,17,20)
      k.shaft([rail,-199,99*t],[rail,-199,146*t],15,graphite,15,20)
      k.shaft([rail,-199,145*t],[rail,-199,166*t],12.5,rubber,12.5,20)
      k.shaft([rail,-199,164*t],[rail,-187,189*t],12,rubber,9,20)
      k.shaft([rail,-187,187*t],[rail,-185,192*t],9,alloy,7,20)
      k.screw([rail,-185,192*t],[0,0,t],3.2)
      k.panel([rail,-211,121*t],[33,12,51],rubber,5)
      k.screw([rail+s*15,-197,122*t],[s,0,0],4)
      k.screw([s*105,-48,t*79],[s,0,0],4)
      k.shaft([rail,-199,64*t],[rail,-199,71*t],11.3,orange)
    }
  }

  // Short elastomer vibration mounts above the yaw bearing.
  k.panel([0,-64,-151],[121,13,103],graphite,6)
  for(const s of [-1,1])for(const t of [-1,1]){
    const x=47*s,z=-151+t*33
    k.barrel(x,-73,z,10,15,rubber,10)
    k.barrel(x,-74,z,11,3,alloy)
  }
  k.panel([0,-81,-151],[116,7,93],black,3)
  const flex=new T.CatmullRomCurve3([new T.Vector3(-32,-61,-119),new T.Vector3(-46,-78,-99),
    new T.Vector3(-33,-91,-101),new T.Vector3(-9,-92,-144)])
  k.add(new T.TubeGeometry(flex,20,3,10),rubber)
  k.barrel(0,-86,-151,36,8,alloy)
  k.barrel(0,-91,-151,32,6,black)
}

export function makeFrame(materials:Finishes){
  const k=new Kit()
  fuselage(k)
  for(const hub of hubs)boom(k,hub)
  chassis(k)
  return k.finish(materials,'Q4 airframe')
}

export const pivot:Vec=[0,-94,-151]
export const cameraAxis:Vec=[0,-55,0]
export function makeYoke(materials:Finishes){
  const k=new Kit()
  k.barrel(0,0,0,30,8,nickel)
  k.panel([0,-9,0],[166,15,43],charcoal,6)
  for(const s of [-1,1]){
    k.panel([s*78,-32,0],[15,54,42],graphite,6)
    k.shaft([s*68,-55,0],[s*87,-55,0],20,black,24,32)
    k.shaft([s*87,-55,0],[s*91,-55,0],21,nickel,19,32)
    k.shaft([s*91,-55,0],[s*92,-55,0],15,charcoal,15,32)
    k.screw([s*92,-55,0],[s,0,0],5)
  }
  return k.finish(materials,'Stabilizer')
}
export function makeCamera(materials:Finishes){
  const k=new Kit()
  k.panel([0,0,0],[141,85,87],graphite,16)
  k.panel([0,0,-34],[139,82,31],alloy,13)
  k.panel([0,0,-42],[133,78,24],black,11)
  k.panel([0,0,-51],[122,73,10],charcoal,5)
  k.shaft([-22,0,-51],[-22,0,-64],37,black,35,40)
  k.shaft([-22,0,-61],[-22,0,-64],36,orange,36,40)
  lens(k,[-22,0,-64],35)
  lens(k,[38,10,-55],19)
  k.panel([37,-19,-57],[36,13,4],iris,2)
  for(const i of [-1,1])lens(k,[37+i*9,-19,-59],4)
  for(const s of [-1,1])for(const t of [-1,1])k.screw([s*57,t*31,-56],[0,0,-1],2.6)
  for(let j=-4;j<=4;j++)k.panel([j*11,0,43],[4,39,3],black,1)
  return k.finish(materials,'Dual optical payload')
}
