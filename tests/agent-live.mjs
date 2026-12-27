import { createInterface } from 'node:readline'
import { AgentRun } from '../src/agent.ts'
import { SceneContext } from '../src/sceneContext.ts'
import { generate } from '../src/world.ts'
import { runProgram } from '../src/program.ts'

const context=new SceneContext(generate(2018))
console.log(JSON.stringify(context.snapshot(context.initial)))
const lines=createInterface({input:process.stdin})
for await(const line of lines){
  const call=JSON.parse(line)
  const run=await AgentRun.start(context,'',call,runProgram)
  while(run.running&&run.flight.time<240)run.step()
  console.log(JSON.stringify({
    complete:run.patrol.complete,safe:run.patrol.safe,visited:run.patrol.visited.length,
    time:run.patrol.elapsed,tools:run.records[0].tools.length,
    actions:run.patrol.missions.map(t=>[t.title,t.hold]),status:run.patrol.status
  }))
  break
}
