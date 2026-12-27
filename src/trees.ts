import type { Batch } from './batch.ts'
import { soilHeight } from './soil.ts'
import { random, type Part, type V } from './world.ts'

const palettes=[
  [0x456129,0x658e37,0x8ca849,0xadbf5a],
  [0x314d30,0x466d3b,0x70984c,0x9fb763],
  [0x445829,0x677d35,0x8b9d47,0xb3bb62],
  [0x304f36,0x52784a,0x669352,0x92b36b]
]
function identity(p:Part){
  return Math.imul(Math.round(10*p.x),17389)^Math.imul(Math.round(10*p.z),93563)^p.id
}
const bedWidth=(p:Part)=>Math.min(2.86,p.w-.06,p.d-.06)

function treeBed(b:Batch,p:Part,seed:number,tones:number[],close:boolean){
  const {x,z}=p,r=random(seed+91)
  const width=bedWidth(p),rim=.092,inside=width-2*rim,span=inside+.016
  const yaw=(seed&3)*Math.PI/2,cs=Math.cos(yaw),sn=Math.sin(yaw)
  const ground=(u:number,v:number)=>soilHeight((cs*u+sn*v)/span,(sn*u-cs*v)/span)
  b.box(x,0,z,span,1,span,[0xfff3df,0xf1efe7,0xfffdf2,0xffeaca][seed&3],'soil',0,yaw)
  for(const side of [-1,1]){
    const edge=side*(width-rim)/2
    b.box(x+edge,.055,z,rim,.11,width,0xb3ad9e)
    b.box(x,.055,z+edge,inside,.11,rim,0xb3ad9e)
  }
  if(!close)return
  const radius=p.h*.027
  b.box(x,0,z,radius,1,radius,0x89735a,'flare',0,r()*Math.PI*2)
  // Irregular groups of blades along the edges, leaving the soil visible.
  for(let i=0;i<8;i++){
    const angle=i*2.4+r()*.7,R=inside*(.28+.11*r()),count=1+Math.floor(r()*4)
    for(let j=0;j<count;j++){
      const u=Math.sin(angle)*R+.24*r()-.12,v=Math.cos(angle)*R+.24*r()-.12
      const s=.54+r()*.62
      b.box(x+u,ground(u,v)-.014,z+v,s,s,s,tones[1+(j%3)],'grass',0,r()*6.28)
    }
  }
  // Half-buried flakes of bark, using the existing branch instance batch.
  for(let i=0;i<44;i++){
    const u=(r()-.5)*(inside-.21),v=(r()-.5)*(inside-.21)
    const d=.024+.064*r()
    b.box(x+u,ground(u,v)-.004,z+v,d*.54,d,d*.31,i%3?0x987151:0xd3ab7c,'bark',Math.PI/2,0,r()*Math.PI)
  }
}
export function distantTree(b:Batch,p:Part,beds:Batch){
  const {x,h,z,w}=p,seed=identity(p),tones=palettes[seed&3]
  const bed=bedWidth(p)
  beds.box(x,.04,z,bed,bed,1,0x845735,'soilBase',-Math.PI/2)
  b.box(x,h*.22,z,.24,h*.44,.24,0x675b4e,'plain')
  const yaw=(seed%31)*.5
  for(let i=0;i<3;i++)
    b.box(x,h*.66,z,w*1.04,h*.734,1,tones[2],'leaf',0,yaw+i*Math.PI/3,.072*(i-1))
  // A horizontal layer keeps the canopy visible to the downward camera.
  b.box(x,h*.715,z,w,w,1,tones[2],'leaf',-Math.PI/2,0,yaw)
}

export function tree(b:Batch,p:Part,close:boolean){
  const {x,z,h,w}=p,seed=identity(p),r=random(seed),tones=palettes[seed&3]
  const radius=w*(.43+r()*.055)
  const bark=0x89735a
  const base:V=[x,.03,z],fork:V=[x+r()*.18-.09,h*.31,z+r()*.18-.09]
  const tip:V=[x+r()*.38-.19,h*.83,z+r()*.38-.19]
  b.shade(x,z,w*1.54,w*1.54)
  treeBed(b,p,seed,tones,close)
  b.beam(base,fork,h*.054,bark,'bark')
  b.beam(fork,tip,h*.033,bark,'bark')
  // Successive branch whorls flare out below the crown and taper towards its tip.
  const arms=close?15:10
  const azimuth=r()*6.28
  for(let i=0;i<arms;i++){
    const q=i/arms,angle=azimuth+i*2.4+r()*.42
    const ux=Math.sin(angle),uz=-Math.cos(angle)
    const reach=radius*(.54+.25*Math.sin(Math.PI*q)-q*.16)*(.88+.16*r())
    const stem:V=[fork[0]+q*(tip[0]-fork[0]),fork[1]+q*(tip[1]-fork[1]),fork[2]+q*(tip[2]-fork[2])]
    const end:V=[x+ux*reach,h*(.446+.44*q+r()*.048),z+uz*reach]
    const elbow:V=[stem[0]+ux*reach*.43,stem[1]+(end[1]-stem[1])*.36,stem[2]+uz*reach*.36]
    b.beam(stem,elbow,.126-.062*q,bark,'bark')
    b.beam(elbow,end,.077-.045*q,bark,'bark')
    const count=close?5:3
    for(let k=0;k<count;k++){
      const a=angle+k*2.4+r()*.52
      const s=Math.sin(a),c=-Math.cos(a)
      const outer=k%2===0
      const at:V=[end[0]+s*radius*.136-(outer?0:ux*reach*.43),
        end[1]+(r()-.47)*h*.14,end[2]+c*radius*.136-(outer?0:uz*reach*.43)]
      if(close&&k<2)b.beam(elbow,at,.045,bark,'bark')
      const level=Math.max(0,Math.min(3,Math.floor(q*2.4+r()*1.9-(outer?0:.55))))
      const wide=w*(close?.34:.5)*(.87+.49*r())
      b.box(...at,wide,wide*(.99+.35*r()),wide,tones[level],'foliage',
        .12+r()*1.17,a,(r()-.5)*1.6)
    }
  }
  for(let i=0;i<7;i++)b.box(x+.18*Math.sin(i),h*.865,z+.18*Math.cos(i),w*.35,h*.27,w*.35,
    tones[2+i%2],'foliage',r()*1.24,i*2.4,r()-.5)
}
