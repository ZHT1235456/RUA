type Outcome='played'|'skipped'|'reduced'|'unavailable'|'timeout'

// Playback and construction of the park run concurrently. Only the scene can
// start a mission. The opening never advances the experiment or calls an agent.
export function beginOpening(){
  const layer=document.getElementById('loading')!
  const video=document.getElementById('opening') as HTMLVideoElement
  const skip=document.getElementById('skip-opening')!
  const progress=document.getElementById('opening-progress')!
  const motion=window.matchMedia('(prefers-reduced-motion: reduce)')
  const listeners=new AbortController()
  const {signal}=listeners
  let timeout=0
  let resolve:(reason:Outcome)=>void
  const done=new Promise<Outcome>(accept=>{resolve=accept})

  function release(){
    video.hidden=true
    video.pause()
    if(video.hasAttribute('src')){
      video.removeAttribute('src')
      video.load()
    }
  }
  function end(reason:Outcome){
    if(signal.aborted)return
    listeners.abort()
    clearTimeout(timeout)
    skip.hidden=true
    layer.classList.remove('playing')
    // If the GPU still needs time, keep the delivery receipt on screen.
    if(reason==='played')layer.classList.add('holding')
    else{
      release()
      layer.classList.add('waiting')
    }
    resolve(reason)
  }
  function advance(){end('skipped')}
  function unavailable(){end('unavailable')}

  if(motion.matches)end('reduced')
  else{
    motion.addEventListener('change',()=>{if(motion.matches)end('reduced')},{signal})
    layer.addEventListener('click',advance,{signal})
    window.addEventListener('keydown',event=>{
      if(event.isComposing||event.altKey||event.ctrlKey||event.metaKey)return
      if(['Escape','Space','Enter','KeyT'].includes(event.code)){
        event.preventDefault()
        event.stopImmediatePropagation()
        advance()
      }
    },{signal,capture:true})
    video.addEventListener('playing',()=>layer.classList.add('playing'),{signal})
    video.addEventListener('timeupdate',()=>{
      if(video.duration>0)progress.style.strokeDashoffset=String(1-video.currentTime/video.duration)
    },{signal})
    video.addEventListener('ended',()=>end('played'),{signal})
    video.addEventListener('error',unavailable,{signal})
    // First-frame GPU work can briefly stall the video decoder. Check media
    // progress, not a wall-clock deadline measured from script startup.
    let previous=0
    const checkProgress=()=>{
      if(video.ended){end('played');return}
      if(video.currentTime<=previous){end('timeout');return}
      previous=video.currentTime
      timeout=window.setTimeout(checkProgress,4000)
    }
    timeout=window.setTimeout(checkProgress,5500)
    skip.hidden=false
    video.muted=true
    video.src=import.meta.env.BASE_URL+'rua-opening.mp4'
    void video.play().catch(unavailable)
  }
  return {
    async finish(){
      const result=await done
      if(result==='played'&&!motion.matches&&!document.hidden){
        // The final receipt fades into the already-rendered, idle park.
        layer.classList.add('leaving')
        await new Promise(resolve=>window.setTimeout(resolve,210))
      }
      layer.hidden=true
      release()
      return result
    },
    fail(){
      unavailable()
      release()
      layer.classList.remove('holding','leaving')
      layer.classList.add('waiting')
      layer.hidden=false
    }
  }
}
