import { AgentRun, type Call } from './agent.ts'
import type { Experiment } from './experiment.ts'
import type { Routing } from './preflight.ts'
import { nouns } from './sceneContext.ts'
import type { CameraView } from './observation.ts'
import { rigLabel, placeLabel } from './logistics.ts'
import type { Mission } from './world.ts'
import type { Diagnostic } from './diagnostic.ts'

// Preserve the exact call and arguments in the trace, with a separate label for the flight display.
const toolLabels:Record<Call['name'],string>={
  attach_arm:'安装机械臂',detach_arm:'卸下机械臂',find_cargo:'寻找货物',
  load_cargo:'装载货物',unload_cargo:'卸下货物',fly_count:'飞写数量',
  observe:'观察周围',finish_observation:'提交观测结果',search_objects:'寻找目标',
  check_segment:'检查直线路径',check_route:'检查航线',fly_path:'沿航线飞行',
  inspect_object:'检查目标',fly_to:'飞往指定位置',return_home:'返回起点',
  run_plan:'执行计划',run_program:'执行任务',stop_task:'停止任务'
}

function flightLabel(tasks:Mission[]){
  const [first]=tasks
  const title=first.operation==='inspect'?'检查'+first.title:first.title
  return tasks.length===1?title:title.split(' · ')[0]+' 等 '+tasks.length+' 个动作'
}

// Repair instructions are addressed to the planner. Keep them intact in the
// expandable trace while surfacing the reason for the stop in the main view.
export function issueLabel(issue:Diagnostic,source:'history'|'offline'='history'){
  const {stage,message,action}=issue
  const where=action?'第 '+action+' 个动作 · ':''
  if(message.includes('attach_arm')||message.includes('attachArm()'))return '请先安装机械臂，再寻找货物'
  if(stage==='syntax'||stage==='runtime')return source==='offline'?
    '预演未通过，请在「自定义」中检查任务':'任务未能执行，可在执行明细中查看原因'
  if(stage==='environment')return '本地预演暂时不可用'
  if(message.includes('find_cargo'))return where+(message.includes('安装机械臂')?'请先安装机械臂，再查看库存':'请重新确认可用货物')
  if(message.includes('fly_count'))return where+'需要先检查全部目标，再按数量飞写数字'
  if(message.includes('finish_observation'))return where+'请在原地报告观测结果'
  if(message.includes('inspect_object'))return where+'需要先到指定位置观察目标'
  if(message.includes('run_plan')&&message.includes('参数'))return where+'飞行轨迹不符合指定形状'
  const reason=message.split(/。分批执行|。请将 run_plan|[， ](?:并)?设置 more|，more=true|，请添加 hover/)[0]
  if(reason.includes('flyPath'))return where+'请检查连续航线的航点和顺序'
  if(reason.includes('inspectNearest')||reason.includes('counts'))return where+'请检查目标类别和数量'
  return where+reason.replace('必须使用 inspect 对准','镜头必须对准').replace('请用 find 获取','请重新查询').replace('使用 auto','自动选择方向')
}

function observationText(c:CameraView,frame?:string,next?:string){
  const label='观测到 '+c.visible.length+(c.truncated?'+':'')+' 个物体'
  const aim=c.aim_id===undefined?'':' · 对准 #'+c.aim_id+(c.visible.some(o=>o.id===c.aim_id)?'':'（未检出）')
  const lines=[
    c.elapsed_s+' 秒　['+c.position.join(', ')+'] m',
    '方位 '+c.yaw_deg.toFixed(1)+'° · 仰角 '+c.pitch_deg.toFixed(1)+'°'+aim,
    '视野按包围盒估算 · 最远 '+c.range_m+' m',
    ...c.visible.map(o=>'#'+o.id+' '+nouns[o.kind]+'　'+o.distance_m.toFixed(1)+' m　画面占比 '+o.coverage_pct.toFixed(1)+'%')
  ]
  if(!c.visible.length)lines.push('当前视野未检出可识别物体')
  if(c.truncated)lines.push('仅列出前 16 个物体')
  if(next)lines.push('下一步 → '+next)
  return {label,body:lines.join('\n'),frame}
}

function routingText(r:Routing){
  const search=r.searches?'RRT* · '+r.nodes+' 个节点 · '+r.rewires+' 次重连':'直连'
  return r.pieces?search+' · '+r.pieces+' 段五次多项式 · '+r.length_m.toFixed(2)+' m':'原地停留'
}

export type CallLine={
  name:string,label:string,parameters:string,summary:string,result:string,failed:boolean,code?:string,details?:string,evidence?:string
  observation?:ReturnType<typeof observationText>
  finding?:string,diagnostic?:string
}

export function callTrace(run:Experiment):CallLine[]{
  if(!(run instanceof AgentRun))return []
  const {flight,patrol}=run
  const visited=patrol.events.filter(e=>e.action==='visit')
  return run.records.map(({call,tasks,result,tools,start,preview,frame},i)=>{
    const next=run.records[i+1]?.call.name
    const observation=result?.camera?observationText(result.camera,frame,next&&toolLabels[next]):undefined
    const code=call.name==='run_program'?call.args.code:undefined
    const count=tasks.length
    const completed=Math.max(0,Math.min(patrol.visited.length-start,count))
    const failed=result?.status==='rejected'||result?.status==='stopped'||(!result&&['unsafe','blocked'].includes(patrol.status))
    const title=tasks[completed]?.title??tasks.at(-1)?.title
    const active=tasks[completed]
    const batch=call.name==='run_program'||call.name==='run_plan'
    const label=batch&&count?flightLabel(tasks):toolLabels[call.name]
    const summary=active&&!failed&&batch?
      active.operation==='inspect'?'检查目标':active.title:toolLabels[call.name]
    const action=flight.phase==='Stay'?(flight.gimbal.locked?'镜头已对准':'正在停留'):'飞行中'
    let feedback=failed?'执行中止':(title&&title!==summary?title+' · ':'')+action
    if(result?.issue)feedback=issueLabel(result.issue)
    else if(call.name==='finish_observation'&&result?.status==='completed')feedback=call.args.summary
    else if(call.name==='stop_task')feedback=call.args.reason||'任务已停止'
    else if(result?.detail)feedback=result.detail
    else if(call.name==='observe'&&observation)feedback=observation.label+' · 原地取景'
    else if(result?.cargo)feedback=(count?'卸货后已复查库存 · ':'找到 ')+result.cargo.length+' 件可用货物'
    else if(result?.objects)feedback='找到 '+result.objects.length+' 个物体'
    else if(call.name==='check_segment')feedback=(result?.reachable?'直线畅通':'直线受阻')+' · '+result?.length_m+' m'
    else if(result?.reachable!==undefined)feedback=result.reachable?'可达 · '+result.length_m+' m':'未找到可用航线'
    else if(result?.status==='completed')feedback=call.name==='fly_count'?'已飞写数字 '+tasks.at(-1)?.trace?.value+' · 轨迹核对通过':
      (result.inspected_ids?'镜头已对准 '+result.inspected_ids.length+' 个目标':'完成 '+result.visited+' 个动作')+' · 已停留 '+result.held_s+' 秒 · 安全检查通过'
    const evidence=preview?'预演通过 · '+preview.duration_s.toFixed(2)+' 秒 · 最小净空 '+preview.min_margin_m.toFixed(2)+' m'+
      (preview.goal?' · 已核对'+preview.goal:' · 已核对动作执行')+'\n'+routingText(preview.routing)+
      '\n最高速度 '+preview.peak_mps+' m/s · 最高离地 '+preview.peak_height_m+' m':
      result?.routing?routingText(result.routing)+' · 飞行 '+result.routing.flight_s.toFixed(2)+' 秒':undefined
    const parameters=code?(tools.length?'自定义工具  '+tools.join('、')+'  ·  ':'')+'已规划 '+count+' 个动作':
      JSON.stringify(call.args)
    const stock=result?.cargo?.map(o=>o.id+' '+o.name+' · '+o.mass_kg+' kg · '+placeLabel(o.pad)+' · '+o.distance_m.toFixed(1)+' m').join('\n')
    const details=tasks.length?tasks.map((task,i)=>{
      const event=visited[start+i]
      const motion=patrol.motions[start+i]
      const path=motion?.pieces.length?'\n   '+(motion.stats.searches?'RRT*':'直连')+' · 五次多项式 × '+motion.pieces.length+
        ' · 限速 '+motion.speed+' m/s · '+motion.length.toFixed(2)+' m':''
      const measured=event?'\n   实测 ['+event.position.map(v=>v.toFixed(2)).join(', ')+'] · 停留 '+event.held+' s':''
      return (event?'✓ ':'  ')+task.name+' '+task.operation+' · '+task.title+'  ['+
        task.target.join(', ')+']  '+task.hold+' s'+path+measured+
        (event?.sight?'\n   镜头已对准 #'+event.sight.id+' · 方位 '+event.sight.yaw_deg.toFixed(1)+'° · 仰角 '+event.sight.pitch_deg.toFixed(1)+'°':'')+
        (event?.rig?'\n   '+rigLabel(event.rig):'')
    }).join('\n')+(stock?'\n✓ find_cargo · 卸货后复查库存\n'+stock:''):stock
      ??result?.objects?.map(o=>'#'+o.id+' '+o.label+' ['+o.center.join(', ')+']').join('\n')
    return {name:call.name,label,summary,parameters,result:feedback,failed,code,details,evidence,observation,
      diagnostic:result?.issue?result.detail:undefined,finding:call.finding}
  })
}
