import { emptyRig, freeSlots, slots, placeLabel, type Rig, type SlotKind } from './logistics.ts'
import { motionExamples } from './motionExamples.ts'

// Both editors use the same live inventory. The example specifies where to
// look, but the choice of item still depends on the actual find_cargo result.
export function deliveryExample(source:SlotKind,rig:Rig=emptyRig()){
  const dest=freeSlots(rig).find(key=>slots[key].kind!==source)
  const from=source==='shelf'?'仓库货架':'货车车厢'
  if(!dest)return {error:(source==='shelf'?'车厢':'货架')+'没有空位'}
  if(!rig.carrying&&!Object.values(rig.places).some(key=>slots[key].kind===source))
    return {error:from+'没有待取货物'}
  const instruction=(rig.attached?'':'安装机械臂，')+
    (rig.carrying?'把当前夹持的 '+rig.carrying:'查询货物，把'+from+'里最重的一件')+
    '放入'+placeLabel(dest)+'，卸下机械臂并返航。'
  const program=[
    ...rig.attached?[]:['attachArm()'],
    ...rig.carrying?[]:['const items = findCargo().filter(o => o.kind === "'+source+'")',
      'loadCargo(items.sort((a,b) => b.mass_kg - a.mass_kg)[0])'],
    'unloadCargo("'+dest+'")','detachArm()','home()'
  ].join('\n')
  return {instruction,program}
}

export function bindExamples(input:HTMLTextAreaElement,flights:HTMLSelectElement,buttons:HTMLButtonElement[],
  rig:()=>Rig|undefined,kind:'instruction'|'program',notify:(message?:string)=>void,description?:HTMLElement){
  const titles=buttons.map(b=>b.textContent)
  const restore=kind==='program'?'还原任务':'还原指令'
  const placeholder=new Option('飞行示例','')
  flights.add(placeholder)
  for(const option of motionExamples)if(option[kind])flights.add(new Option(option.title,option.id))
  let saved:{value:string,description?:string}|undefined
  function update(active=-1){
    buttons.forEach((b,j)=>b.textContent=j===active?restore:titles[j])
    if(active!==buttons.length)flights.value=''
    placeholder.text=flights.value?restore:'飞行示例'
  }
  function fill(value?:string,index=-1,caption?:string){
    if(value===undefined){
      input.value=saved?.value??input.value
      if(description&&saved?.description!==undefined)description.textContent=saved.description
      saved=undefined
    }else{
      saved??={value:input.value,description:description?.textContent??undefined}
      input.value=value
      if(description)description.textContent=caption??'自定义任务'
    }
    active=index
    update(index)
    notify()
  }
  let active=-1
  // Editing a preset makes it the new draft. Switching between unedited
  // examples still preserves the original text across both selectors.
  input.addEventListener('input',()=>{
    saved=undefined;active=-1;update()
    if(description)description.textContent=input.value.trim()?'自定义任务 · 可先预演，确认后再开始。':'请选择示例或自定义任务。'
  })
  flights.onchange=()=>{
    if(input.readOnly)return
    const option=motionExamples.find(o=>o.id===flights.value)
    if(option)fill(option[kind],buttons.length,option.instruction)
    else fill()
  }
  buttons.forEach((button,i)=>{
    button.onclick=()=>{
      if(input.readOnly)return
      if(active===i)fill()
      else{
        const example=deliveryExample(i===0?'shelf':'truck',rig())
        if(example.error!==undefined){notify(example.error);return}
        fill(example[kind],i,example.instruction)
      }
    }
  })
}
