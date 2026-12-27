import * as T from 'three/webgpu'
import { random } from './world.ts'

// Normalized bed coordinates, heights in metres. Keep the perimeter below
// the kerb while the centre rises around the trunk's root flare.
export function soilHeight(x:number,z:number){
  const r2=x*x+z*z
  const edge=Math.max(0,1-4*r2)
  const lump=.014*Math.sin(23*x+6*z)*Math.cos(31*z-5*x)+.008*Math.sin(49*x+28*z)
  return .076+edge*(.155*Math.exp(-16*r2)+.026+lump)
}

export function soilGeometry(){
  const mesh=new T.PlaneGeometry(1,1,16,16).rotateX(-Math.PI/2)
  const vertices=mesh.getAttribute('position')
  for(let i=0;i<vertices.count;i++)vertices.setY(i,soilHeight(vertices.getX(i),vertices.getZ(i)))
  mesh.computeVertexNormals()
  return mesh
}

// One shared colour and normal map for all beds. Accumulate coarse damp
// patches and smaller clods before adding the grain and grit.
export function soilMaterial(){
  const n=512,rng=random(5734),height=new Float32Array(n*n)
  for(const step of [64,32,16,8,4,2]){
    const stride=n/step+1
    const grid=Float32Array.from({length:stride*stride},()=>rng()-.5)
    for(let y=0;y<n;y++){
      const row=Math.floor(y/step)*stride,t=(y%step)/step
      for(let x=0;x<n;x++){
        const i=row+Math.floor(x/step),s=(x%step)/step
        height[y*n+x]+=(1-t)*((1-s)*grid[i]+s*grid[i+1])+t*((1-s)*grid[i+stride]+s*grid[i+stride+1])
      }
    }
  }
  const rgb=new Uint8ClampedArray(n*n*4),normals=new Uint8ClampedArray(n*n*4)
  for(let i=0;i<height.length;i++)height[i]+=rng()-.5
  for(let y=0;y<n;y++)for(let x=0;x<n;x++){
    const i=y*n+x
    const dx=height[x?i-1:i]-height[x<n-1?i+1:i]
    const dy=height[y?i-n:i]-height[y<n-1?i+n:i]
    const scale=127/Math.hypot(dx,dy,1.6)
    normals.set([128+dx*scale,128+dy*scale,128+1.6*scale,255],i*4)
    const u=x/n-.5,v=y/n-.5
    const margin=Math.min(1,(.5-Math.max(Math.abs(u),Math.abs(v)))*16)
    const contact=.63+.37*margin-.56*Math.exp(-28*(u*u+v*v))
    const light=(134+height[i]*48+(dx+dy)*9)*contact
    const chip=rng()<.019?55:0
    rgb.set([light+chip,light*.68+chip,light*.445+chip,255],i*4)
  }
  function map(data:Uint8ClampedArray){
    const tex=new T.DataTexture(new Uint8Array(data.buffer),n,n)
    tex.generateMipmaps=true
    tex.minFilter=T.LinearMipmapLinearFilter
    tex.magFilter=T.LinearFilter
    tex.anisotropy=4
    tex.needsUpdate=true
    return tex
  }
  const color=map(rgb)
  color.colorSpace=T.SRGBColorSpace
  return new T.MeshStandardMaterial({map:color,normalMap:map(normals),roughness:1})
}

// Cross sections widen into fluted roots as they descend below the soil.
// Radius is a multiple of the trunk radius. Height stays in metres.
export function rootFlare(){
  const rings=[[.66,.62,0],[.49,.89,.035],[.36,1,.142],[.255,1.09,.38],
    [.193,1.17,.84],[.137,1.26,1.34],[.089,1.32,2.05],[.025,1.56,2.53]]
  const mesh=new T.CylinderGeometry(1,1,1,56,rings.length-1,true)
  const pos=mesh.getAttribute('position')
  for(let i=0;i<pos.count;i++){
    const [y,core,spread]=rings[Math.floor(i/57)]
    const angle=Math.atan2(pos.getX(i),pos.getZ(i))
    const a=angle+y*.53*Math.sin(angle*3)
    const crest=(.5+.5*Math.cos(7*a+.9*Math.sin(3*a)))**3
    const radius=core+spread*crest*(.85+.15*Math.sin(4*a))
    pos.setXYZ(i,Math.sin(angle)*radius,y,Math.cos(angle)*radius)
  }
  mesh.computeVertexNormals()
  return mesh
}

export function grassClump(){
  const rand=random(715),vertices:number[]=[],colors:number[]=[]
  for(let i=0;i<26;i++){
    const a=i*2.4,x=Math.sin(a),z=Math.cos(a),r=.055*rand()
    const h=.055+.18*rand(),lean=.036+rand()*.13,w=.004+rand()*.008
    const ax=x*r,az=z*r,bx=x*(r+lean*.32),bz=z*(r+lean*.32)
    const p=[ax-z*w,0,az+x*w],q=[ax+z*w,0,az-x*w]
    const u=[bx-z*w*.61,h*.68,bz+x*w*.61],v=[bx+z*w*.61,h*.68,bz-x*w*.61]
    vertices.push(...p,...q,...u,...u,...q,...v,...u,...v,x*(r+lean),h,z*(r+lean))
    const tint=.45+.55*rand()
    for(const light of [.24,.24,.73,.73,.24,.73,.73,.73,1])
      colors.push(tint*light,tint*light,tint*light)
  }
  const mesh=new T.BufferGeometry()
  mesh.setAttribute('position',new T.Float32BufferAttribute(vertices,3))
  mesh.setAttribute('color',new T.Float32BufferAttribute(colors,3))
  mesh.computeVertexNormals()
  return mesh
}
