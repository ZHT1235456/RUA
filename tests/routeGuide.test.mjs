import test from 'node:test'
import assert from 'node:assert/strict'
import { PerspectiveCamera, Texture, Vector3 } from 'three/webgpu'
import { ArcTable, RouteGuide } from '../src/routeGuide.ts'
import { Airspace, Flight } from '../src/flight.ts'
import { distance, START } from '../src/world.ts'
import { smoothPath, positionAt } from '../src/trajectory.ts'

const air=new Airspace([])
const follow=new PerspectiveCamera(58,1.6,.085,1800)
follow.position.set(.95,4.8,2.1)
follow.rotation.x=-.088
function journey(points){
  const f=new Flight(air),motion=smoothPath(air,[START,...points],5)
  f.selectMission(0,{name:'P01',title:'route',target:points.at(-1),radius:.35,hold:1})
  assert.ok(f.followMotion(motion))
  return f
}
test('distance along the quintic respects progress on loops, reversals and endpoints',()=>{
  const path=smoothPath(air,[START,[0,4,8],[3,7,10],START,[5,6,20]],4)
  const arc=new ArcTable(path)
  assert.ok(Math.abs(arc.length-path.length)<.005)
  assert.deepEqual(arc.at(0),START)
  assert.deepEqual(arc.at(arc.length),[5,6,20])
  assert.ok(arc.progress(path.pieces[3].start)>20)
  for(let i=0;i<=200;i++){
    const t=path.duration*i/200
    assert.ok(distance(arc.at(arc.progress(t)),positionAt(path,t))<1e-7)
  }
})
test('the guide draws only the forward window, fades at both ends and freezes on the simulation clock',()=>{
  const f=journey([[0,4,60]])
  const guide=new RouteGuide(new Texture())
  const {geometry,material}=guide.mesh
  assert.ok(material.depthTest&&!material.depthWrite&&material.transparent)
  const update=()=>guide.update(f,follow,0,1080,true)
  update()
  assert.ok(guide.mesh.visible)
  const attrs=geometry.attributes
  const center=i=>{
    const a=new Vector3().fromBufferAttribute(attrs.position,2*i)
    const b=new Vector3().fromBufferAttribute(attrs.position,2*i+1)
    return a.add(b).multiplyScalar(.5).applyMatrix4(guide.mesh.matrix)
  }
  const last=geometry.drawRange.count/6
  assert.ok(Math.abs(center(0).z+.82)<1e-4)
  assert.ok(Math.abs(center(last).z+11)<1e-4)
  assert.equal(attrs.color.getW(0),0)
  assert.equal(attrs.color.getW(last*2),0)
  assert.ok(attrs.color.getW(26)>.3)
  const original=attrs.uv.getY(0)
  const initial=attrs.position.array.slice()
  update()
  assert.deepEqual(attrs.position.array,initial)
  assert.equal(attrs.uv.getY(0),original)
  for(let i=0;i<25;i++)f.step()
  update()
  assert.ok(attrs.uv.getY(0)<original)
  assert.ok(attrs.uv.getY(2)>attrs.uv.getY(0))
  assert.ok(-center(0).z>f.p[2])
  assert.ok(-center(geometry.drawRange.count/6).z<=f.p[2]+19)
  guide.update(f,follow,0,1080,false)
  assert.ok(!guide.mesh.visible)
  f.manual()
  update()
  assert.ok(!guide.mesh.visible)
})
test('straight cockpit routes, plan view and the transition to hold all use the active leg',()=>{
  const guide=new RouteGuide(new Texture()),camera=follow.clone()
  const f=journey([[0,4,8]])
  camera.position.set(0,4,0);camera.rotation.set(0,0,0)
  guide.update(f,camera,1,540,true)
  assert.ok(guide.mesh.visible)
  camera.position.set(0,42,0);camera.up.set(0,0,-1);camera.lookAt(0,4,0)
  camera.near=35.8;camera.updateProjectionMatrix()
  guide.update(f,camera,2,540,true)
  assert.ok(guide.mesh.visible)
  while(f.phase==='Reach'&&f.time<15)f.step()
  assert.equal(f.phase,'Stay')
  guide.update(f,camera,2,540,true)
  assert.ok(!guide.mesh.visible)
  const idle=new Flight(air)
  guide.update(idle,camera,2,540,true)
  assert.ok(!guide.mesh.visible)
})
