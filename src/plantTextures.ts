import * as T from 'three/webgpu'
import { random } from './world.ts'

// A single cutout texture represents a leafy branch. All variation in the tree
// comes from its branching, spray orientation, scale and per-instance colour.
export function leafSpray(){
  const c=document.createElement('canvas')
  c.width=c.height=512
  const p=c.getContext('2d')!,rng=random(703)
  p.lineCap='round'
  function leaf(x:number,y:number,angle:number,size:number,shade:number){
    p.save()
    p.translate(x,y);p.rotate(angle)
    const w=size*(.21+rng()*.12)
    const tint=Math.min(255,Math.round(shade+55*rng()))
    p.fillStyle='rgb('+tint+','+tint+','+Math.round(tint*.87)+')'
    p.beginPath()
    p.moveTo(0,0);p.bezierCurveTo(-w,-size*.38,-w*1.2,-size*.58,0,-size)
    p.bezierCurveTo(w*1.25,-size*.67,w,-size*.24,0,0)
    p.fill()
    p.strokeStyle='rgba(250,250,230,.36)'
    p.lineWidth=1.1
    p.beginPath();p.moveTo(0,0);p.lineTo(.2*w,-size*.8);p.stroke()
    p.restore()
  }
  function twig(x:number,y:number,X:number,Y:number,width:number){
    p.strokeStyle=width>3?'#796554':'#888362'
    p.lineWidth=width
    p.beginPath();p.moveTo(x,y);p.lineTo(X,Y);p.stroke()
  }
  twig(255,510,248,252,9);twig(248,252,268,50,4)
  for(let k=0;k<19;k++){
    const s=k%2?1:-1,t=k/19
    const x=255+(rng()-.5)*14,y=434-345*t
    const dx=s*(106+54*Math.sin(Math.PI*t))*(1-.57*t*t)*(.76+.36*rng())
    const dy=-(32+65*rng())*(1-.48*t*t)
    twig(x,y,x+dx,y+dy,3.6)
    for(let j=0;j<6;j++){
      const u=.13+j*.166,xx=x+u*dx,yy=y+u*dy
      const az=s*(.46+rng()*.58)+(j%2?.82:-.82)
      const len=22+24*rng()
      const X=xx+len*Math.sin(az),Y=yy-len*Math.cos(az)
      twig(xx,yy,X,Y,2)
      for(let m=0;m<5;m++){
        const f=.24+m*.17
        leaf(xx+(X-xx)*f,yy+(Y-yy)*f,az+(m%2?1:-1)*(.41+rng()),18+rng()*22,137+u*43+t*38)
      }
    }
  }
  const map=new T.CanvasTexture(c)
  map.colorSpace=T.SRGBColorSpace
  map.anisotropy=4
  return map
}

// Bake the same sprigs into one irregular silhouette for the farthest tiles.
export function distantCrown(spray:HTMLCanvasElement){
  const c=document.createElement('canvas')
  c.width=c.height=384
  const p=c.getContext('2d')!,rng=random(537)
  for(let i=0;i<55;i++){
    const a=i*2.4,r=Math.sqrt(rng())*128,s=102+rng()*56
    p.save()
    p.translate(192+r*Math.sin(a)*(1-.22*Math.cos(a)),194-r*Math.cos(a))
    p.rotate(a+rng()-.5)
    p.drawImage(spray,-s/2,-s*.44,s,s)
    p.restore()
  }
  p.globalCompositeOperation='source-atop'
  const light=p.createLinearGradient(0,0,0,384)
  light.addColorStop(0,'#fafbe72b')
  light.addColorStop(.48,'#27322212')
  light.addColorStop(1,'#142010aa')
  p.fillStyle=light;p.fillRect(0,0,384,384)
  const map=new T.CanvasTexture(c)
  map.colorSpace=T.SRGBColorSpace
  return map
}

export function treeBark(){
  const c=document.createElement('canvas')
  c.width=128;c.height=256
  const p=c.getContext('2d')!,rng=random(162)
  p.fillStyle='#c4bfc1';p.fillRect(0,0,128,256)
  for(let i=0;i<760;i++){
    let x=rng()*128,y=rng()*295-39
    p.strokeStyle=i%3?'#5846334e':'#f8f1e689'
    p.lineWidth=.35+3*rng()
    p.beginPath();p.moveTo(x,y)
    for(let j=0;j<6;j++)p.lineTo(x+=rng()*2-1,y+=rng()*9)
    p.stroke()
  }
  const map=new T.CanvasTexture(c)
  map.colorSpace=T.SRGBColorSpace
  return map
}
