// SPDX-License-Identifier: MIT
import {api,failure} from './api.js';
import {$,say} from './dom.js';
import {initRevisionChooser} from './module-history-ui.js';
import {moduleBase,documentSha,reviewedExport,saveRequest,sameModuleBase,parseModulePull,sharedSnapshotProof} from './module-authority-client.js';

async function get(path) {
    const r=await api('/api/module-authority/'+path,{cache:'no-store',own:true,redirect:'error'});
    if(!r.ok)throw new Error(await failure(r));return r.json();
}
export async function initModuleAuthority(ctx) {
    const pull=$('btnModulePull'),save=$('btnModuleSave'),dialog=$('moduleAuthorityDialog'),list=$('moduleAuthorityList'),status=$('moduleAuthorityStatus');
    let bound=null,boundArea=null,boundEditorName=null,busy=false,pending=null,chooser=null;
    const ordinary=()=>!chooser?.detached()&&!!bound&&ctx.area()===boundArea&&!ctx.readOnly();
    const sharedReady=()=>!chooser?.detached()&&bound&&ctx.area()?.name===boundEditorName&&ctx.sharedOwner?.() ? ctx.sharedCheckpoint?.() : null;
    const sharedRetry=()=>!chooser?.detached()&&!!pending?.shared&&!!bound&&sameModuleBase(pending.base,bound)&&ctx.area()?.name===boundEditorName&&ctx.sharedOwner?.();
    const refresh=()=>{save.disabled=!!chooser?.detached()||busy||(!ordinary()&&!sharedReady()&&!sharedRetry());};
    const fail=e=>{status.textContent=e.message;say(e.message);};
    const open=async row=>{
        if(busy||ctx.readOnly())throw new Error('Leave the shared or read-only session before pulling a module area.');
        busy=true;refresh();
        try{
            const response=await get('pull?'+new URLSearchParams({area:row.area}));
            if(!sameModuleBase(row,response))throw new Error('Module serial changed; refresh and pull again.');
            await ctx.open(response);
            bound=moduleBase(response);boundArea=ctx.area();boundEditorName=response.editor_name;pending=null;
            say('Pulled native '+bound.area+' · module serial '+bound.module_serial+'.');
            dialog.close();
        }finally{busy=false;refresh();}
    };
    try {await get('list');}catch{return;}
    pull.hidden=save.hidden=false;
    chooser=initRevisionChooser({dialog,list,status,get,openLatest:open,refreshSave:refresh,fail,currentLocked:ctx.readOnly});
    pull.onclick=()=>{
        if(ctx.readOnly())return fail(new Error('Leave the shared or read-only session first.'));
        chooser.show();
    };
    async function submitPending() {
        const shared=pending.shared;
        const res=await api('/api/module-authority/'+(shared?'shared-save':'save'),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(pending.request),own:true});
        if(!res.ok){
            if(res.status===400||res.status===403||res.status===409)pending=null;
            throw new Error(await failure(res));
        }
        const receipt=await res.json();
        bound=moduleBase(receipt);pending=null;
        say('Saved native '+bound.area+' · module serial '+bound.module_serial+(shared?' · acknowledged shared checkpoint.':'.'));
    }
    async function saveShared(checkpoint) {
        if(pending)throw new Error('A previous native save is unconfirmed; resolve it first.');
        const r=await api('/api/session/snapshot?'+new URLSearchParams({area:boundEditorName}),{own:true,cache:'no-store'});
        if(!r.ok)throw new Error(await failure(r));
        const bytes=new Uint8Array(await r.arrayBuffer());
        const document=JSON.parse(new TextDecoder().decode(bytes));
        const proof=sharedSnapshotProof(checkpoint,r.headers,document);
        const digest=await documentSha(bytes);
        const registered=await get('list'),id=reviewedExport(registered,bound.area,digest);
        const stillOwned=()=>ctx.area()?.name===boundEditorName&&ctx.sharedOwner?.();
        if(!stillOwned())throw new Error('The shared area changed before its native checkpoint.');
        if(id==='auto'){
            say('Baking the acknowledged shared snapshot…');
            await ctx.exportSharedDraft(document,stillOwned);
        }
        if(!stillOwned())throw new Error('The shared area changed while baking; no module commit sent.');
        pending={base:bound,digest,id,shared:true,request:{...saveRequest(bound,id,bytes,crypto.randomUUID()),shared_snapshot:proof}};
        await submitPending();
    }
    save.onclick=async()=>{
        if(busy||(!ordinary()&&!sharedReady()&&!sharedRetry()))return;
        busy=true;refresh();
        try{
            if(sharedRetry()){await submitPending();return;}
            const checkpoint=sharedReady();
            if(checkpoint){await saveShared(checkpoint);return;}
            if(!ordinary())throw new Error('Leave shared editing or wait for an acknowledged snapshot.');
            await ctx.flushSave();
            if(ctx.area()!==boundArea||ctx.unsaved()||ctx.readOnly())throw new Error('Save the current working draft before its native commit.');
            const r=await api('/api/area?name='+encodeURIComponent(boundArea.name),{own:true,cache:'no-store'});
            if(!r.ok)throw new Error(await failure(r));const bytes=new Uint8Array(await r.arrayBuffer());
            const digest=await documentSha(bytes);const registered=await get('list');
            const id=reviewedExport(registered,bound.area,digest);
            if(ctx.area()!==boundArea||ctx.unsaved()||ctx.readOnly())throw new Error('The open draft changed; review it again.');
            if(pending && (!sameModuleBase(pending.base,bound)||pending.digest!==digest||pending.id!==id))
                throw new Error('A previous native save is unconfirmed. Pull its current module serial before changing the draft.');
            if(!pending&&id==='auto'){
                say('Baking the saved module draft…');
                await ctx.exportDraft();
                if(ctx.area()!==boundArea||ctx.unsaved()||ctx.readOnly())throw new Error('The open draft changed while baking; no module commit sent.');
                const check=await api('/api/area?name='+encodeURIComponent(boundArea.name),{own:true,cache:'no-store'});
                if(!check.ok||await documentSha(new Uint8Array(await check.arrayBuffer()))!==digest)
                    throw new Error('The exported working draft changed; no module commit sent.');
            }
            if(!pending)pending={base:bound,digest,id,request:saveRequest(bound,id,bytes,crypto.randomUUID())};
            await submitPending();
        }catch(e){fail(e);}finally{busy=false;refresh();}
    };
    // Native procedural handoff is serial-guarded, not a date or area-name guess.
    try{
        const launch=parseModulePull(new URLSearchParams(location.search));
        if(launch){
            const response=await get('list');
            const row=response.areas.find(x=>x.area===launch.area&&x.module_serial===launch.module_serial&&x.module_sha256===launch.module_sha256&&x.area_serial===launch.area_serial);
            if(!row)throw new Error('Native module changed since the procedural overview. Refresh it.');
            await open(row);
        }
    }catch(e){fail(e);}
    // File-menu opening refreshes eligibility after ordinary navigation.
    $('menuFile').addEventListener('click',refresh,{capture:true});
    ctx.registerRefresh?.(refresh);
    refresh();
}
