import { WebGPURenderer } from 'three/webgpu'
import { invoke, isTauri } from '@tauri-apps/api/core'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { generate } from './world.ts'
import { DT, magnitude, clamp } from './flight.ts'
import { surfaceLibrary } from './materials'
import { View, CAMERAS } from './view'
import { Experiment } from './experiment.ts'
import { AgentRun, continuing } from './agent.ts'
import { agentPanel, plan } from './agentPanel.ts'
import { issueLabel } from './callTrace.ts'
import { drawRouteMap } from './routeMap.ts'
import { visibleMarker } from './hudMarker.ts'
import { SceneContext } from './sceneContext.ts'
import { isolated } from './runIsolated.ts'
import { bindExamples } from './delivery.ts'
import { rigLabel, placeLabel } from './logistics.ts'
import { beginOpening } from './opening.ts'

const $=<E extends HTMLElement=HTMLElement>(id:string)=>document.getElementById(id) as E
const text=(id:string,t:string)=>{if($(id).textContent!==t)$(id).textContent=t}
const desktop=isTauri()
const opening=beginOpening()
const canvas=$<HTMLCanvasElement>('viewport'),menu=$<HTMLDialogElement>('menu')
const seed=$<HTMLInputElement>('seed'),density=$<HTMLSelectElement>('density')
const quality=$<HTMLSelectElement>('quality'),full=$<HTMLInputElement>('fullscreen')
let probe=false,warning=0
function toast(message:string){
  clearTimeout(warning);text('toast',message);$('toast').hidden=false
  warning=window.setTimeout(()=>$('toast').hidden=true,2300)
}
async function syncFullscreen(){
  full.checked=desktop?await getCurrentWindow().isFullscreen():!!document.fullscreenElement
}
async function fullscreen(){
  $('display-error').hidden=true
  try{
    if(desktop){
      const w=getCurrentWindow()
      await w.setFullscreen(!await w.isFullscreen())
    }else if(document.fullscreenElement)await document.exitFullscreen()
    else await document.documentElement.requestFullscreen()
  }catch{
    $('display-error').hidden=false
    if(!menu.open)toast('无法切换全屏，请检查窗口权限')
  }finally{await syncFullscreen()}
}
async function start(){
  probe=desktop&&await invoke<boolean>('smoke_test')
  const renderer=new WebGPURenderer({canvas,antialias:true,powerPreference:'high-performance'})
  renderer.info.autoReset=false
  const [lib]=await Promise.all([surfaceLibrary(),renderer.init()])
  text('load-text','正在生成工业园区…')
  let world=generate(2018)
  let context=new SceneContext(world)
  let experiment=Experiment.standby(context.air)
  const view=new View(renderer,world,lib)
  await view.prepare(experiment.flight)
  let inspector:ReturnType<View['inspect']>|undefined
  let pan=false
  const stops=Array.from({length:4},()=>{
    const li=document.createElement('li');$('stops').append(li);return li
  })
  let paused=false,hidden=false,frames=0,fps=0,accrued=0,frameTime=0
  let dragging=false,prevX=0,prevY=0
  const pauseButton=$('pause')
  const cameras=Array.from(document.querySelectorAll<HTMLButtonElement>('[data-camera]'))
  let idleAt=Infinity
  function wake(){
    if(paused||inspector)return
    if(idleAt===Infinity)document.body.classList.remove('idle')
    idleAt=performance.now()+2600
  }
  function setIdle(){
    idleAt=Infinity
    document.body.classList.add('idle')
  }
  for(const event of ['pointermove','pointerdown','pointerup','wheel','keydown','focus']){
    window.addEventListener(event,wake,{passive:true})
  }
  async function save(){
    const data=JSON.stringify(experiment.report(world))
    const f=experiment.flight
    try{
      if(desktop){
        const file=await invoke<string>('export_flight',{data})
        text('export-status','已保存至下载目录 · '+file)
      }else{
        const a=document.createElement('a')
        a.href=URL.createObjectURL(new Blob([data],{type:'application/json'}))
        a.download='rua-'+world.seed+'-'+f.task.name+'.json';a.click()
        setTimeout(()=>URL.revokeObjectURL(a.href),3000)
        text('export-status','已导出 '+experiment.samples.length+' 条记录')
      }
    }catch{ text('export-status','导出失败，请检查下载目录权限') }
  }
  const release=()=>{dragging=false;accrued=0}
  const agent=agentPanel(()=>experiment,()=>context,run=>begin(run),view.backend==='WebGPU'?camera=>view.capture(camera):undefined)
  type Page='experiment'|'history'|'display'|'agent'|'overview'
  const firstPage=desktop?'agent':'experiment'
  $('tab-agent').hidden=!desktop
  let direct=false,revision=0
  let dryRun:{key:string,run:AgentRun}|undefined
  function resume(){
    dryRun=undefined
    revision++
    if(!$('agent').hidden)agent.leave()
    paused=false;menu.close();pauseButton.blur();release()
    $('task-button').blur();$('live-call').blur()
    $('hud').hidden=hidden
    frameTime=performance.now();wake()
  }
  function markCamera(){
    for(const button of cameras)button.setAttribute('aria-pressed',String(Number(button.dataset.camera)===view.mode))
  }
  function page(section:Page){
    revision++
    const overview=section==='overview'
    const tasks=!overview&&section!=='display'
    const from=!$('display').hidden?'open-display':!$('layout').hidden?'open-experiment':'open-agent'
    if(!$('agent').hidden&&section!=='agent')agent.leave()
    if(!localInput.hidden&&(section!=='experiment'||!menu.open))editProgram(false)
    menu.classList.toggle('tasks',tasks)
    menu.setAttribute('aria-label',tasks?'任务对话':overview?'暂停菜单':'画面设置')
    $('overview').hidden=!overview
    $('preferences').hidden=overview
    $('task-tabs').hidden=!tasks
    $('return-menu').hidden=direct
    $('close-task').hidden=!direct
    $('layout').hidden=section!=='experiment'
    $('display').hidden=section!=='display'
    $('agent').hidden=section!=='agent'
    $('agent-history').hidden=section!=='history'
    text('preferences-title',tasks?document.title:'画面设置')
    for(const tab of ['agent','experiment','history'])
      $('tab-'+tab).setAttribute('aria-pressed',String(section===tab))
    if(tasks)agent.refresh(true)
    text('run-quality',quality.selectedOptions[0].text)
    if(section==='display')void syncFullscreen()
    menu.scrollTop=0
    if(menu.open)$(overview?from:tasks?'tab-'+section:'return-menu').focus({preventScroll:true})
  }
  function back(){
    if(!direct&&$('overview').hidden)page('overview')
    else resume()
  }
  function pause(section:Page='overview'){
    if(menu.open){page(section);return}
    direct=section!=='overview'
    paused=true;release()
    $('hud').hidden=true;$('toast').hidden=true
    seed.value=String(world.seed);density.value=String(world.density)
    const run=experiment.patrol
    const idle=!(experiment instanceof AgentRun)&&run.status==='idle'
    const noFlight=!run.missions.length
    $('offline-note').removeAttribute('data-error')
    $('export').hidden=idle
    $('agent-replace').hidden=idle
    text('offline-note',idle?'本地执行，无需联网':'开始任务将替换本次轨迹')
    const stopped=experiment instanceof AgentRun&&!!experiment.error
    const task=experiment.flight.task
    $('run-state').dataset.state=stopped?'blocked':run.status
    const state=idle?'等待任务':run.complete?'已完成':stopped?'调度中断':run.status==='unsafe'?'已中止':run.status==='blocked'?'航线受阻':'已暂停'
    text('run-state',experiment instanceof AgentRun?(experiment.online?'在线任务 · ':'离线任务 · ')+state:state)
    text('station-code',noFlight?'Q4':task.name);text('station-title',noFlight?'起点待命':task.title)
    text('run-time',run.elapsed.toFixed(2)+' s')
    text('run-count',idle?'尚未出发':run.visited.length+' / '+run.requested.length+' 个动作')
    text('run-policy','选择飞行示例')
    text('agent-detail',idle?'选择任务':stopped?'查看中断原因':'指令与调用记录')
    text('resume-label',experiment.running||run.status==='waiting'&&!stopped?'继续任务':'返回场景')
    text('export-status','')
    drawRouteMap($<HTMLCanvasElement>('route-map'),world,experiment)
    markCamera()
    page(section)
    menu.showModal()
    if(direct)menu.querySelector<HTMLElement>('.subhead')!.focus({preventScroll:true})
    else $('overview-head').focus({preventScroll:true})
  }
  const localInput=$<HTMLTextAreaElement>('local-program')
  const localDescription=$('local-description')
  const editLocal=$<HTMLButtonElement>('edit-local')
  function editProgram(editing:boolean){
    localInput.hidden=!editing
    localDescription.hidden=editing
    editLocal.setAttribute('aria-expanded',String(editing))
    editLocal.textContent=editing?'收起编辑':'自定义'
    if(editing)localInput.focus({preventScroll:true})
  }
  editLocal.onclick=()=>editProgram(localInput.hidden)
  localInput.oninvalid=()=>editProgram(true)
  const flights=$<HTMLSelectElement>('local-motion-example')
  const cargoExample=$<HTMLButtonElement>('cargo-example')
  const restock=$<HTMLButtonElement>('restock-example')
  const offlinePose=()=>seed.valueAsNumber===world.seed&&Number(density.value)===world.density?
    continuing(experiment,context):undefined
  bindExamples(localInput,flights,[cargoExample,restock],()=>offlinePose()?.rig,'program',error=>{
    resetTrial()
    if(error)text('offline-note',error)
    else if(offlinePose()&&/Cargo|Arm/.test(localInput.value))text('offline-note','沿用现场库存 · 开始前将重新预演')
  },localDescription)
  function resetTrial(){
    dryRun=undefined
    $('offline-note').removeAttribute('data-error')
    text('offline-note','任务或场景已更改，开始前将重新预演')
  }
  for(const field of [localInput,seed,density])field.addEventListener('input',resetTrial)
  async function restart(previewOnly=false){
    const form=$<HTMLFormElement>('layout')
    const button=form.querySelector<HTMLButtonElement>('button[type=submit]')!
    const previewButton=$<HTMLButtonElement>('preview')
    if(button.disabled||!form.reportValidity())return
    const ticket=++revision
    const shuffle=$<HTMLButtonElement>('shuffle')
    button.disabled=editLocal.disabled=flights.disabled=cargoExample.disabled=restock.disabled=previewButton.disabled=shuffle.disabled=density.disabled=seed.readOnly=localInput.readOnly=true
    const note=$('offline-note')
    note.removeAttribute('data-error')
    text('offline-note','正在预演任务…')
    try{
      const n=seed.valueAsNumber,d=Number(density.value),code=localInput.value
      const key=JSON.stringify([n,d,code])
      let run=dryRun?.key===key?dryRun.run:undefined
      if(!run){
        const ctx=n===world.seed&&d===world.density?context:new SceneContext(generate(n,d))
        const resume=/\b(?:findCargo|loadCargo|unloadCargo|attachArm|detachArm)\s*\(/.test(code)?offlinePose():undefined
        run=await AgentRun.start(ctx,'',{name:'run_program',args:{code,more:false}},isolated,false,false,{resume})
      }
      if(ticket!==revision)return
      const report=run.records[0]?.preview
      if(run.error||!report){
        const issue=run.records[0]?.result?.issue
        if(issue&&localInput.hidden)throw new Error(issueLabel(issue,'offline'))
        throw new Error(run.error||'预演未通过')
      }
      if(previewOnly){
        dryRun={key,run}
        text('offline-note','预演通过 · '+report.actions+' 个动作 · '+report.duration_s.toFixed(2)+' 秒 · 最小净空 '+report.min_margin_m.toFixed(2)+' m')
        return
      }
      if(run.scene!==context){context=run.scene;world=context.park;view.change(world)}
      begin(run)
    }catch(err){
      if(ticket===revision){
        dryRun=undefined
        note.setAttribute('data-error','')
        text('offline-note',err instanceof Error?err.message:'无法执行离线任务')
      }
    }finally{
      button.disabled=editLocal.disabled=flights.disabled=cargoExample.disabled=restock.disabled=previewButton.disabled=shuffle.disabled=density.disabled=seed.readOnly=localInput.readOnly=false
      if(ticket!==revision&&paused&&!$('layout').hidden)resetTrial()
    }
  }
  function begin(run:Experiment){
    experiment=run
    view.elevation=view.azimuth=0
    $('toast').hidden=true
    resume()
    paint(0)
  }
  function camera(mode=(view.mode+1)%CAMERAS.length){
    view.mode=mode;view.elevation=view.azimuth=0
    if(paused){markCamera();view.render(experiment.flight,0)}
    else toast(CAMERAS[view.mode])
  }
  const presets=Array.from(document.querySelectorAll<HTMLButtonElement>('[data-view]'))
  function showPreset(){
    for(const button of presets){
      const selected=Number(button.dataset.view)===inspector?.preset
      button.classList.toggle('selected',selected)
      button.setAttribute('aria-pressed',String(selected))
    }
    text('rotors',inspector?.spinning?'停止旋翼':'启动旋翼')
  }
  function inspect(){
    if(inspector)return
    if(paused)resume()
    document.body.classList.remove('idle')
    release();inspector=view.inspect()
    document.body.classList.add('inspecting')
    $('hud').hidden=true;$('inspection').hidden=false
    $('toast').hidden=true
    showPreset()
  }
  function leaveInspection(){
    if(!inspector)return
    release();view.leaveInspection();inspector=undefined
    document.body.classList.remove('inspecting')
    $('inspection').hidden=true;$('hud').hidden=hidden
    frameTime=performance.now();wake()
  }
  for(const button of presets)button.onclick=()=>{
    inspector?.setView(Number(button.dataset.view));showPreset()
  }
  $('rotors').onclick=()=>{inspector?.toggle();showPreset()}
  $('inspect-menu').onclick=inspect
  $('back').onclick=leaveInspection
  function debug(){
    view.debug=!view.debug
    $<HTMLInputElement>('bounds').checked=view.debug
    $('stats').hidden=!view.debug
    if(paused)view.render(experiment.flight,0)
  }
  function toggleHud(){
    hidden=!hidden
    view.guidance=!hidden
    $<HTMLInputElement>('show-hud').checked=!hidden
    if(paused)view.render(experiment.flight,0)
    if(!paused){
      $('hud').hidden=hidden
      if(hidden){$('toast').hidden=true;setIdle()}
    }
  }
  function resize(){
    view.resize()
    if(paused||!$('loading').hidden)view.render(experiment.flight,0)
  }
  for(const button of cameras)button.onclick=()=>camera(Number(button.dataset.camera))
  pauseButton.onclick=()=>pause()
  $('task-button').onclick=()=>pause(firstPage)
  $('live-call').onclick=()=>pause('history')
  $('resume').onclick=resume
  $('open-experiment').onclick=()=>page('experiment')
  $('open-agent').onclick=()=>page(firstPage)
  $('tab-agent').onclick=()=>page('agent')
  $('tab-experiment').onclick=()=>page('experiment')
  $('tab-history').onclick=()=>page('history')
  $('open-display').onclick=()=>page('display')
  $('return-menu').onclick=back
  $('close-task').onclick=resume
  $('layout').onsubmit=e=>{e.preventDefault();void restart()}
  $('preview').onclick=()=>void restart(true)
  $('shuffle').onclick=()=>{seed.value=String(Math.floor(Math.random()*4294967296));resetTrial()}
  quality.onchange=()=>{view.quality=quality.value;resize()}
  $('bounds').onchange=debug
  $('show-hud').onchange=toggleHud
  $('export').onclick=save
  full.onchange=fullscreen
  document.addEventListener('fullscreenchange',syncFullscreen)
  $('exit').hidden=!desktop
  $('exit').onclick=()=>getCurrentWindow().close()
  menu.oncancel=e=>{e.preventDefault();back()}
  window.addEventListener('keydown',e=>{
    if(!$('loading').hidden)return
    if(e.ctrlKey||e.altKey||e.metaKey||e.isComposing)return
    const c=e.code
    if(e.target instanceof HTMLTextAreaElement&&c!=='Escape'&&c!=='F11')return
    if(c==='F11'){e.preventDefault();if(!e.repeat)void fullscreen();return}
    if(inspector){
      e.preventDefault()
      if(e.repeat)return
      if(c==='Escape'||c==='KeyI'||c==='Tab')leaveInspection()
      else if(c==='Space')$('rotors').click()
      else if(c==='KeyH')$('inspection').hidden=!$('inspection').hidden
      else if(c==='KeyR'){inspector.setView(0);showPreset()}
      return
    }
    if(c==='Escape'||c==='KeyP'||c==='Tab'&&!paused){
      e.preventDefault()
      if(!e.repeat){
        if(!paused)pause()
        else if(c==='Escape')back()
        else resume()
      }
      return
    }
    if(e.repeat||paused&&(e.target instanceof HTMLSelectElement||e.target===seed))return
    if(c==='KeyT'){e.preventDefault();pause(firstPage);return}
    if(c==='KeyI')inspect()
    if(c==='KeyC')camera()
    if(c==='KeyG')debug()
    if(c==='KeyH')toggleHud()
  })
  window.addEventListener('blur',release)
  window.addEventListener('resize',resize)
  // Returning from a hidden window never requires a manual resume.
  document.addEventListener('visibilitychange',()=>{frameTime=performance.now()})
  canvas.onpointerdown=e=>{
    if(paused||(!inspector&&(e.button!==0||view.mode===2)))return
    pan=e.button!==0
    dragging=true;prevX=e.clientX;prevY=e.clientY;canvas.setPointerCapture(e.pointerId)
  }
  canvas.onpointermove=e=>{
    if(!dragging||paused)return
    if(inspector){
      inspector.drag(e.clientX-prevX,e.clientY-prevY,pan);showPreset()
    }else{
      view.azimuth+=(e.clientX-prevX)*.004
      view.elevation=clamp(view.elevation-(e.clientY-prevY)*.003,-.46,view.mode===1?.65:.13)
    }
    prevX=e.clientX;prevY=e.clientY
  }
  canvas.onlostpointercapture=()=>dragging=false
  canvas.oncontextmenu=e=>{if(inspector)e.preventDefault()}
  canvas.ondblclick=()=>{if(inspector){inspector.setView(0);showPreset()}}
  canvas.onwheel=e=>{
    if(paused||e.ctrlKey)return
    e.preventDefault()
    const delta=e.deltaY*(e.deltaMode===1?16:1)
    if(inspector)inspector.magnify(delta)
    else if(view.mode===0)view.zoomChase(delta)
  }
  const target=$('target')
  const skill=$('skill')
  const bottomPanels=[$('flight-actions'),$('flight-data')]
  let panelBounds:DOMRect[]=[]
  // Only read layout when the viewport or panel contents change, never each frame.
  const panelObserver=new ResizeObserver(()=>{
    panelBounds=bottomPanels.map(panel=>panel.getBoundingClientRect()).filter(rect=>rect.width>0)
  })
  for(const panel of [...bottomPanels,$('hud')])panelObserver.observe(panel)
  function showSkill(){
    const {flight:f,cue}=experiment
    const warning=experiment.running&&(f.braking||cue.margin<.6)
    skill.toggleAttribute('data-warning',warning)
    skill.hidden=!warning
    if(warning)text('skill',f.braking?'正在制动':'障碍物余量 '+Math.max(0,cue.margin).toFixed(1)+' m')
  }
  function progress(){
    const run=experiment.patrol
    const phase=run.phase
    const error=experiment instanceof AgentRun&&experiment.error
    $('progress').dataset.phase=error?'blocked':phase
    const stage=error?'调度中断 · 查看调用记录':experiment instanceof AgentRun&&experiment.repairing?'正在修正计划':
      run.active&&run.flight.task.trace?run.flight.task.title:
      run.active&&run.flight.task.handling&&run.flight.held>0?run.flight.task.title:
      run.flight.held>0&&run.flight.gimbal.locked&&run.active?'镜头已对准 · '+run.flight.task.title:
      phase==='waiting'?experiment instanceof AgentRun&&experiment.records.at(-1)?.result?.camera?'正在查看观测结果':'正在规划下一步':
      phase==='unsafe'?'安全条件失效，已中止':
      phase==='blocked'?'航线受阻':phase==='settling'&&!run.flight.complete?'制动':''
    $('stage').hidden=!stage
    text('stage',stage)
    const offset=Math.max(0,Math.min(run.requested.length-4,run.visited.length-1))
    text('elapsed',(run.requested.length>4?run.visited.length+'/'+run.requested.length+' · ':'')+run.elapsed.toFixed(1)+' s')
    const order=[...run.visited,...run.forecast]
    stops.forEach((li,k)=>{
      li.hidden=k+offset>=order.length
      if(li.hidden)return
      const i=order[k+offset]
      const label=run.missions[i].name
      if(li.textContent!==label)li.textContent=label
      li.classList.toggle('done',k+offset<run.visited.length)
      li.classList.toggle('current',i===run.current)
    })
  }
  function paint(dt:number){
    const {flight:f,patrol}=experiment
    const goal=view.render(f,dt)
    if(hidden)return
    agent.refresh()
    $('progress').hidden=patrol.complete||patrol.status==='idle'&&!(experiment instanceof AgentRun)
    $('success').hidden=!patrol.complete
    if(patrol.complete){
      const drop=patrol.missions.findLast(m=>m.operation==='unloadCargo')?.handling?.action
      const drops=drop?patrol.missions.reduce((n,m)=>n+Number(m.operation==='unloadCargo'),0):0
      const title=experiment instanceof AgentRun&&experiment.conclusion?'已返回观测结论 · 查看调用记录':
        drops>1?'运输完成 · 共 '+drops+' 次交付':
        drop?.op==='unloadCargo'?'运输完成 · 已交付至'+placeLabel(drop.destination):
        f.task.handling?rigLabel(f.rig):
        f.task.trace?.drawing?'任务完成 · 已飞写数字 '+f.task.trace.value:
        experiment.single?f.task.name+' 任务完成':'任务完成　'+patrol.visited.length+' / '+patrol.requested.length
      text('result',title+'　·　'+patrol.elapsed.toFixed(2)+' s')
    }else if(!$('progress').hidden)progress()
    text('flag',f.task.name)
    $('heading').toggleAttribute('hidden',view.mode!==2||view.writing)
    if(view.mode===2)$('heading').style.transform='translate(-50%,-50%) rotate('+f.yaw+'rad)'
    target.hidden=f.inside||f.complete||!patrol.active||view.writing
    if(!target.hidden){
      const marker=visibleMarker(goal,innerWidth,innerHeight,panelBounds)
      target.classList.toggle('off',marker.off)
      target.style.left=marker.left+'%';target.style.top=marker.top+'%'
      target.style.setProperty('--direction',marker.angle+'rad')
    }
    showSkill()
    text('altitude',f.p[1].toFixed(1)+' m');text('speed',magnitude(f.v).toFixed(1)+' m/s')
    $('rig-hud').hidden=!f.transporting
    if(f.transporting){
      const c=f.control
      text('rig-mode',f.task.handling&&f.held>0&&!f.complete?f.task.title:rigLabel(f.rig))
      $('rig-readout').hidden=!view.debug
      if(view.debug)text('rig-readout','估计质量 '+c.state.mass.toFixed(2)+' kg　抗风 '+magnitude(c.state.wind).toFixed(1)+' N　偏差 '+(c.error*100).toFixed(1)+' cm')
    }
    if(view.debug){
      text('stats','园区 '+world.seed+'　飞行 '+f.time.toFixed(1)+' 秒\n'+
        '东 / 高 / 北　'+f.p.map(n=>n.toFixed(2)).join(' / ')+' m\n'+
        '已完成 '+patrol.visited.length+' / '+patrol.requested.length+' 个动作')
    }
  }
  paint(0)
  const intro=await opening.finish()
  pauseButton.hidden=false
  pause(firstPage)
  if(probe){
    const autostart=experiment.patrol.active||experiment.flight.auto
    const fits=()=>menu.scrollWidth<=menu.clientWidth&&menu.scrollHeight<=menu.clientHeight&&
      menu.offsetHeight<=innerHeight&&menu.offsetWidth<=innerWidth
    const agentReady=menu.open&&paused&&!$('agent').hidden&&!!$('sites').textContent&&fits()&&
      !$<HTMLButtonElement>('start-agent').disabled&&$('preferences-title').textContent===document.title
    const choose=(field:HTMLSelectElement,value:string)=>{
      field.value=value
      field.dispatchEvent(new Event('change'))
    }
    const remoteFlight=$<HTMLSelectElement>('motion-example')
    const draft=$<HTMLTextAreaElement>('instruction')
    const initialText=draft.value,initialCode=localInput.value
    const options=$<HTMLDetailsElement>('agent-options')
    const screenLimit=$<HTMLSelectElement>('request-limit')
    const includeImage=$<HTMLInputElement>('send-camera')
    // Closed details can retain a layout box for their descendants in WebView2.
    const closed=!options.open&&!$('checks').checkVisibility()&&$('instruction-length').textContent===initialText.length+' / 500'
    options.open=true
    choose(screenLimit,'8')
    if(!includeImage.disabled)includeImage.click()
    const optionsReady=closed&&fits()&&$('checks').checkVisibility()&&$('request-note').textContent?.includes('8')&&
      (includeImage.disabled||$('camera-note').textContent?.includes('附图'))
    if(includeImage.checked)includeImage.click()
    choose(screenLimit,'4')
    options.open=false
    draft.value='飞到 [0,0,0] 再返航。'
    draft.dispatchEvent(new Event('input'))
    const flagged=$('goal-check').hasAttribute('data-error')
    draft.value=initialText
    draft.dispatchEvent(new Event('input'))
    page('history')
    const dialogReady=optionsReady&&flagged&&!$('goal-check').hasAttribute('data-error')&&
      !$('log-empty').hidden&&fits()&&$('tab-history').getAttribute('aria-pressed')==='true'
    page('agent')
    choose(remoteFlight,'track-vent')
    const trackingText=draft.value
    const fillsTask=trackingText.includes('通风口')&&$('goal-check').textContent?.includes('锁定')&&fits()
    choose(remoteFlight,'')
    page('experiment')
    choose(flights,'track-vent')
    const trackingCode=localInput.value
    const captionReady=localInput.hidden&&localDescription.innerText.includes('通风口')&&fits()
    editLocal.click()
    const editorReady=!localInput.hidden&&localDescription.hidden&&fits()
    editLocal.click()
    choose(flights,'')
    const examplesReady=fillsTask&&captionReady&&editorReady&&trackingCode.includes('orbit(')&&draft.value===initialText&&
      localInput.value===initialCode&&localDescription.innerText.includes('叉车')&&localInput.hidden
    back()
    for(let i=0;i<240;i++)experiment.step()
    const actionsFit=()=>{
      const panel=$('flight-actions').getBoundingClientRect()
      const task=$('task-button').getBoundingClientRect()
      const call=$('live-call').getBoundingClientRect()
      const data=$('flight-data').getBoundingClientRect()
      return panel.left>innerWidth/2&&panel.top>innerHeight/2&&panel.bottom<=innerHeight&&panel.right<=innerWidth&&
        data.right<panel.left&&task.width>0&&task.bottom<=panel.bottom&&
        ($('live-call').hidden||call.height>0&&call.bottom<=task.top&&Math.abs(call.right-task.right)<1)
    }
    const taskAtRest=actionsFit()
    $('task-button').click()
    const opensTask=menu.open&&!$('agent').hidden&&$('hud').hidden
    $('close-task').click()
    const idleReady=experiment.patrol.status==='idle'&&experiment.samples.length===0&&
      experiment.flight.time===0&&!menu.open&&!$('hud').hidden&&taskAtRest&&opensTask&&$('live-call').hidden
    const gpu=renderer.backend as unknown as {
      device?:{queue:{onSubmittedWorkDone():Promise<void>},adapterInfo?:{architecture:string}}
    }
    for(let i=0;i<3;i++){
      await gpu.device?.queue.onSubmittedWorkDone()
      paint(0)
    }
    await gpu.device?.queue.onSubmittedWorkDone()
    const inspection=view.inspect()
    inspection.draw(renderer,0)
    await gpu.device?.queue.onSubmittedWorkDone()
    const inspectionDraws=renderer.info.render.drawCalls
    inspection.toggle()
    inspection.draw(renderer,1/60)
    await gpu.device?.queue.onSubmittedWorkDone()
    view.leaveInspection()
    paint(0)
    await gpu.device?.queue.onSubmittedWorkDone()
    const w=getCurrentWindow()
    pause()
    const pauseReady=menu.open&&!$('overview').hidden&&$('export').hidden&&fits()&&
      !$('overview').innerText.includes(view.backend)&&!$('overview').innerText.includes('FPS')
    page('agent')
    // Exercise both UI states with a local fixture. The smoke test never calls the provider.
    const fixture=await AgentRun.start(context,'',{name:'run_program',args:{
      code:'const scan=tool("scan",o=>inspect(o.id,3,"west")); scan(find("forklift")[0])',more:true
    }},isolated,true,false,{capture:view.backend==='WebGPU'?camera=>view.capture(camera):undefined})
    begin(fixture)
    const toolVisible=actionsFit()&&!$('live-call').hidden&&$('call-name').textContent==='检查目标'&&$('call-source').innerText.includes('工具调用')&&
      $('live-call').scrollWidth<=$('live-call').clientWidth
    for(let tick=0;tick<138;tick++)experiment.step()
    const guiding=[2,1,0].map(mode=>{
      view.mode=mode
      paint(0)
      return view.guideVisible
    }).every(Boolean)
    toggleHud();paint(0)
    const guideHidden=!view.guideVisible&&!$('flight-actions').checkVisibility()
    toggleHud();paint(0)
    const guideShown=view.guideVisible&&actionsFit()
    while(experiment.running&&experiment.flight.time<60)experiment.step()
    paint(0)
    const guideReady=guiding&&guideHidden&&guideShown&&!view.guideVisible
    const seen=fixture.records[0].result?.camera
    const cameraReady=view.centred&&seen?.visible.some(obj=>obj.kind==='forklift'&&obj.id===seen.aim_id)
    await fixture.requestNext(async(_instruction,_scene,history)=>{
      if(!history[0].result.camera?.visible.some(obj=>obj.kind==='forklift'))return {name:'stop_task',args:{reason:'未观测到叉车'}}
      return {name:'finish_observation',args:{summary:'已观测到叉车'},finding:'叉车在视野中'}
    })
    fixture.step()
    paint(0)
    pause('history')
    const photo=fixture.records[0].frame
    const sensorReady=cameraReady&&fixture.patrol.complete&&!!fixture.conclusion&&
      !!$('agent-log').querySelector('details.observation')&&
      (view.backend!=='WebGPU'||(!!photo&&photo.length>8000&&!!$('agent-log').querySelector('img')))
    const logReady=!$('agent-history').hidden&&$('agent-log').textContent?.includes('scan')&&
      !$('agent-log').innerText.includes('run_program')&&!$('agent-log').innerText.includes('scan')&&
      $('agent-log').textContent?.includes('已停留 3 秒')&&fits()
    const shipment='将货架上的 C01、C02、C03 按顺序分别放入货车 A、B、C，拆臂并返航'
    const transport=(steps:string)=>AgentRun.start(context,shipment,{name:'run_program',args:{
      code:'attachArm();loadCargo("C01");unloadCargo("A");'+steps+'detachArm();home()',more:false
    }},isolated,true,false)
    const short=await transport('')
    const boxes=await transport('loadCargo("C02");unloadCargo("B");loadCargo("C03");unloadCargo("C");')
    begin(boxes)
    while(boxes.running&&boxes.flight.time<160)boxes.step()
    paint(0)
    const stock=boxes.flight.rig.places
    const multiCargoReady=short.error.includes('C02→B')&&short.flight.time===0&&!short.patrol.complete&&
      boxes.patrol.complete&&boxes.patrol.safe&&stock.C01==='A'&&stock.C02==='B'&&stock.C03==='C'&&stock.C04==='D'&&
      !boxes.flight.rig.attached&&$('result').textContent?.includes('3 次交付')
    const branch=await AgentRun.start(context,
      '先把 C04 放入货架 S4，重新查询库存。如果车厢 D 为空，就把 C03 放入 D，否则把 C03 放入 A。拆臂返航。',
      {name:'run_plan',args:{steps:[{op:'attachArm'},{op:'loadCargo',id:'C04'},{op:'unloadCargo',destination:'S4'}],more:true}},
      isolated,true,false)
    while(branch.running&&branch.flight.time<100)branch.step()
    const snapshot=branch.feedback()[0].result.cargo
    await branch.requestNext(async()=>({name:'run_plan',args:{steps:[
      {op:'loadCargo',id:'C03'},{op:'unloadCargo',destination:snapshot?.some(c=>c.pad==='D')?'A':'D'},
      {op:'detachArm'},{op:'home',seconds:1}
    ],more:false}}))
    branch.step()
    while(branch.running&&branch.flight.time<180)branch.step()
    const inventoryReady=snapshot?.find(item=>item.id==='C04')?.pad==='S4'&&branch.patrol.complete&&
      branch.patrol.safe&&branch.flight.rig.places.C03==='D'&&branch.flight.rig.places.C04==='S4'
    const missed=await AgentRun.start(context,trackingText,{name:'return_home',args:{hold_s:1,more:false}},isolated,true,false)
    const tracking=await AgentRun.start(context,trackingText,{
      name:'run_program',args:{code:trackingCode,more:false}
    },isolated,true,false)
    begin(tracking)
    view.mode=0
    let centred=0
    while(tracking.running&&tracking.flight.time<180){
      tracking.step()
      if(tracking.flight.task.pattern&&tracking.flight.motionTime>=1+centred*7&&centred<4){
        paint(0)
        if(view.centred)centred++
        else break
      }
    }
    paint(0)
    pause('history')
    const motionReady=examplesReady&&!missed.patrol.complete&&missed.flight.time===0&&!!missed.error&&
      tracking.patrol.complete&&tracking.patrol.safe&&centred===4&&tracking.patrol.motions.length===3&&
      tracking.records[0].preview?.peak_mps===3&&$('agent-log').textContent?.includes('最高速度 3 m/s')&&fits()
    const digits=await AgentRun.start(context,'检查所有叉车，之后根据叉车的数量飞出对应的数字。',{
      name:'run_plan',args:{steps:[{op:'inspectNearest',kind:'forklift',count:2,seconds:2,side:'auto'}],more:true}
    },isolated,true,false)
    begin(digits)
    let locks=0
    while(digits.running&&digits.flight.time<90){
      digits.step()
      if(digits.flight.held>1&&digits.flight.mission===locks){
        paint(0)
        if(!view.centred)break
        view.mode=1
        paint(0)
        view.mode=0
        if(!view.centred)break
        locks++
      }
    }
    await digits.requestNext(async(_,__,history,context)=>{
      if(history[0].result.inspected_ids?.length!==2||context?.countFlight!=='forklift')
        return {name:'stop_task',args:{reason:'缺少目标检查记录'}}
      return {name:'fly_count',args:{kind:'forklift'}}
    })
    digits.step()
    let nextPaint=0
    while(digits.running&&digits.flight.time<165){
      digits.step()
      if(digits.flight.task.trace?.drawing&&digits.flight.time>=nextPaint){
        paint(1/60)
        nextPaint=digits.flight.time+3
      }
    }
    paint(0)
    const countReady=locks===2&&digits.patrol.complete&&digits.patrol.safe&&view.writing&&view.inkVisible&&
      digits.flight.strokes.length===1&&$('result').textContent?.includes('已飞写数字 2')
    pause('experiment')
    cargoExample.click()
    await restart()
    const carrying=experiment
    let grasp=false,lifted=false,delivered=false
    while(carrying.running&&carrying.flight.time<160){
      carrying.step()
      const f=carrying.flight
      if(f.task.operation==='loadCargo'&&f.held>1.55&&!grasp){
        paint(0)
        grasp=!$('rig-hud').hidden&&actionsFit()
      }
      if(f.task.operation==='unloadCargo'&&f.motionTime>3&&!lifted){
        paint(1/60)
        lifted=f.rig.carrying==='C03'&&f.control.state.mass>3.5
      }
      if(f.task.operation==='unloadCargo'&&f.held>2.4&&!delivered){
        paint(0)
        delivered=true
      }
    }
    paint(0)
    const transportReady=carrying!==digits&&grasp&&lifted&&delivered&&carrying.patrol.complete&&carrying.patrol.safe&&
      carrying.flight.rig.places.C03==='A'&&!carrying.flight.rig.attached&&carrying.flight.control.peak<.09&&
      $('result').textContent?.includes('运输完成')
    pause('experiment')
    restock.click()
    await restart()
    const inbound=experiment
    const fromTruck=inbound!==carrying&&inbound.flight.rig.places.C03==='A'
    while(inbound.running&&inbound.flight.time<160)inbound.step()
    paint(0)
    const restockReady=fromTruck&&inbound.patrol.complete&&inbound.patrol.safe&&inbound.flight.rig.places.C03==='S3'&&
      !inbound.flight.rig.attached&&$('result').textContent?.includes('仓库货架 S3')
    pause('experiment')
    restock.click()
    const beforeTrial=experiment
    await restart(true)
    const offlineReady=fits()&&experiment===beforeTrial&&$('offline-note').textContent?.includes('预演通过')
    const checked=dryRun?.run
    await restart()
    const usedPreview=!!checked&&experiment===checked
    const validation=experiment.patrol
    while(experiment.running&&validation.elapsed<240)experiment.step()
    paint(0)
    await gpu.device?.queue.onSubmittedWorkDone()
    const completedTask=actionsFit()
    $('live-call').click()
    const allRowsFit=completedTask&&menu.open&&!$('agent-history').hidden&&fits()&&
      $('agent-log').children.length===1&&validation.visited.length===3
    const navigationReady=validation.motions.some(m=>m.stats.searches&&m.stats.rewires)&&
      $('agent-log').textContent?.includes('RRT*')&&$('agent-log').textContent?.includes('五次多项式')
    back()
    await invoke('finish_test',{report:JSON.stringify({backend:view.backend,fullscreen:await w.isFullscreen(),
      device:gpu.device?.adapterInfo?.architecture,solids:world.solids.length,
      title:document.title,entities:context.objects.length,autostart,idleReady,pauseReady,agentReady,toolVisible,logReady,
      intro,introReady:(intro==='played'||intro==='reduced')&&$('loading').hidden,
      offlineReady,usedPreview,allRowsFit,navigationReady,guideReady,sensorReady,countReady,transportReady,restockReady,multiCargoReady,inventoryReady,
      motionReady,examplesReady,dialogReady,centred,motionError:tracking.error,viewport:[innerWidth,innerHeight],
      safe:validation.safe,result:$('result').textContent,samples:experiment.samples.length,
      patrol:validation.status,order:validation.report().visited,seconds:validation.report().elapsed_s,
      draws:renderer.info.render.drawCalls,inspectionDraws,
      triangles:renderer.info.render.triangles,size:[canvas.width,canvas.height]})})
    return
  }
  let observed=0,adjustAt=performance.now()+4000
  frameTime=performance.now()
  function frame(now:number){
    const elapsed=Math.max(0,(now-frameTime)/1000);frameTime=now
    if(inspector){
      inspector.draw(renderer,Math.min(.1,elapsed))
    }else if(!paused){
      if(now>=idleAt&&!dragging)setIdle()
      const dt=Math.min(.125,elapsed)
      accrued+=dt
      while(accrued>=DT){experiment.step();accrued-=DT}
      if(experiment instanceof AgentRun&&experiment.needsDecision){
        const run=experiment
        void run.requestNext(plan).then(()=>{
          if(run===experiment&&paused)agent.refresh(true)
        })
      }
      paint(dt)
      frames++;observed+=elapsed
      if(observed>=1){
        fps=Math.round(frames/observed);frames=observed=0
        if(now>adjustAt){view.adapt(fps);adjustAt=now+2000}
      }
    }
    requestAnimationFrame(frame)
  }
  requestAnimationFrame(frame)
}
start().catch(error=>{
  console.error(error)
  opening.fail()
  if(probe)void invoke('finish_test',{report:JSON.stringify({error:String(error)})})
  text('load-text','暂时无法加载飞行场景，请重试')
  $('reload').hidden=false
  $('reload').onclick=()=>location.reload()
})
