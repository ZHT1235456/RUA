import { isVan, van } from './logistics.ts'
import type { Batch } from './batch.ts'
import type { Part, V } from './world.ts'

const metal=0x647480,silver=0xc3cbd0,black=0x151b21,tyre=0x232528,white=0xeeeae0
const red=0xc22b1b,amber=0xf39821,glass=0x254053,trim=0x303941
type Material=Parameters<Batch['box']>[7]

// u is transverse, v is up and s points towards the cab. The same fittings
// must work on both traffic lanes and on a lorry backed into the loading hall.
function frame(b:Batch,a:Part,close=false){
  const sideways=a.id===2,sign=a.id===1?-1:1
  const at=(u:number,v:number,s:number):V=>[a.x+(sideways?s:u),a.y+v,a.z+(sideways?u:s*sign)]
  const panel=(u:number,v:number,s:number,w:number,h:number,d:number,c:number,m:Material='plain',lean=0)=>{
    const material=!close&&m==='enamel'?'plain':m
    b.box(...at(u,v,s),sideways?d:w,h,sideways?w:d,c,material,sideways?0:lean*sign,0,sideways?lean:0)
  }
  const line=(p:V,q:V,t:number,c:number)=>b.beam(at(...p),at(...q),t,c)
  const front=sideways?'east':sign===1?'rear':'front'
  const back=sideways?'west':sign===1?'front':'rear'
  const flank=(side:number)=>sideways?(side>0?'rear':'front'):(side>0?'east':'west')
  return {at,panel,line,sideways,front,back,flank} as const
}
function wheel(b:Batch,hub:V,across:boolean,side:number,diameter:number,width:number,close:boolean){
  const [x,y,z]=hub
  const disk=(radius:number,depth:number,offset:number,c:number,m:Material='roller',u=0,v=0)=>{
    b.box(x+(across?u:offset*side),y+v,z+(across?offset*side:u),radius,depth,radius,c,m,
      across?Math.PI/2:0,0,across?0:Math.PI/2)
  }
  disk(diameter,width,0,tyre,close?'rubber':'roller')
  disk(diameter*.59,width*.97,0,silver)
  disk(diameter*.43,.032,width*.49,metal)
  disk(diameter*.224,.062,width*.54,silver)
  if(!close)return
  disk(diameter*.593,.028,width*.502,0xe4e6e4,'ring')
  disk(diameter*.79,.014,width*.49,0x343638,'ring')
  for(let i=0;i<8;i++){
    const theta=i*Math.PI/4
    disk(diameter*.058,.02,width*.543,black,'roller',diameter*.17*Math.sin(theta),diameter*.17*Math.cos(theta))
  }
}
export function truck(b:Batch,a:Part,close:boolean){
  const {at,panel:f,line,front,back,flank,sideways}=frame(b,a,close)
  const open=isVan(a)
  const style=Math.abs(Math.floor(a.x*3+a.z*17))%4
  const cab=[0xedece5,0x285471,0xe9edea,0x934036][style]
  const stripe=[0x255067,0x215b70,0xa73e2d,0x404753][style]
  b.shade(a.x,a.z,a.w+1.8,a.d+2,a.y+.025)
  b.shade(a.x,a.z,a.w+.3,a.d+.8,a.y+.027)
  // Chassis, van body and upper fairing.
  f(0,.69,0,1.85,.35,8.17,black)
  f(0,.963,-1.01,2.48,.18,6.44,metal)
  if(open){
    // Roll-up rear door is open. The decking, rub rails and roof surround
    // a real cavity, shared with the collision model.
    f(0,van.deck-.026,-1.058,2.49,.052,6.32,metal)
    for(let k=-6;k<=6;k++)f(k*.183,van.deck-.008,-1.055,.18,.016,6.29,k%2?0x907152:0x997c60)
    f(0,2.441,2.038,2.56,2.77,.114,a.color)
    for(let k=-5;k<=5;k++)f(k*.217,2.433,1.975,.047,2.6,.022,silver)
    f(0,van.roof+.052,-1.055,2.58,.104,6.38,0xdce1e0)
    for(let i=0;i<10;i++)f(0,van.roof+.012,1.86-.64*i,2.4,.032,.079,silver)
    f(0,van.roof+.048,-4.2,2.607,.115,.126,metal)
    f(0,1.058,-4.211,2.482,.06,.065,silver)
    for(let k=-5;k<=5;k++)f(k*.208,3.86,-4.269,.182,.059,.007,k%2?red:white)
    for(const j of [-1,1]){
      f(j*1.255,2.46,-1.058,.072,2.801,6.32,a.color,'finish')
      for(let i=0;i<9;i++)f(j*1.211,2.42,1.785-.71*i,.018,2.663,.052,0xb0b8b9)
      for(const y of [1.27,1.77,2.62,3.68]){
        f(j*1.208,y,-1.07,.022,.081,6.158,metal)
        if(close)for(let i=0;i<27;i++)f(j*1.196,y,1.875-i*.226,.009,.037,.117,trim)
      }
      f(j*1.234,2.438,-4.225,.095,2.762,.097,trim)
      f(j*1.234,2.438,-4.278,.052,2.728,.018,red)
      for(const y of [1.384,1.93,2.47,3.01,3.55])f(j*1.234,y,-4.288,.052,.225,.021,white)
      f(j*1.136,3.81,-1.07,.115,.041,5.846,white)
      f(j*.971,van.deck+.003,-1.077,.069,.006,6.185,0xe8af3d)
    }
  }else{
    f(0,2.459,-1.058,2.55,2.806,6.32,a.color,'finish')
    f(0,3.876,-1.055,2.58,.078,6.38,0xdce1e0)
  }
  f(0,1.565,3.215,2.426,1.092,2.045,cab,'enamel')
  f(0,2.562,3.12,2.363,1.026,1.736,glass,'glazing')
  f(0,2.604,4.02,2.29,.986,.112,0x294459,'glazing',.192)
  f(0,3.119,3.063,2.431,.219,1.988,cab,'enamel')
  f(0,3.033,4.035,2.41,.086,.235,trim,'enamel')
  f(0,3.448,2.728,2.272,.62,1.278,cab,'enamel')
  f(0,3.457,3.38,2.264,.112,1.07,cab,'enamel',-.58)
  f(0,2.11,4.18,2.39,.115,.084,black)
  f(0,1.626,4.191,2.39,.76,.134,cab,'enamel')
  f(0,1.31,4.255,1.684,1.16,.093,black,'enamel')
  for(let j=0;j<7;j++)f(0,.91+j*.146,4.31,1.54,.048,.019,j>4?silver:metal)
  f(0,1.707,4.328,.36,.13,.026,silver,'enamel')
  f(0,.647,4.132,2.437,.32,.296,cab,'enamel')
  f(0,.515,4.163,2.43,.117,.196,trim)
  f(0,.67,4.29,1.476,.203,.045,black)
  f(0,.62,-4.203,2.46,.24,.12,trim)
  f(0,.385,-4.166,2.46,.12,.166,metal)
  b.sign(33,...at(0,.673,4.318),.48,.135,front)
  b.sign(33,...at(0,.612,-4.277),.45,.132,back)
  for(const j of [-1,1]){
    for(const s of [-3.27,-2.084,3.117]){
      const hub=at(j*1.067,.507,s)
      wheel(b,hub,sideways,j,1.014,.41,close)
      f(j*1.054,.62,s-.551,.427,.82,.066,trim)
      f(j*1.066,.99,s,.46,.114,1.109,trim,'enamel')
      if(close)b.shade(hub[0],hub[2],1.18,1.18,a.y+.033)
    }
    // Cab seams, side lights, tank, steps, door pulls and mirrors.
    f(j*1.167,2.59,3.994,.102,1.024,.17,cab,'enamel',.192)
    f(j*1.155,2.592,2.328,.121,.96,.244,cab)
    f(j*1.185,2.541,3.253,.039,.937,.054,black)
    f(j*1.191,2.088,3.192,.076,.088,1.662,trim)
    f(j*1.19,1.563,3.21,.08,.942,1.62,cab,'enamel')
    f(j*1.237,1.875,2.64,.03,.083,.293,black)
    f(j*1.238,1.429,3.14,.024,.086,1.87,stripe)
    f(j*1.192,.764,3.933,.123,.555,.496,trim)
    for(const y of [.58,.82])f(j*1.219,y,3.955,.15,.045,.414,silver)
    f(j*1.39,2.583,3.937,.145,.509,.24,trim,'enamel')
    f(j*1.39,2.586,3.801,.119,.412,.043,0x66869b,'glazing')
    for(const y of [2.408,2.86])line([j*1.15,y,3.734],[j*1.391,y,3.91],.038,black)
    f(j*.961,1.041,4.216,.478,.316,.118,trim,'enamel')
    f(j*.965,1.085,4.274,.398,.125,.046,0xe8f0f5,'enamel')
    f(j*1.087,.947,4.272,.146,.076,.052,amber)
    f(j*.985,.65,4.272,.267,.076,.042,white)
    f(j*.975,.674,.62,.548,.533,2.167,silver,'enamel')
    for(const s of [-.23,1.435])f(j*.977,.677,s,.572,.565,.104,trim)
    for(const y of [.47,.716])f(j*1.234,y,.248,.088,.11,3.133,metal)
    // Aluminium corner rails, reflective tape and the rear locking gear.
    for(const y of [1.091,3.818])f(j*1.285,y,-1.054,.072,.108,6.35,silver)
    for(const s of [-4.17,2.054])f(j*1.277,2.433,s,.086,2.82,.1,silver)
    f(j*1.283,1.41,-1.05,.035,.273,6.11,stripe)
    f(j*1.287,1.629,-1.05,.041,.05,6.11,style%2?amber:white)
    for(let k=0;k<8;k++)f(j*1.32,1.09,-3.91+k*.78,.016,.061,.356,red)
    b.sign(40+style,...at(j*1.29,2.641,-1.12),4.67,.966,flank(j))
    if(!open)f(j*.631,2.461,-4.211,1.224,2.643,.074,0xc2ccce)
    f(j*.891,.646,-4.286,.54,.163,.068,red)
    f(j*1.052,.645,-4.325,.092,.113,.031,amber)
    f(j*.753,.645,-4.325,.104,.109,.031,white)
    if(!open){
      for(const offset of [.41,1.003]){
        f(j*offset,2.462,-4.278,.042,2.525,.043,silver)
        f(j*(offset-.08),1.809,-4.303,.24,.049,.056,trim)
        if(close)for(const v of [1.34,2.07,2.92,3.631])f(j*offset,v,-4.296,.084,.064,.042,metal)
      }
      for(const v of [1.46,2.06,2.89,3.5])f(j*1.18,v,-4.268,.25,.083,.067,metal)
      f(j*1.186,2.44,-4.306,.046,2.615,.026,red)
      f(j*.604,3.72,-4.269,1.155,.056,.047,red)
    }
    b.sign(9,...at(j*.79,.392,-4.259),.73,.084,back)
    if(close){
      line([j*.37,2.162,4.152],[j*.73,2.336,4.133],.026,black)
      line([j*.17,2.316,4.146],[j*1.019,2.349,4.134],.035,black)
      for(const s of [2.46,3.813])f(j*1.224,1.544,s,.019,1.055,.021,trim)
      for(let k=0;k<11;k++){
        f(j*1.297,3.809,-3.885+k*.57,.048,.058,.059,metal)
        f(j*1.306,1.248,-3.921+k*.57,.031,.139,.055,silver)
      }
      f(j*1.057,3.214,3.722,.167,.075,.142,amber,'enamel')
    }
  }
  if(open)return
  b.sign(32,...at(.632,3.19,-4.264),.692,.206,back)
  b.sign(35,...at(-.658,2.83,-4.264),.31,.148,back)
  if(close)for(let i=0;i<11;i++)f(0,3.921,-3.92+i*.566,2.52,.027,.035,silver)
}

export function distantTruck(b:Batch,a:Part){
  const {panel:f}=frame(b,a)
  if(isVan(a)){
    f(0,1,-1.05,2.55,.18,6.34,metal)
    for(const s of [-1,1])f(s*1.255,2.46,-1.058,.072,2.801,6.32,a.color)
    f(0,3.86,-1.055,2.58,.1,6.38,white)
  }else f(0,2.398,-1.03,2.57,2.906,6.318,a.color)
  f(0,1.56,3.188,2.42,1.689,2.094,white)
  f(0,2.655,3.115,2.368,.91,1.91,glass)
  f(0,3.221,3.039,2.424,.306,2.037,white)
  f(0,.615,-.08,2.11,.648,7.68,trim)
  for(const s of [-2.88,3.12])f(0,.482,s,2.46,.964,1.079,tyre)
}

export function forklift(b:Batch,a:Part,close:boolean){
  const {x,z,color:c}=a
  const f=(u:number,v:number,s:number,w:number,h:number,d:number,col:number,m:Material='plain',rx=0,rz=0)=>
    b.box(x+u,v,z+s,w,h,d,col,m,rx,0,rz)
  const bar=(u:number,v:number,s:number,du:number,dv:number,ds:number,t:number,color:number,round=false)=>
    b.beam([x+u,v,z+s],[x+u+du,v+dv,z+s+ds],t,color,round)
  b.shade(x,z,2.78,4.5)
  b.shade(x,z+.4,1.9,2.94)
  f(0,.407,.4,1.203,.396,2.084,black,'enamel')
  f(0,.777,.434,1.31,.549,1.983,c,'enamel')
  f(0,.85,1.156,1.305,.884,.811,c,'enamel')
  f(0,1.245,1.084,1.221,.146,.719,trim,'enamel')
  f(0,.936,1.558,.849,.201,.056,trim,'enamel')
  f(0,.524,1.534,.919,.117,.087,black,'enamel')
  b.sign(9,x,.521,z+1.58,.782,.096,'rear')
  // Rubber seat, adjustable armrests, console and the tilted steering column.
  f(0,1.049,.15,1.02,.04,1.148,trim)
  f(0,1.145,.399,.605,.151,.521,tyre,'enamel')
  f(0,1.408,.675,.604,.59,.144,tyre,'enamel',-.136)
  f(0,1.733,.723,.388,.167,.13,black,'enamel')
  f(0,1.248,-.372,.455,.272,.232,trim,'enamel',.15)
  bar(0,1.32,-.391,0,.235,.121,.054,black,true)
  f(0,1.562,-.263,.315,.212,.315,black,'ring',-.54)
  bar(-.14,1.56,-.26,.28,0,0,.024,trim)
  for(let i=0;i<3;i++){
    bar(.301+i*.08,1.116,.218,0,.245,-.081,.023,metal,true)
    f(.301+i*.08,1.371,.137,.046,.082,.046,i===0?amber:trim,'enamel')
  }
  // Slatted overhead guard, work lights and amber beacon.
  for(const j of [-1,1]){
    f(j*.584,2.317,.178,.092,.123,1.506,trim,'enamel')
    f(0,2.305,.17+j*.697,1.228,.155,.086,trim)
    bar(j*.557,1.003,-.465,0,1.301,.087,.078,trim)
    bar(j*.557,1.202,.918,0,1.11,-.183,.095,trim)
    bar(j*.558,1.82,.175,0,.432,.469,.043,trim)
    f(j*.441,2.266,-.58,.205,.148,.124,black,'enamel')
    f(j*.441,2.266,-.646,.166,.109,.026,white,'enamel')
    f(j*.369,1.275,.433,.085,.086,.451,black,'enamel')
    f(j*.436,1.148,1.548,.228,.108,.046,red,'enamel')
    f(j*.534,1.148,1.55,.069,.11,.047,amber)
    f(j*.655,.541,.396,.092,.098,.462,metal)
    f(j*.658,.841,1.159,.021,.297,.542,trim)
    for(let i=0;i<5;i++)f(j*.677,.731+i*.055,1.159,.034,.018,.51,c)
    b.sign(a.id===1?26:38,x+j*.662,.852,z+.396,.566,.167,j===1?'east':'west')
    for(const s of [-.274,1.073]){
      const diameter=s<0?.704:.603
      wheel(b,[x+j*.608,diameter/2,z+s],false,j,diameter,.253,close)
      f(j*.62,diameter+.04,s,.252,.083,diameter+.061,trim,'enamel')
    }
    // Telescopic mast, lift ram, paired chains and tapering steel forks.
    f(j*.471,1.21,-.668,.099,2.339,.133,trim)
    f(j*.438,1.273,-.738,.071,2.18,.062,metal)
    f(j*.39,1.239,-.774,.043,2.107,.036,silver)
    f(j*.308,.658,-.663,.107,.983,.107,black,'roller')
    f(j*.308,1.612,-.663,.052,1.076,.052,silver,'roller')
    f(j*.205,1.263,-.735,.028,1.836,.025,black)
    f(j*.205,2.096,-.663,.162,.067,.162,metal,'roller',0,Math.PI/2)
    if(close)for(let k=0;k<25;k++)f(j*.205,.395+k*.066,-.743,.038,.027,.027,metal)
    f(j*.356,.473,-.878,.12,.729,.067,trim)
    f(j*.356,.113,-1.201,.138,.07,.707,trim)
    f(j*.356,.101,-1.643,.128,.036,.194,metal,'plain',-.096)
  }
  for(let k=-3;k<=3;k++){
    f(k*.153,2.355,.155,.045,.054,1.343,metal)
    f(k*.155,.665,-.823,.033,.749,.054,trim)
  }
  for(const y of [.224,.593,1.026])f(0,y,-.823,1.183,.078,.069,trim)
  f(0,2.338,-.681,1.039,.111,.138,trim)
  f(0,2.257,-.668,.757,.046,.036,silver)
  f(.383,2.357,.776,.161,.051,.161,black,'roller')
  f(.383,2.417,.776,.121,.09,.121,amber,'roller')
}
