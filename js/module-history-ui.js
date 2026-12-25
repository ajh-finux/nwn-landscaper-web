// SPDX-License-Identifier: MIT
// Detached, exact-source preview. Never imports a historical document into the
// editor, creates a workspace, or borrows today's native companion files.
import {moduleBase,sameModuleBase,documentSha} from './module-authority-client.js';
const button=(text,run,disabled=false)=>{
    const b=document.createElement('button');b.type='button';b.textContent=text;b.disabled=disabled;b.onclick=run;return b;
};
const note=text=>Object.assign(document.createElement('p'),{textContent:text});
const scope=row=>({module_id:row.module_id,area:row.area});
function headMatches(row,head){
    return head && ['module_id','module_serial','module_sha256','area','area_serial','editable_sha256'].every(k=>row[k]===head[k]);
}
function elevation(canvas,doc){
    const nx=doc.tiles*16+1,ny=(doc.tilesY??doc.tiles)*16+1;
    if(!Number.isSafeInteger(doc.tiles)||!Number.isSafeInteger(doc.tilesY??doc.tiles)||nx<17||ny<17||nx>8193||ny>8193||typeof doc.heights!=='string')
        throw Error('Unsupported historical terrain dimensions.');
    const bytes=Uint8Array.from(atob(doc.heights),c=>c.charCodeAt(0));
    if(bytes.length!==nx*ny*4)throw Error('Historical height samples do not match their dimensions.');
    const source=new DataView(bytes.buffer);
    const read=i=>source.getFloat32(i*4,true);
    let low=Infinity,high=-Infinity;
    for(let i=0;i<nx*ny;i++){
        const v=read(i);if(!Number.isFinite(v))throw Error('Invalid historical terrain height.');
        low=Math.min(low,v);high=Math.max(high,v);
    }
    const factor=Math.min(1,320/Math.max(nx,ny));
    canvas.width=Math.max(1,Math.round(nx*factor));canvas.height=Math.max(1,Math.round(ny*factor));
    const ctx=canvas.getContext('2d'),rgb=ctx.createImageData(canvas.width,canvas.height);
    for(let y=0;y<canvas.height;y++)for(let x=0;x<canvas.width;x++){
        const sx=Math.round((nx-1)*x/Math.max(1,canvas.width-1)),sy=Math.round((ny-1)*(1-y/Math.max(1,canvas.height-1)));
        const t=high-low<.01?.5:(read(sy*nx+sx)-low)/(high-low),i=(y*canvas.width+x)*4;
        rgb.data.set([Math.round(38+200*t),Math.round(75+138*t),Math.round(112-56*t),255],i);
    }
    ctx.putImageData(rgb,0,0);
    return {width:doc.tiles*10,height:(doc.tilesY??doc.tiles)*10,low,high};
}
export function initRevisionChooser({dialog,list,status,get,openLatest,refreshSave,fail,currentLocked}){
    let generation=0,detached=false;
    const isCurrent=token=>dialog.open&&generation===token;
    const setDetached=val=>{detached=val;refreshSave();};
    const error=(token,e)=>{if(isCurrent(token))fail(e);};
    const clear=()=>list.replaceChildren();
    async function maps(){
        const token=++generation;setDetached(false);clear();status.textContent='Reading native map serials…';
        try{
            const response=await get('list');if(!isCurrent(token))return;
            status.textContent=response.areas.length?'Choose a map, then choose its native revision.':'No native area has a verified editable source.';
            for(const raw of response.areas){
                const row=moduleBase(raw);
                list.append(button(row.area+' · '+row.module_id,()=>void revisions(row)));
            }
        }catch(e){error(token,e);}
    }
    async function revisions(row){
        const token=++generation;setDetached(false);clear();
        status.textContent='Reading authoritative checkpoints for '+row.area+'…';
        list.append(button('← Choose another map',maps));
        const latest=button('Open latest · area revision '+row.area_serial+' / module serial '+row.module_serial,
            ()=>{if(isCurrent(token)&&!currentLocked())void openLatest(row).catch(fail);});
        latest.title='Normal guarded pull of the latest native module; historical inspection never calls this action.';
        list.append(latest);
        try{
            const history=await get('history?'+new URLSearchParams(scope(row)));if(!isCurrent(token))return;
            if(!headMatches(row,history.head)){latest.disabled=true;throw Error('Current map revision changed. Choose the map again.');}
            status.textContent='Latest is editable through normal guarded pull. Checkpoints are detached; their immutable artifacts are verified on open.';
            let preceding=Infinity;
            const verifiedRows=[];
            for(const item of history.revisions){
                const base=moduleBase(item);
                if(base.module_id!==row.module_id||base.area!==row.area||base.area_serial>=preceding||typeof item.checkpoint!=='string')
                    throw Error('Invalid or unordered revision history.');
                preceding=base.area_serial;
                verifiedRows.push({base,checkpoint:item.checkpoint});
            }
            for(const {base,checkpoint} of verifiedRows){
                list.append(button('Inspect area revision '+base.area_serial+' · module '+base.module_serial+' · '+checkpoint,
                    ()=>void inspect(row,base,checkpoint)));
            }
        }catch(e){error(token,e);}
    }
    async function inspect(row,base,checkpoint){
        const token=++generation;setDetached(true);clear();status.textContent='Verifying historical source…';
        list.append(button('← Back to map revisions',()=>void revisions(row)));
        try{
            const result=await get('history-revision?'+new URLSearchParams(base));if(!isCurrent(token))return;
            if(!sameModuleBase(base,result)||result.read_only!==true||result.checkpoint!==checkpoint||result.verification!=='verified-retained-artifacts')
                throw Error('Historical revision changed or could not be verified.');
            const bytes=Uint8Array.from(atob(result.document_b64),c=>c.charCodeAt(0));
            if(await documentSha(bytes)!==result.document_sha256)throw Error('Historical document checksum mismatch.');
            if(!isCurrent(token))return;
            const doc=JSON.parse(new TextDecoder().decode(bytes));
            const heading=document.createElement('h3');
            heading.textContent=row.area+' · historical area revision '+base.area_serial+' (read-only)';
            const canvas=document.createElement('canvas');canvas.setAttribute('aria-label','Historical terrain elevation preview, north up');canvas.style.width='min(100%, 320px)';canvas.style.height='auto';canvas.style.imageRendering='pixelated';
            const measure=elevation(canvas,doc);
            const evidence=note('Native module serial '+base.module_serial+' · checkpoint '+checkpoint+' · document '+result.document_sha256.slice(0,12));evidence.title=result.document_sha256;
            list.append(heading,evidence,canvas,note('North up · '+measure.width+' × '+measure.height+' metres · height '+measure.low.toFixed(2)+' to '+measure.high.toFixed(2)+' m. Elevation only; not a full native 3D or walkability preview.'),
                note('Detached historical view. Current workspace and module are unchanged. Forking this checkpoint is not supported.'),
                button('Save historical revision (unavailable)',null,true));
            status.textContent='Verified immutable checkpoint · no edits or save available.';
        }catch(e){error(token,e);}
    }
    dialog.addEventListener('close',()=>{generation++;setDetached(false);});
    return Object.freeze({show(){if(!dialog.open)dialog.showModal();void maps();},detached:()=>detached});
}
