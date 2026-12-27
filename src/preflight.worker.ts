import { prepareBatch, type BatchInput } from './preflight.ts'
import { problem } from './diagnostic.ts'

self.onmessage=({data}:MessageEvent<BatchInput>)=>{
  try{
    const result=prepareBatch(data)
    self.postMessage({result},{transfer:result.track.chunks.map(chunk=>chunk.buffer)})
  }catch(err){self.postMessage({issue:problem(err)})}
}
