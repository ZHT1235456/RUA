import { inspectionPoint, vector, nouns, type SceneContext, type Viewpoint } from './sceneContext.ts'
import { START, distance, type Mission, type Kind } from './world.ts'
import { reject } from './diagnostic.ts'

export type InspectionGoal={kind:Kind,count:number,seconds:number,home:boolean,ids:number[],all?:boolean,traceCount?:boolean}
export type ObservationGoal={id:number,side:Exclude<Viewpoint,'auto'>,label:string,seconds:number}
// Match only an explicit initial observation of one nearest object. Leave
// the dependent choice to the model after a measured stop.
export function readObservationGoal(text:string,scene:SceneContext):ObservationGoal|undefined{
  const s=text.replace(/\s/g,'')
  const match=/^(?:请)?(?:先)?从(东侧|西侧|南侧|北侧|正?上方|正?下方)(?:观察|检查|查看|巡[检视])(?:(?:离|距离|距)起点)?最近的?(?:[1一]?(?:辆|台|个|座|处|棵|盏))?([\u4e00-\u9fff]{2,8})[，,。]/.exec(s)
  if(!match||!/(?:如果|若|判断|根据|依据)/.test(s.slice(match[0].length)))return
  const kind=(Object.keys(nouns) as Kind[]).find(k=>nouns[k]===match[2])
  if(!kind)return
  const object=scene.find(kind,START,1600,1)[0]
  if(!object)return
  const side=({东侧:'east',西侧:'west',南侧:'south',北侧:'north',上方:'above',下方:'below'} as Record<string,ObservationGoal['side']>)[match[1].replace('正','')]
  const delay=/^(?:停稳|停留|悬停)([0-9.一二两三四五六七八九十]+)秒/.exec(s.slice(match[0].length))
  const seconds=delay?numberOf(delay[1]):0
  if(!Number.isFinite(seconds)||seconds<0||seconds>120)return
  return {id:object.id,side,seconds,label:object.label+' #'+object.id+' · '+match[1]}
}
export function verifyObservation(goal:ObservationGoal,scene:SceneContext,tasks:Mission[],more:boolean){
  const last=tasks.at(-1)
  const hint='先使用 inspect_object，id='+goal.id+'，side='+goal.side+'，more=true，到位观测后再决定后续动作'
  if(!more||last?.objectId!==goal.id||tasks.some(t=>t.operation!=='hover'&&t!==last))reject('goal',hint)
  const expected=vector(inspectionPoint(scene.object(goal.id),goal.side))
  if(distance(expected,last.target)>.001)reject('goal',hint)
  if(last.hold<goal.seconds)reject('goal','请在指定观察侧停稳至少 '+goal.seconds+' 秒')
}
const digits='零一二三四五六七八九'
export function numberOf(s:string){
  if(/^\d+(\.\d+)?$/.test(s))return Number(s)
  s=s.replace('两','二')
  if(s.length===1&&s!=='十')return digits.indexOf(s)
  if(!/^[一二三四五六七八九]?十[一二三四五六七八九]?$/.test(s))return NaN
  const [a,b]=s.split('十')
  return (a?digits.indexOf(a):1)*10+(b?digits.indexOf(b):0)
}

// Only match whole, unambiguous instructions. Do not infer requirements from
// a substring of a conditional, negative, mixed-category or free-form task.
const simple=/^(?:请)?(?:编写(?:一个)?程序)?(?:找到|检查|巡[检视]|观察|访问)?(?:园区里|园区内)?(?:(?:距离|离|距)起点)?最近的?([0-9一二两三四五六七八九十]+)(?:辆|台|个|座|处|棵|盏)?([\u4e00-\u9fff]{2,8}?)(?:依次)?(?:每(?:辆|台|个|座|处|站|棵|盏)|分别|各)?(?:在旁边)?(?:停留|悬停|检查|观察|巡[检视])(?:至少)?([0-9.一二两三四五六七八九十]+)秒(?:钟)?((?:然后|最后|完成后|再)?(?:返回起点|回到起点|返航))?$/
function allTargets(text:string,scene:SceneContext):InspectionGoal|undefined{
  const s=text.replace(/[\s,，。；;！!"“”‘’《》]/g,'')
  const match=/^(?:请)?(?:先)?(?:检查|巡[检视])(?:园区内|园区里|园区)?(?:所有|全部)(?:的)?(.+)$/.exec(s)
  if(!match)return
  const kind=(Object.keys(nouns) as Kind[]).find(k=>match[1].startsWith(nouns[k]))
  if(!kind)return
  let rest=match[1].slice(nouns[kind].length)
  const dwell=/^(?:每[辆台个座处棵盏]|分别|各)(?:停留|悬停|检查|观察|巡[检视])([0-9.一二两三四五六七八九十]+)秒(?:钟)?/.exec(rest)
  const seconds=dwell?numberOf(dwell[1]):0
  if(!Number.isFinite(seconds)||seconds<0||seconds>120)return
  if(dwell)rest=rest.slice(dwell[0].length)
  const home=/^(?:之后|然后|最后|完成后|再)?(?:返回起点|返航|回到起点)$/.test(rest)
  const traceCount=!!rest&&!home
  if(traceCount){
    // Only the instruction before an explicit illustrative example defines
    // the count. Never parse a sample numeral as the number of objects.
    const clause=rest.split(/比如|例如|举例/)[0].replace(nouns[kind],'')
    const byCount=/^(?:检查|巡[检视])?(?:之后|然后|最后|完成后|后)?再?(?:按照|按|根据|依据|以|用)(?:实际|已?(?:检查|巡[检视])到?|它们)?的?(?:数量|总数|数目|辆数)来?/.exec(clause)
    if(!byCount||/不要|禁止|不用|无需|返航|返回|否则|改为/.test(rest))return
    const draw=clause.slice(byCount[0].length)
    if(!/^(?:规划|进行|绘制|飞行|飞出|写出|画出|飞成|飞写|飞)(?:对应|相应|一个|该|这个|阿拉伯|数字|字形|形状|的|飞行|轨迹|航线|航迹)+$/.test(draw))return
    if(!/数字|字形|形状|轨迹|航线|航迹/.test(draw))return
  }
  const ids=scene.objects.filter(o=>o.kind===kind).map(o=>o.id)
  return {kind,count:ids.length,ids,seconds,home,all:true,traceCount}
}
export function readGoal(text:string,scene:SceneContext):InspectionGoal|undefined{
  const all=allTargets(text,scene)
  if(all)return all
  const match=simple.exec(text.replace(/[\s,，。；;！!]/g,''))
  if(!match)return
  const kind=(Object.keys(nouns) as Kind[]).find(k=>nouns[k]===match[2])
  const count=numberOf(match[1]),seconds=numberOf(match[3])
  if(!kind||!Number.isInteger(count)||count<1||count>32||!(seconds>0&&seconds<=120))return
  return {kind,count,seconds,home:!!match[4],ids:scene.find(kind,START,1600,count).map(o=>o.id)}
}

export function goalLabel(g:InspectionGoal){
  const unit=['forklift','truck'].includes(g.kind)?'辆':g.kind==='tree'?'棵':'个'
  if(g.all)return '全部 '+g.count+' '+unit+nouns[g.kind]+(g.seconds?' · 各 '+g.seconds+' 秒':'')+
    (g.traceCount?' · 按实际数量飞写数字':g.home?' · 返航':'')
  return '最近 '+g.count+' '+unit+nouns[g.kind]+' · 每'+unit+'至少 '+g.seconds+' 秒'+(g.home?' · 返航':'')
}

export function verifyGoal(goal:InspectionGoal|undefined,missions:Mission[],more:boolean){
  if(!goal)return
  if(!goal.count)reject('goal','园区内没有可供检查的'+nouns[goal.kind])
  if(goal.ids.length!==goal.count)reject('goal','场景中只有 '+goal.ids.length+' 个'+nouns[goal.kind]+'，无法达到指定数量')
  const covered=new Set<number>()
  for(const [index,m] of missions.entries()){
    if(goal.traceCount&&!m.trace&&m.operation!=='inspect')
      reject('goal','先检查全部'+nouns[goal.kind]+' 并设置 more=true，收到已检查的目标编号后用 fly_count 飞写数字',index+1)
    if(m.trace&&(!goal.traceCount||covered.size!==goal.count||m.trace.value!==covered.size))
      reject('goal','请按已检查的不同目标数量飞写数字',index+1)
    if(m.objectId===undefined)continue
    if(!goal.ids.includes(m.objectId))reject('goal',goal.all?'目标必须是'+nouns[goal.kind]:'目标不属于离起点最近的物体，请检查编号 '+goal.ids.join('、'),index+1)
    if(m.hold<goal.seconds)reject('goal','每个目标需要连续停留至少 '+goal.seconds+' 秒',index+1)
    covered.add(m.objectId)
  }
  if(more)return
  const missing=goal.ids.filter(id=>!covered.has(id))
  if(missing.length)reject('goal','缺少对物体 '+missing.slice(0,12).map(id=>'#'+id).join('、')+' 的检查记录，重复访问不能补足数量')
  const last=missions.at(-1)
  if(goal.traceCount&&(!last?.trace?.drawing||last.trace.index!==String(covered.size).length-1))
    reject('goal','检查完所有目标后还要飞写数字。检查时设置 more=true，收到已检查的目标编号后单独调用 fly_count')
  if(goal.home&&(!last||distance(last.target,START)>1e-8))reject('goal','遗漏返航，最后一个目标必须是起点')
}
