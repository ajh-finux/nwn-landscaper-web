// Read-only build identity, isolated review candidate; no automatic reload, no private browser inspection.
const MARKER=/^suite-[a-z0-9][a-z0-9-]{1,110}$/;
const MAX=512*1024;
export function readMarker(doc) {
    const nodes=doc.querySelectorAll('meta[name="finux-review-build"]'),value=nodes.length===1?nodes[0].content:'';
    return MARKER.test(value)?value:null;
}
export function state(loaded,available,observedAt) {
    const l=MARKER.test(loaded??'')?loaded:null,a=MARKER.test(available??'')?available:null;
    return {loaded:l,available:a,observedAt:observedAt??null,
      detail:!a?'Available build unknown; no reload performed.':!l?'Loaded build unknown.':l===a?'Loaded and available markers match (review only).':'Available differs from loaded. Finish/save work before any deliberate reload.'};
}
export async function readAvailable(origin,{fetcher=fetch,parse=(x)=>new DOMParser().parseFromString(x,'text/html')}={}) {
    const base=new URL(origin);
    if(base.protocol!=='http:'||base.hostname!=='127.0.0.1'||base.username||base.password||base.pathname!=='/')throw Error('Not fixed local review origin');
    const url=new URL('/',base).href,c=new AbortController(),timer=setTimeout(()=>c.abort(),5000);
    try {
        const r=await fetcher(url,{cache:'no-store',credentials:'omit',redirect:'error',signal:c.signal});
        if(!r.ok||r.url!==url||!r.headers.get('content-type')?.toLowerCase().startsWith('text/html'))throw Error('Unexpected served response');
        const length=r.headers.get('content-length');if(length!==null&&(!/^\d+$/.test(length)||Number(length)>MAX))throw Error('Oversized response');
        if(!r.body)throw Error('Unbounded response');
        const reader=r.body.getReader(),decoder=new TextDecoder('utf-8',{fatal:true});
        let n=0,html='';
        try {
            while(true) {
                const {value,done}=await reader.read();if(done)break;
                n+=value.byteLength;if(n>MAX){await reader.cancel();throw Error('Oversized response');}
                html+=decoder.decode(value,{stream:true});
            }
            html+=decoder.decode();
        } finally {reader.releaseLock();}
        const marker=readMarker(parse(html));if(!marker)throw Error('Missing/ambiguous marker');
        return marker;
    } finally {clearTimeout(timer);}
}
export function mount(doc,origin,read=readAvailable,clock=()=>new Date().toISOString()) {
    const panels=[...doc.querySelectorAll('[data-release-status]')];
    if(!panels.length)return null;
    const loaded=readMarker(doc); // immutable for this loaded document
    let running=null,value=state(loaded,null,null);
    const show=v=>{
        for(const panel of panels) {
            panel.querySelector('[data-release-loaded]').textContent='Loaded: '+(v.loaded??'unknown');
            panel.querySelector('[data-release-available]').textContent='Available: '+(v.available??'not verified');
            panel.querySelector('[data-release-detail]').textContent=v.detail+(v.observedAt?' Checked '+v.observedAt:'');
        }
    };
    const refresh=()=>{
        if(running)return running;
        running=(async()=>{
            let available=null;try{available=await read(origin)}catch{}
            value=state(loaded,available,clock());show(value);return value;
        })().finally(()=>{running=null;});
        return running;
    };
    for(const panel of panels){
        panel.querySelector('[data-release-check]').addEventListener('click',()=>void refresh());
        panel.addEventListener('toggle',()=>{if(panel.open)void refresh();});
    }
    show(value);return {refresh,getState:()=>value};
}
if(typeof document!=='undefined')mount(document,location.origin);
