import { invoke } from '@tauri-apps/api/core'
import { AgentRun, continuing, planError, type Call, type Planner } from './agent.ts'
import { bindExamples } from './delivery.ts'
import { readDeliveryGoal, deliveryLabel } from './deliveryGoal.ts'
import { flightRequirements, motionLabel } from './motionGoal.ts'
import { rigLabel } from './logistics.ts'
import { vector, round } from './sceneContext.ts'
import type { SceneContext } from './sceneContext.ts'
import { goalLabel } from './inspectionGoal.ts'
import { isolated } from './runIsolated.ts'
import type { Experiment } from './experiment.ts'
import { callTrace } from './callTrace.ts'
import type { Capture } from './observation.ts'

export const plan:Planner=(instruction,scene,history,context)=>invoke<Call>('deepseek_next',{
  instruction,scene:{...scene,max_requests:context?.limit??4,images:context?.images??false,frame:context?.frame,
    first_view:context?.firstView&&{id:context.firstView.id,side:context.firstView.side,min_hold_s:context.firstView.seconds},
    count_flight:context?.countFlight
  },history:history.map(({call:{finding,...call},result})=>{
    const {detail,...feedback}=result
    return {call,finding,result:feedback}
  })
})

export function agentPanel(current:()=>Experiment,world:()=>SceneContext,launch:(run:AgentRun)=>void,capture?:Capture){
  const element=(id:string)=>document.getElementById(id)!
  const input=element('instruction') as HTMLTextAreaElement
  const check=element('check-agent') as HTMLButtonElement
  const start=element('start-agent') as HTMLButtonElement
  const message=element('agent-status')
  const repair=element('repair') as HTMLInputElement
  const image=element('send-camera') as HTMLInputElement
  const limit=element('request-limit') as HTMLSelectElement
  const delivery=element('delivery-example') as HTMLButtonElement
  const inbound=element('return-example') as HTMLButtonElement
  const flights=element('motion-example') as HTMLSelectElement
  bindExamples(input,flights,[delivery,inbound],()=>continuing(current(),world())?.rig,'instruction',error=>{
    status(error??'',!!error)
    showChecks()
  })
  image.disabled=!capture
  image.checked=false
  function cameraNote(){
    element('request-note').textContent='最多 '+limit.value+' 次'
    element('camera-note').textContent=!capture?'仅视野数据':
      image.checked?'每次观测附图':'不发送图片'
  }
  image.onchange=cameraNote
  limit.onchange=cameraNote
  cameraNote()
  function showChecks(){
    element('instruction-length').textContent=input.value.length+' / '+input.maxLength
    const pose=continuing(current(),world())
    const shipment=readDeliveryGoal(input.value,pose?.rig)
    const {goal,observation,motion}=shipment?{}:flightRequirements(input.value,world(),pose?.p)
    const branch=shipment?.checks.find(check=>check.slot)
    element('goal-check').toggleAttribute('data-error',!!motion?.issue||!!shipment?.issue)
    element('goal-check').textContent=!input.value.trim()?'输入任务或选择示例':motion?.issue?motion.issue:
      goal?'核对 '+goalLabel(goal)+(motion?' · '+motionLabel(motion):''):
      observation?'先观测 '+observation.label+'，再根据视野决策':motion?'核对 '+motionLabel(motion):
      shipment?.issue?shipment.issue:branch?(branch.after?'交付 '+branch.after+' 件后复查':'查询')+'货位 '+branch.slot+' · 再决定去向':
      shipment&&shipment.items.length>1?'核对 '+deliveryLabel(shipment):
      /机械臂|货物|卸货|装货/.test(input.value)?'货架 S1–S4 ↔ 车厢 A–D · 机械臂载荷上限 1 kg':'将预演实际动作，未提取完整任务条件'
  }
  input.oninput=()=>{status('');showChecks()}
  const status=(value:string,error=false)=>{
    const goal=element('goal-check')
    const duplicate=error&&goal.hasAttribute('data-error')&&value===goal.textContent
    message.textContent=duplicate?'':value
    message.toggleAttribute('data-error',error)
    if(duplicate)input.focus({preventScroll:true})
  }
  function describeScene(){
    showChecks()
    const scene=world()
    element('sites').textContent='园区 '+scene.park.seed+'　·　'+scene.objects.length.toLocaleString()+' 个物体　·　'+Object.keys(scene.counts).length+' 类'
    const resumed=continuing(current(),scene)
    if(resumed)element('sites').textContent+='　·　沿用现场 · '+rigLabel(resumed.rig)
  }
  const live=element('live-call')
  let displayed:Experiment|undefined,lastEvent=-1,lastCall=-1,lastPhase='',lastError=''
  function refresh(force=false){
    const run=current()
    if(force)describeScene()
    const {patrol}=run
    const remote=run instanceof AgentRun
    const failure=remote?run.error:''
    const callNumber=remote?run.records.length:0
    if(!force&&lastCall===callNumber&&displayed===run&&lastEvent===patrol.events.length&&lastPhase===patrol.phase&&lastError===failure)return
    lastCall=callNumber;displayed=run;lastEvent=patrol.events.length;lastPhase=patrol.phase;lastError=failure
    const entries=callTrace(run)
    const latest=entries.at(-1)
    const error=remote&&failure&&failure===run.records.at(-1)?.result?.detail&&latest?latest.result:failure
    live.hidden=!latest
    if(latest){
      element('call-source').textContent='工具调用 '+entries.length+(remote&&run.online?' / '+run.limit:' · 离线任务')
      const [name,...context]=latest.summary.split(' · ')
      element('call-name').textContent=name
      const info=element('call-info')
      info.hidden=!context.length
      info.textContent=context.map(part=>part.replaceAll(' ','\u00a0')).join(' · ')
      element('call-state').textContent=error?'执行中断 · 查看原因':remote&&run.repairing?'预演未通过 · 正在请求修正':
        latest.observation&&patrol.status==='waiting'?latest.observation.label+' · 等待决策':
        latest.finding&&patrol.active&&!run.flight.task.trace?'观测 · '+latest.finding:latest.result
      live.toggleAttribute('data-error',latest.failed||!!error)
    }
    const count=element('call-count')
    count.hidden=!entries.length
    count.textContent=String(entries.length)
    element('log-empty').hidden=!!entries.length
    element('log-title').textContent=remote?(run.online?'在线任务':'离线任务'):'等待任务'
    element('agent-count').textContent=entries.length?'已完成 '+patrol.visited.length+' / '+patrol.requested.length+' 个动作':''
    element('log-status').textContent=latest?.result===error?'':error
    const log=element('agent-log')
    log.replaceChildren()
    entries.forEach((entry,i)=>{
      const row=document.createElement('li')
      const name=document.createElement('b')
      name.textContent=String(i+1).padStart(2,'0')+'  '+entry.label
      const result=document.createElement('span')
      result.textContent=entry.result
      result.toggleAttribute('data-error',entry.failed)
      row.append(name,result)
      if(entry.finding){
        const finding=document.createElement('span')
        finding.className='observation'
        finding.textContent='观测结果 · '+entry.finding
        row.append(finding)
      }
      if(entry.observation){
        const {label,body,frame}=entry.observation
        const details=document.createElement('details'),summary=document.createElement('summary')
        details.className='observation'
        summary.textContent=label+(frame?' · 含画面':' · 视野数据')
        details.append(summary)
        if(frame){
          const photo=document.createElement('img')
          photo.alt='第 '+(i+1)+' 轮的机载观测'
          photo.src=frame
          details.append(photo)
        }
        const data=document.createElement('pre')
        data.textContent=body
        details.append(data)
        row.append(details)
      }
      const details=document.createElement('details'),summary=document.createElement('summary')
      const output=document.createElement('pre')
      summary.textContent='执行明细'
      output.textContent=[entry.name+'  '+entry.parameters,entry.diagnostic,entry.evidence,entry.details].filter(Boolean).join('\n\n')
      details.append(summary,output)
      if(entry.code){
        const program=document.createElement('details'),label=document.createElement('summary')
        const source=document.createElement('pre')
        label.textContent='查看程序'
        source.textContent=entry.code
        program.append(label,source)
        details.append(program)
      }
      row.append(details)
      log.append(row)
    })
    if(force&&error&&!element('agent').hidden)status(error,true)
  }
  let revision=0
  // Leaving the form cancels activation of an outstanding first call. The
  // request may already have been billed, so do not retry automatically.
  function leave(){
    revision++
    status('')
  }
  async function send(test:boolean){
    if(check.disabled)return
    const instruction=input.value.trim()
    if(!test&&!instruction){status('请填写任务指令',true);input.focus();return}
    const id=++revision
    const previous=current()
    const settings={limit:limit.value==='8'?8 as const:4 as const,capture:image.checked?capture:undefined,resume:continuing(previous,world())}
    start.disabled=flights.disabled=delivery.disabled=inbound.disabled=check.disabled=repair.disabled=limit.disabled=image.disabled=input.readOnly=true
    status(test?'正在检查连接…':'正在查看园区并规划任务…')
    try{
      if(test){
        await invoke<string>('deepseek_check')
        if(id===revision)status('连接正常')
      }else{
        const ctx=world()
        const pose=settings.resume
        const shipment=readDeliveryGoal(instruction,pose?.rig)
        if(shipment?.issue){status(shipment.issue,true);return}
        const {goal,observation:firstView,motion}=shipment?{}:flightRequirements(instruction,ctx,pose?.p)
        if(motion?.issue){status(motion.issue,true);return}
        const initial=pose?{...ctx.initial,position:vector(pose.p),yaw_rad:round(pose.yaw),margin_m:round(ctx.air.margin(pose.p))}:ctx.initial
        const first=await plan(instruction,ctx.snapshot(initial,pose?.rig),[],{limit:settings.limit,images:!!settings.capture,
          firstView,countFlight:goal?.traceCount?goal.kind:undefined})
        if(id!==revision||previous!==current())return
        status('正在本地预演并核对任务条件…')
        const run=await AgentRun.start(ctx,instruction,first,isolated,true,repair.checked,settings)
        if(id===revision&&previous===current())launch(run)
      }
    }catch(error){
      if(id===revision)status(planError(error),true)
    }finally{
      start.disabled=flights.disabled=delivery.disabled=inbound.disabled=check.disabled=repair.disabled=limit.disabled=input.readOnly=false
      image.disabled=!capture
    }
  }
  check.onclick=()=>void send(true)
  element('agent').onsubmit=e=>{e.preventDefault();void send(false)}
  return {refresh,leave}
}
