import test from 'node:test'
import * as T from 'three/webgpu'
import assert from 'node:assert/strict'
import {Drone} from '../src/drone.ts'
import {TransportView} from '../src/transportView.ts'
import {AgentRun} from '../src/agent.ts'
import {generate} from '../src/world.ts'
import {SceneContext} from '../src/sceneContext.ts'
import {deliveryExample} from '../src/delivery.ts'
import {runProgram} from '../src/program.ts'
import {Airspace,Flight,HULL} from '../src/flight.ts'
import {emptyRig,dock,parcels,service,slots} from '../src/logistics.ts'
import {armMotion,gripOffset,socket} from '../src/armMotion.ts'
const V=T.Vector3, Box=T.Box3, Mat=T.Matrix4

const drone=new Drone()
const rig=new TransportView(new T.MeshBasicMaterial())
const parts=[]
// Independent of the runtime clearance model. Read the actual indexed meshes,
// separating boxes and joint pins before transforming them to aircraft space.
function addPart(m,extra){
  if(!m.isMesh)return
  const name=extra??(m===rig.upper?'upper':m===rig.lower?'lower':m===rig.shoulder?'shoulder':m===rig.elbow?'elbow':rig.claws.includes(m)?'claw':m.parent===rig.wrist?'wrist':'mount')
  const pin=name==='shoulder'||name==='elbow'
  // The renderer merges indexed box primitives or 20-sided cylinders per assembly.
  const g=m.geometry, p=g.attributes.position, len=pin?240:36
  assert.equal(g.index.count%len,0)
  const solids=[]
  for(let i=0;i<g.index.count;i+=len){
    const bounds=new Box(),planes=[]
    for(let j=i;j<i+len;j+=3){
      const pts=[0,1,2].map(q=>new V().fromBufferAttribute(p,g.index.getX(j+q)).multiplyScalar(1000))
      for(const pt of pts)bounds.expandByPoint(pt)
      const plane=new T.Plane().setFromCoplanarPoints(...pts)
      if(!planes.some(p=>p.normal.dot(plane.normal)>1-1e-8&&Math.abs(p.constant-plane.constant)<1e-3))planes.push(plane)
    }
    assert.equal(planes.length,pin?22:6)
    const center=bounds.getCenter(new V())
    assert.ok(planes.every(p=>p.distanceToPoint(center)<0))
    solids.push({bounds,planes,pin})
  }
  m.geometry.computeBoundingBox()
  const bounds=m.geometry.boundingBox.clone()
  bounds.min.multiplyScalar(1000);bounds.max.multiplyScalar(1000)
  parts.push({m,name,solids,bounds,toWorld:new Mat()})
}
rig.arm.traverse(m=>addPart(m))
addPart(rig.lift,'tool lift')
addPart(rig.posts,'lift post')
for(const box of rig.boxes)box.traverse(m=>addPart(m,'cargo'))
function tree(tris){
  const bounds=new Box()
  for(const t of tris)bounds.union(t.bounds)
  if(tris.length<=8)return {bounds,tris}
  const v=bounds.getSize(new V()),axis=v.x>v.y&&v.x>v.z?'x':v.y>v.z?'y':'z'
  tris.sort((a,b)=>a.center[axis]-b.center[axis])
  const n=tris.length>>1
  return {bounds,l:tree(tris.slice(0,n)),r:tree(tris.slice(n))}
}
const objects=[]
drone.group.traverse(m=>{
  if(!m.isMesh||m.geometry.type==='CircleGeometry')return // rotor blur
  const {index,attributes:{position:p}}=m.geometry
  const tris=[]
  for(let i=0;i<(index?.count??p.count);i+=3){
    const points=[0,1,2].map(j=>new V().fromBufferAttribute(p,index?index.getX(i+j):i+j))
    const bounds=new Box().setFromPoints(points)
    tris.push({points,bounds,center:bounds.getCenter(new V())})
  }
  objects.push({m,bvh:tree(tris),inv:new Mat()})
})
// For each candidate aircraft triangle, test penetration into the actual arm solid.
// Inset every face by 0.02 mm so tangency cannot be reported as penetration.
const eps=.02,tri=new T.Triangle(),testBox=new Box(),query=new Box()
function penetrate(t,inv,solid,scaleY){
  tri.a.copy(t.points[0]).applyMatrix4(inv)
  tri.b.copy(t.points[1]).applyMatrix4(inv)
  tri.c.copy(t.points[2]).applyMatrix4(inv)
  testBox.copy(solid.bounds).expandByScalar(-eps)
  testBox.min.y+=eps/scaleY-eps;testBox.max.y-=eps/scaleY-eps
  if(!testBox.intersectsTriangle(tri))return false
  if(!solid.pin)return true
  // Sutherland-Hodgman clipping against the real polygonal pin, including both caps.
  let poly=[tri.a,tri.b,tri.c]
  for(const plane of solid.planes){
    const out=[]
    let a=poly.at(-1),da=plane.distanceToPoint(a)+eps
    for(const b of poly){
      const db=plane.distanceToPoint(b)+eps
      if((da>0)!==(db>0))out.push(a.clone().lerp(b,da/(da-db)))
      if(db<=0)out.push(b)
      da=db;a=b
    }
    if(!out.length)return false
    poly=out
  }
  return true
}
function find(n,inv,solid,sy){
  if(!query.intersectsBox(n.bounds))return
  if(!n.tris)return find(n.l,inv,solid,sy)||find(n.r,inv,solid,sy)
  for(const t of n.tris)if(query.intersectsBox(t.bounds)&&penetrate(t,inv,solid,sy))return t
}
const mmToM=new Mat().makeScale(.001,.001,.001)
function update(f){
  drone.pose(f,f.time)
  rig.update(f)
  drone.group.updateMatrixWorld(true)
  rig.root.updateMatrixWorld(true)
  for(const obj of objects)obj.inv.copy(obj.m.matrixWorld).invert()
  for(const part of parts)part.toWorld.multiplyMatrices(part.m.matrixWorld,mmToM)
}
function penetration(){
  const fwd=new Mat(),inv=new Mat(),all=new Box()
  for(const {m,name,solids,toWorld,bounds} of parts){
    for(const obj of objects){
      fwd.multiplyMatrices(obj.inv,toWorld)
      if(!all.copy(bounds).applyMatrix4(fwd).intersectsBox(obj.bvh.bounds))continue
      inv.copy(fwd).invert()
      for(const solid of solids){
        query.copy(solid.bounds).applyMatrix4(fwd)
        if(find(obj.bvh,inv,solid,m.scale.y))return name+' / '+(obj.m.name||obj.m.parent.name)
      }
    }
  }
}

function assertLatched(){
  const base=new V(...socket).applyMatrix4(drone.group.matrixWorld)
  const top=new V(0,.012,0).applyMatrix4(rig.arm.matrixWorld)
  assert.ok(base.distanceTo(top)<1e-8)
  assert.ok(drone.group.quaternion.angleTo(rig.arm.quaternion)<1e-6)
}
const folded={p:[0,4,0],time:1,yaw:0,pitch:0,roll:0,task:{},progress:0,
  rig:{...emptyRig(),attached:true,carrying:'C01',places:{C02:'S2',C03:'S3',C04:'D'}}}

test('mesh check detects an elbow driven into a skid but permits flush socket contact',()=>{
  update(folded)
  assert.equal(penetration(),undefined)
  const elbow=parts.find(part=>part.m===rig.elbow)
  elbow.toWorld.copy(drone.group.matrixWorld).multiply(new Mat().makeTranslation(150,-199,0))
  assert.match(penetration(),/elbow \/ Q4 airframe/)
})

test('stowed arm stays latched and clears the stabilised camera at extreme attitudes',()=>{
  for(const pitch of [-.38,0,.38])for(const roll of [-.38,0,.38])
  for(const look of [-Math.PI/2,0,Math.PI/2])for(let i=0;i<24;i++){
    const yaw=i*Math.PI/12
    update({...folded,yaw,pitch,roll,task:{focus:{}},gimbal:{yaw:-.3,pitch:look}})
    assertLatched()
    assert.equal(penetration(),undefined)
  }
  for(const root of [rig.arm,rig.boxes[0]])root.traverse(m=>{
    if(!m.isMesh)return
    const p=m.geometry.attributes.position,v=new V()
    for(let i=0;i<p.count;i++){
      v.fromBufferAttribute(p,i).applyMatrix4(m.matrixWorld)
      assert.ok(v.distanceTo(drone.group.position)<=HULL)
    }
  })
})

test('the service guard blocks a misaligned lift or unsafe reach',()=>{
  const mount={...folded,p:dock,progress:.5,task:{handling:{action:{op:'detachArm'}}}}
  assert.ok(armMotion(mount).clear)
  assert.ok(!armMotion({...mount,pitch:.15}).clear)
  const drop={...folded,p:slots.A.target,progress:.5,task:{handling:{action:{op:'unloadCargo',destination:'A'}}}}
  assert.ok(armMotion(drop).clear)
  assert.ok(!armMotion({...drop,p:[slots.A.target[0],slots.A.position[1]+.25,slots.A.target[2]]}).clear)
  const f=new Flight(new Airspace([]))
  f.selectMission(-1,{name:'bad alignment',radius:.09,...service(f.rig,{op:'attachArm'})})
  f.p=[dock[0]+.03,dock[1],dock[2]]
  while(f.safe&&!f.complete&&f.time<3)f.step()
  assert.ok(!f.safe&&!f.rig.attached&&!f.complete)
})

test('wrist corrects for nonzero bank and position error at every rack and truck slot',()=>{
  for(const [destination,slot] of Object.entries(slots))for(const yaw of [-Math.PI,-.78,0,1.22,Math.PI]){
    const [x,y,n]=slot.target
    const f={...folded,p:[x+.006,y-.003,n+.005],pitch:.015,roll:-.018,yaw,progress:.5,
      task:{handling:{action:{op:'unloadCargo',destination}}}}
    assert.ok(armMotion(f).clear)
    update(f)
    const [u,h,v]=slot.position
    assert.ok(rig.boxes[0].position.distanceTo(new V(u,h,-v))<1e-7)
    assert.ok(rig.boxes[0].quaternion.angleTo(new T.Quaternion())<1e-6)
    assert.equal(penetration(),undefined)
  }
})

for(const source of ['shelf','truck'])test(source+' transfer clears the airframe at every physics tick and aligns both handoffs',async()=>{
  const scene=new SceneContext(generate(2018)),preset=deliveryExample(source)
  const run=await AgentRun.start(scene,preset.instruction,{name:'run_program',args:{code:preset.program,more:false}},runProgram,false)
  const f=run.flight,transfers=[]
  while(run.running&&f.time<160){
    run.step()
    update(f)
    const hit=penetration()
    assert.equal(hit,undefined,hit+' at '+f.time+' s')
    if(armMotion(f).engaged)assertLatched()
    if(Math.abs(f.progress-.5)>1e-6)continue
    const a=f.task.handling?.action
    if(!a||!['loadCargo','unloadCargo'].includes(a.op))continue
    const id=a.id??f.rig.carrying
    const [x,y,n]=slots[a.destination??f.rig.places[id]].position
    const center=new V(x,y,-n)
    const item=rig.boxes[parcels.findIndex(o=>o.id===id)]
    assert.ok(new V(0,-gripOffset,0).applyMatrix4(rig.wrist.matrixWorld).distanceTo(center)<1e-7)
    assert.ok(item.position.distanceTo(center)<1e-7)
    assert.ok(rig.wrist.getWorldQuaternion(new T.Quaternion()).angleTo(new T.Quaternion())<1e-6)
    transfers.push(a.op)
  }
  assert.ok(run.patrol.complete&&run.patrol.safe,run.error)
  assert.deepEqual(transfers,['loadCargo','unloadCargo'])
})
