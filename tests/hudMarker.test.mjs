import assert from 'node:assert/strict'
import test from 'node:test'
import { visibleMarker } from '../src/hudMarker.ts'

const panels=[
  {left:572,right:822,top:390},
  {left:18,right:298,top:452}
]

test('unobstructed waypoints keep their screen position and display mode',()=>{
  for(const goal of [
    {left:50,top:50,angle:0,off:false},
    {left:90,top:52,angle:.18,off:true},
    {left:49,top:88,angle:1.5,off:false}
  ]){
    assert.equal(visibleMarker(goal,840,540,panels),goal)
  }
})

test('arrows and labels clear both lower corners and still point toward the true goal',()=>{
  for(const [left,top] of [[95,88],[68,86],[92,67],[9,85],[34,83]]){
    const goal=Object.freeze({left,top,angle:0,off:false})
    const marker=visibleMarker(goal,840,540,panels)
    const x=marker.left*840/100,y=marker.top*540/100
    const dx=left*840/100-x,dy=top*540/100-y
    assert.equal(marker.off,true)
    assert.ok(Math.abs(Math.atan2(dy,dx)-marker.angle)<1e-8)
    assert.ok(x>0&&x<840&&y>0&&y<540)
    for(const panel of panels)assert.ok(x+22<panel.left||x-22>panel.right||y+41<panel.top)
    assert.equal(visibleMarker(goal,840,540,[]),goal)
  }
})
