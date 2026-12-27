import { Rejection, reject } from './diagnostic.ts'
import variant from '@jitl/quickjs-singlefile-mjs-release-sync'
import { newQuickJSWASMModuleFromVariant } from 'quickjs-emscripten-core'
import type { Entity, State, Action } from './sceneContext.ts'
import { START, LIMITS } from './world.ts'
import { emptyRig, type Rig, slots, parcels, dock } from './logistics.ts'

export type ProgramInput={code:string,objects:Entity[],state:State,rig?:Rig}
export type ProgramOutput={actions:Action[],tools:string[]}

// Compiled inside a fresh QuickJS guest. No JS callbacks or host object
// references enter the guest. Only JSON crosses the boundary.
const api=`
const actions=[],tools=[];
function add(action){
  if(actions.length>=128)throw Error("action limit");
  actions.push(action)
}
function find(kind="all",center=state.position,radius=1600){
  const d=o=>Math.hypot(...o.center.map((n,i)=>n-center[i]))
  return objects.filter(o=>(kind==="all"||o.kind===kind)&&d(o)<=radius).sort((a,b)=>d(a)-d(b))
}
function flyTo(point,seconds=.25,speed){add({op:"flyTo",point:[...point],seconds,speed})}
function flyPath(points,speed=6.8,seconds=.25){add({op:"flyPath",points:points.map(p=>[...p]),speed,seconds})}
function orbit(center,radius,clockwise=true,turns=1,speed=6.8,seconds=.25,target){add({op:"orbit",center:[...center],radius,clockwise,turns,speed,seconds,id:target?.id??target})}
function perimeter(center,width,depth,clockwise=true,speed=6.8,seconds=.25){add({op:"perimeter",center:[...center],width,depth,clockwise,speed,seconds})}
function survey(center,width,depth,spacing,speed=6.8,seconds=.25,axis="east-west"){add({op:"survey",center:[...center],width,depth,spacing,speed,seconds,axis})}
function offset(p,d){return [p[0]+d[0],p[1]+d[1],p[2]+d[2]]}
function distance(a,b){return Math.hypot(a[0]-b[0],a[1]-b[1],a[2]-b[2])}
function inspect(obj,seconds=2,side="auto"){add({op:"inspect",id:obj?.id??obj,seconds,side})}
function inspectNearest(kind,count,seconds=2,side="auto"){add({op:"inspectNearest",kind,count,seconds,side})}
function hover(seconds){add({op:"hover",seconds})}
function home(seconds=1,speed){add({op:"home",seconds,speed})}
function attachArm(){add({op:"attachArm"});rig.attached=true;rig.position=dock}
function detachArm(){add({op:"detachArm"});rig.attached=false;rig.position=dock}
function findCargo(){
  if(!rig.attached)throw Error("arm required")
  if(!tools.includes("findCargo"))tools.push("findCargo")
  return parcels.filter(o=>rig.places[o.id]).map(o=>{
    const pad=rig.places[o.id],{kind,position}=slots[pad]
    return {...o,pad,kind,position:[...position],distance_m:distance(position,rig.position)}
  }).sort((a,b)=>a.distance_m-b.distance_m)
}
function loadCargo(item){
  const id=item?.id??item
  add({op:"loadCargo",id})
  rig.position=slots[rig.places[id]]?.target??rig.position
  rig.carrying=id;delete rig.places[id]
}
function unloadCargo(destination){
  add({op:"unloadCargo",destination})
  if(rig.carrying)rig.places[rig.carrying]=destination
  rig.position=slots[destination]?.target??rig.position
  rig.carrying=null
}
function route(points,seconds=.25){for(const p of points)flyTo(p,seconds)}
function tool(name,fn){
  if(typeof fn!=="function"||typeof name!=="string"||name.length>48||tools.length>=32)throw Error("invalid tool")
  if(tools.includes(name))throw Error("duplicate tool")
  tools.push(name);return fn
}
`

export async function runProgram({code,objects,state,rig=emptyRig()}:ProgramInput):Promise<ProgramOutput>{
  // A single common formatting mistake can be corrected losslessly.
  code=code.trim().replace(/^\x60\x60\x60(?:javascript|js)?\s*\n([\s\S]*?)\n\x60\x60\x60$/i,'$1')
  if(!code.trim()||code.length>12000)reject('parameters','程序为空或超出长度限制')
  const module=await newQuickJSWASMModuleFromVariant(variant)
  const vm=module.newContext()
  try{
    vm.runtime.setMemoryLimit(32*1024*1024)
    vm.runtime.setMaxStackSize(384*1024)
    const deadline=performance.now()+900
    let ticks=0,interrupted=false
    vm.runtime.setInterruptHandler(()=>interrupted=++ticks>8000||performance.now()>deadline)
    const input=JSON.stringify({objects,state,limits:LIMITS,start:START,rig:{...rig,position:state.position},slots,parcels,dock})
    const prefix='"use strict";(()=>{const {objects,state,limits,start,rig,slots,parcels,dock}=JSON.parse('+JSON.stringify(input)+');'+api+
      '\nconst run=()=>{\n'
    const script=prefix+code+'\n};run();return JSON.stringify({actions,tools})})()'
    const result=vm.evalCode(script,'mission.js',{type:'global'})
    if(result.error){
      const failure=result.error
      // Only return an error category, optional identifier and source line.
      // Never copy an exception object, arbitrary message or guest stack into IPC.
      function property(key:string){
        if(vm.typeof(failure)!=='object')return ''
        const value=vm.getProp(failure,key)
        try{return vm.typeof(value)==='string'?vm.getString(value).slice(0,1500):''}
        finally{value.dispose()}
      }
      try{
        if(interrupted)reject('limit','程序超过计算预算，请检查循环和递归')
        const name=property('name'),message=property('message')
        const first=prefix.split('\n').length
        const source=Array.from(property('stack').matchAll(/mission\.js:(\d+)/g),m=>Number(m[1])-first+1)
        const line=source.find(n=>n>=1&&n<=code.split('\n').length)
        const identifier=message.match(/^'([a-zA-Z_$][\w$]{0,39})' is not defined/)?.[1]
        const syntax=name==='SyntaxError'
        const reason=syntax?'JavaScript 语法错误，请检查括号、引号和表达式':
          identifier?'未定义的名称 '+identifier+'，请使用已提供的程序接口或先定义函数':
          message==='action limit'?'动作数超过 128':
          message==='arm required'?'请先执行 attachArm() 安装机械臂，再调用 findCargo()':
          message==='duplicate tool'?'自定义工具重名，请只声明一次':
          message==='invalid tool'?'tool 需要有效名称和函数':
          name==='TypeError'?'参数类型不正确，检查坐标数组和物体编号':
          '程序运行失败，请检查内存、递归和函数参数'
        throw new Rejection({stage:syntax?'syntax':'runtime',message:reason,...(line?{line}:{})})
      }finally{failure.dispose()}
    }
    try{
      if(vm.typeof(result.value)!=='string')reject('runtime','程序输出无效')
      const raw=vm.getString(result.value)
      if(raw.length>48000)reject('limit','程序输出过大')
      const out=JSON.parse(raw)
      if(!Array.isArray(out?.actions)||out.actions.length>128||!Array.isArray(out.tools)||
        out.tools.length>32||out.tools.some((x:unknown)=>typeof x!=='string'||x.length>48))
        reject('runtime','无效的仿真程序输出')
      return out
    }finally{result.value.dispose()}
  }finally{vm.dispose()}
}
