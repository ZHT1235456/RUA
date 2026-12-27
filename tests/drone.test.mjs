import test from 'node:test'
import assert from 'node:assert/strict'
import { Quaternion, Vector3 } from 'three/webgpu'
import { Drone } from '../src/drone.ts'
import { hubs, rotorRadius } from '../src/airframe.ts'
import { bladeGeometry } from '../src/rotor.ts'
import { HULL } from '../src/flight.ts'

test('each full blade sweep fits the hull and clears the other three disks',()=>{
  assert.equal(hubs.length,4)
  for(const [i,hub] of hubs.entries()){
    const {x,y,z,spin}=hub
    const blade=bladeGeometry(spin)
    const vertices=blade.getAttribute('position')
    let reach=0
    for(let j=0;j<vertices.count;j++){
      const radius=Math.hypot(vertices.getX(j),vertices.getZ(j))
      assert.ok(radius<=rotorRadius)
      // Over a complete turn the maximum occurs when the vertex points
      // radially away from the aircraft origin. Heights are unaffected.
      reach=Math.max(reach,Math.hypot(Math.hypot(x,z)+radius,y+vertices.getY(j)))
    }
    assert.ok(reach/1000<=HULL,`swept radius ${reach} mm exceeds hull`)
    for(const other of hubs.slice(i+1)){
      assert.ok(Math.hypot(x-other.x,z-other.z)>2*rotorRadius)
      const diagonal=hub.s!==other.s&&hub.t!==other.t
      assert.equal(spin,diagonal?other.spin:-other.spin)
    }
    blade.dispose()
  }
})

function checkAssembly(drone){
  const point=new Vector3()
  drone.group.updateMatrixWorld(true)
  let farthest=0
  drone.group.traverseVisible(mesh=>{
    if(!mesh.isMesh)return
    const p=mesh.geometry.getAttribute('position')
    for(let i=0;i<p.count;i++){
      point.fromBufferAttribute(p,i).applyMatrix4(mesh.matrixWorld)
      farthest=Math.max(farthest,point.distanceTo(drone.group.position))
    }
  })
  assert.ok(farthest>.5&&farthest<=HULL,`airframe extent ${farthest} m`)
}

test('the stationary and rotating inspection models use the flight hull in metres',()=>{
  const drone=new Drone()
  drone.preview(0,false)
  checkAssembly(drone)
  drone.preview(1.23,true)
  checkAssembly(drone)
})

test('the gimbal follows yaw and cancels pitch and roll after leaving inspection',()=>{
  const drone=new Drone()
  drone.preview(.3,true)
  const up=new Vector3(0,1,0),right=new Vector3(1,0,0)
  const stabilizer=drone.group.getObjectByName('Stabilizer')
  const payload=drone.group.getObjectByName('Dual optical payload')
  for(const [pitch,roll,yaw] of [[.38,-.38,1.5],[-.38,.38,-2],[.38,.38,0],[-.38,-.38,Math.PI]]){
    drone.pose({p:[12,4,22],pitch,roll,yaw,time:3.17})
    assert.deepEqual(drone.group.position.toArray(),[12,4,-22])
    checkAssembly(drone)
    const heading=new Quaternion().setFromAxisAngle(up,-yaw)
    assert.ok(stabilizer.getWorldQuaternion(new Quaternion()).angleTo(heading)<1e-6)
    const optical=heading.multiply(new Quaternion().setFromAxisAngle(right,-.06))
    assert.ok(payload.getWorldQuaternion(new Quaternion()).angleTo(optical)<1e-6)
  }
})
