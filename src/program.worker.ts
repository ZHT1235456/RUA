import { problem } from './diagnostic.ts'
import { runProgram, type ProgramInput } from './program.ts'

self.onmessage=async(e:MessageEvent<ProgramInput>)=>{
  try{self.postMessage({result:await runProgram(e.data)})}
  catch(err){self.postMessage({issue:problem(err)})}
}
