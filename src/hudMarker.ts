type Marker={left:number,top:number,angle:number,off:boolean}
type Panel={left:number,right:number,top:number}

// The projected marker uses percentages. The two bottom panels use screen pixels.
// Allow space for the 42 px diamond and the waypoint label under it.
export function visibleMarker(goal:Marker,width:number,height:number,panels:Panel[]):Marker{
  const x=goal.left*width/100,y=goal.top*height/100
  const dx=x-width/2,dy=y-height/2
  for(const panel of panels){
    const left=panel.left-30,right=panel.right+30,top=panel.top-48
    if(x<=left||x>=right||y<=top)continue
    // Clip along the ray from the centre. An arrow points at the actual
    // waypoint, so the displaced marker never looks like an arrival point.
    const across=dx===0?0:((dx>0?left:right)-width/2)/dx
    const down=dy>0?(top-height/2)/dy:0
    const scale=Math.max(across,down)
    if(scale<=0)return {...goal,top:Math.max(5,top*100/height),angle:Math.PI/2,off:true}
    return {left:50+(goal.left-50)*scale,top:50+(goal.top-50)*scale,angle:Math.atan2(dy,dx),off:true}
  }
  return goal
}
