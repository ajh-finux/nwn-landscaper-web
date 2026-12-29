// SPDX-License-Identifier: MIT
// Clock reports explicit *schematic* generation requests in this view, not native export.
const registryKey=Symbol.for('finux.preview-request-clock.v1');
function scopes(){
    let root=window;try{if(window.top.document)root=window.top}catch{}
    return root[registryKey]??=(new Map());
}
function stateFor(scope){
    const all=scopes();
    if(!all.has(scope))all.set(scope,{states:new Map(),active:new Map(),listeners:new Set()});
    return all.get(scope);
}
export function previewScope(doc){return doc?.region?'retained:'+doc.region.id+':'+doc.region.gridSha256:'unbound';}
export function previewRequestClock(host,{timeoutMs=20000,now=()=>Date.now()}={}){
    let scope='unbound',store=stateFor(scope),selected=null,closed=false;
    const badge=document.createElement('button'), tooltip=document.createElement('span');
    const id='preview-clock-'+Math.random().toString(36).slice(2);
    badge.type='button';badge.textContent='◷';badge.setAttribute('aria-describedby',id);
    badge.style.cssText='padding:.15em .45em;min-width:1.65em;position:relative';
    tooltip.id=id;tooltip.setAttribute('role','tooltip');tooltip.hidden=true;
    tooltip.style.cssText='position:absolute;top:100%;right:0;z-index:99;min-width:200px;padding:.45em;background:#17202a;color:#fff;border:1px solid #8596a1;border-radius:4px;text-align:left;white-space:normal;font-size:.85rem';
    const wrap=document.createElement('span');wrap.style.position='relative';wrap.style.display='inline-flex';wrap.append(badge,tooltip);host.append(wrap);
    const announce=()=>{
        if(closed)return;
        const s=store.states.get(selected), elapsed=s?Math.max(0,Math.round(((s.ended??now())-s.started)/1000)):null;
        const state=s?.state??'Idle';
        const message=selected?selected+' · '+state+(elapsed===null?'':' · '+elapsed+'s')+(s?.detail?' · '+s.detail:'')+' · schematic, not native (last request)':'Select an area · schematic, not native';
        badge.dataset.state=state.toLowerCase();badge.setAttribute('aria-label',message);badge.title=message;tooltip.textContent=message;
        badge.style.color=state==='Complete'?'#77d6a0':state==='Failure'||state==='Timed out'?'#f0a080':state==='Running'||state==='Queued'?'#ffd583':'';
    };
    badge.addEventListener('mouseenter',()=>{announce();tooltip.hidden=false});badge.addEventListener('mouseleave',()=>{if(document.activeElement!==badge)tooltip.hidden=true});
    badge.addEventListener('focus',()=>{announce();tooltip.hidden=false});badge.addEventListener('blur',()=>tooltip.hidden=true);
    badge.addEventListener('keydown',e=>{if(e.key==='Escape'){tooltip.hidden=true;e.preventDefault();e.stopPropagation()}});
    const ticking=setInterval(announce,1000);
    const set=(owner,s,state,detail,terminal=false)=>{s.state=state;s.detail=detail;if(terminal)s.ended=now();else delete s.ended;for(const notify of owner.listeners)notify()};
    function run(areaId,work){
        if(closed||!areaId)return Promise.resolve();
        const owner=store;
        if(owner.active.has(areaId))return owner.active.get(areaId);
        const s={started:now()};owner.states.set(areaId,s);set(owner,s,'Queued','Waiting for preview source');
        const task=Promise.resolve().then(async()=>{
            if(closed){set(owner,s,'Cancelled','View closed',true);return;}
            set(owner,s,'Running','Generating or checking cached preview');
            const timeout=setTimeout(()=>set(owner,s,'Timed out','Still waiting; duplicate requests blocked'),timeoutMs);
            try{
                const result=await work();
                if(closed){set(owner,s,'Cancelled','View closed',true);return;}
                if(result?.preview) set(owner,s,'Complete','Preview available',true);
                else if(result?.error) set(owner,s,'Failure',result.error,true);
                else set(owner,s,'Cancelled','No current preview; request superseded',true);
            }catch(e){if(!closed)set(owner,s,'Failure',e.message??String(e),true)}
            finally{clearTimeout(timeout)}
        }).finally(()=>owner.active.delete(areaId));
        owner.active.set(areaId,task);return task;
    }
    store.listeners.add(announce);announce();
    return {setScope(id){store.listeners.delete(announce);scope=id;store=stateFor(scope);store.listeners.add(announce);announce()},select(id){selected=id;announce()},active:id=>store.active.has(id),run,close(){closed=true;store.listeners.delete(announce);clearInterval(ticking);wrap.remove()}};
}
export function bindPreviewVisibility(input,onChange){
    let key=null;
    const read=()=>{try{return key?localStorage.getItem(key)==='true':false}catch{return false}};
    function sync(){input.checked=read();onChange?.()}
    function set(value){input.checked=!!value;try{if(key)localStorage.setItem(key,String(input.checked))}catch{}onChange?.()}
    const receive=e=>{if(e.key===key)sync()};
    input.addEventListener('change',()=>set(input.checked));
    window.addEventListener('storage',receive);
    return {setScope(scope){key='finux:preview-visible:'+scope;sync()},set,close(){window.removeEventListener('storage',receive)}};

}
