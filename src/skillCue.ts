import type { Flight } from './flight.ts'

// Follow the simulation clock so inspection and pause also freeze the cue.
export class SkillCue {
  name:'Reach'|'Stay'|'Avoid'|null=null
  margin=0
  private leg=-1
  private reachUntil=0
  private near=false
  private warnUntil=0
  private brakeUntil=0

  update(f:Flight){
    // The task monitor defaults to Reach even when no route is being flown.
    const leg=f.phase==='Reach'&&f.route.length?f.mission:-1
    if(leg!==this.leg){
      this.leg=leg
      this.reachUntil=leg<0?0:f.time+1.8
    }
    this.margin=f.air.margin(f.p)
    const warning=this.margin<.6
    if(warning&&!this.near)this.warnUntil=f.time+1.5
    // Re-arm outside the warning band to avoid repeated popups at its edge.
    this.near=warning||(this.near&&this.margin<.7)
    if(f.braking)this.brakeUntil=f.time+.6

    // Manual safety interventions can still occur after the last visit.
    if(!f.safe)this.name=null
    else if(f.time<this.brakeUntil||(this.near&&f.time<this.warnUntil))this.name='Avoid'
    else if(f.phase==='Stay')this.name='Stay'
    else if(f.time<this.reachUntil)this.name='Reach'
    else this.name=null
  }
}
