// Offline only. Run after cargo build --manifest-path src-tauri/Cargo.toml.
// node scripts/render-opening.mjs --preview  or  node scripts/render-opening.mjs
import { createServer } from 'vite'
import { spawn } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises'
import { once } from 'node:events'

const preview=process.argv.includes('--preview')
const fps=60, duration=6
const times=preview?[.18,.78,1.31,1.47,1.93,2.21,2.57,2.72,3.06,3.46,3.59,4.1,4.39,4.77,5.22,5.93]:
  Array.from({length:fps*duration},(_,i)=>i/fps)
const output='src-tauri/target/'+(preview?'proofs':'opening')
await mkdir(output,{recursive:true})
const server=await createServer({
  server:{hmr:false,watch:null},
  plugins:[{name:'opening-only',transformIndexHtml:{order:'pre',handler(){
    return `<!DOCTYPE html><html><head><meta charset="utf-8"></head><body>
      <script type="module">
        import {invoke} from '@tauri-apps/api/core'
        try {
          const {render}=await import('/scripts/opening.ts')
          const result=await render()
          await invoke('finish_test',{report:JSON.stringify(result)})
        } catch(e){
          await invoke('finish_test',{report:JSON.stringify({error:String(e)+' '+e.stack})})
        }
      </script></body></html>`
  }}}],
  define:{'import.meta.env.SHOTS':JSON.stringify({width:preview?864:1920,times})}
})
try{
  await server.listen()
  const proc=spawn('src-tauri/target/debug/rua.exe',['--smoke-test'],{windowsHide:true})
  const timer=setTimeout(()=>proc.kill(),360000)
  let status
  try{[status]=await once(proc,'exit')}finally{clearTimeout(timer)}
  if(status!==0)throw Error('Render exited with '+status)
  const report=join(tmpdir(),'rua-smoke-'+proc.pid+'.json')
  const {frames,error,backend}=JSON.parse(await readFile(report,'utf8'))
  await unlink(report)
  if(error)throw Error(error)
  if(frames.length!==times.length)throw Error('Incomplete opening')
  for(const [i,jpg] of frames.entries()){
    await writeFile(join(output,'frame'+String(i).padStart(4,'0')+'.jpg'),Buffer.from(jpg,'base64'))
  }
  console.log(backend,frames.length,'frames',output)
}finally{
  await server.close()
}
if(!preview){
  const encoder=spawn(process.env.FFMPEG||'ffmpeg',[
    '-loglevel','error','-y','-framerate',String(fps),'-i',output+'/frame%04d.jpg',
    '-frames:v',String(times.length),'-an','-c:v','libx264','-preset','fast','-crf','18',
    '-pix_fmt','yuv420p','-movflags','+faststart','-threads','6','public/rua-opening.mp4'
  ],{stdio:'inherit',windowsHide:true})
  if((await once(encoder,'exit'))[0]!==0)throw Error('Encoding failed')
}
