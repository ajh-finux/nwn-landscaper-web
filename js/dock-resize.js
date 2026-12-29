// SPDX-License-Identifier: MIT
// Presentation only: desired dimensions survive temporary responsive clamps.
export function dockSizeLimits(width,height,occupied,stacked=false){
    const columns=Math.max(1,Math.min(2,occupied));
    const maxWidth=stacked?Math.max(1,width):Math.max(1,Math.min(560,Math.floor((width-320)/columns)));
    const minWidth=Math.min(210,maxWidth),maxHeight=Math.max(1,Math.min(900,height-8)),minHeight=Math.min(145,maxHeight);
    return {minWidth,maxWidth,minHeight,maxHeight};
}
export const clampDimension=(v,min,max)=>Math.max(min,Math.min(max,Math.round(Number.isFinite(v)?v:min)));
export function mountDockResize(root,zones,key,signal,{defaultWidth=350,breakpoint=1100}={}){
    const records=new Map();let desired={};try{const raw=JSON.parse(localStorage.getItem(key+'.sizes.v1')||'{}');if(raw&&typeof raw==='object'&&!Array.isArray(raw))desired=raw}catch{}
    let queued=false,drag=null;
    const columns=[zones[0].parentElement,zones[2].parentElement];
    const visible=p=>!p.hidden&&!p.hasAttribute('data-suite-pane-closed');
    const side=p=>zones.indexOf(p.parentElement)<2?0:1;
    const collapsed=p=>p.classList.contains('suite-chrome-collapsed')||p.classList.contains('windowshaded');
    const get=id=>{const w=desired[id]?.width,h=desired[id]?.height;return {width:Number.isFinite(w)?clampDimension(w,210,560):defaultWidth,height:Number.isFinite(h)?clampDimension(h,145,900):null}};
    function persist(){try{localStorage.setItem(key+'.sizes.v1',JSON.stringify(desired))}catch{}}
    function set(p,axis,value){const prior=get(p.id);if(value===null)delete prior[axis];else prior[axis]=value;desired[p.id]=prior;layout();}
    function limits(){const stacked=innerWidth<=breakpoint;const occupied=new Set([...records.keys()].filter(visible).map(side)).size;
        return {...dockSizeLimits(root.clientWidth,stacked?Math.max(280,innerHeight*.8):root.clientHeight,occupied,stacked),stacked};}
    function value(p,axis,l=limits()){const d=get(p.id);return axis==='width'?clampDimension(d.width,l.minWidth,l.maxWidth):d.height==null?clampDimension(p.getBoundingClientRect().height,l.minHeight,l.maxHeight):clampDimension(d.height,l.minHeight,l.maxHeight);}
    const property=(element,k,v)=>{if(element.style.getPropertyValue(k)!==v)element.style.setProperty(k,v)};
    function layout(){
        const l=limits(),widths=[0,0];
        for(const [pane,handles] of records){
            const d=get(pane.id),w=value(pane,'width',l),h=d.height==null?null:value(pane,'height',l);
            property(pane,'--dock-pane-width',l.stacked?'100%':w+'px');
            property(pane,'--dock-pane-height',h==null||collapsed(pane)?'auto':h+'px');
            property(pane,'--dock-pane-max-height',l.maxHeight+'px');
            if(visible(pane))widths[side(pane)]=Math.max(widths[side(pane)],w);
            for(const axis of ['width','height']){const handle=handles[axis],min=l[axis==='width'?'minWidth':'minHeight'],max=l[axis==='width'?'maxWidth':'maxHeight'];
                handle.setAttribute('aria-valuemin',String(min));handle.setAttribute('aria-valuemax',String(max));handle.setAttribute('aria-valuenow',String(value(pane,axis,l)));
                handle.disabled=collapsed(pane)||(axis==='width'&&l.stacked);
            }
        }
        columns.forEach((c,i)=>property(c,'--dock-column-effective-width',(widths[i]||defaultWidth)+'px'));
    }
    function schedule(){if(queued)return;queued=true;requestAnimationFrame(()=>{queued=false;if(!signal.aborted)layout()})}
    const observer=new ResizeObserver(schedule);observer.observe(root);
    const mutation=new MutationObserver(schedule);mutation.observe(root,{subtree:true,childList:true,attributes:true,attributeFilter:['hidden','class','data-suite-pane-closed']});
    function finish(cancel=false){if(!drag)return;const a=drag;drag=null;if(cancel){if(a.before)desired[a.pane.id]=a.before;else delete desired[a.pane.id];layout()}else persist();if(a.handle.hasPointerCapture(a.id))a.handle.releasePointerCapture(a.id);}
    function register(pane,header,label){
        if(records.has(pane))return;
        const handles={};pane.dataset.dockResizable='';
        for(const axis of ['width','height']){
            const h=document.createElement('button');h.type='button';h.className='dock-resize-grip';h.dataset.axis=axis;h.textContent=axis==='width'?'↔':'↕';
            h.title='Resize '+label+' '+axis+' · drag or arrows; Home resets';
            h.setAttribute('aria-label','Resize '+label+' '+axis);h.setAttribute('role','separator');h.setAttribute('aria-orientation',axis==='width'?'vertical':'horizontal');
            const close=header.querySelector('.suite-pane-close,.panel-close,.pane-close-icon,[data-suite-pane-close]');header.insertBefore(h,close||null);handles[axis]=h;
            h.addEventListener('pointerdown',e=>{
                if(h.disabled||drag||!e.isPrimary||e.button!==0)return;e.preventDefault();e.stopPropagation();
                drag={pane,axis,handle:h,id:e.pointerId,x:e.clientX,y:e.clientY,start:value(pane,axis),before:desired[pane.id]?{...desired[pane.id]}:null,sign:side(pane)===0?1:-1};h.setPointerCapture(e.pointerId);
            },{signal});
            h.addEventListener('pointermove',e=>{if(drag?.handle!==h||drag.id!==e.pointerId)return;const l=limits(),v=drag.start+(axis==='width'?drag.sign*(e.clientX-drag.x):e.clientY-drag.y);set(pane,axis,clampDimension(v,axis==='width'?l.minWidth:l.minHeight,axis==='width'?l.maxWidth:l.maxHeight));},{signal});
            h.addEventListener('pointerup',e=>{if(drag?.handle===h&&drag.id===e.pointerId)finish()},{signal});
            h.addEventListener('pointercancel',e=>{if(drag?.handle===h&&drag.id===e.pointerId)finish(true)},{signal});
            h.addEventListener('lostpointercapture',()=>{if(drag?.handle===h)finish(true)},{signal});
            h.addEventListener('keydown',e=>{if(e.key==='Escape'&&drag?.handle===h){finish(true);e.preventDefault();e.stopPropagation();return}if(h.disabled)return;const l=limits();let amount=0;
                if(e.key==='Home'){set(pane,axis,null);persist()}
                else if(axis==='width'&&['ArrowLeft','ArrowRight'].includes(e.key)){amount=(e.key==='ArrowRight'?1:-1)*20;set(pane,axis,clampDimension(value(pane,axis,l)+amount,l.minWidth,l.maxWidth));persist()}
                else if(axis==='height'&&['ArrowUp','ArrowDown'].includes(e.key)){amount=(e.key==='ArrowDown'?1:-1)*20;set(pane,axis,clampDimension(value(pane,axis,l)+amount,l.minHeight,l.maxHeight));persist()}
                else return;e.preventDefault();e.stopImmediatePropagation();
            },{signal});
            h.addEventListener('dblclick',()=>{set(pane,axis,null);persist()},{signal});
        }
        records.set(pane,handles);schedule();
    }
    window.addEventListener('resize',schedule,{signal});window.addEventListener('blur',()=>finish(true),{signal});
    signal.addEventListener('abort',()=>{finish(true);observer.disconnect();mutation.disconnect();for(const [p,h] of records){delete p.dataset.dockResizable;Object.values(h).forEach(n=>n.remove());}},{once:true});
    return {register,schedule};
}
