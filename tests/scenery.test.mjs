import test from 'node:test'
import assert from 'node:assert/strict'
import * as T from 'three/webgpu'
import { generate } from '../src/world.ts'
import { detail, distant, Scenery } from '../src/scenery.ts'
import { dropBatch } from '../src/batch.ts'
import { soilMaterial } from '../src/soil.ts'

const neutral=new T.MeshBasicMaterial()
const library=new Proxy({},{get:()=>neutral})
const park=generate(2018)
const tile=park.tiles[0]
const triangles=group=>group.children.reduce((n,o)=>n+
  (o.isInstancedMesh?o.count:1)*(o.geometry.index?.count??o.geometry.attributes.position.count)/3,0)
const groupFor=(kind,level=true)=>detail({...tile,parts:tile.parts.filter(p=>p.kind===kind)},level).finish(library)
const count=(group,name)=>group.children.find(o=>o.name===name)?.count??0

test('each detailed part uses bounded instance batches with finite transforms and atlas coordinates',()=>{
  const original=structuredClone(tile)
  const high=detail(tile).finish(library),mid=detail(tile,false).finish(library),low=distant(tile).finish(library)
  for(const group of [low,mid,high]){
    assert.ok(group.children.length<=16)
    for(const child of group.children){
      assert.ok(child.geometry.attributes.position.array.every(Number.isFinite))
      if(child.isInstancedMesh){
        assert.ok(child.instanceMatrix.array.every(Number.isFinite))
        assert.ok(child.instanceColor.array.every(Number.isFinite))
        assert.equal(child.instanceColor.count,child.count)
      }else assert.ok(child.geometry.attributes.uv.array.every(t=>t>=0&&t<=1))
    }
  }
  assert.ok(triangles(high)>triangles(mid)&&triangles(mid)>triangles(low))
  assert.deepEqual(tile,original)
  for(const g of [low,mid,high])dropBatch(g)
})
test('trees use reproducible branch and foliage instances with different silhouettes',()=>{
  const first=groupFor('tree'),again=groupFor('tree'),mid=groupFor('tree',false)
  assert.ok(count(first,'bark')>100&&count(first,'foliage')>count(mid,'foliage'))
  assert.equal(count(first,'leaf'),0)
  const leaves=g=>g.getObjectByName('foliage').instanceMatrix.array
  assert.deepEqual(leaves(first),leaves(again))
  const [a,b]=tile.parts.filter(p=>p.kind==='tree')
  const shape=p=>leaves(detail({...tile,parts:[p]}).finish(library)).slice(0,12)
  assert.notDeepEqual(shape(a),shape({...a,x:b.x,z:b.z}))
  const far=distant({...tile,parts:[a]}).finish(library)
  assert.ok(count(far,'leaf')>0&&triangles(far)<=24)
  dropBatch(far)
  for(const g of [first,again,mid])dropBatch(g)
})
test('tree pits have an exposed textured mound inside the kerb, above the distant cover',()=>{
  const parts=tile.parts.filter(p=>p.kind==='tree')
  const close=groupFor('tree'),mid=groupFor('tree',false)
  const far=distant({...tile,parts}).finish(library)
  const soil=close.getObjectByName('soil'),base=far.getObjectByName('soilBase')
  assert.equal(soil.count,parts.length)
  assert.equal(base.count,parts.length)
  assert.equal(count(close,'flare'),parts.length)
  assert.equal(count(mid,'flare'),0)
  assert.deepEqual(soil.instanceMatrix.array,mid.getObjectByName('soil').instanceMatrix.array)
  const box=(mesh,i)=>{
    const mat=new T.Matrix4()
    mesh.getMatrixAt(i,mat)
    mesh.geometry.computeBoundingBox()
    return mesh.geometry.boundingBox.clone().applyMatrix4(mat)
  }
  for(const [i,p] of parts.entries()){
    const mound=box(soil,i),cover=box(base,i),rim=box(close.getObjectByName('finish'),4*i)
    const w=mound.max.x-mound.min.x
    assert.ok(w>2&&w<p.w&&cover.max.x-cover.min.x<=p.w)
    assert.ok(cover.max.y>0&&cover.max.y<mound.min.y)
    assert.ok(mound.min.y<rim.max.y&&mound.max.y>rim.max.y+.07)
    assert.ok(Math.abs(mound.getCenter(new T.Vector3()).x-p.x)<1e-4)
  }
  const material=soilMaterial()
  assert.equal(material.map.colorSpace,T.SRGBColorSpace)
  assert.ok(material.normalMap.image.data.some((v,i)=>i%4===0&&v>145))
  material.map.dispose();material.normalMap.dispose();material.dispose()
  for(const g of [close,mid,far])dropBatch(g)
})
test('shelving stays inside the loading hall at all three levels of detail',()=>{
  const racks={...tile,parts:tile.parts.filter(p=>p.kind==='shelf')}
  const wall=tile.parts.find(p=>p.kind==='wall'&&p.z===-3&&p.w>30)
  for(const batch of [detail(racks),detail(racks,false),distant(racks)]){
    const group=batch.finish(library)
    const bounds=new T.Box3().setFromObject(group)
    // Three.js models are mirrored along the world Z axis.
    assert.ok(!bounds.isEmpty()&&-bounds.max.z>wall.z+wall.d/2)
    dropBatch(group)
  }
})
test('detailed fleet and building geometry includes wheels, mast, facade glazing and fan rims',()=>{
  const truck=groupFor('truck'),lift=groupFor('forklift'),office=groupFor('office'),plant=groupFor('block')
  assert.equal(count(truck,'rubber'),6*tile.parts.filter(p=>p.kind==='truck').length)
  assert.equal(count(lift,'rubber'),2*4)
  assert.ok(count(lift,'roller')>24&&count(lift,'enamel')>20)
  assert.ok(count(office,'glazing')>20&&count(office,'cladding')>0)
  assert.ok(count(plant,'ring')>=2)
  for(const g of [truck,lift,office,plant])dropBatch(g)
})
test('tile transitions retain one visible representation and leave collision geometry untouched',()=>{
  const world=generate(2022,2),solids=structuredClone(world.solids)
  const scene=new Scenery(world,library)
  const beds=scene.root.getObjectByName('treeBeds')
  assert.equal(beds.children.length,1)
  assert.equal(count(beds,'soilBase'),world.tiles.flatMap(t=>t.parts).filter(p=>p.kind==='tree').length)
  for(const p of [[0,4,0],[99,5,4],[425,8,320],[0,4,0]]){
    for(let i=0;i<5;i++)scene.update(p,90)
    assert.ok(beds.visible&&beds.parent===scene.root)
    const tiles=scene.root.children.filter(g=>g!==beds)
    assert.equal(tiles.filter(c=>c.visible).length,world.tiles.length)
    assert.equal(tiles.length,world.tiles.length+scene.loaded)
    assert.ok(scene.loaded<=10)
  }
  assert.deepEqual(world.solids,solids)
  scene.dispose()
  assert.equal(scene.root.children.length,0)
})
