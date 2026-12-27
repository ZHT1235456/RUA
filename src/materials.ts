import * as T from 'three/webgpu'
import { float, texture, positionWorld, mix, smoothstep, vec2 } from 'three/tsl'
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js'
import { hubs, rotorRadius } from './airframe.ts'
import { distantCrown, leafSpray, treeBark } from './plantTextures.ts'
import { soilMaterial } from './soil.ts'

export async function surfaceLibrary() {
  const loader=new T.TextureLoader()
  const [ground,norm,patina,sky]=await Promise.all([
    loader.loadAsync('./textures/concrete_floor_02_diff_2k.jpg'),
    loader.loadAsync('./textures/concrete_floor_02_nor_gl_1k.jpg'),
    loader.loadAsync('./textures/rusty_metal_02_diff_1k.jpg'),
    new HDRLoader().loadAsync('./textures/kloofendal_48d_partly_cloudy_puresky_2k.hdr')
  ])
  sky.mapping=T.EquirectangularReflectionMapping
  for(const map of [ground,norm,patina]){
    map.wrapS=map.wrapT=T.RepeatWrapping
    map.anisotropy=4
  }
  ground.colorSpace=patina.colorSpace=T.SRGBColorSpace
  const concrete=new T.MeshStandardNodeMaterial({roughness:.86})
  const pos=positionWorld.xz
  const base=texture(ground,pos.div(13)).rgb
  const grain=texture(ground,pos.yx.div(4.7)).rgb
  const lines=(period:number,width:number)=>{
    const coord=pos.div(period)
    const pix=coord.fwidth().max(.00001)
    const dist=coord.add(.5).fract().sub(.5).abs().div(pix)
    const v=float(1).sub(smoothstep(float(0),float(width),dist.min(3)))
    return v.x.max(v.y).mul(float(1).sub(smoothstep(.05,.47,pix.x.max(pix.y))))
  }
  const grid=lines(1,1.18).mul(.19)
  const seam=lines(8,1.82).mul(.39)
  const road=pos.x.add(50).mod(100).sub(50).abs()
  const tread=road.sub(3.35).abs().sub(.91).abs()
  const tyres=float(1).sub(smoothstep(.07,.49,tread)).mul(grain.r.add(.12)).mul(.41)
  concrete.colorNode=mix(base,grain,.32).mul(TSLColor(.82,.93,1.09)).add(TSLColor(.195,.185,.179))
    .mul(float(1).add(grid).sub(seam).sub(tyres))
  concrete.normalMap=norm
  concrete.normalScale.set(.105,.105)
  norm.repeat.set(235,235)
  // Shared weathering in world space keeps repeated panels from having identical stains.
  const finish=new T.MeshStandardNodeMaterial({roughness:.73,metalness:.14})
  const xyz=positionWorld
  const weather=texture(patina,vec2(xyz.x.add(xyz.z),xyz.y.add(xyz.z.mul(.38))).div(4.8)).rgb
  const wear=texture(ground,vec2(xyz.x.sub(xyz.z),xyz.y.add(xyz.x.mul(.19))).div(2.4)).r
  finish.colorNode=weather.mul(.46).add(.68).add(wear.mul(.76)).mul(smoothstep(0,.8,xyz.y).mul(.44).add(.56))
  const plain=new T.MeshStandardMaterial({roughness:.72,metalness:.11})
  const enamel=new T.MeshStandardMaterial({roughness:.35,metalness:.31,envMapIntensity:.84})
  const rubber=new T.MeshStandardMaterial({roughness:.93})
  const sprays=leafSpray()
  const foliage=new T.MeshLambertMaterial({map:sprays,alphaTest:.34,side:T.DoubleSide,emissiveMap:sprays,emissive:0x354620})
  const leaf=new T.MeshLambertMaterial({map:distantCrown(sprays.image),alphaTest:.26,side:T.DoubleSide})
  const bark=new T.MeshStandardMaterial({roughness:1,map:treeBark()})
  const soil=soilMaterial()
  const grass=new T.MeshLambertMaterial({vertexColors:true,side:T.DoubleSide})
  // Fine profiled steel without thousands of thin boxes. Attenuate the
  // ribs as a corrugation approaches one screen pixel.
  const cladding=new T.MeshStandardNodeMaterial({metalness:.25,roughness:.57})
  const run=xyz.x.add(xyz.z).mul(3.86)
  const rib=run.fract()
  const attenuation=float(1).sub(smoothstep(.09,.54,run.fwidth()))
  const shade=smoothstep(.04,.13,rib).sub(smoothstep(.16,.25,rib)).mul(-.27)
    .add(smoothstep(.37,.47,rib).sub(smoothstep(.5,.59,rib)).mul(.22))
  cladding.colorNode=shade.mul(attenuation).add(.9).mul(weather.mul(.36).add(.83))
    .mul(wear.mul(.52).add(.9)).mul(smoothstep(.14,1.6,xyz.y).mul(.26).add(.74))
  const glazing=new T.MeshStandardNodeMaterial({roughness:.18,metalness:.46,envMapIntensity:1.75})
  const stripe=xyz.y.add(xyz.x.add(xyz.z).mul(.37)).mul(1.8).sin()
  glazing.colorNode=stripe.mul(.16).add(1.07).mul(weather.r.add(.91)).mul(TSLColor(.93,1.2,1.39))
  const paint=new T.MeshStandardMaterial({roughness:.9,polygonOffset:true,polygonOffsetFactor:-1})
  const signs=makeSigns()
  const sticker=new T.MeshStandardMaterial({map:signs,roughness:.75,side:T.DoubleSide,alphaTest:.38})
  const soft=new T.MeshBasicMaterial({map:occlusion(),transparent:true,depthWrite:false,polygonOffset:true,polygonOffsetFactor:-1})
  const projection=new T.MeshBasicMaterial({map:shadowDrone(),transparent:true,depthWrite:false})
  return {sky,concrete,finish,plain,glazing,paint,sticker,soft,projection,enamel,rubber,foliage,leaf,bark,cladding,soil,grass}
}

import { vec3 as TSLColor } from 'three/tsl'
export type Library=Awaited<ReturnType<typeof surfaceLibrary>>

function shadowDrone(){
  const sheet=document.createElement('canvas')
  sheet.width=sheet.height=192
  const c=sheet.getContext('2d')!
  // Map the airframe's millimetre coordinates to the 1.12 m projection.
  c.translate(96,96);c.scale(192/1120,192/1120);c.filter='blur(2.2px)'
  c.fillStyle=c.strokeStyle='#102032'
  c.lineCap='round'
  c.beginPath();c.roundRect(-116,-232,232,464,54);c.fill()
  for(const x of [-150,150]){
    c.lineWidth=23;c.beginPath();c.moveTo(x,-185);c.lineTo(x,185);c.stroke()
  }
  for(const {s,t,x,z} of hubs){
    c.lineWidth=48
    c.beginPath();c.moveTo(s*96,t*104);c.lineTo(x,z);c.stroke()
    c.beginPath();c.arc(x,z,46,0,Math.PI*2);c.fill()
    c.globalAlpha=.32
    c.beginPath();c.arc(x,z,rotorRadius,0,Math.PI*2);c.fill()
    c.globalAlpha=1
  }
  return new T.CanvasTexture(sheet)
}
function occlusion(){
  const sheet=document.createElement('canvas')
  sheet.width=sheet.height=96
  const ctx=sheet.getContext('2d')!
  const data=ctx.createImageData(96,96)
  for(let i=0;i<96*96;i++){
    const x=Math.abs((i%96-47.5)/48), y=Math.abs((Math.floor(i/96)-47.5)/48)
    const d=(x**5+y**5)**.2
    data.data.set([19,24,31,Math.max(0,1-d**2.8)*117],i*4)
  }
  ctx.putImageData(data,0,0)
  return new T.CanvasTexture(sheet)
}

// Each painted face uses one cell of a shared atlas. No DOM or separate mesh per label.
function makeSigns(){
  const atlas=document.createElement('canvas')
  atlas.width=2048;atlas.height=1536
  const c=atlas.getContext('2d')!
  for(let n=0;n<48;n++){
    c.save();c.translate(n%4*512,Math.floor(n/4)*128)
    c.beginPath();c.rect(0,0,512,128);c.clip()
    function type(s:string,x:number,y:number,size:number,fill:string,font='Arial'){
      c.fillStyle=fill;c.textAlign='center';c.textBaseline='middle'
      c.font='bold '+size+'px '+font
      c.fillText(s,x,y,492)
    }
    if(n<8){
      c.fillStyle='#142234';c.fillRect(0,0,512,128)
      c.strokeStyle='#e1e5e3';c.lineWidth=3;c.strokeRect(6,6,500,116)
      type('B'+(n+1),255,71,117,'#faf8e6')
    }else if(n===8||n===9){
      c.fillStyle=n===8?'#e9a928':'#cf3922';c.fillRect(0,0,512,128)
      for(let j=-2;j<6;j++){
        c.fillStyle=n===8?'#1d2430':'#fcfdff'
        c.beginPath();c.moveTo(j*128,0);c.lineTo(j*128+64,0);c.lineTo(j*128-32,128);c.lineTo(j*128-96,128);c.fill()
      }
    }else if(n<17){
      type(['RUA   FREIGHT','ATLANTIC','TRANSOCEAN','INTERMODAL','NORTH   LINE','PACIFIC','CARGO'][n-10],256,70,84,'#f0e9d2')
    }else if(n<25){
      type('RSKU  '+(613487+n*271),256,37,60,'#f6f3e8','Consolas')
      type('45G1    30 480 KG',250,94,38,'#fcfaed','Consolas')
    }else if(n===25){
      c.fillStyle='#ebc040';c.fillRect(0,0,512,128)
      type('CLEARANCE  7.5 m',256,69,59,'#1e2328')
    }else if(n===26){
      type('FL   029',256,63,94,'#242c30')
    }else if(n===27){
      c.fillStyle='#f0e9d6';c.fillRect(0,0,512,128)
      type('↑ ↑    THIS SIDE UP',256,66,54,'#211f21')
    }else if(n===28){
      c.fillStyle='#184565';c.fillRect(0,0,512,128)
      type('LOADING    B  →',256,68,62,'#edf4ef')
    }else if(n===29){
      c.fillStyle='#e7b530';c.fillRect(0,0,512,128)
      type('CAUTION',256,67,86,'#252934')
    }else if(n===30)type('LOGISTICS  /  04',256,69,68,'#e8ece9')
    else if(n===31)type('A1',256,67,114,'#172b38')
    else if(n===32){
      c.fillStyle='#d4dfe2';c.fillRect(0,0,512,128)
      type('R U A    /    04',256,72,84,'#20364b')
    }else if(n===33){
      c.fillStyle='#ede6ce';c.fillRect(0,0,512,128)
      type('E  547  BK',256,69,112,'#202638')
    }else if(n===34){
      c.fillStyle='#f7bb34';c.strokeStyle='#181910';c.lineWidth=14
      c.beginPath();c.moveTo(20,117);c.lineTo(255,10);c.lineTo(490,117);c.closePath();c.fill();c.stroke()
      type('!',256,80,90,'#191c28')
    }else if(n===35){
      c.fillStyle='#efeeeb';c.fillRect(0,0,512,128)
      c.fillStyle='#24241f'
      for(let i=0;i<54;i++)c.fillRect(19+i*5,13,1+(i*i)%4,87)
      type('LOAD',398,35,52,'#2b302e');type('4226',398,87,52,'#2b302e')
    }else if(n===36)type('MAX   GROSS     30 480 KG',256,40,48,'#f3f2ec')
    else if(n===37)type('TARE     3 850 KG',256,34,44,'#f3f2ec')
    else if(n===38)type('FL   028',256,63,94,'#242c30')
    else if(n===39)type('B  /  04',256,63,114,'#fbfaf7')
    else if(n<44){
      const ink=['#1d4157','#275b70','#913e2c','#343e49'][n-40]
      for(let i=0;i<3;i++){
        c.fillStyle=i===2?'#e6932a':ink
        c.beginPath()
        const u=i*26+18
        c.moveTo(u,23);c.lineTo(u+19,23);c.lineTo(u+48,63);c.lineTo(u+19,105);c.lineTo(u,105);c.lineTo(u+29,63);c.fill()
      }
      type(['RUA  FREIGHT','NORTHLINE','BAY  EXPRESS','TRANSIT'][n-40],315,48,52,ink)
      type(['P A R K    L O G I S T I C S','C O L D    C H A I N','D I S T R I B U T I O N','I N T E R M O D A L'][n-40],314,97,23,ink)
    }else{
      type(['DISPATCH','ASSEMBLY','OPERATIONS','SERVICE'][n-44],256,70,74,'#f7f6eb')
    }
    c.restore()
  }
  const t=new T.CanvasTexture(atlas)
  t.colorSpace=T.SRGBColorSpace;t.anisotropy=4
  return t
}
