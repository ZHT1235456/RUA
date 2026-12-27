import * as T from 'three/webgpu'
import { Batch,dropBatch } from './batch.ts'
import { isPickingRack, rackRow } from './logistics.ts'
import { distantTruck, forklift, truck } from './vehicles.ts'
import { distantTree, tree } from './trees.ts'
import { condenser, facade, roof } from './factory.ts'
import { type Tile,type Part,type Park,type V } from './world.ts'
import type { Library } from './materials'

const steel=0x586772, rail=0xe5a02a, tyre=0x202731, alloy=0xadb6b7, dark=0x343d45
const white=0xefeee5, hazard=0xbd4024
function container(b:Batch,a:Part){
  const {x,y,z,w,h,d,color:c,id}=a
  b.box(x,y+h*.5,z,w-.07,h-.08,d-.05,c)
  if(y===0)b.shade(x,z,w+1.45,d+2)
  for(const i of [-1,1]){
    const sx=x+i*w*.5
    for(let k=0;k<21;k++)
      b.box(sx,y+h*.5,z-2.79+.278*k,.055,h-.21,.114,c)
    for(const k of [.085,h-.085])b.box(sx,y+k,z,.094,.16,d,c)
    b.sign(10+id%7,sx+i*.049,y+1.61,z,4.75,.76,i===-1?'west':'east')
    const f=z+i*d/2
    b.box(x,y+h/2,f,2.35,2.46,.048,c)
    for(const j of [-1,1]){
      b.box(x+j*1.155,y+h/2,f,.14,h,.1,c)
      for(let k=0;k<3;k++)b.box(x+j*1.02,y+.36+k*.92,f+i*.05,.19,.07,.056,alloy,'plain')
      for(const k of [.1,2.51]){
        b.box(x,y+k,f,w,.145,.1,c)
        b.box(x+j*1.15,y+k,f,.15,.14,.145,dark)
      }
    }
    b.box(x,y+h/2,f+i*.028,.03,h-.3,.014,tyre,'plain')
    for(const j of [-.91,-.16,.16,.91]){
      b.box(x+j,y+1.28,f+i*.065,.038,2.31,.04,alloy,'plain')
      b.box(x+j,y+.67,f+i*.078,.21,.062,.05,steel,'plain')
    }
    const face=i<0?'front':'rear'
    b.sign(17+id%8,x+.54,y+1.97,f+i*.064,.62,.32,face)
    b.sign(36,x+.54,y+1.61,f+i*.064,.58,.15,face)
    b.sign(37,x+.54,y+1.46,f+i*.064,.58,.15,face)
    b.sign(34,x-.53,y+1.48,f+i*.065,.32,.29,face)
    b.sign(29,x-.53,y+1.23,f+i*.065,.38,.14,face)
    b.sign(35,x+.54,y+.92,f+i*.065,.29,.11,face)
  }
  for(let j=-5;j<=5;j++)b.box(x,y+h-.032,z+j*.53,2.32,.038,.084,c)
}
function cargo(b:Batch,a:Part,close:boolean){
  const {x,z,h,color:c,id}=a
  b.shade(x,z,2.45,1.97)
  for(let j=-1;j<=1;j++)b.box(x+j*.52,.07,z,.13,.14,1.13,0x987555)
  for(let k=-3;k<=3;k++)b.box(x,.153,z+k*.153,1.28,.035,.132,0xc29561)
  const layers=Math.max(1,Math.round(h/.47)),step=(h-.17)/layers
  for(let l=0;l<layers;l++)for(const j of [-1,1])for(const k of [-1,1]){
    b.box(x+j*.3,.17+(l+.5)*step,z+k*.263,.593,step-.012,.519,c)
    if(close){
      const top=.17+(l+1)*step
      if(l===layers-1)b.box(x+j*.3,top-.004,z+k*.263,.064,.008,.521,0xe0bd8c)
      b.box(x+j*.3,top-.055,z+k*.524,.064,.096,.007,0xe0bd8c)
      if(j===-1&&l!==layers-1)b.sign(35,x-.6,top-.13,z+k*.283,.163,.067,'west')
    }
  }
  for(const j of [-1,1])b.box(x+.405*j,h*.5,z,.032,h+.02,1.085,id%2===0?0x24605b:0x444439)
  b.sign(27,x+.18,h-.21,z-.536,.27,.125)
  b.sign(35,x-.605,h-.34,z+.18,.36,.17,'west')
  b.sign(35,x+.605,h-.34,z-.18,.36,.17,'east')
}
// The first row abuts the end wall at z = -3. Keep all visual levels
// behind the inside face (-2.875 m), with a 45 mm gap to the racking.
function rackBounds(a:Part){
  const depth=a.id===0?.79:a.d
  return {z:a.z+(a.d-depth)/2,depth}
}
function rack(b:Batch,a:Part) {
  const {x,y}=a
  const {z,depth}=rackBounds(a),scale=depth/a.d
  b.shade(x,z,6.4,a.id===0?depth:2.36,y+.018)
  for(let i=-1;i<=1;i++)for(const s of [-1,1])b.box(x+i*2.55,y+3.1,z+s*.66*scale,.085,6.2,.08*scale,0x29538a)
  if(isPickingRack(a)){
    const {deck,upper}=rackRow
    // The middle bay has clear headroom. Keep the pallet stacks on the
    // bottom and upper levels and provide a real board below each item.
    for(const h of [.999,deck-.15,upper,6.19]){
      for(const s of [-1,1])b.box(x,h+.072,z+s*.646,5.18,.144,.093,0xc75b26)
      for(let k=-4;k<=4;k++)b.box(x+k*.56,h+.124,z,.556,.052,1.303,0xb08d64)
    }
    for(let i=-1;i<=1;i++){
      const u=x+i*2.55
      for(let j=0;j<4;j++)b.beam([u,1.13+1.48*j,z-.654],[u,2.61+1.48*j,z+.654],.047,steel)
      for(let j=0;j<24;j++)b.box(u,1.25+.246*j,z+.701,.023,.068,.003,tyre,'plain')
    }
    for(let j=0;j<18;j++)b.box(x-2.38+j*.28,3.32,z-.67,.014,3,.024,steel)
    for(let j=0;j<9;j++)b.box(x,1.93+.344*j,z-.67,5.12,.014,.024,steel)
    for(const s of [-1,1])for(let k=0;k<3;k++){
      const u=x+s*(.456+.827*k)
      for(const [bottom,h] of [[1.18,.466],[upper+.161,1.038],[6.354,.794]]){
        b.box(u,bottom+h/2,z,.78,h,1.175,k===2?0xc8ad7e:0xb58a59)
        b.box(u,bottom+h/2,z,.057,h+.002,1.18,0xd1b079)
        b.sign(35,u+.185,bottom+.21,z+.59,.229,.093,'rear')
      }
    }
    return
  }
  for(let i=0;i<=3;i++){
    b.box(x,y+.28+i*1.46,z,5.18,.15,1.39*scale,0xd25f27)
    for(let k=-2;k<=2;k++)if((k+i+a.id)%4!==0){
      const px=x+.98*k,py=y+.93+i*1.46
      b.box(px,py,z,.91,1.11,1.16*scale,k===0?0xe0d7b4:0xb58a59)
      b.box(px,py,z,.033,1.12,1.18*scale,0x734725)
      for(const s of [-1,1])b.sign(35,px+.246,py+.31,z+.585*s*scale,.24,.089,s>0?'rear':'front')
    }
  }
}
function bridge(b:Batch,p:Part){
  const {x,y,z,w,h,d}=p
  for(const level of [y+.16,y+h-.16])b.box(x,level,z,w,.32,d,steel)
  const n=Math.ceil(w/2.6)
  for(const s of [-1,1]){
    const a=z+s*(d/2-.11)
    for(let k=0;k<=n;k++){
      const u=x-w/2+w*k/n
      b.box(u,y+h/2,a,.129,h,.17,alloy)
      if(k<n)b.beam([u,y+(k%2?h-.23:.23),a],[u+w/n,y+(k%2?.23:h-.23),a],.16,steel)
    }
    for(let k=0;k<6;k++)b.box(x,y+.39+k*.5,a,.09,w,.09,dark,'roller',0,0,Math.PI/2)
    for(const dy of [.47,1.33])b.box(x,y+dy,a,w,.061,.072,rail)
    for(let i=0;i<3;i++)
      b.box(x,y+.64+.56*i,z+s*.94,.44,w,.44,i===0?0x8f4d36:alloy,'roller',0,0,Math.PI/2)
  }
  b.sign(25,x,y+.22,z-d/2-.015,2.8,.4)
}
function stairs(b:Batch,p:Part){
  const {x,h,z,w}=p
  for(const j of [-1,1])for(const k of [-1,1])
    b.box(x+(w/2-.13)*j,h/2,z+k*1.04,.18,h,.18,steel)
  for(let i=0;i<6;i++){
    const dir=i%2?1:-1,yy=i*h/6
    b.box(x-3.73*dir,yy+.05,z,1.34,.16,2.32,steel)
    b.box(x-4.28*dir,yy+1,z,.09,.08,2.3,rail)
    for(let j=0;j<14;j++)b.box(x+dir*(j-6.5)*.426,yy+(j+.5)*.2,z+.49*dir,.45,.086,1.06,alloy)
    for(const delta of [0,.99]){
      const fz=z+delta*dir
      b.beam([x-3*dir,yy,fz],[x+3*dir,yy+2.8,fz],.13,steel)
    }
    for(const delta of [.56,1.03])b.beam([x-3*dir,yy+delta,z+dir],[x+3*dir,yy+2.8+delta,z+dir],.065,rail)
    for(let j=0;j<=4;j++)b.box(x+dir*(j-2)*1.5,yy+.5+.7*j,z+dir,.058,1.07,.058,rail)
  }
}
function structure(b:Batch,p:Part,close:boolean){
  const {x,y,z,w,h,d,id,kind}=p
  if(kind==='office'||kind==='wall')facade(b,p,close)
  if(kind==='roof')roof(b,p,close)
  if(kind==='dock'){
    b.box(x-.042,y+5.42,z,.14,.817,4.823,0x273b49)
    b.sign(id-1,x-.119,y+5.42,z,1.374,.725,'west')
    b.box(x-.04,y+4.956,z,.21,.142,4.836,0x10181e)
    b.box(x-.091,y-.047,z,.242,.127,3.64,0x5b656b)
    b.box(x-.127,.482,z,.08,.774,3.553,0x454e54)
    b.box(x-.179,.878,z,.068,.102,3.69,rail)
    if(close)for(let k=-3;k<4;k++)b.box(x-.193,.729,z+k*.477,.034,.087,.348,steel)
    for(const i of [-1,1]){
      b.box(x,y+2.45,z+i*2.36,.17,4.94,.14,dark)
      b.box(x-.069,3.419,z+i*2.31,.189,4.812,.136,0x181e21)
      b.box(x-.164,3.523,z+i*2.374,.04,4.439,.048,alloy)
      b.box(x-.327,1.742,z+i*2.45,.23,.154,.237,dark)
      b.box(x-.327,1.439,z+i*2.45,.23,.154,.237,dark)
      if(close){
        b.box(x-.176,4.529,z+i*2.626,.043,2.527,.043,steel,'roller')
        for(let k=0;k<4;k++)b.box(x-.242,2.624+k*.216,z+i*2.61,.108,.035,.225,dark)
        for(const v of [.18,.371,.562,.753,.944])b.box(x-.355,v,z+i*2.1,.047,.048,.236,0x393e43)
        b.box(x-.329,6.266,z+i*1.671,.06,.24,.976,alloy)
        b.sign(8,x-.361,6.266,z+i*1.671,.91,.218,'west')
      }
      b.box(x-.234,.64,z+i*2.1,.23,1.24,.25,tyre)
      b.box(x+.2,8.5,z+i*2.72,.21,7.18,.15,alloy)
      b.beam([13.76,5.91,z+i*2.43],[10.1,6.94,z+i*2.43],.092,steel)
      b.box(x-.17,2.87,z+i*2.61,.121,.81,.21,steel)
      b.box(x-.241,3.1,z+i*2.61,.057,.112,.13,hazard)
      b.box(x-.241,2.85,z+i*2.61,.057,.112,.13,0x48ca87)
      b.sign(29,x-.14,1.9,z+i*2.68,.36,.15,'west')
      b.box(11.5,.035,z+i*2.82,5.41,.02,.062,rail,'paint')
    }
    b.box(x,y+4.88,z,.16,.16,4.8,dark)
    b.box(11.26,6.83,z,.38,.07,1.85,white,'plain')
    b.box(13.87,.81,z,.04,.171,4.19,rail)
    b.box(10.26,6.65,z,.087,6.03,.087,0xb64e33,'roller',Math.PI/2)
    b.box(9.18,6.9,z,.24,6.02,.24,alloy,'roller',Math.PI/2)
    b.box(8.98,7.033,z,.081,.352,5.982,0x264457)
    b.box(8.937,6.933,z,.053,.074,5.962,rail)
    b.box(10.44,6.7,z,.059,5.99,.059,steel,'roller',Math.PI/2)
    for(const off of [-1.5,1.5])b.box(9.18,6.921,z+off,.291,.137,.291,steel,'roller',Math.PI/2)
    for(let j=0;j<9;j++)b.box(11.61,6.985,z-2.85+j*.68,5.18,.066,.09,alloy,'plain')
    b.box(9.18,6.9,z-2.91,.28,.115,.28,steel,'roller',Math.PI/2)
    b.box(9.09,6.77,z-2.97,.052,.37,.12,steel)
    b.box(24,10.9,z,21,.44,.27,steel)
    b.box(24,10.61,z,7,.065,.39,white,'plain')
    b.box(10.95,.032,z-3,5.7,.014,.117,rail,'paint')
    if(id===4)b.sign(8,13.55,.512,z,3.42,.286,'west')
  }
  if(kind==='block'&&id===42)b.sign(8,x,y+.75,z-d/2-.026,.91,.82)
  if(kind==='block'&&h>1&&w>2)condenser(b,p,close)
}

export function detail(tile:Tile,close=true){
  const b=new Batch()
  for(const a of tile.parts){
    const {x,y,z,w,h,d,color,id}=a
    switch(a.kind){
      case 'container':container(b,a);break
      case 'pallet':cargo(b,a,close);break
      case 'truck':truck(b,a,close);break
      case 'forklift':forklift(b,a,close);break
      case 'bridge':bridge(b,a);break
      case 'stairs':stairs(b,a);break
      case 'shelf':rack(b,a);break
      case 'barrier':
        for(const s of [-1,1]){
          b.box(x+s*.84,.51,z,.109,1.02,.109,color,'roller')
          b.box(x+s*.84,.094,z,.21,.19,.21,steel,'roller')
          b.beam([x+s*.84,1,z],[x+s*.76,1.08,z],.11,color,true)
        }
        for(const y of [1.08,.45])b.beam([x-.78,y,z],[x+.78,y,z],.11,color,true)
        break
      case 'vent':
        b.box(x,y+.297,z,1.04,.6,1.04,steel,'roller')
        b.box(x,y+.91,z,1.25,.69,1.25,alloy,'roller')
        for(let j=0;j<16;j++){
          const angle=j*Math.PI/8,co=Math.cos(angle),sn=Math.sin(angle)
          b.box(x+.62*co,y+.93,z+.62*sn,.052,.68,.19,steel,'plain',.19,angle+.4)
        }
        b.box(x,y+1.28,z,1.32,.109,1.32,alloy,'roller')
        b.box(x,y+1.374,z,.97,.09,.97,alloy,'roller')
        break
      case 'tree':tree(b,a,close);break
      case 'lamp':{
        const dir=Math.sign(tile.x-x)
        b.box(x,.17,z,.56,.34,.56,0x97968d)
        b.box(x,.373,z,.405,.09,.405,steel)
        b.box(x,.93,z,w,1.13,d,color,'roller')
        b.box(x,h/2+.48,z,w*.65,h-1.56,d*.65,color,'roller')
        b.beam([x,h-.51,z],[x+dir*.72,h-.12,z],.094,color,true)
        b.beam([x,h-.21,z],[x+dir*.71,h-.12,z],.068,color,true)
        b.box(x+dir*.72,h-.11,z,.77,.129,.352,steel,'enamel')
        b.box(x+dir*.77,h-.183,z,.598,.042,.288,white,'plain')
        if(close)for(const y of [.53,.82])b.box(x,y,z,.252,.123,.252,rail,'roller')
        break
      }
      case 'road':
        if(!id) {
          for(let i=-48;i<49;i+=6)b.box(x,.028,z+i,.116,.011,2.9,0xdca539,'paint')
          for(let i=-36;i<44;i+=21){
            for(const j of [-1,1]){
              const cx=x+3*j,cs=z+i
              b.box(cx,.029,cs,.164,.013,2.5,rail,'paint')
              for(const s of [-1,1])b.box(cx+s*.245,.029,cs+.91*j,.153,.014,1.18,rail,'paint',0,j*s*.48)
            }
          }
          for(const j of [-1,1])b.box(x+j*7.27,.028,z,.115,.01,99,0xe3e0ce,'paint')
          if(tile.x===0&&tile.z===0){
            for(const crossing of [-9,37.5]){
              for(const j of [-1,1]){
                for(let k=0;k<9;k++)b.box(j*(.43+.77*k),.027,crossing,.375,.009,2.16,0xd9d7c5,'paint')
                b.box(j*3.66,.027,crossing-1.9*j,6.51,.009,.176,0xd9d7c5,'paint')
              }
            }
            for(const z0 of [-31,-2,21,42]){
              b.box(-5.81,.021,z0,.698,.018,.698,dark,'roller')
              b.box(-5.81,.032,z0,.611,.01,.611,steel,'roller')
              if(close)for(let i=-3;i<=3;i++)
                b.box(-5.81,.039,z0+i*.072,.491-i*i*.017,.009,.018,dark,'plain')
            }
            b.box(7.74,.03,20,.31,.012,48,steel,'paint')
            for(let i=0;i<340;i++)b.box(7.74,.041,-4+i*.14,.296,.012,.038,alloy,'paint')
            b.sign(28,-13.13,5,35,3.5,1.2,'east')
          }
        }
        break
      default:
        if(a.kind!=='dock'){
          b.box(x,y+h/2,z,w,h,d,color,a.kind==='wall'||a.kind==='office'?'cladding':'finish')
          if(y===0&&w>1)b.shade(x,z,w+2,d+2)
        }
        structure(b,a,close)
    }
  }
  return b
}
export function distant(tile:Tile,beds?:Batch){
  const b=new Batch()
  for(const p of tile.parts){
    const {x,y,z,w,h,d,kind,color}=p
    if(kind==='road'||kind==='dock'||kind==='lamp')continue
    if(kind==='tree'){distantTree(b,p,beds??b);continue}
    if(kind==='truck'){distantTruck(b,p);continue}
    if(kind==='shelf'){
      if(isPickingRack(p)){rack(b,p);continue}
      const bounds=rackBounds(p)
      b.box(x,y+h*.5,bounds.z,w,h,bounds.depth,color,'plain')
      continue
    }
    if(kind==='bridge'){
      for(const offset of [.2,h-.2])b.box(x,y+offset,z,w,.4,d,steel,'plain')
      b.box(x,y+h*.47,z,w,.65,d-.34,alloy,'plain')
      for(let i=0;i<=9;i++)b.box(x-w/2+i*w/9,y+h/2,z,.3,h,d,steel,'plain')
      continue
    }
    b.box(x,y+h*.5,z,w,h,d,color,'plain')
    // Keep the skyline and window bands using the same instance draw as the shell.
    if((kind==='wall'||kind==='office')&&w>5&&d>5){
      const stories=kind==='office'?Math.floor(h/4):1
      for(let level=0;level<stories;level++){
        b.box(x,y+h-2.46-level*4,z,w+.32,1.64,d+.32,0x38546a,'plain')
      }
      for(const s of [-1,1]){
        for(let j=0;j<=4;j++)b.box(x+w/2*s,y+h/2,z+d*(j/4-.5),.42,h,1.27,color,'plain')
        for(let j=1;j<=3;j++)b.box(x+w*(j/4-.5),y+h/2,z+d/2*s,1.32,h,.42,color,'plain')
      }
      if(kind==='wall'){
        b.box(x,2.12,z,w+.19,4.24,6.1,steel,'plain')
        b.box(x,2.12,z,6.1,4.24,d+.19,steel,'plain')
      }
    }
    if(kind==='roof'&&w>10&&d>5){
      b.box(x-w*.16,y+h,z,w*.19,.13,d*.78,0x718aa0,'plain')
      for(const s of [-1,1])b.box(x+.4*w*s,y+h,z,.19,.19,d,alloy,'plain')
    }
  }
  return b
}
type Zone={data:Tile; low:T.Group;high?:T.Group;close?:boolean}
export class Scenery {
  readonly root=new T.Group()
  private lib:Library
  private zones:Zone[]
  loaded=0
  constructor(world:Park,lib:Library){
    this.lib=lib
    // All distant planting beds share one draw. Detailed soil covers this
    // lower layer as each nearby tile streams in.
    const beds=new Batch()
    this.zones=world.tiles.map(data=>{
      const low=distant(data,beds).finish(lib)
      this.root.add(low)
      return {data,low}
    })
    const ground=beds.finish(lib)
    ground.name='treeBeds'
    this.root.add(ground)
    this.load(this.zones[0],true)
  }
  private load(zone:Zone,close:boolean){
    if(zone.high)dropBatch(zone.high)
    else this.loaded++
    zone.close=close
    zone.high=detail(zone.data,close).finish(this.lib)
    this.root.add(zone.high)
    zone.low.visible=false
  }
  // Hysteresis on both LOD boundaries. Upgrade at most one cell per stream tick.
  update(p:V,range:number){
    let best=Infinity,selected:Zone|undefined,changed=false,fine=false
    const radius=range*.32
    for(const zone of this.zones){
      const d=Math.hypot(Math.max(0,Math.abs(zone.data.x-p[0])-50),Math.max(0,Math.abs(zone.data.z-p[2])-50),p[1]*.9)
      if(zone.high&&d>range+36){
        dropBatch(zone.high);zone.high=undefined
        zone.low.visible=true;this.loaded--;changed=true
        continue
      }
      const close=d<radius+(zone.high&&zone.close?14:0)
      if(!zone.high?d>=range:close===zone.close)continue
      const priority=d+(zone.high&&!close?range:0)
      if(priority<best){best=priority;selected=zone;fine=close}
    }
    if(selected){this.load(selected,fine);changed=true}
    return changed
  }
  dispose(){dropBatch(this.root)}
}
