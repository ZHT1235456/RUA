import { distance, type V } from './world.ts'

// Piecewise-linear basis in leg length. The controller slows down at
// intermediate waypoints, so equal path lengths can have different costs.
export const knots=[.5,1,2,4,6,8,10,14]
export function features(start:V,route:readonly V[]){
  const x=new Array<number>(3+knots.length).fill(0)
  x[0]=1
  x[1]=route.length
  let prev=start
  for(const p of route){
    const d=distance(prev,p)
    x[2]+=d/25
    for(let k=0;k<knots.length;k++)x[3+k]+=Math.max(0,1-d/knots[k])
    prev=p
  }
  return x
}

export function estimate(weights:readonly number[],x:readonly number[]){
  if(weights.length!==x.length)throw new Error('Travel model feature mismatch')
  let seconds=0
  for(let i=0;i<x.length;i++)seconds+=weights[i]*x[i]
  return Math.max(0,seconds)
}
