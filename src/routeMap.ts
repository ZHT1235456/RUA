import type { Experiment } from './experiment.ts'
import { START, type Park, type V } from './world.ts'
import { drawMotion } from './trajectory.ts'

// North-up plan of the central logistics block. Draw only on pause, with
// committed waypoints for the current leg and a dashed forecast for later ones.
export function drawRouteMap(canvas:HTMLCanvasElement,world:Park,exp:Experiment){
  const c=canvas.getContext('2d')!
  const {flight:f,patrol}=exp
  const sites=patrol.missions
  const extent=[START,f.p,...sites.map(s=>s.target),...patrol.motions.flatMap(m=>m.knots)]
  const leftE=Math.min(-30,...extent.map(p=>p[0])),rightE=Math.max(30,...extent.map(p=>p[0]))
  const south=Math.min(-4,...extent.map(p=>p[2])),north=Math.max(40,...extent.map(p=>p[2]))
  const w=344,h=172,scale=Math.min(3.52,260/(rightE-leftE),138/(north-south))
  const x=(east:number)=>177+(east-(leftE+rightE)/2)*scale
  const y=(n:number)=>86-(n-(north+south)/2)*scale
  const ink='#fafafa',outline='#141414'
  c.setTransform(canvas.width/w,0,0,canvas.height/h,0,0)
  c.clearRect(0,0,w,h)
  c.lineWidth=.75;c.lineCap='butt';c.lineJoin='miter'
  c.strokeStyle='#ffffff11'
  c.beginPath()
  for(let k=-55;k<55;k+=5){
    c.moveTo(x(k),0);c.lineTo(x(k),h)
    c.moveTo(0,y(k));c.lineTo(w,y(k))
  }
  c.stroke()
  for(const tile of world.tiles)for(const p of tile.parts){
    if(p.kind==='tree'||p.kind==='dock'||(p.kind==='container'&&p.y>0))continue
    const roof=p.kind==='roof'||p.kind==='bridge'
    const left=x(p.x-p.w/2),top=y(p.z+p.d/2)
    if(top>h||left>w)continue
    c.fillStyle=roof?'#ffffff16':p.kind==='road'?'#0000004a':'#ffffff0c'
    c.strokeStyle=roof?'#ffffff36':'#ffffff20'
    c.fillRect(left,top,p.w*scale,p.d*scale)
    c.strokeRect(left,top,p.w*scale,p.d*scale)
  }
  function line(points:V[],color:string,size:number,dashes:number[]=[]){
    c.strokeStyle=color;c.lineWidth=size;c.setLineDash(dashes)
    c.beginPath()
    for(const p of points)c.lineTo(x(p[0]),y(p[2]))
    c.stroke();c.setLineDash([])
  }
  function dot(p:V,r:number,color:string){
    c.fillStyle=color;c.beginPath();c.arc(x(p[0]),y(p[2]),r,0,Math.PI*2);c.fill()
  }
  c.lineCap='round';c.lineJoin='round'
  if(patrol.active&&patrol.current!==null){
    let origin=sites[patrol.current].target
    for(const index of patrol.forecast.slice(1,9)){
      const end=sites[index].target
      const motion=patrol.motions[index]
      const path=motion?drawMotion(motion):f.air.benchmarkRoute(origin,end)
      if(path.length)line([motion?.knots[0]??origin,...path],'#ffffffa6',1.3,[3,4])
      origin=end
    }
    line([f.p,...f.route],ink,1.6,[4,4])
  }
  const track:V[]=exp.samples.map(row=>[row[1],row[2],row[3]])
  line([...track,f.p],f.strokes.length?'#ffffff65':ink,f.strokes.length?1:2)
  for(const stroke of f.strokes)line(stroke,ink,2)
  dot(START,3.5,ink);dot(START,2,outline)
  c.font='600 11px "Segoe UI",sans-serif';c.textBaseline='middle'
  for(const index of patrol.requested){
    if(f.strokes.length&&sites[index].trace)continue
    const {target:p,name}=sites[index]
    const current=patrol.current===index,done=patrol.visited.includes(index)
    const color=done||current?ink:'#dedede'
    if(current)dot(p,10,'#ffffff35')
    dot(p,4.7,color);dot(p,3,done?ink:outline)
    // Keep the code clear of the moving heading arrow, even on approach.
    if(sites.length>10&&!current)continue
    const dy=0
    let dx=14
    const arrowX=x(f.p[0])-x(p[0]),arrowY=y(f.p[2])-y(p[2])
    if(Math.abs(arrowY-dy)<15&&Math.abs(arrowX-1.5*dx)<20)dx=-dx
    c.textAlign=dx<0?'right':'left'
    c.strokeStyle='#000a';c.lineWidth=2.8;c.fillStyle=color
    c.strokeText(name,x(p[0])+dx,y(p[2])+dy)
    c.fillText(name,x(p[0])+dx,y(p[2])+dy)
  }
  c.save()
  c.translate(x(f.p[0]),y(f.p[2]));c.rotate(f.yaw)
  c.shadowColor='#0006';c.shadowBlur=6
  c.fillStyle=ink;c.strokeStyle=outline;c.lineWidth=1.5
  c.beginPath();c.moveTo(0,-10);c.lineTo(7,7);c.lineTo(0,4);c.lineTo(-7,7);c.closePath()
  c.fill();c.stroke();c.restore()
}
