import type { ProgramInput, ProgramOutput } from './program.ts'
import { Rejection, type Diagnostic } from './diagnostic.ts'
import { prepareBatch, capture, type Trial, type BatchInput } from './preflight.ts'
import type { Flight } from './flight.ts'
import type { SceneContext } from './sceneContext.ts'

export type ProgramRunner=(input:ProgramInput)=>Promise<ProgramOutput>

function inWorker<T>(worker:Worker,input:unknown,ms:number,label:string):Promise<T>{
  return new Promise((resolve,reject)=>{
    function dispose(){clearTimeout(timer);worker.terminate()}
    function fail(issue:Diagnostic){dispose();reject(new Rejection(issue))}
    const timer=setTimeout(()=>fail({stage:'limit',message:label+'超时，请缩短程序或减少动作'}),ms)
    worker.onerror=()=>fail({stage:'environment',message:label+'环境初始化失败'})
    worker.onmessage=({data})=>{
      if(data.issue)fail(data.issue)
      else{dispose();resolve(data.result)}
    }
    try{worker.postMessage(input)}
    catch{fail({stage:'environment',message:'无法复制仿真场景'})}
  })
}

export const isolated:ProgramRunner=input=>inWorker(
  new Worker(new URL('./program.worker.ts',import.meta.url),{type:'module'}),input,4000,'程序运行')

type Requirements=Partial<Pick<BatchInput,'prior'|'goal'|'delivery'|'motion'|'more'>>
export async function preview(scene:SceneContext,flight:Flight,actions:BatchInput['actions'],requirements:Requirements={}):Promise<Trial>{
  const input={park:scene.park,pose:capture(flight),actions,prior:[],more:false,...requirements}
  // Command-line tests share the exact same preflight engine.
  if(typeof Worker==='undefined')return prepareBatch(input,scene)
  return inWorker(new Worker(new URL('./preflight.worker.ts',import.meta.url),{type:'module'}),input,20000,'仿真预演')
}
