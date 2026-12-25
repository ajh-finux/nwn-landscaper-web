// SPDX-License-Identifier: MIT
// opening1 / closing1 keyframes from the five Finux Dry Stone leaf MDLs.
// ModelLibrary flattens those leaves into meshes in the closed rest pose.
const OPEN = [[0,0],[.18,.16],[.50,1.20],[.75,Math.PI/2]];
const CLOSE = [[0,Math.PI/2],[.25,1.20],[.57,.16],[.75,0]];
const duration = .75;

export function gatePreviewAngle(open, elapsed) {
    const frames = open ? OPEN : CLOSE;
    if (elapsed <= 0) return frames[0][1];
    for (let i=1; i<frames.length; i++) {
        const [t,b]=frames[i];
        if (elapsed<=t) {
            const [s,a]=frames[i-1];
            return a+(b-a)*(elapsed-s)/(t-s);
        }
    }
    return frames.at(-1)[1];
}

function pose(copy, hinge, angle) {
    // NWN XY maps to Three (x,height,-y). Rotate the flattened leaf about
    // the confirmed model hinge, not the object origin or the separate frame.
    const [x,y]=hinge,z=-y,c=Math.cos(angle),s=Math.sin(angle);
    for (const mesh of copy.children) {
        mesh.rotation.y=angle;
        mesh.position.set(x-x*c-z*s,0,z+x*s-z*c);
    }
}

export class GateAnimationPreviews {
    states = new Map();
    moving = new Set();
    wantsOpen(copy) { return !this.states.get(copy)?.open; }
    play(copy, hinge, now) {
        const old=this.states.get(copy),open=this.wantsOpen(copy);
        // Reverse a second click without teleporting the leaf. From rest,
        // reproduce the named MDL's authored timing and final orientation.
        const reversing=!!old && this.moving.has(copy);
        const from=reversing ? this.angle(old,now) : (open ? 0 : Math.PI/2);
        this.states.set(copy,{open,hinge,start:now,from,reversing});
        this.moving.add(copy);
    }
    angle(state, now) {
        const dt=Math.max(0, Math.min(duration,now-state.start));
        return state.reversing
            ? state.from+((state.open ? Math.PI/2 : 0)-state.from)*dt/duration
            : gatePreviewAngle(state.open,dt);
    }
    frame(now) {
        const changed=this.moving.size>0;
        for(const copy of this.moving){
            const state=this.states.get(copy);
            pose(copy,state.hinge,this.angle(state,now));
            if(now-state.start>=duration){
                this.moving.delete(copy);
                if(!state.open)this.states.delete(copy);
            }
        }
        return changed;
    }
    clear(copy) {
        const state=this.states.get(copy);
        if(state)pose(copy,state.hinge,0);
        this.states.delete(copy);
        this.moving.delete(copy);
    }
    reset() { for(const copy of this.states.keys())this.clear(copy); }
}
