export type Stage='syntax'|'runtime'|'parameters'|'route'|'simulation'|'goal'|'limit'|'environment'
export type Diagnostic={stage:Stage,message:string,action?:number,line?:number}
export class Rejection extends Error {
  readonly diagnostic:Diagnostic
  constructor(diagnostic:Diagnostic){
    super(diagnostic.message)
    this.diagnostic=diagnostic
  }
}
export function reject(stage:Stage,message:string,action?:number):never{
  throw new Rejection({stage,message,...(action?{action}:{})})
}
export function problem(error:unknown):Diagnostic{
  // The worker never forwards an arbitrary guest exception or source fragment.
  return error instanceof Rejection?error.diagnostic:{stage:'environment',message:'本地校验器运行失败'}
}
export function describe(d:Diagnostic){
  const names={syntax:'语法',runtime:'运行',parameters:'参数',route:'航线',simulation:'预演',goal:'任务核对',limit:'资源限制',environment:'本地环境'}
  return [names[d.stage],d.line?'第 '+d.line+' 行':'',d.action?'第 '+d.action+' 个动作':'',d.message].filter(Boolean).join(' · ')
}
