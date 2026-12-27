import { reject } from './diagnostic.ts'
import { emptyRig, parcels, slots, type Rig, type SlotKind } from './logistics.ts'
import { distance, type Mission } from './world.ts'

type Transfer={id?:string,from?:string,source?:SlotKind,dest?:string,target?:SlotKind,allowed?:string[]}
type Check={after:number,query?:boolean,hold?:number,slot?:string,occupied?:boolean}
export type DeliveryGoal={
  initial:Rig,items:Transfer[],ordered:boolean,detach:boolean,home:boolean,issue?:string
  keep:boolean,noHome:boolean,stay:boolean,checks:Check[],observed?:number[]
}

const send=/(?:运送|转移|暂存|搬运|运输|[移运送放搬卸])[到至往入进上回在]|(?<!安)装(?:载)?(?:入|进|到|至|上货车|车)|入库|出库|上架|→|->/
const cargo=/(?<![A-Z0-9])C\d{2}(?![A-Z0-9])/g
const pad=/(?<![A-Z0-9])(?:S\d+|[A-Z])(?![A-Z0-9])/g
const kind=(s:string)=>/货架|仓库|入库|上架/.test(s)?'shelf':/货车|卡车|车厢|装车|车上/.test(s)?'truck':undefined
const location=(k?:SlotKind)=>k==='truck'?'车厢':k==='shelf'?'货架':''
const label=(t:Transfer)=>(t.id??t.from??(location(t.source)+'货物'))+'→'+(t.dest??(location(t.target)||'指定货位'))
export function deliveryLabel(g:DeliveryGoal){
  return g.issue??((g.ordered?'依次交付 ':'交付 ')+list(g.items))
}
function list(items:Transfer[]){
  const labels=items.slice(0,4).map(label)
  if(items.length>1&&items.length<=4&&new Set(labels).size===1)return items.length+' 件'+labels[0]
  return labels.join('、')+(items.length>4?'等 '+items.length+' 次交付':'')
}

function normalize(text:string){
  let s=text.normalize('NFKC').toUpperCase().replace(/(\d)\s*G(?![A-Z])/g,'$1克')
  for(const {id,name} of parcels){
    // "C04 电气箱" and "电气箱（C04）" each refer to just one box.
    s=s.replaceAll(name,id).replace(new RegExp(id+'\\s*\\(?\\s*'+id+'\\)?','g'),id)
  }
  for(const keys of [parcels.map(p=>p.id),Object.keys(slots).filter(k=>slots[k].kind==='shelf'),
    Object.keys(slots).filter(k=>slots[k].kind==='truck')]){
    const code='('+keys.join('|')+')'
    s=s.replace(new RegExp('(?<![A-Z0-9])'+code+'\\s*[-–—~至到]\\s*'+code+'(?![A-Z0-9])','g'),(_,a,b)=>{
      const i=keys.indexOf(a),j=keys.indexOf(b)
      return (i<=j?keys.slice(i,j+1):keys.slice(j,i+1).reverse()).join('、')
    })
  }
  return s
}

// Keep lists together. Split a new instruction only after a delivery verb,
// so commas in "C01,C02,C03 分别放入 A,B,C" never break the pairing.
function clauses(s:string){
  const result:string[]=[]
  let part=''
  for(const token of s.split(/(?<=[,;。、\n])|(?=然后|再把|再将|再按|接着|最后)/)){
    if(send.test(part)&&(token.match(cargo)||send.test(token))){
      result.push(part)
      part=''
    }
    part+=token
  }
  result.push(part)
  return result
}

function quantity(s:string){
  const value=/(?<![A-Z0-9])(\d+|[一二两三四五六七八九十])\s*(?:件|箱|[个只]箱|个货[箱物])/.exec(s)?.[1]
  return value?Number(value)||'零一二三四五六七八九十'.indexOf(value.replace('两','二')):0
}

function massFilter(s:string){
  const match=/(大于|超过|小于|低于|至少|不低于|不超过|至多)\s*(\d+(?:\.\d+)?)\s*(KG|千克|公斤|克|G)/.exec(s)
  if(!match)return
  const kg=Number(match[2])/(['克','G'].includes(match[3])?1000:1)
  const op=match[1]
  if(op==='大于'||op==='超过')return (mass:number)=>mass>kg
  if(op==='至少'||op==='不低于')return (mass:number)=>mass>=kg
  if(op==='至多'||op==='不超过')return (mass:number)=>mass<=kg
  return (mass:number)=>mass<kg
}

// Split before resolving the predicate. An earlier drop may have changed
// the slot, and the next batch still needs an actual inventory observation.
function condition(text:string){
  const found=/(?:如果|若)(?:货车)?(?:车厢|货架|货位)?\s*(S[1-4]|[A-D])\s*(?:位)?(已占用|被占用|有货|为空|空闲|是空的|未占用),?\s*(?:就|则)?([^。,;]+)[,;]?\s*否则([^。,;]+)/.exec(text)
  if(!found)return
  const [clause,slot,state,yes,no]=found
  return {prefix:text.slice(0,found.index),slot,occupied:/^(已占用|被占用|有货)$/.test(state),
    yes,no,tail:text.slice(found.index+clause.length)}
}

const detach=/卸下机械臂|拆下机械臂|拆臂|卸臂|卸载机械臂/
const home=/返航|返回起点|回到起点/
const keep=/(?:保留|保持安装的?)机械臂|(?:不要|不用|无需|禁止|不)(?:拆下机械臂|卸下机械臂|拆臂|卸臂|卸载机械臂)/g
const noHome=/(?:不要|不用|无需|禁止|不)(?:返航|返回起点|回到起点)/g

// Resolve each clause against a private copy of the preceding clause's stock.
// Only verified flight visits can commit changes to the real inventory.
export function readDeliveryGoal(text:string,initial=emptyRig()):DeliveryGoal|undefined{
  let s=normalize(text)
  if(!send.test(s)&&!/运输|运送|搬运|配送/.test(s))return
  if(!/货|机械臂|C\d{2}|箱|车厢|装车|入库|上架/.test(s))return
  const checks:Check[]=[]
  const excluded=new Set<string>()
  s=s.replace(/(?:除了?|(?:不要|禁止|不得)(?:移动|搬动|碰|动|搬运))\s*(C\d{2})\s*(?:以外|之外|外)?/g,(_,id)=>{
    excluded.add(id)
    return ''
  })
  const keepArm=!!s.match(keep),skipHome=!!s.match(noHome)
  s=s.replace(keep,'').replace(noHome,'')
  if(/不要|禁止/.test(s))return
  const branch=condition(s)
  if(!branch&&/如果|若/.test(s))return
  const parts=branch?(send.test(branch.prefix)?clauses(branch.prefix):[]):clauses(s)
  const ordered=/按[^。;]{0,60}顺序|依次|按序|顺次|先后|先搬|从[重轻]到[重轻]|升序|降序/.test(s)||
    parts.slice(1).some(p=>/^\s*(?:再|然后|接着|最后|随后)/.test(p))
  const goal:DeliveryGoal={initial,items:[],checks,ordered:!!branch||ordered&&!/(?:顺序|先后)不限|任意顺序|不分先后/.test(s),
    detach:detach.test(s),home:home.test(s),keep:keepArm,noHome:skipHome,stay:/停在最后(?:一个)?货位/.test(s)}
  const fail=(issue:string)=>({...goal,issue})
  const stock={...initial.places}
  let known=true
  let previous:Transfer[]=[]
  for(let index=0;index<parts.length+(branch?1:0);index++){
    let part=parts[index]
    if(branch&&index===parts.length){
      const occupied=Object.values(stock).includes(branch.slot)
      const after=goal.items.length
      const check=checks.find(c=>c.after===after&&c.query)
      if(check)Object.assign(check,{slot:branch.slot,occupied})
      else checks.push({after,query:true,slot:branch.slot,occupied})
      part=(branch.occupied===occupied?branch.yes:branch.no)+branch.tail
    }
    const verb=send.exec(part)??/[到至]/.exec(part)
    const before=verb?part.slice(0,verb.index):part,after=verb?part.slice(verb.index):''
    const source=kind(before),target=kind(after)
    const from:string[]=before.match(pad)??[],dest:string[]=after.match(pad)??[]
    const ids:string[]=part.match(cargo)??[]
    const returning=/原位|原(?:来)?的?货架位置|原货位/.test(after)
    if(returning&&previous.length&&!ids.length){
      const prior=/相反顺序|逆序|倒序/.test(before)?previous.slice().reverse():previous
      for(const item of prior){
        if(!item.id||!initial.places[item.id])return fail('无法确定原货位，请明确写出箱号和货位')
        ids.push(item.id)
      }
    }
    const lastId=previous.at(-1)?.id
    if(!ids.length&&lastId&&/同一|该箱|这[一只个]箱/.test(before))ids.push(lastId)
    const count=quantity(part)
    const filter=massFilter(before)
    const eligible=parcels.filter(o=>{
      const place=stock[o.id]
      return place&&!excluded.has(o.id)&&(!from.length||from.includes(place))&&
        (!source||slots[place]?.kind===source)&&(!filter||filter(o.mass_kg))
    })
    const heavy=/最重|从重到轻|重的先|(?:重量|质量)降序/.test(part)
    const light=/最轻|从轻到重|轻的先|(?:重量|质量)升序/.test(part)
    const sortById=/编号从小到大|编号升序|编号从大到小|编号降序/.test(part)
    const all=!ids.length&&!from.length&&(/所有|全部|全都|其余|剩下的/.test(before)||!!filter)
    if(!ids.length){
      if(heavy||light||sortById){
        const n=count||dest.length||(/最[重轻]/.test(before)?1:eligible.length)
        if(heavy||light)eligible.sort((a,b)=>(heavy?-1:1)*(a.mass_kg-b.mass_kg))
        else if(/编号从大到小|编号降序/.test(part))eligible.reverse()
        ids.push(...eligible.slice(0,n).map(p=>p.id))
      }else if(from.length){
        for(const slot of from){
          const box=eligible.find(o=>stock[o.id]===slot)
          if(!box)return fail(slot+' 没有符合条件的货物')
          ids.push(box.id)
        }
      }else if(initial.carrying&&!source&&!count&&!all)ids.push(initial.carrying)
    }
    if(returning&&!dest.length)dest.push(...ids.map(id=>initial.places[id]))
    const unknown=ids.find(id=>excluded.has(id)||!parcels.some(o=>o.id===id))
    if(unknown)return fail(unknown+' 不存在或要求保留，请核对箱号')
    const missing=dest.find(key=>!slots[key])
    if(missing)return fail('目标货位 '+missing+' 不存在')
    const sizes=[ids.length,from.length,dest.length,count,all?eligible.length:0]
    const n=Math.max(...sizes,1)
    if(n>parcels.length||sizes.some(len=>len&&len!==n)||new Set(ids).size!==ids.length||new Set(dest).size!==dest.length)
      return fail('箱数、箱号及货位数量不匹配，请逐箱指定取放位置')
    if(!ids.length&&eligible.length<n)return fail('来源中没有足够的可选货物')
    previous=[]
    for(let i=0;i<n;i++){
      const id=ids[i],to=dest[i]
      if(known&&id&&id!==initial.carrying&&!eligible.some(box=>box.id===id))
        return fail(id+' 不在指定来源或不符合筛选条件')
      if(to&&target&&slots[to].kind!==target)return fail(to+' 不属于指定的'+location(target))
      if(known&&to){
        const occupant=Object.keys(stock).find(key=>stock[key]===to)
        if(occupant&&(goal.ordered||!goal.items.length&&!ids.includes(occupant)&&ids.length))
          return fail(to+' 已由 '+occupant+' 占用，请先腾空该货位')
      }
      const item:Transfer={id,from:from[i],source,dest:to,target}
      if(!id&&(filter||excluded.size))item.allowed=eligible.map(p=>p.id)
      if(id&&to)stock[id]=to
      else known=false
      previous.push(item)
      goal.items.push(item)
    }
    const hold=/(?:悬停|停留)\s*(\d+(?:\.\d+)?)\s*秒/.exec(after)
    if(hold)checks.push({after:goal.items.length,hold:Number(hold[1])})
    if(/(?:重新|再次|再)(?:查询|查看|核对)(?:货物|库存)|复查库存/.test(after))checks.push({after:goal.items.length,query:true})
  }
  return goal
}

// Re-evaluate the accepted prefix plus the proposed batch. Nothing is consumed
// by a failed proposal. A load may end a batch, but only a drop earns credit.
export function verifyDelivery(goal:DeliveryGoal|undefined,missions:Mission[],more:boolean){
  if(!goal)return
  if(goal.issue)reject('goal',goal.issue)
  const pending=goal.items.slice()
  const delivered=new Map<string,string>()
  let rig=goal.initial
  let origin:string|undefined
  let lastDrop=-1,held=0
  function checkPause(at:number){
    if(!goal)return
    for(const check of goal.checks){
      if(check.after!==goal.items.length-pending.length)continue
      if(check.query&&!goal.observed?.some(index=>index>lastDrop&&index<=at)){
        const when=check.after?'第 '+check.after+' 次交付后':'首次取货前'
        reject('goal',when+(check.after?'必须重新读取库存。请将 run_plan 截至该次卸货并设置 more=true，收到新库存后再继续':'请先安装机械臂并调用 find_cargo 读取库存'))
      }
      if(check.slot){
        const stock=missions[lastDrop]?.handling?.after.places??goal.initial.places
        if(Object.values(stock).includes(check.slot)!==check.occupied)
          reject('goal',check.slot+' 的实测占用状态与分支条件不一致，停止后续搬运')
      }
      if(check.hold&&held<check.hold)
        reject('goal','第 '+check.after+' 次交付后需在货位原地悬停 '+check.hold+' 秒，请添加 hover 动作')
    }
  }
  for(const [i,m] of missions.entries()){
    if(goal.keep&&m.operation==='detachArm')reject('goal','要求保留机械臂，不能拆臂',i+1)
    if(goal.noHome&&m.operation==='home')reject('goal','要求留在现场，不能返航',i+1)
    if(m.operation==='hover'&&lastDrop>=0&&distance(m.target,missions[lastDrop].target)<.015)
      held=Math.max(held,m.hold)
    if(m.operation==='loadCargo'||m.operation==='unloadCargo'||m.operation==='detachArm'||m.operation==='home')
      checkPause(i)
    if(pending.length&&((goal.detach&&m.operation==='detachArm')||(goal.home&&m.operation==='home')))
      reject('goal','尚未交付 '+list(pending)+'，请在全部交付后再'+(m.operation==='home'?'返航':'拆臂'),i+1)
    if(!m.handling)continue
    const {action,after}=m.handling
    if(action.op==='loadCargo'||action.op==='unloadCargo'){
      const id=action.op==='loadCargo'?action.id:rig.carrying
      if(!id)reject('goal','没有实际夹持的货物',i+1)
      if(action.op==='loadCargo')origin=rig.places[id]
      const options=goal.ordered?pending.slice(0,1):pending
      const matches=options.filter(t=>(!t.id||t.id===id)&&(!t.from||t.from===origin)&&
        (!t.source||origin&&slots[origin].kind===t.source)&&(!delivered.has(id)||t.id===id)&&(!t.allowed||t.allowed.includes(id)))
      if(!matches.length){
        if(!pending.length)reject('goal','已完成全部指定交付，请勿额外搬运 '+id,i+1)
        reject('goal',(goal.ordered?'下一件应为 ':'待交付 ')+list(options)+'，请核对 '+id+' 的箱号和来源',i+1)
      }
      if(action.op==='unloadCargo'){
        const dest=action.destination
        const item=matches.find(t=>(!t.dest||t.dest===dest)&&(!t.target||slots[dest].kind===t.target))
        if(!item||dest===origin||after.places[id]!==dest||after.carrying)
          reject('goal',id+' 不能交付到 '+dest+'，请核对 '+list(matches),i+1)
        pending.splice(pending.indexOf(item),1)
        delivered.set(id,dest)
        lastDrop=i
        held=0
      }
    }
    rig=after
  }
  if(more)return
  if(pending.length)reject('goal','尚未交付 '+list(pending)+'。分批执行时请设置 more=true')
  checkPause(missions.length)
  for(const [id,dest] of delivered){
    if(rig.places[id]!==dest)reject('goal',id+' 最终未放在 '+dest)
  }
  if(goal.detach&&rig.attached)reject('goal','交货后还须卸下机械臂')
  if(goal.keep&&!rig.attached)reject('goal','交货后还须保留机械臂')
  if(goal.stay&&distance(missions.at(-1)!.target,missions[lastDrop].target)>.015)reject('goal','交货后须停在最后一个货位')
  if(goal.home&&missions.at(-1)?.operation!=='home')reject('goal','交货后还须返回起点')
}
