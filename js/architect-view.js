// SPDX-License-Identifier: MIT
import { bindChromeCollapse } from './suite-chrome.js';
import { mountArchitectLayers } from './architect-layers.js';
import { suiteTemplate } from './finux-suite-template.js';
import { listConstructions,newConstructionId,legacyConstruction,constructionDraftKey,saveConstruction } from './architect-construction-drafts.js';
import { buildingBundleLimit, exportConstructionBundle, importConstructionCopy } from './architect-construction-interchange.js';
import { nativeInterior, nativePlan, nativeFootprint } from './architect-native.js';
import { assemblyRegistry, componentTray, wallComponents, registerWallComponents } from './assembly-components.js';
const key = (area, id) => JSON.stringify([area, id]);
const make = (kind, text) => {
    const el = document.createElement(kind);
    if (text) el.textContent = text;
    return el;
};
const registry = assemblyRegistry();
registerWallComponents(registry);

function plan(area) {
    const canvas = make('canvas');
    canvas.width = area.nx;
    canvas.height = area.ny;
    canvas.className = 'finux-interior-plan';
    canvas.setAttribute('aria-label','Saved interior, north up, one pixel per terrain sample');
    canvas.setAttribute('role','img');
    const ctx = canvas.getContext('2d');
    const pixels = ctx.createImageData(area.nx,area.ny);
    const colors = [[215,188,139,255],[37,50,71,255],[58,129,169,255],[14,16,19,255]];
    for (let j=0; j<area.ny; j++) for (let i=0; i<area.nx; i++) {
        const k = j*area.nx+i;
        const index = area.void(i,j) ? 1 : area.chasm?.[k] ? 3 : area.depth(i,j)>0 ? 2 : 0;
        pixels.data.set(colors[index], ((area.ny-1-j)*area.nx+i)*4);
    }
    ctx.putImageData(pixels,0,0);
    return canvas;
}
/** A fixed same-origin frame gives the existing View implementation an isolated life cycle. */
async function sceneReference(readScene, bounds, signal) {
    const frame=make('iframe');
    frame.className='architect-look-frame';
    frame.setAttribute('aria-hidden','true');
    frame.title='Landscaper cutaway renderer';
    const markup=await suiteTemplate('native-look',null,signal);
    const area=await readScene(signal);
    if(signal.aborted) throw signal.reason;
    frame.srcdoc=markup;
    document.body.append(frame);
    const stop=()=>frame.remove();
    signal.addEventListener('abort',stop,{once:true});
    try {
        const deadline=performance.now()+15000;
        while(!frame.contentWindow?.landscaperLook) {
            if (signal.aborted) throw signal.reason;
            if(performance.now()>deadline) throw Error('The shared native viewer did not start.');
            await new Promise(resolve=>setTimeout(resolve,50));
        }
        const look=frame.contentWindow.landscaperLook;
        const timeout=new Promise((_,reject)=>{
            const id=setTimeout(()=>reject(Error('The native scene timed out.')),100000);
            frame.cleanupTimer=()=>clearTimeout(id);
        });
        const result=await Promise.race([(async()=>{
            await look.show('architect-tankard',area);
            return look.orthographicReference(bounds,1.7);
        })(),timeout]);
        if(signal.aborted) throw signal.reason;
        return {...result,bounds};
    } finally {
        frame.cleanupTimer?.();
        signal.removeEventListener('abort',stop);
        stop();
    }
}

export function architectStartTarget({object, linkedInterior, currentArea, savedInteriors, previewKey}) {
    if (object?.type === 'building') return linkedInterior ?? '';
    if (object?.type === 'building-interior') return object.id;
    return savedInteriors.has(currentArea) ? currentArea : (previewKey ?? '');
}

export function architectAdapter({listInteriors, readInterior, readLinks, nativePreview}) {
    return {
        id:'architect',label:'NWN Architect',access:'read-only',objectTypes:['building','building-interior'],
        async open({context,object,signal}) {
            const section=make('section'); section.className='finux-architect';
            const aside=make('aside'), body=make('div'), status=make('p');
            aside.append(make('h2','Interior areas'));
            const construction=make('div');construction.className='architect-construction-launch';
            const newConstruction=make('button','New Construction'), resumeConstruction=make('button','Resume Draft');
            newConstruction.type=resumeConstruction.type='button';newConstruction.dataset.suiteMenuControl='architect-new';resumeConstruction.dataset.suiteMenuControl='architect-resume';
            construction.append(newConstruction,resumeConstruction);aside.append(construction);

            const field=make('label','Saved building interior');
            const picker=make('select');
            field.append(picker); aside.append(field);
            const tray=componentTray(wallComponents, registry);
            aside.append(tray);
            const operations = make('fieldset');
            operations.append(make('legend','File'));
            const fileLabel=make('label','Open saved NWN interior (.are)');
            const file=make('input');
            file.type='file';
            file.accept='.are';
            fileLabel.append(file);
            operations.append(fileLabel);
            for (const label of ['Save interior', 'Edit door links']) {
                const button = make('button', label);
                button.disabled = true;
                button.title = 'Unavailable in the read-only view';
                operations.append(button);
            }
            aside.append(operations);
            const tools=make('fieldset');
            tools.append(make('legend','Interior tools'));
            for (const label of ['Walls','Openings','Floors','Things','Templates','Import sketch','3D cutaway','Export grid','Check','Export to NWN']) {
                const button=make('button',label);
                button.disabled=true;
                button.title='Planned · unavailable in the read-only view';
                tools.append(button);
            }
            aside.append(tools);
            const draft=make('button','Open disposable wall assembly');
            draft.type='button';draft.dataset.suiteMenuControl='architect-wall';
            tray.append(draft);
            draft.onclick=async()=>{
                if (section.querySelector('dialog')) return;
                const dialog=make('dialog');
                const close=make('button','Discard draft and return');
                const frame=make('iframe');
                frame.title='Disposable wall assembly';
                draft.disabled=true;
                try { frame.srcdoc=await suiteTemplate('assembly',null,signal); }
                catch (error) { if (!signal.aborted) status.textContent=error.message; return; }
                finally { draft.disabled=false; }
                if (signal.aborted || !section.isConnected) return;
                frame.className='finux-suite-frame';
                close.onclick=()=>dialog.close();
                dialog.addEventListener('close',()=>dialog.remove(),{once:true});
                dialog.append(close,frame);
                section.append(dialog);
                dialog.showModal();
            };
            status.setAttribute('role','status'); body.append(status); section.append(aside,body);
            bindChromeCollapse(aside,{label:'sidebar',collapsedClass:'suite-side-collapsed',key:'finux.architect.sideCollapsed.v1',edgeHost:section,onChange:folded=>section.classList.toggle('suite-architect-side-collapsed',folded)});
            const [interiors, links] = await Promise.all([listInteriors(signal).catch(()=>[]), Promise.resolve().then(()=>readLinks(signal)).catch(()=>new Map())]);
            if (signal.aborted) return section;
            const allowed=new Set(interiors.map(a=>a.name));
            picker.append(new Option('Author or open a floor','authored-floor'),new Option('Geometric assembly','geometry-assembly'));
            for (const item of interiors) picker.append(new Option(item.label||item.name,item.name));
            const previewKey=nativePreview ? 'native:'+nativePreview.id : null;
            if (previewKey) picker.append(new Option(nativePreview.shortLabel ?? nativePreview.label,previewKey));
            const metadata=object?.type==='building' ? links.get(key(context.area,object.id)) : null;
            // Only edit-time metadata. Neither direction nor in-game links are inferred.
            if (metadata) {
                aside.append(make('p','Editing link: '+metadata.exterior+' / '+metadata.object+' → '+metadata.interior+'. No game transition is created.'));
                if (metadata.exit || metadata.entry)
                    aside.append(make('p','Door metadata: '+(metadata.exit||'not set')+' → '+(metadata.entry||'not set')));
            } else if(object?.type==='building') aside.append(make('p','This building has no interior editing link.'));
            const viewKey='finux.architect.active-construction.v1';
            let last=0, layerView, floorController;
            function storeConstruction(id){
                try{
                    if(id){constructionDraftKey(id);sessionStorage.setItem(viewKey,id);}
                    else sessionStorage.removeItem(viewKey);
                }catch{}
            }
            function lastConstruction(){
                try{const stored=sessionStorage.getItem(viewKey);if(stored)constructionDraftKey(stored);return stored;}
                catch{return null;}
            }
            const importBuilding=make('button','Import building file'), buildingInput=make('input');
            importBuilding.type='button';buildingInput.type='file';
            buildingInput.accept='.finux-building.json,application/json';buildingInput.hidden=true;
            construction.append(importBuilding,buildingInput);
            importBuilding.dataset.suiteMenuControl='architect-import';importBuilding.onclick=()=>buildingInput.click();
            buildingInput.onchange=async()=>{
                const selectedFile=buildingInput.files?.[0];buildingInput.value='';
                if(!selectedFile)return;
                const before=last;importBuilding.disabled=true;
                try{
                    if(selectedFile.size>buildingBundleLimit)throw Error('Building file exceeds the 512 KiB limit.');
                    const raw=await selectedFile.text();
                    if(signal.aborted||last!==before)return;
                    const result=importConstructionCopy(localStorage,raw);
                    await show('geometry-assembly',result.id);
                    if(!signal.aborted)status.textContent='Opened a new editable copy ('+result.count+' parts).';
                }catch(error){if(!signal.aborted&&last===before)status.textContent=error.message;}
                finally{importBuilding.disabled=false;}
            };
            function downloadBuilding(id){
                const raw=exportConstructionBundle(localStorage,id);
                const url=URL.createObjectURL(new Blob([raw],{type:'application/json'}));
                const a=make('a');a.href=url;a.download='construction.finux-building.json';
                a.hidden=true;section.append(a);a.click();a.remove();
                setTimeout(()=>URL.revokeObjectURL(url),1000);
            }
            const clearLayers=()=>{ floorController?.abort(); floorController=null; layerView?.destroy(); layerView=null; };
            signal.addEventListener('abort',clearLayers,{once:true});
            async function show(route=picker.value,draftId=legacyConstruction) {
                clearLayers();
                const k=++last, id=route;
                const constructionRoute=['new-construction','resume-construction','geometry-assembly'].includes(id);
                newConstruction.setAttribute('aria-pressed',String(id==='new-construction'));
                resumeConstruction.setAttribute('aria-pressed',String(id==='resume-construction'));
                status.textContent='';

                section.classList.toggle('architect-floor-mode',id==='authored-floor'||constructionRoute);
                for(const panel of [tray,operations,tools]) panel.hidden=id==='authored-floor'||constructionRoute;
                body.replaceChildren(status);
                if(id==='new-construction'||id==='resume-construction'){
                    const panel=make('section');panel.className='architect-construction-start';body.append(panel);
                    const heading=make('h2',id==='new-construction'?'New Construction':'Resume Draft');
                    heading.tabIndex=-1;panel.append(heading);heading.focus();
                    if(id==='new-construction'){
                        panel.append(make('p','Choose a construction type. Blank opens Setup with an empty draft.'));
                        const types=make('fieldset');types.append(make('legend','Construction type'));
                        const picker=make('select');picker.setAttribute('aria-label','Construction type');
                        for(const type of ['Blank','House','Villa','Castle']){
                            const option=new Option(type==='Blank'?type:type+' · coming later',type);
                            option.disabled=type!=='Blank';picker.add(option);
                        }
                        const next=make('button','Continue to Setup');next.type='button';
                        next.onclick=()=>{if(picker.value==='Blank')void show('geometry-assembly',newConstructionId());};
                        types.append(picker,next);panel.append(types);
                        const examples=make('fieldset');examples.append(make('legend','Review examples'));
                        examples.append(make('p','Start a separate block assembly. Existing drafts and maps will not be changed.'));
                        for(const [label,kind] of [['Start a shop walkthrough','shop'],['Start a great-room walkthrough','great-room']]){
                            const sample=make('button',label);sample.type='button';
                            sample.onclick=async()=>{
                                sample.disabled=true;
                                try{
                                    const {sampleConstruction,sampleGreatRoom}=await import('./architect-design-review.js');
                                    if(k!==last||signal.aborted)return;
                                    const example=newConstructionId(), parts=kind==='shop'?sampleConstruction():sampleGreatRoom();
                                    saveConstruction(localStorage,example,parts,null);
                                    await show('geometry-assembly',example);
                                }catch(error){if(k===last&&!signal.aborted)status.textContent=error.message;}
                                finally{sample.disabled=false;}
                            };
                            examples.append(sample);
                        }
                        panel.append(examples);
                    }else{
                        let saved;
                        try{saved=listConstructions(localStorage);}catch{status.textContent='Saved construction drafts are unavailable.';return;}
                        if(!saved.length){panel.append(make('p','No saved construction drafts in this browser.'));return;}
                        const picker=make('select');picker.setAttribute('aria-label','Saved construction drafts');
                        for(const d of saved)picker.add(new Option(d.label+' · '+d.count+' '+(d.count===1?'piece':'pieces'),d.id));
                        const open=make('button','Open Draft');open.type='button';
                        open.onclick=()=>{if(saved.some(d=>d.id===picker.value))void show('geometry-assembly',picker.value);};
                        const exportFile=make('button','Export building file');exportFile.type='button';exportFile.dataset.suiteMenuControl='architect-export';
                        exportFile.onclick=()=>{try{downloadBuilding(picker.value);}catch(error){status.textContent=error.message;}};
                        panel.append(picker,open,exportFile);
                    }
                    return;
                }
                if (id==='geometry-assembly') {
                    const {mountArchitectAssembly}=await import('./architect-assembly.js');
                    if(k===last && !signal.aborted) {
                        storeConstruction(draftId);
                        floorController=new AbortController();body.append(mountArchitectAssembly(floorController.signal,{draftId}));
                    }
                    return;
                }
                if (id==='authored-floor') {
                    const {architectFloor}=await import('./architect-floor.js');
                    if(k===last && !signal.aborted) { floorController=new AbortController(); body.append(architectFloor(floorController.signal,aside)); }
                    return;
                }
                if (!(previewKey && id===previewKey) && !allowed.has(id)) {
                    status.textContent='Choose a saved interior to inspect.'; return;
                }
                status.textContent='Opening '+id+'…';
                try {
                    if (id===previewKey) {
                        const sample=await nativePreview.load(signal);
                        if (k!==last || signal.aborted) return;
                        status.textContent=nativePreview.label+' · '+sample.width+' × '+sample.height+' tiles · '+sample.tileset+' · Read-only test snapshot';
                        const inspection=make('details'), summary=make('summary','Native tile inspector');
                        inspection.append(summary,nativePlan(sample));
                        try {
                            const map=await nativePreview.loadPlan(signal);
                            if(k!==last || signal.aborted) return;
                            const drawing=nativeFootprint(sample,map);
                            const layerHost=make('section');
                            layerHost.className='architect-layers-host';
                            aside.insertBefore(layerHost,tray);
                            layerView=mountArchitectLayers(layerHost,drawing,{engineBitmap:nativePreview.renderUrl ?
                                {url:nativePreview.renderUrl,w:sample.width*10,h:sample.height*10} : undefined});
                            const viewLabel=make('p',nativePreview.readScene ? 'Preparing the Landscaper scene cutaway…' :
                                'North ↑ · Landscaper import render · Toggle the walkmesh in Layers');
                            viewLabel.setAttribute('role','status');
                            body.append(viewLabel,drawing);
                            if(nativePreview.readScene) {
                                const [west,top,width,height]=drawing.getAttribute('viewBox').split(' ').map(Number);
                                const liveLayerView=layerView;
                                void sceneReference(nativePreview.readScene,{west,south:-top-height,width,height},signal).then(image=>{
                                    if(k!==last||signal.aborted) return;
                                    liveLayerView.useScene(image);
                                    viewLabel.textContent='North ↑ · Landscaper native scene cutaway · '+image.originalDoors+' door models and '+
                                        image.originalPlaceables+' placeable models rendered'+(image.missing?' · '+image.missing+' original models unavailable':'');
                                }).catch(error=>{
                                    if(k!==last||signal.aborted) return;
                                    viewLabel.textContent='Using base import image: '+error.message;
                                });
                            }
                        } catch {
                            if(k!==last || signal.aborted) return;
                            body.append(make('p','Walkmesh plan unavailable. The original tiles are below.'));
                            inspection.open=true;
                        }
                        body.append(inspection);
                        return;
                    }
                    const interior=await readInterior(id,signal);
                    if (k!==last || signal.aborted) return;
                    if (interior.kind!=='interior' || interior.name!==id) throw new Error('That saved area is not a building interior.');
                    status.textContent=id+' · '+interior.sizeX+' × '+interior.sizeY+' m · Saved floor plan';
                    body.append(plan(interior), make('p','North ↑ · Sand: floor · Slate: solid rock · Blue: water · Black: chasm'));
                } catch(e) { if(k===last&&!signal.aborted) status.textContent=e.message; }
            }
            file.addEventListener('change',async () => {
                const selected=file.files[0];
                if (!selected) return;
                clearLayers();
                const ticket=++last;
                picker.value='';
                newConstruction.setAttribute('aria-pressed','false');resumeConstruction.setAttribute('aria-pressed','false');
                body.replaceChildren(status);
                status.textContent='Reading '+selected.name+'…';
                try {
                    if (selected.size>32*1024*1024) throw Error('ARE exceeds the 32 MiB file limit.');
                    const saved=nativeInterior(await selected.arrayBuffer());
                    if (signal.aborted || ticket!==last) return;
                    status.textContent=saved.name+' · '+saved.width+' × '+saved.height+' tiles · '+(saved.width*10)+' × '+(saved.height*10)+' m · '+saved.tileset;
                    body.append(make('p','North ↑ · Tile ID / orientation · Hover for coordinates and height'),nativePlan(saved));
                } catch(error) {
                    if (!signal.aborted && ticket===last) status.textContent=error.message;
                }
            });
            newConstruction.onclick=()=>{picker.value='';void show('new-construction');};
            resumeConstruction.onclick=()=>{picker.value='';void show('resume-construction');};
            picker.addEventListener('change',()=>{ file.value=''; if(picker.value!=='geometry-assembly')storeConstruction(null); void show(); });
            const target=architectStartTarget({object, linkedInterior:metadata?.interior, currentArea:context.area, savedInteriors:allowed, previewKey});
            if ((object && target===previewKey) || allowed.has(target)) picker.value=target;
            if (object && target && !allowed.has(target)) aside.append(make('p','The linked interior is not available here.'));
            const previous=!object?lastConstruction():null;
            if(previous){
                picker.value=previous===legacyConstruction?'geometry-assembly':'';
                await show('geometry-assembly',previous);
            }else await show();
            return section;
        },
    };
}
