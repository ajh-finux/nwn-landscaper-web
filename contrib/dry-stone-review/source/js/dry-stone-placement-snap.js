// SPDX-License-Identifier: MIT
// Snap the editor guide, not the wall mesh. Endpoint matches beat a grid
// suggestion; whole-piece snapping translates every anchor by the same delta.
const finite=p=>Number.isFinite(p?.x)&&Number.isFinite(p?.y);
const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
const within=(p,bounds)=>p.x>=0&&p.y>=0&&p.x<=bounds.sizeX&&p.y<=bounds.sizeY;
export function snapDryStonePoint(point,{join=[],grid=false,spacing=2.4,origin={x:0,y:0},bounds,screen,maxPixels=12}){
    if(!finite(point)||!within(point,bounds))return null;
    const from=screen?.(point);
    let best=null;
    if(finite(from))for(const p of join){
        if(!finite(p)||!within(p,bounds))continue;
        const to=screen(p);
        if(!finite(to))continue;
        const pixels=distance(from,to);
        if(pixels<=maxPixels&&(!best||pixels<best.score-1e-7))
            best={x:p.x,y:p.y,kind:'join',score:pixels};
    }
    if(best)return best;
    if(!grid||!Number.isFinite(spacing)||spacing<.1||spacing>30||!finite(origin))return null;
    const q=k=>Math.round((origin[k]+Math.round((point[k]-origin[k])/spacing)*spacing)*1e7)/1e7;
    const p={x:q('x'),y:q('y')};
    return within(p,bounds)?{...p,kind:'grid',score:distance(p,point)}:null;
}
export function snapDryStoneTranslation(anchors,delta,options){
    if(anchors.length<2)return delta;
    let best=null;
    for(const tip of [anchors[0],anchors.at(-1)]){
        const point={x:tip.x+delta.x,y:tip.y+delta.y};
        const hit=snapDryStonePoint(point,options);
        if(!hit)continue;
        const move={x:hit.x-tip.x,y:hit.y-tip.y};
        if(anchors.some(a=>!within({x:a.x+move.x,y:a.y+move.y},options.bounds)))continue;
        if(!best||(hit.kind==='join'&&best.hit.kind!=='join')||(hit.kind===best.hit.kind&&hit.score<best.hit.score))best={move,hit};
    }
    return best?{...best.move,hit:best.hit}:delta;
}

/** Preview or place an ordinary straight guide with the same rigid snap rule. */
export function planDryStoneStraightBay(point,{length=2.4,facing=0,bounds,snap=null}){
    if(!finite(point)||!bounds||!within(point,bounds)||!Number.isFinite(length)||length<.6||length>30||!Number.isInteger(facing))
        return null;
    const [dx,dy]=[[1,0],[0,1],[-1,0],[0,-1]][((facing%4)+4)%4];
    const start={x:point.x,y:point.y},end={x:point.x+length*dx,y:point.y+length*dy};
    const move=snap?snapDryStoneTranslation([start,end],{x:0,y:0},{...snap,bounds}):{x:0,y:0};
    const anchors=[start,end].map(p=>({x:p.x+move.x,y:p.y+move.y}));
    return anchors.every(p=>within(p,bounds))?{anchors,hit:move.hit??null}:null;
}
