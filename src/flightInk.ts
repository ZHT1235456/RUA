import * as T from 'three/webgpu'
import type { V } from './world.ts'

// A north-up ribbon at flight altitude. Only positions already measured by
// the controller are supplied here. Separate strokes never share triangles.
export class FlightInk {
  private geometry=new T.BufferGeometry()
  readonly mesh=new T.Mesh(this.geometry,new T.MeshBasicMaterial({
    vertexColors:true,side:T.DoubleSide,transparent:true,depthWrite:false,
    forceSinglePass:true,toneMapped:false,fog:false
  }))
  private positions!:T.BufferAttribute
  private indices!:T.BufferAttribute
  private capacity=0
  private source?:V[][]
  private length=0
  private count=0
  constructor(){
    this.mesh.frustumCulled=false
    this.mesh.visible=false
    this.mesh.renderOrder=3
  }
  private allocate(size:number){
    if(size<=this.capacity)return
    this.capacity=Math.max(2048,size*2)
    this.geometry.dispose()
    this.mesh.geometry=this.geometry=new T.BufferGeometry()
    this.positions=new T.BufferAttribute(new Float32Array(this.capacity*6*3),3).setUsage(T.DynamicDrawUsage)
    const colors=new T.BufferAttribute(new Float32Array(this.capacity*6*4),4)
    for(let i=0;i<this.capacity;i++){
      const j=i*6
      for(const k of [0,5])colors.setXYZW(j+k,0,0,0,0)
      for(const k of [1,4])colors.setXYZW(j+k,.006,.006,.006,.8)
      for(const k of [2,3])colors.setXYZW(j+k,1,1,1,.98)
    }
    this.geometry.setAttribute('position',this.positions)
    this.geometry.setAttribute('color',colors)
    this.indices=new T.BufferAttribute(new Uint32Array(this.capacity*30),1).setUsage(T.DynamicDrawUsage)
    this.geometry.setIndex(this.indices)
  }
  update(strokes:V[][],visible:boolean){
    this.mesh.visible=visible&&strokes.length>0
    if(!this.mesh.visible)return
    const length=strokes.at(-1)!.length
    if(this.source===strokes&&this.count===strokes.length&&this.length===length)return
    this.source=strokes;this.count=strokes.length;this.length=length
    this.allocate(strokes.reduce((n,s)=>n+s.length,0))
    const width=[-.225,-.105,-.062,.062,.105,.225]
    let index=0,n=0
    for(const stroke of strokes){
      for(let i=0;i<stroke.length;i++){
        const a=stroke[Math.max(0,i-1)],b=stroke[Math.min(stroke.length-1,i+1)]
        const [x,y,z]=stroke[i],dx=b[0]-a[0],dz=b[2]-a[2]
        const d=Math.max(1e-9,Math.hypot(dx,dz))
        for(const w of width)this.positions.setXYZ(index++,x-w*dz/d,y,-z-w*dx/d)
        if(!i)continue
        for(let k=index-12;k<index-7;k++){
          const out=this.indices.array
          out[n++]=k;out[n++]=k+1;out[n++]=k+6
          out[n++]=k+1;out[n++]=k+7;out[n++]=k+6
        }
      }
    }
    this.positions.needsUpdate=this.indices.needsUpdate=true
    this.geometry.setDrawRange(0,n)
  }
}
