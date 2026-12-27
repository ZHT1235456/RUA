import * as T from 'three/webgpu'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { rotorRadius } from './airframe.ts'

// Radius, chord, sweep, pitch (degrees), thickness and vertical deflection.
// The opposing blade is a half-turn of the same solid. A handed pair has
// opposite sweep and twist, so both present their leading edge to rotation.
const sections=[
  [7,16,0,0,6,0],[18,20,0,8,6,0],[30,23,1,19,4.7,0],
  [44,31,3,21,4.2,0],[62,37,4,19,3.9,0],[83,39,5,17,3.6,.4],
  [106,38,6,15,3.3,.8],[135,35,7,13,3,1],[154,32,8,12,2.7,1.4],
  [164,30,9,11,2.5,1.6],[165,30,9,11,2.5,1.6],[171,29,10,11,2.4,1.9],
  [172,29,10,11,2.4,1.9],[178,27,11,10,2.3,2.3],[179,27,11,10,2.3,2.3],
  [191,23,13,9,2.1,3.5],[198,18,16,8,1.8,4.9],[202,11,18,7,1.6,6],
  [204,1,20,6,.6,7]
]
export function bladeGeometry(hand:number){
  const pos:number[]=[],colors:number[]=[],idx:number[]=[],n=14
  for(const [r,chord,sweep,pitch,thick,rise] of sections){
    const color=new T.Color(r>=179?0xeca43e:r>=165&&r<=171?0xb6bdc1:0x232b34)
    for(let i=0;i<n;i++){
      const a=2*Math.PI*i/n,u=Math.cos(a)
      const z=u*chord/2
      const y=rise+Math.sin(a)*thick/2+(1-u*u)*1.25-z*hand*Math.tan(pitch*Math.PI/180)
      pos.push(r,y,sweep*hand+z)
      colors.push(color.r,color.g,color.b)
    }
  }
  for(let k=0;k<sections.length-1;k++)for(let i=0;i<n;i++){
    const a=k*n+i,b=k*n+(i+1)%n
    idx.push(a,a+n,b,b,a+n,b+n)
  }
  const end=(sections.length-1)*n
  for(let i=1;i<n-1;i++)idx.push(0,i,i+1,end,end+i+1,end+i)
  const blade=new T.BufferGeometry()
  blade.setIndex(idx)
  blade.setAttribute('position',new T.Float32BufferAttribute(pos,3))
  blade.setAttribute('color',new T.Float32BufferAttribute(colors,3))
  blade.computeVertexNormals()
  return mergeGeometries([blade,blade.clone().rotateY(Math.PI)])
}

// Only the shutter trail is planar. Actual blades remain visible at speed,
// including when the aircraft is seen side-on.
function trailMap(){
  const n=256,data=new Uint8Array(n*n*4)
  for(let y=0;y<n;y++)for(let x=0;x<n;x++){
    const u=(x+.5)/n-.5,v=(y+.5)/n-.5
    const d=Math.hypot(u,v)*2
    if(d>=1||d<.083)continue
    const angle=(Math.atan2(v,u)+Math.PI*2-.054)%Math.PI
    const haze=Math.exp(-angle*2.8)*.41+.155
    const edge=d>.879,stencil=d>.81&&d<.84
    const alpha=haze*Math.min(1,(1-d)*28)*Math.min(1,(d-.083)*14)
    data.set(edge?[207,142,66,alpha*148]:stencil?[183,191,207,alpha*170]:[19,26,33,alpha*255],4*(y*n+x))
  }
  const map=new T.DataTexture(data,n,n)
  map.colorSpace=T.SRGBColorSpace
  map.generateMipmaps=true;map.magFilter=T.LinearFilter;map.minFilter=T.LinearMipMapLinearFilter
  map.needsUpdate=true
  return map
}
export function propellers(){
  const clockwise=bladeGeometry(1),counter=bladeGeometry(-1)
  const still=new T.MeshStandardMaterial({vertexColors:true,roughness:.38,metalness:.29})
  const moving=new T.MeshStandardMaterial({vertexColors:true,roughness:.46,transparent:true,
    opacity:.33,depthWrite:false})
  const arc=new T.CircleGeometry(rotorRadius,80).rotateX(-Math.PI/2)
  const haze=new T.MeshBasicMaterial({transparent:true,map:trailMap(),side:T.DoubleSide,depthWrite:false})
  haze.forceSinglePass=true
  const nut=new T.CylinderGeometry(13,15,8,24)
  const cap=new T.MeshStandardMaterial({color:0x303947,metalness:.68,roughness:.3})
  const pin=new T.CylinderGeometry(6,7,2.5,6)
  const lock=new T.MeshStandardMaterial({color:0xa5b1bc,metalness:.72,roughness:.34})
  return (hand:number,initial:number)=>{
    const rotor=new T.Group()
    rotor.name=hand>0?'Rotor +':'Rotor −'
    const blade=new T.Mesh(hand>0?clockwise:counter,still)
    const trail=new T.Mesh(arc,haze)
    const hub=new T.Mesh(nut,cap)
    const screw=new T.Mesh(pin,lock)
    hub.position.y=5;screw.position.y=10
    trail.position.y=1;trail.rotation.x=hand>0?0:Math.PI
    rotor.add(blade,hub,screw,trail)
    return {rotor,spin:(phase:number,active:boolean)=>{
      blade.material=active?moving:still
      blade.castShadow=!active
      trail.visible=active
      rotor.rotation.y=initial+phase*hand
    }}
  }
}
