import {writeFileSync} from 'node:fs'
import {SceneContext} from '../src/sceneContext.ts'
import {readMotionGoal} from '../src/motionGoal.ts'
import {generate,random,START} from '../src/world.ts'
import {referenceCalls,replay} from './check-motion.mjs'

// Different seeds, metric dimensions, axes, speeds and turn counts. Leave
// the tool speed at its default so the instruction itself has to cap it.
function *variants(seed){
  const rand=random(seed)
  const int=(lo,hi)=>lo+Math.floor(rand()*(hi-lo+1))
  const home={home:true,point:START,hold:.1}
  for(let i=0;i<16;i++){
    const center=[int(-12,10),int(22,34),int(-5,25)]
    const clockwise=i%2===0
    const sign=clockwise?'顺时针':'逆时针'
    const speed=[.5,2.25,4,6.8,1.5,3.5,5.25,6][i%8]
    const title='以 ['+center.join(', ')+'] 为中心，'
    const end='，最后返航。全程限速 '+speed+' 米/秒。'
    const id=seed+'-'+i
    if(i<6){
      const radius=i===0?1:int(2,12)+.5,turns=i===0?1:1+i%4
      const instruction=title+'半径 '+radius+' 米，'+sign+'绕飞 '+turns+' 圈'+end
      yield {id,instruction,speed,steps:[{pattern:'orbit',center,radius,clockwise,turns},home]}
    }else if(i<12){
      const width=int(3,12)+.5,depth=int(4,14)+.5,spacing=int(2,5)+.25
      const ns=i%2===1,axis=ns?'north-south':'east-west'
      const rectangle=title+'东西宽 '+width+' 米，南北长 '+depth+' 米，'
      if(i===8||i===9){
        yield {id,instruction:rectangle+'沿矩形边界'+sign+'飞一圈'+end,speed,
          steps:[{pattern:'perimeter',center,width,depth,clockwise},home]}
      }else{
        yield {id,instruction:rectangle+'按'+(ns?'南北':'东西')+'向蛇形覆盖，行距不超过 '+spacing+' 米'+end,
          speed,steps:[{pattern:'survey',center,width,depth,spacing,axis},home]}
      }
    }else{
      const dx=int(3,12)+.5,dz=int(3,16)+.25,h=center[1],x=clockwise?dx:-dx
      const instruction='垂直升到 '+h+' 米，悬停 1 秒，向'+(clockwise?'东':'西')+'平移 '+dx+' 米停留 2 秒，向北飞 '+dz+' 米悬停 1.5 秒'+end
      yield {id,instruction,speed,steps:[{point:[0,h,0],hold:1},{point:[x,h,0],hold:2},{point:[x,h,dz],hold:1.5},home]}
    }
  }
}

export async function sweep(){
  const rows=[]
  for(const [seed,density] of [[17,0],[83,1],[144,2],[713,1],[3121,2]]){
    const scene=new SceneContext(generate(seed,density))
    for(const c of variants(seed)){
      const goal=readMotionGoal(c.instruction,scene)
      const calls=referenceCalls(scene,{...c,speed:undefined})
      const r=await replay(scene,c,calls)
      const missed=await replay(scene,c,[{name:'return_home',args:{more:false,hold_s:1}}])
      const ok=r.pass&&!missed.complete&&!missed.samples&&goal?.speed===c.speed
      rows.push({seed,density,id:c.id,instruction:c.instruction,ok,peak:r.maxSpeed,minClearance:r.minClearance,
        seconds:r.seconds,pattern:r.pattern,blockedShortcut:!missed.complete,
        ...(!ok?{issues:r.issues,error:r.error,goal}:{})})
    }
  }
  return rows
}

if(import.meta.main){
  const rows=await sweep(),failed=rows.filter(r=>!r.ok)
  console.log({cases:rows.length,passed:rows.length-failed.length,missedShortcuts:rows.filter(r=>!r.blockedShortcut).length})
  if(process.argv[2])writeFileSync(process.argv[2],JSON.stringify(rows,null,2)+'\n')
  if(failed.length){
    for(const r of failed)console.log(r.id,r.error,r.issues,r.pattern)
    process.exitCode=1
  }
}
