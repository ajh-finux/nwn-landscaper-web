// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT
import { suiteTemplate } from './finux-suite-template.js';
import { overviewPackagePath } from './procedural-loader-link.js';
import { atlasHandoffParams } from './atlas-handoff.js';

const ref = /^[a-z0-9_][a-z0-9_-]{0,63}$/i;
const short = v => typeof v === 'string' ? v.trim().slice(0, 128) : '';
const key = (area, id) => JSON.stringify([area, id]);
const make = (kind, text) => { const e = document.createElement(kind); if (text) e.textContent = text; return e; };

export function buildingLinks(doc) {
    const result = new Map();
    if (doc?.format !== 'finux-building-edit-links' || doc.version !== 1 || !Array.isArray(doc.links)) return result;
    for (const item of doc.links.slice(0, 5000)) {
        const exterior = short(item?.exteriorArea), object = short(item?.objectId), interior = short(item?.interiorArea);
        if (!ref.test(exterior) || !ref.test(interior) || !object) continue;
        const id = key(exterior, object);
        if (result.has(id)) { result.set(id, null); continue; }
        result.set(id, Object.freeze({ exterior, object, interior,
            entry: short(item.interiorDoorId), exit: short(item.exteriorDoorId) }));
    }
    return result;
}

export function worldviewDocument(input) {
    if (!input?.name || !Number.isInteger(input.nx) || !Number.isInteger(input.ny) ||
        input.nx * input.ny > 4_194_304 || input.heights?.length !== input.nx * input.ny) return null;
    const layer = (id, name, order) => ({id, name, role:order ? 'overlay':'base', order, visible:true, locked:true, opacity:1, weight:1});
    const points = input.curves ?? [];
    const features = points.flatMap((item, index) => {
        if (item.points.length < 2) return [];
        return [{ id:'curve-'+index, kind:item.kind, layerId:'routes', geometry:{type:'LineString', coordinates:item.points} }];
    });
    return { format:'finux-procedural-map', version:1, units:'m', axes:{x:'east',y:'north',origin:'southwest'},
        layers:[layer('terrain','Terrain',0),layer('routes','Authored routes',1)], areas:[{
            id:input.name, name:input.label ?? input.name, width:input.width, height:input.height,
            elevation:{width:input.nx,height:input.ny,spacing:input.spacing,origin:[0,0],values:Array.from(input.heights)},
            features, rasters:[],
        }] };
}

export function worldviewAdapter({ currentDocument, packagePath, openNative }) {
    return {
        id:'worldview',label:'NWN GIS',access:'read-only',objectTypes:['world-region'],
        async open({context,signal,object}) {
            const host=make('section'), tabs=make('div'), draftButton=make('button','Regional editor'), inspectButton=make('button','Inspect source');
            tabs.className='suite-procedural-notice';
            tabs.append(draftButton, inspectButton); host.append(tabs);
            const atlas=object?.type==='atlas-gis-handoff/v1'?atlasHandoffParams(object,location.href):null;
            const configured=packagePath(), region=atlas?.get('region')??(configured?overviewPackagePath(configured,location.href):null);
            const frames=new Map();
            let active=null;
            const receive=async event=>{
                const frame=frames.get('edit'),msg=event.data;
                if(signal.aborted||active!=='edit'||!frame||frame.hidden||event.origin!==location.origin||event.source!==frame.contentWindow||
                    msg?.type!=='finux-open-retained-native/v1'||typeof msg.requestId!=='string'||!/^[-0-9a-f]{36}$/.test(msg.requestId)||typeof msg.url!=='string'||msg.url.length>2048)return;
                let opened=false,detail='Native area not opened; GIS draft retained.';
                try{if(!openNative)throw Error('Same-window native handoff unavailable');opened=await openNative(msg.url);if(opened)detail='Opened retained native area in this window. GIS drafts remain here.'}
                catch(e){detail=e.message??detail}
                if(!signal.aborted&&event.source===frame.contentWindow)event.source.postMessage({type:'finux-open-retained-native-result/v1',requestId:msg.requestId,opened,detail},location.origin);
            };
            window.addEventListener('message',receive);signal.addEventListener('abort',()=>window.removeEventListener('message',receive),{once:true});
            async function show(mode) {
                active=mode;
                draftButton.setAttribute('aria-pressed',String(mode==='edit'));
                inspectButton.setAttribute('aria-pressed',String(mode==='inspect'));
                for(const [id,frame] of frames){frame.hidden=id!==mode;frame.style.display=id===mode?'block':'none';}
                if(frames.has(mode))return;
                const page=new URL('procedural-viewer.html',location.href);
                if(region)page.searchParams.set('region',region);
                if(atlas)for(const [key,value] of atlas)page.searchParams.set(key,value);
                if(mode==='inspect'){
                    page.searchParams.set('suiteView','worldview');
                    if(context.area&&!atlas)page.searchParams.set('focusArea',context.area);
                }
                const frame=make('iframe');
                frame.className='finux-suite-frame';
                frame.title=mode==='edit'?'NWN GIS regional editor':'NWN GIS source inspection';
                frames.set(mode,frame);
                try {
                    frame.srcdoc=await suiteTemplate('worldview',page.searchParams,signal);
                    if(signal.aborted)return;
                    if(mode==='inspect'&&!region)frame.addEventListener('load',()=>{
                        if(!signal.aborted&&frame.contentWindow)frame.contentWindow.postMessage(
                            {type:'finux-worldview-source/v1',document:currentDocument()},location.origin);
                    },{once:true});
                    frame.hidden=active!==mode;frame.style.display=active===mode?'block':'none';
                    host.append(frame); // Keep both modes mounted so local drafts cannot disappear on a mode switch.
                } catch(error) {
                    frames.delete(mode);
                    if(!signal.aborted)host.append(make('p','Unable to open GIS mode: '+error.message));
                }
            }
            draftButton.addEventListener('click',()=>void show('edit'));
            inspectButton.addEventListener('click',()=>void show('inspect'));
            await show(object&&!atlas?'inspect':'edit');
            return host;
        },
    };
}

function plan(inside) {
    const step = Math.max(1, Math.ceil(Math.max(inside.nx,inside.ny)/150));
    const canvas = make('canvas');
    canvas.width=Math.ceil(inside.nx/step);
    canvas.height=Math.ceil(inside.ny/step);
    canvas.className='finux-interior-plan';
    canvas.setAttribute('role','img');
    canvas.setAttribute('aria-label','Top-down schematic of saved interior floor and solid rock');
    const ctx=canvas.getContext('2d');
    for (let y=0;y<canvas.height;y++) for (let x=0;x<canvas.width;x++) {
        const i=Math.min(inside.nx-1,x*step), j=Math.min(inside.ny-1,y*step);
        ctx.fillStyle=inside.void(i,j) ? '#253247' : '#d7bc8b';
        ctx.fillRect(x,canvas.height-y-1,1,1);
    }
    return canvas;
}

export function architectAdapter({listInteriors, readInterior, readLinks}) {
    return {
        id:'architect',label:'NWN Architect',access:'read-only',objectTypes:['building','building-interior'],
        async open({context,object,signal}) {
            const section=make('section'); section.className='finux-architect';
            const aside=make('aside'), body=make('div'), status=make('p');
            aside.append(make('h2','Interior areas'));
            const field=make('label','Saved building interior');
            const picker=make('select');
            field.append(picker); aside.append(field);
            status.setAttribute('role','status'); body.append(status); section.append(aside,body);
            const [interiors, links] = await Promise.all([listInteriors(signal), readLinks(signal)]);
            if (signal.aborted) return section;
            const allowed=new Set(interiors.map(a=>a.name));
            picker.append(new Option('Choose an interior…',''));
            for (const item of interiors) picker.append(new Option(item.label||item.name,item.name));
            const metadata=object?.type==='building' ? links.get(key(context.area,object.id)) : null;
            // Only edit-time metadata. Neither direction nor in-game links are inferred.
            if (metadata) {
                aside.append(make('p','Editing link: '+metadata.exterior+' / '+metadata.object+' → '+metadata.interior+'. No game transition is created.'));
                if (metadata.exit || metadata.entry)
                    aside.append(make('p','Door metadata: '+(metadata.exit||'not set')+' → '+(metadata.entry||'not set')));
            } else if(object?.type==='building') aside.append(make('p','This building has no interior editing link.'));
            let last=0;
            async function show() {
                const k=++last, id=picker.value;
                body.replaceChildren(status);
                if (!allowed.has(id)) { status.textContent='Choose a saved interior to inspect.'; return; }
                status.textContent='Opening '+id+'…';
                try {
                    const interior=await readInterior(id,signal);
                    if (k!==last || signal.aborted) return;
                    if (interior.kind!=='interior' || interior.name!==id) throw new Error('That saved area is not a building interior.');
                    status.textContent=id+' · '+interior.sizeX+' × '+interior.sizeY+' m · Saved floor plan';
                    body.append(plan(interior));
                } catch(e) { if(k===last&&!signal.aborted) status.textContent=e.message; }
            }
            picker.addEventListener('change',()=>void show());
            const target=metadata?.interior || (object?.type==='building-interior' ? object.id : context.area);
            if (allowed.has(target)) picker.value=target;
            if (object && target && !allowed.has(target)) aside.append(make('p','The linked interior is not available here.'));
            await show();
            return section;
        },
    };
}
