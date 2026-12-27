import type { Batch } from './batch.ts'
import type { Part, V } from './world.ts'

const zinc=0xb4bfc2,steel=0x62727b,graphite=0x303d47,shadow=0x1c2730
const white=0xe6e7dd,yellow=0xe4a124,oxide=0xa84427
const panes=[0x294554,0x486574,0x375968,0x456278,0x2c454f,0x335266]
const accents=[0x264d5d,0x2a4b65,0x31595e,0x495866]
type Material=Parameters<Batch['box']>[7]

// Work in metres along a wall, upwards, and outwards from the metal skin.
function elevation(b:Batch,p:Part,alongZ:boolean,side:number,close:boolean){
  const {x,y,z,w,d,h}=p
  const span=alongZ?d:w,depth=alongZ?w:d
  const point=(u:number,v:number,t:number):V=>[x+(alongZ?side*(depth/2+t):u),y+v,z+(alongZ?u:side*(depth/2+t))]
  const panel=(u:number,v:number,t:number,len:number,height:number,thickness:number,c:number,m:Material='plain')=>
    b.box(...point(u,v,t),alongZ?thickness:len,height,alongZ?len:thickness,c,m)
  const face=alongZ?(side<0?'west':'east'):(side<0?'front':'rear')
  const mark=(id:number,u:number,v:number,t:number,width:number,height:number)=>b.sign(id,...point(u,v,t),width,height,face)
  const office=p.kind==='office'
  const seed=Math.abs(Math.round(x*7+z*9+span))
  const accent=accents[seed%accents.length]
  const shell=depth<1
  const count=Math.max(2,Math.round(span/6)),step=span/count
  const floors=office?Math.floor(h/4):1
  const bay=Math.floor(count/2)
  panel(0,h-.37,.05,span,.67,.142,accent)
  panel(0,h-.72,.091,span,.068,.108,office?zinc:yellow)
  panel(0,.31,.041,span,.615,.14,0x7e8384,'finish')
  panel(0,.65,.089,span,.103,.12,graphite)
  if(!office)panel(0,h-3.67,.048,span,.175,.116,accent)
  for(let i=0;i<=count;i++){
    const u=-span/2+i*step
    panel(u,h/2,.072,.134,h,.135,office?zinc:steel)
    if(close)panel(u,h/2,.147,.076,h-.1,.024,office?white:zinc)
    if(i===count)continue
    const center=u+step*.5
    // Ground-floor entrances interrupt the glazing rather than covering it.
    const lobby=office&&i===bay
    for(let level=0;level<floors;level++){
      if(lobby&&level===floors-1)continue
      const yy=h-(office?2.13:2.2)-level*4
      const width=step*(office?.916:.77),height=office?2.26:1.61
      if(office)panel(center,yy-1.52,.032,step-.16,.6,.064,accent)
      panel(center,yy,.076,width+.164,height+.15,.108,graphite)
      panel(center,yy,.136,width,height,.026,panes[(i+seed+level)%panes.length],'glazing')
      panel(center,yy-height/2-.07,.155,width+.24,.097,.2,zinc)
      panel(center,yy+height/2+.083,.141,width+.215,.095,.187,steel)
      if(close){
        for(let col=0;col<4;col++){
          const dx=center+(col-1.5)*width/4
          if((i*5+col*7+level+seed)%6===1)
            panel(dx,yy,.157,width/4-.041,height-.07,.028,0x738792,'glazing')
          if(col!==3)panel(dx+width/8,yy,.181,.046,height,.06,zinc)
        }
        panel(center,yy+height*.221,.184,width,.047,.046,office?graphite:zinc)
        if(office&&level!==floors-1)for(let l=0;l<2;l++)
          panel(center,yy+height/2-.116*l,.24,width+.205,.047,.255,zinc)
      }
    }
    if(y!==0)continue
    if(lobby){
      panel(center,1.731,.15,step-.28,3.452,.14,graphite)
      panel(center,1.59,.231,step-.565,3.017,.035,0x1c4050,'glazing')
      for(const j of [-1,1]){
        panel(center+j*1.105,1.49,.268,.091,2.91,.081,zinc)
        panel(center+j*.137,1.227,.331,.046,.672,.084,white)
        panel(center+j*1.821,1.238,.265,.915,.073,.021,white)
      }
      panel(center,1.33,.27,.054,2.68,.083,zinc)
      panel(center,2.68,.269,step-.5,.088,.07,zinc)
      panel(center,3.46,.235,step+.15,.21,.47,accent)
      panel(center,3.04,.252,3,.504,.025,accent)
      mark(46,center,3.06,.29,2.56,.423)
    }else if(!office&&i===bay&&!shell){
      const height=Math.min(4.13,h-4.05),door=step*.756
      panel(center,height*.5,.113,door+.31,height+.36,.104,graphite)
      panel(center,height*.5,.177,door,height,.057,0x8c9ca2,'finish')
      for(let j=.2;j<height;j+=close?.243:.48)panel(center,j,.213,door,.026,.027,steel)
      for(const j of [-1,1]){
        panel(center+j*(door/2+.08),height/2,.217,.177,height,.097,accent)
        panel(center+j*(door/2+.08),.601,.276,.17,1.201,.053,yellow)
        panel(center+j*door*.233,1.87,.237,door*.24,.346,.058,graphite)
        panel(center+j*door*.233,1.87,.276,door*.204,.244,.024,0x20384a,'glazing')
      }
      panel(center,height+.257,.196,door+.51,.326,.301,accent)
      mark(44+(seed&1),center,height+.256,.354,2.45,.283)
    }else if(!office&&i===0&&span>11){
      const at=center-.32
      panel(at,1.225,.13,1.466,2.45,.125,graphite)
      panel(at,1.158,.209,1.241,2.32,.095,accent,'finish')
      panel(at,1.718,.268,.758,.595,.032,shadow,'glazing')
      panel(at,1.081,.299,.945,.089,.068,zinc)
      panel(at,2.553,.213,1.618,.111,.24,steel)
      panel(at,2.481,.234,.743,.056,.117,white)
      mark(47,at,.602,.27,.753,.191)
    }else if(!office&&i===count-1){
      panel(center,1.993,.084,step*.56,1.512,.128,shadow)
      for(let j=0;j<10;j++)panel(center,1.356+.142*j,.186,step*.549,.079,.089,steel)
    }
  }
  if(y===0)for(const j of [-1,1]){
    const u=j*(span/2-.319)
    b.box(...point(u,h/2,.161),.128,h,.128,steel,'roller')
    if(close)for(let k=.54;k<h;k+=2.334)panel(u,k,.157,.207,.069,.182,zinc)
    panel(u,.283,.169,.256,.566,.224,graphite)
  }
}

export function facade(b:Batch,p:Part,close:boolean){
  const {x,y,z,w,h,d}=p
  if(w>5&&d>5){
    for(const side of [-1,1]){
      elevation(b,p,false,side,close)
      elevation(b,p,true,side,close)
    }
  }else if(Math.max(w,d)>5.5){
    const alongZ=d>w
    elevation(b,p,alongZ,alongZ?(x<30?-1:1):(z<0?-1:1),close)
  }else if(d>3&&w<1){
    // Closed dock doors only. Never bridge an open bay with decoration.
    const face=x-w/2
    b.box(face-.029,y+h/2,z,.05,h-.045,d-.09,0x788693)
    for(let k=.21;k<h;k+=.217)b.box(face-.069,y+k,z,.03,.024,d-.102,graphite,'plain')
    for(const k of [-1,0,1]){
      b.box(face-.094,y+1.841,z+1.33*k,.065,.502,1.123,shadow,'enamel')
      b.box(face-.134,y+1.843,z+1.33*k,.018,.372,.958,0x314955,'glazing')
    }
    b.box(face-.088,y+.127,z,.102,.221,d-.066,graphite)
    for(const j of [-1,1])b.box(face-.11,y+.784,z+j*.984,.066,.093,.424,zinc)
  }
  if(x===-28&&z===39){
    b.box(-24.25,12.61,29.363,5.926,2.402,.164,white)
    b.sign(31,-24.25,12.61,29.268,5.73,2.297)
    for(const level of [17.9,18.54])b.box(x,level,29.74,w,.065,.065,yellow)
    for(let i=0;i<=11;i++)b.box(x+w/2-i*2.59,17.96,29.74,.067,1.22,.067,yellow)
    b.box(-16.22,18.24,33,.117,3.6,.117,steel)
    b.box(-16.22,19.89,33,.41,.34,.43,white)
  }
}

export function roof(b:Batch,p:Part,close:boolean){
  const {x,y,z,w,h,d}=p,top=y+h
  for(let k=.51;k<w;k+=1.23)b.box(x-w/2+k,top+.024,z,.072,.056,d,zinc,'plain')
  for(const j of [-1,1]){
    b.box(x+j*w/2,y+.056,z,.157,.364,d+.1,graphite)
    b.box(x,y+.056,z+j*d/2,w,.364,.16,graphite)
    b.box(x+j*(w/2-.065),top+.05,z,.276,.116,d+.128,steel)
    b.box(x,top+.05,z+j*d/2,w,.116,.242,steel)
  }
  if(w<10)return
  const main=x===31&&z===21
  const run=main?x+w*.27:x-w*.345,len=main?5.74:w*.154
  for(let k=0;k<d-5;k+=6){
    const sz=z-d/2+k+3.27
    if(!main&&Math.abs(sz-(z+d*.17))<3.15)continue
    b.box(run,top+.057,sz,len+.273,.149,2.604,graphite)
    b.box(run,top+.14,sz,len,.061,2.41,0x58778b,'glazing')
    if(close){
      for(let j=-2;j<=2;j++)b.box(run+j*len/4,top+.186,sz,.054,.058,2.568,zinc)
      for(const j of [-1,0,1])b.box(run,top+.185,sz+j*1.22,len+.142,.039,.053,zinc)
    }
  }
  if(!main)return
  for(const [offset,r,c] of [[-5.21,.148,zinc],[-4.92,.108,oxide],[-4.68,.08,steel]]){
    b.box(x+offset,top+.124,z,r,d-2.251,r,c,'roller',Math.PI/2)
  }
  for(let s=.23;s<46;s+=3)b.box(x-4.966,top+.071,s,.962,.129,.109,graphite)
  for(let s=0;s<=42;s+=6){
    b.box(26.928,top+.188,s,.143,2.34,.143,zinc,'roller',0,0,Math.PI/2)
    b.box(28.033,top+.42,s,.167,.628,.167,zinc,'roller')
  }
}
export function condenser(b:Batch,p:Part,close:boolean){
  const {x,y,z,w,h,d}=p
  b.box(x,y+.065,z,w+.086,.143,d+.084,graphite)
  b.box(x,y+h-.037,z,w+.14,.08,d+.14,steel)
  for(const j of [-1,1]){
    b.box(x,y+h*.51,z+j*d*.5,w*.81,h*.683,.068,shadow)
    for(let k=0;k<8;k++)b.box(x,y+h*(.227+k*.082),z+j*(d*.5+.06),w*.808,.043,.075,zinc)
    b.box(x+j*w*.501,y+h*.46,z,.067,h*.728,d*.892,steel)
    b.box(x+j*w*.514,y+h*.46,z,.055,h*.675,d*.848,0xadb6b8)
    if(close)b.sign(34,x+j*(w*.514+.04),y+h*.639,z+.49,.178,.147,j<0?'west':'east')
    const cx=x+j*w*.237,level=y+h
    b.box(cx,level+.029,z,1.21,.081,1.21,shadow,'roller')
    b.box(cx,level+.083,z,1.212,.126,1.212,steel,'ring')
    if(close){
      for(let k=0;k<4;k++)b.box(cx,level+.086,z,1.047,.038,.128,metalBlade,'plain',.09,k*Math.PI/4)
      b.box(cx,level+.121,z,.246,.106,.246,zinc,'roller')
      for(let k=0;k<7;k++)b.box(cx,level+.152,z,1.112,.014,.014,graphite,'plain',0,k*Math.PI/7)
    }
  }
}
const metalBlade=0x67747c
