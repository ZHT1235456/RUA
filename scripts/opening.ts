// The opening is a deterministic replay of local tool calls. Nothing in this
// file runs on application launch, makes network decisions or moves live stock.
import * as T from 'three/webgpu'
import { AgentRun, type Call } from '../src/agent.ts'
import { isolated } from '../src/runIsolated.ts'
import { View } from '../src/view.ts'
import { generate, type V } from '../src/world.ts'
import { surfaceLibrary } from '../src/materials.ts'
import { SceneContext } from '../src/sceneContext.ts'
import { slots, freeSlots, van } from '../src/logistics.ts'

const {width,times}=import.meta.env.SHOTS as {width:number,times:number[]}
const height=width*9/16
const canvas=document.createElement('canvas')
canvas.width=width;canvas.height=height
const c=canvas.getContext('2d',{alpha:false})!
c.scale(width/1920,width/1920)
const wordmark=new Image()
wordmark.src='/rua-wordmark.svg'
const ease=(t:number,start:number,end:number)=>T.MathUtils.smootherstep(t,start,end)
const mix=T.MathUtils.lerp
const point=([x,y,n]:V)=>new T.Vector3(x,y,-n)
const camera=new T.PerspectiveCamera(42,16/9,.035,1700)

function shot(eye:V,aim:V,fov:number,bias=.177){
  camera.position.copy(point(eye))
  camera.fov=fov
  camera.lookAt(point(aim))
  camera.setViewOffset(width,height,-bias*width,0,width,height)
  camera.updateProjectionMatrix()
  camera.updateMatrixWorld()
}

function line(x:number,y:number,x2:number,y2:number,stroke:string,w=2){
  c.strokeStyle=stroke;c.lineWidth=w;c.beginPath()
  c.moveTo(x,y);c.lineTo(x2,y2);c.stroke()
}
function text(value:string,x:number,y:number,size:number,weight=500,alpha=1,mono=false){
  c.fillStyle='rgba(255,255,255,'+alpha+')'
  c.font=weight+' '+size+'px '+(mono?'Consolas':'"Microsoft YaHei UI",sans-serif')
  c.fillText(value,x,y)
}
function locate(position:V,caption:string,t:number,delivered=false){
  const p=point(position).project(camera)
  const x=960*(1+p.x),y=540*(1-p.y)
  c.save()
  c.globalAlpha=delivered?ease(t,5.3,5.62):ease(t,.24,.53)*(1-ease(t,1.24,1.41))
  c.translate(x,y)
  const r=delivered?202-8*ease(t,5.38,5.83):156-38*ease(t,.21,.71)+64*ease(t,.71,1.42)
  c.shadowColor='#000b';c.shadowBlur=6
  for(const a of [-1,1])for(const b of [-1,1]){
    line(a*r,b*r,a*(r-24),b*r,'white',3)
    line(a*r,b*r,a*r,b*(r-24),'white',3)
  }
  c.globalAlpha*=ease(t,.5,.77)
  const side=delivered?-1:1
  line(side*r,0,side*(r+59),-59,'#fffd')
  line(side*(r+59),-59,side*(r+94),-59,'#fffd')
  const left=delivered?-r-302:r+94
  c.fillStyle='#0c1014dd';c.fillRect(left,-87,208,56)
  text(caption,left+(delivered?41:16),-49,28,600,1,true)
  c.restore()
}
const traceTop=362
function weighing(t:number,items:{id:string,mass_kg:number}[]){
  c.save()
  c.translate(191,traceTop+140-36*ease(t,1.18,1.54))
  for(const [i,item] of items.entries()){
    const progress=ease(t,.14+.05*i,.57+.05*i)
    c.globalAlpha=progress*(1-ease(t,1.14,1.51))*(i===0?1:.5)
    text(item.id,0,0,27,600,1,true)
    line(87,-9,323,-9,'#ffffff40',7)
    line(87,-9,87+236*progress*item.mass_kg,-9,'#fff',7)
    text(item.mass_kg.toFixed(2)+' kg',362,0,27,500,1,true)
    c.translate(0,60)
  }
  c.restore()
}
function overlay(t:number,box:string,mass:number,from:string,dest:string,complete:boolean){
  // One task and its tool trace. Updates follow the controller events.
  const shade=c.createLinearGradient(0,0,1410,0)
  shade.addColorStop(0,'#080c11fb');shade.addColorStop(.28,'#080d13ef')
  shade.addColorStop(.51,'#080e15bc');shade.addColorStop(.77,'#09101828');shade.addColorStop(1,'#09101800')
  c.fillStyle=shade;c.fillRect(0,0,1920,1080)
  const edge=c.createLinearGradient(0,0,0,1080)
  edge.addColorStop(0,'#05080a66');edge.addColorStop(.32,'#05080a00')
  edge.addColorStop(.65,'#05080a00');edge.addColorStop(1,'#05080a82')
  c.fillStyle=edge;c.fillRect(0,0,1920,1080)
  c.save()
  c.translate(124-24*(1-ease(t,0,.48)),0)
  c.drawImage(wordmark,0,124,144,33.45)
  line(174,124,174,158,'#ffffff64')
  text('ROBOT USE AGENT',202,152,26,500,.88,true)
  const steps=[
    ['寻找货物','货架 '+from+'   /   '+box+'   /   '+mass.toFixed(2)+' kg',.15,.66],
    ['抓取 '+box,'已稳固夹持',1.36,2.66],
    ['交付至车厢 '+dest,'已放入车厢，交付完成',3.04,5.14],
  ] as const
  for(const [i,[name,result,start,done]] of steps.entries()){
    const y=traceTop+153*i
    const visible=ease(t,start,start+.24)
    const ok=(i<2||complete)?ease(t,done,done+.15):0
    c.save()
    c.globalAlpha=visible
    c.translate(0,y+(1-visible)*18)
    if(i>0)line(18,-123,18,-30,'#ffffff58',1.8)
    c.beginPath();c.arc(18,0,17,0,Math.PI*2)
    c.strokeStyle='white';c.lineWidth=2;c.stroke()
    if(ok){
      c.fillStyle='white';c.fill()
      line(9,0,16,7,'#10161b',3)
      line(15,7,28,-7,'#10161b',3)
    }else{
      c.beginPath();c.arc(18,0,5+1.7*Math.sin(t*12),0,Math.PI*2)
      c.fillStyle='white';c.fill()
    }
    text(name,67,11,36,600,ok&&i<2 ? .78 : 1)
    text(ok?result:['正在比较重量','机械臂抓取中','正在运送 '+box][i],67,61,26,500,ok&&i===2?1:.74)
    c.restore()
  }
  c.restore()
  c.globalAlpha=1-ease(t,-.08,.32)
  c.fillStyle='#06080b';c.fillRect(0,0,1920,1080)
  c.globalAlpha=1
}

export async function render(){
  const renderer=new T.WebGPURenderer({antialias:true,powerPreference:'high-performance'})
  const [lib]=await Promise.all([surfaceLibrary(),renderer.init(),wordmark.decode()])
  const world=generate(2018),scene=new SceneContext(world)
  const view=new View(renderer,world,lib)
  view.guidance=false
  renderer.setPixelRatio(1);renderer.setSize(width,height,false)
  const run=await AgentRun.start(scene,'从货架取最重的货物，送入车厢',
    {name:'attach_arm',args:{more:true}},isolated,true,false)
  const f=run.flight
  async function next(call:Call){
    if(!run.needsDecision)throw Error(run.error||'Missing decision boundary')
    await run.requestNext(async()=>call)
    run.step()
    if(run.error)throw Error(run.error)
  }
  function advance(time:number){
    while(run.running&&f.time+1/240<time)run.step()
    if(run.error)throw Error(run.error)
  }
  advance(90)
  await next({name:'find_cargo',args:{}})
  const items=run.feedback().at(-1)?.result.cargo?.filter(o=>o.kind==='shelf').sort((a,b)=>b.mass_kg-a.mass_kg)??[]
  const item=items[0]
  const dest=freeSlots(f.rig).find(key=>slots[key].kind==='truck')
  if(!item||!dest)throw Error('Cannot fulfil shipment')
  const [sx,sy,sz]=item.position
  await next({name:'load_cargo',args:{id:item.id,more:true}})
  const pickEnd=f.time+run.records.at(-1)!.preview!.duration_s-1/120
  const frames:string[]=[]
  let droppedAt=0,prior=0
  for(const t of times){
    if(t<2.68){
      if(t<1.36){
        advance(pickEnd-5.08+t*.48)
        shot([sx+1.68-.82*t,sy+.86,sz+3.35-1.31*t],[sx,sy+.14,sz],35)
      }else{
        const a=(t-1.36)/1.32
        advance(pickEnd-3.15*(1-a))
        shot([sx+.48+a*.76,sy+.88+a*.13,sz+1.32+a*1.19],[sx,sy+.36+a*.38,sz],42)
      }
    }else{
      if(!droppedAt){
        advance(90)
        await next({name:'unload_cargo',args:{destination:dest,more:false}})
        droppedAt=f.time+run.records.at(-1)!.preview!.duration_s-1/120
      }
      if(t<3.54){
        const a=(t-2.68)/.86
        advance(pickEnd+mix(3.65,6.99,a))
        const [x,y,z]=f.p
        shot([x-2.13,y-.22,z-1.47],[x,y-.22,z],39,.155)
      }else if(t<4.37){
        const a=(t-3.54)/.83
        advance(droppedAt-6.4+3.12*a)
        shot([van.x-3.6+2.34*a,3.76-a*.57,9.35-a*1.4],[van.x,2.23,3.68],44,.19-.023*a)
      }else{
        const a=ease(t,4.37,5.73)
        advance(droppedAt-3.1+3.13*Math.min(1,(t-4.37)/.77))
        shot([van.x+.74-.37*a,1.96-.21*a,5.89-1.21*a],[van.x,1.83-.59*a,3],42-a*10)
      }
    }
    view.render(f,t-prior,camera);prior=t
    c.drawImage(renderer.domElement,0,0,1920,1080)
    if(t<1.36)locate(item.position,item.id+'  '+item.mass_kg.toFixed(2)+' kg',t)
    const complete=run.patrol.complete&&f.rig.places[item.id]===dest&&!f.rig.carrying
    overlay(t,item.id,item.mass_kg,item.pad,dest,complete)
    if(t<1.52)weighing(t,items)
    if(complete)locate(slots[dest].position,dest+'  /  '+item.id,t,true)
    frames.push(canvas.toDataURL('image/jpeg',.946).split(',')[1])
  }
  if(!run.patrol.complete||!run.patrol.safe||f.rig.places[item.id]!==dest)throw Error('Unverified handoff')
  return {frames,backend:view.backend}
}

