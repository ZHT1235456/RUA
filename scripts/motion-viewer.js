'use strict'
const $=id=>document.getElementById(id)
const {items,solids}=JSON.parse($('telemetry').textContent)
const ns='http://www.w3.org/2000/svg'
const line='#202224',light='#dfe2e4',warn='#b3351e'
const show=(id,value)=>{$(id).textContent=value}
const minmax=a=>[Math.min(...a),Math.max(...a)]
const labels={local:'本地参考计划',before:'DeepSeek 修复前',after:'DeepSeek 修复后'}
let selected,record,instant=0,playing=false,frame,stamp
let updateMap,updateSpeed,updateHeight
function svg(root,type,attrs={},label){
  const e=document.createElementNS(ns,type)
  for(const [key,value] of Object.entries(attrs))e.setAttribute(key,value)
  if(label!==undefined)e.textContent=label
  root.append(e)
  return e
}
function button(root,text,click,pressed){
  const el=document.createElement('button')
  el.type='button'
  el.textContent=text
  if(pressed!==undefined)el.setAttribute('aria-pressed',pressed)
  el.onclick=click
  root.append(el)
  return el
}
function points(array,x,y){return array.map((p,i)=>x(p,i).toFixed(2)+','+y(p,i).toFixed(2)).join(' ')}
function drawMap(){
  const root=$('map'),a=record.track
  root.replaceChildren()
  const [x0,x1]=minmax(a.map(p=>p[0])),[z0,z1]=minmax(a.map(p=>p[2]))
  const scale=Math.min(388/Math.max(x1-x0,10),242/Math.max(z1-z0,10))
  const X=x=>240+(x-(x1+x0)/2)*scale,Z=z=>157-(z-(z0+z1)/2)*scale
  const x=p=>X(p[0]),z=p=>Z(p[2])
  const grid=[1,2,5,10,20,50].find(n=>scale*n>=35)??100
  const blocks=svg(root,'g',{fill:'#e6e8e9'})
  const local=solids.filter(([x0,,z0,x1,,z1])=>X(x1)>0&&X(x0)<480&&Z(z0)>0&&Z(z1)<326)
  const boxes=local.map(([x0,y0,z0,x1,y1,z1])=>({
    lo:y0,hi:y1,rect:svg(blocks,'rect',{x:X(x0),y:Z(z1),width:(x1-x0)*scale,height:(z1-z0)*scale})
  }))
  const gridLines=svg(root,'g',{stroke:light,'stroke-width':.65})
  for(let x=Math.floor((x0-260/scale)/grid)*grid;X(x)<480;x+=grid)
    if(X(x)>0)svg(gridLines,'line',{x1:X(x),x2:X(x),y1:0,y2:326})
  for(let z=Math.floor((z0-180/scale)/grid)*grid;Z(z)>0;z+=grid)
    if(Z(z)<326)svg(gridLines,'line',{x1:0,x2:480,y1:Z(z),y2:Z(z)})
  svg(root,'path',{d:'M27 42V17l-4 9 4-3 4 3-4-9',stroke:line,fill:line})
  svg(root,'text',{x:20,y:59},'北')
  svg(root,'path',{d:'M19 299v5h'+(grid*scale)+'v-5',stroke:line,fill:'none'})
  svg(root,'text',{x:25+grid*scale,y:308},grid+' m')
  const bad=record.issues.includes('覆盖几何')
  const route=points(a,x,z)
  svg(root,'polyline',{points:route,stroke:'#9da3a7','stroke-width':2.25,fill:'none'})
  const progress=svg(root,'polyline',{points:route,stroke:bad?warn:line,'stroke-width':3,fill:'none','stroke-linejoin':'round'})
  const lengths=[0]
  for(let i=1;i<a.length;i++)lengths.push(lengths[i-1]+Math.hypot(x(a[i])-x(a[i-1]),z(a[i])-z(a[i-1])))
  for(const stop of record.stops){
    svg(root,'circle',{cx:x(stop.point),cy:z(stop.point),r:4,fill:'white',stroke:line,'stroke-width':1.2})
  }
  const marker=svg(root,'g')
  svg(marker,'circle',{r:8,fill:'white',stroke:line,'stroke-width':2})
  svg(marker,'circle',{r:4,fill:line})
  let altitude
  return (p,i)=>{
    marker.setAttribute('transform','translate('+x(p)+' '+z(p)+')')
    progress.setAttribute('stroke-dasharray',lengths[i]+' '+(lengths.at(-1)+5))
    if(p[1]!==altitude){
      for(const b of boxes)b.rect.style.display=b.lo<=p[1]&&b.hi>=p[1]?'':'none'
      altitude=p[1]
    }
  }
}
function plot(id,axis,limit){
  const root=$(id),a=record.track
  root.replaceChildren()
  const height=axis===1,cap=record.cap
  const maximum=Math.max(height?record.height:record.peak,limit??0,1)
  const step=maximum>10?5:1,top=Math.ceil(maximum/step)*step
  const X=t=>29+337*t/record.seconds,Y=n=>109-96*n/top
  const path=points(a,(_p,i)=>X(i/10),p=>Y(p[axis]))
  for(const v of [0,top/2,top]){
    svg(root,'line',{x1:29,x2:366,y1:Y(v),y2:Y(v),stroke:light})
    svg(root,'text',{x:23,y:Y(v)+4,'text-anchor':'end'},v)
  }
  svg(root,'text',{x:29,y:129},'0 s')
  svg(root,'text',{x:366,y:129,'text-anchor':'end'},record.seconds.toFixed(1)+' s')
  for(const [i,s] of record.stops.entries()){
    if(!height&&cap?.[i]){
      svg(root,'line',{x1:X(record.stops[i-1]?.t??0),x2:X(s.t),y1:Y(cap[i]),y2:Y(cap[i]),stroke:line,'stroke-dasharray':'4 3'})
    }
    svg(root,'line',{x1:X(s.t),x2:X(s.t),y1:13,y2:109,stroke:light,'stroke-dasharray':'2 3'})
  }
  const over=limit&&maximum>limit+.001
  if(limit)svg(root,'line',{x1:29,x2:366,y1:Y(limit),y2:Y(limit),stroke:over?warn:line,'stroke-dasharray':'4 3'})
  svg(root,'polyline',{points:path,stroke:over?warn:line,'stroke-width':1.8,fill:'none'})
  const cursor=svg(root,'line',{y1:10,y2:110,stroke:'#909090'})
  const bead=svg(root,'circle',{r:4,fill:line,stroke:'white','stroke-width':1.25})
  root.onclick=e=>{
    const loc=new DOMPoint(e.clientX,e.clientY).matrixTransform(root.getScreenCTM().inverse())
    pause()
    seek((loc.x-29)*record.seconds/337)
  }
  return (p,i)=>{
    const x=X(i/10)
    cursor.setAttribute('x1',x)
    cursor.setAttribute('x2',x)
    bead.setAttribute('cx',x)
    bead.setAttribute('cy',Y(p[axis]))
    show(id+'-value',p[axis].toFixed(2)+(limit?'　上限 '+limit:''))
  }
}
function seek(t){
  instant=Math.max(0,Math.min(t,record.seconds))
  const i=Math.min(Math.round(instant*10),record.track.length-1)
  const p=record.track[i]
  updateMap(p,i)
  updateHeight(p,i)
  updateSpeed(p,i)
  $('time').value=instant
  const leg=record.stops[p[4]]
  show('position','东 '+p[0].toFixed(2)+' m　高 '+p[1].toFixed(2)+' m　北 '+p[2].toFixed(2)+' m'+(leg?'　·　'+leg.title:''))
  show('clock',instant.toFixed(1)+' / '+record.seconds.toFixed(1)+' s')
}
function pause(){
  if(frame)cancelAnimationFrame(frame)
  playing=false
  show('play','播放')
}
function advance(now){
  if(!playing)return
  seek(instant+Math.min(100,now-stamp)/1000*Number($('rate').value))
  stamp=now
  if(instant>=record.seconds)pause()
  else frame=requestAnimationFrame(advance)
}
function list(){
  const query=$('filter').value.trim().toLowerCase()
  const container=$('list')
  container.replaceChildren()
  let last=''
  for(const c of items){
    if(!(c.text+c.title+c.category+c.id).toLowerCase().includes(query))continue
    if(c.category!==last){
      const h=document.createElement('h2')
      h.textContent=c.category
      container.append(h)
      last=c.category
    }
    const b=button(container,c.title,()=>select(c.id),c===selected)
    if(c.runs.before||c.runs.after){
      const chip=document.createElement('span')
      chip.textContent=c.runs.before?'对照':c.runs.after.pass?'实测':'中断'
      b.append(chip)
    }
  }
  if(!last)show('list','未找到匹配的指令')
}
function select(id,source){
  pause()
  selected=items.find(c=>c.id===id)??items.find(c=>c.id==='survey')
  const item=selected
  const mode=source??(item.runs.after?.pass?'after':'local')
  record=item.runs[mode]
  if(location.hash!=='#'+item.id)location.hash=item.id
  const oldScroll=$('list').scrollTop,oldLeft=$('list').scrollLeft
  list()
  $('list').scrollTop=oldScroll
  $('list').scrollLeft=oldLeft
  show('category',item.category+'　/　'+String(items.indexOf(item)+1).padStart(2,'0'))
  show('title',item.title)
  show('instruction',item.text)
  show('copy','复制指令')
  $('tabs').replaceChildren()
  for(const s of Object.keys(item.runs))button($('tabs'),labels[s],()=>select(item.id,s),mode===s)
  const partial=mode==='after'&&!record.pass
  show('outcome',record.pass?'核对通过':partial?'请求额度用完，未完成':record.issues.join(' · '))
  $('outcome').className=record.pass?'':'warning'
  show('duration',record.seconds.toFixed(2))
  show('distance',record.distance.toFixed(1))
  show('peak',record.peak.toFixed(2))
  show('margin',record.clearance.toFixed(2))
  $('peak').className=item.speed&&record.peak>item.speed+.001?'warning':''
  $('time').max=record.seconds
  $('stops').replaceChildren()
  record.stops.forEach((s,i)=>{
    const b=button($('stops'),(i+1)+'　'+s.title+'　·　'+s.held+' s',()=>{pause();seek(s.t)})
    b.title='['+s.point.join(', ')+']　'+s.t+' 秒'
  })
  const notes=[]
  const pat=record.pattern
  if(pat?.turns!==undefined)notes.push('有效绕飞约 '+pat.turns.toFixed(2)+' 圈')
  if(pat?.deviation!==undefined)notes.push('最大偏离 '+pat.deviation.toFixed(3)+' m')
  if(record.locked)notes.push('镜头锁定 '+record.locked+' / '+record.trackingTicks+' 步')
  if(record.branch)notes.push(record.branch.visible.includes('truck')?'首个视野检测到货车':'首个视野未检出货车')
  if(record.cap)notes.push('去程和回程限速分别为 '+record.cap.join('、')+' m/s')
  if(partial)notes.push('实测记录止于第二站。参考计划另行验证了复查和返航。')
  show('explain',notes.join('　·　'))
  show('tools',record.tools.join(' → '))
  updateMap=drawMap()
  updateHeight=plot('alt',1,item.ceiling)
  updateSpeed=plot('speed',3,item.speed)
  seek(0)
}
$('filter').oninput=list
$('time').oninput=e=>{pause();seek(Number(e.target.value))}
$('play').onclick=()=>{
  if(playing)return pause()
  if(instant>=record.seconds)seek(0)
  playing=true
  show('play','暂停')
  stamp=performance.now()
  frame=requestAnimationFrame(advance)
}
$('copy').onclick=async()=>{
  try{
    await navigator.clipboard.writeText(selected.text)
    show('copy','已复制')
  }catch{
    const range=document.createRange()
    range.selectNodeContents($('instruction'))
    getSelection().removeAllRanges()
    getSelection().addRange(range)
    show('copy','已选中，请复制')
  }
}
window.addEventListener('hashchange',()=>{
  if(location.hash.slice(1)!==selected.id)select(location.hash.slice(1))
})
select(location.hash.slice(1))
