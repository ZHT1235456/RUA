import * as T from 'three/webgpu'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { grassClump, rootFlare, soilGeometry } from './soil.ts'
import type { Library } from './materials'
import type { V } from './world.ts'

const cube=new T.BoxGeometry()
const roller=new T.CylinderGeometry(.5,.5,1,12)
const leaf=new T.PlaneGeometry()
const soil=soilGeometry()
const grass=grassClump(),flare=rootFlare()
const enamel=new RoundedBoxGeometry(1,1,1,1,.115)
const ring=new T.TorusGeometry(.45,.05,4,16).rotateX(Math.PI/2)
const bark=new T.CylinderGeometry(.29,.5,1,7,1,true)
const rubber=new T.LatheGeometry([
  [.265,-.49],[.375,-.5],[.452,-.455],[.495,-.34],
  [.5,-.17],[.484,-.14],[.5,-.11],[.5,.11],[.484,.14],[.5,.17],
  [.495,.34],[.452,.455],
  [.375,.5],[.265,.49],[.265,-.49]
].map(([r,y])=>new T.Vector2(r,y)),16)
// Bow the leaf sprays so a branch also has visible depth from above.
const foliage=new T.PlaneGeometry(1,1,2,2)
const frond=foliage.getAttribute('position')
for(let i=0;i<frond.count;i++){
  const u=frond.getX(i),v=frond.getY(i)
  frond.setZ(i,.13-.4*u*u-.3*v*v-.11*v)
}
foliage.computeVertexNormals()
const flat=new T.PlaneGeometry()
const unitY=new T.Vector3(0,1,0)
const mat=new T.Matrix4(),size=new T.Vector3(),origin=new T.Vector3(),direction=new T.Vector3()
const rot=new T.Quaternion(),angles=new T.Euler()
const tint=new T.Color()
const geometries={finish:cube,plain:cube,glazing:cube,paint:cube,soft:flat,cladding:cube,roller,leaf,enamel,
  ring,bark,rubber,foliage,soil,grass,flare,soilBase:flat}
type Bucket=keyof typeof geometries
type Run={matrices:number[],colors:number[]}
const shared=new Set<T.BufferGeometry>(Object.values(geometries))
export class Batch {
  private runs=new Map<Bucket,Run>()
  private labels:number[]=[]
  private uv:number[]=[]
  private push(name:Bucket,c:number){
    let b=this.runs.get(name)
    if(!b){b={matrices:[],colors:[]};this.runs.set(name,b)}
    mat.compose(origin,rot,size)
    mat.toArray(b.matrices,b.matrices.length)
    tint.setHex(c)
    b.colors.push(tint.r,tint.g,tint.b)
  }
  // Box, wheel, light and trim coordinates use centres.
  box(x:number,y:number,z:number,w:number,h:number,d:number,c:number,name:Bucket='finish',rx=0,ry=0,rz=0){
    origin.set(x,y,-z);size.set(w,h,d)
    if(rx||ry||rz)rot.setFromEuler(angles.set(rx,ry,rz,name==='foliage'?'YXZ':'XYZ'))
    else rot.identity()
    this.push(name,c)
  }
  beam(a:V,b:V,t:number,c:number,round:boolean|'bark'=false){
    origin.set((a[0]+b[0])/2,(a[1]+b[1])/2,-(a[2]+b[2])/2)
    direction.set(b[0]-a[0],b[1]-a[1],a[2]-b[2])
    size.set(t,direction.length(),t)
    rot.setFromUnitVectors(unitY,direction.normalize())
    this.push(round==='bark'?'bark':round?'roller':'plain',c)
  }
  shade(x:number,z:number,w:number,d:number,y=.025){
    origin.set(x,y,-z);size.set(w,d,1)
    rot.setFromEuler(angles.set(-Math.PI/2,0,0,'XYZ'))
    this.push('soft',0xffffff)
  }
  sign(n:number,x:number,y:number,z:number,w:number,h:number,facing:'front'|'west'|'east'|'rear'='front'){
    const dx=facing==='front'?1:facing==='rear'?-1:0
    const dz=facing==='west'?1:facing==='east'?-1:0
    for(const [u,v] of [[0,0],[1,0],[1,1],[0,0],[1,1],[0,1]]){
      this.labels.push(x+dx*(u-.5)*w,y+(v-.5)*h,-z+dz*(u-.5)*w)
      this.uv.push((n%4+.01+u*.98)/4,1-(Math.floor(n/4)+.025+(1-v)*.95)/12)
    }
  }
  finish(lib:Library){
    const group=new T.Group()
    for(const [key,run] of this.runs){
      const material=key==='roller'||key==='ring'||key==='soilBase'?lib.plain:key==='flare'?lib.bark:lib[key]
      const mesh=new T.InstancedMesh(geometries[key],material,run.colors.length/3)
      mesh.name=key
      mesh.instanceMatrix.array.set(run.matrices)
      mesh.instanceColor=new T.InstancedBufferAttribute(new Float32Array(run.colors),3)
      mesh.castShadow=key!=='paint'&&key!=='soft'&&key!=='glazing'&&key!=='leaf'&&key!=='soilBase'
      mesh.receiveShadow=key!=='soft'
      mesh.computeBoundingSphere()
      mesh.matrixAutoUpdate=false
      group.add(mesh)
    }
    if(this.labels.length){
      const geo=new T.BufferGeometry()
      geo.setAttribute('position',new T.Float32BufferAttribute(this.labels,3))
      geo.setAttribute('uv',new T.Float32BufferAttribute(this.uv,2))
      geo.computeVertexNormals()
      const signs=new T.Mesh(geo,lib.sticker)
      signs.receiveShadow=true;group.add(signs)
    }
    return group
  }
}
export function dropBatch(group:T.Group){
  group.removeFromParent()
  group.traverse(obj=>{
    if(obj instanceof T.InstancedMesh)obj.dispose()
    if(obj instanceof T.Mesh&&!shared.has(obj.geometry))obj.geometry.dispose()
  })
  group.clear()
}
