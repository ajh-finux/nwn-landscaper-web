import { watchDraftExit } from './draft-exit.js';
// SPDX-License-Identifier: MIT
import { railToolButton } from './toolbox.js';
import { bindChromeCollapse } from './suite-chrome.js';
import { ICONS } from './icons.js';
import { mountDockZones } from './dock-zones.js';
import { mountLayerPanel } from './layer-panel.js';
import { stateOf,curveLayer } from './authoring-tools.js';
import { Area } from './area.js';
import { CanvasDocument } from './canvas-document.js';
import { attachedWallFeatures, withWallFeatures } from './dry-stone-features.js';
import { dryStoneFeaturePlacement } from './wall-accessories.js';
import { generateShape } from './paint-curve.js';
import { DRY_STONE } from './dry-stone-profile.js';
import { ARCHITECT_ORIGIN,architectSnapshot,architectStore,newArchitectName } from './architect-store.js';
import { suiteTemplate } from './finux-suite-template.js';

export function newArchitectFloor() {
    const name=newArchitectName();
    const area = Area.create(name, 4, 'interior');
    area.origin=ARCHITECT_ORIGIN;
    new CanvasDocument(area).apply({type:'room', level:5, from:{x:2,y:2}, to:{x:38,y:38}, texture:'woodOld'});
    return Area.fromJSON(area.toJSON({exactObjects:true}));
}

export function applyArchitectWall(doc, id, anchors, features, shape) {
    const area=doc.area;
    const old = area.paintCurves.find(curve => curve.id === id);
    shape ??= old?.shapePreset ?? (anchors.length>2?'open-polyline':'road');
    const closed=shape==='rectangle';
    if (anchors.length<2 || anchors.length>20 || (closed && anchors.length!==4) ||
        anchors.some(p=>!Number.isFinite(p.x)||!Number.isFinite(p.y)||
        p.x<2||p.x>area.sizeX-2||p.y<2||p.y>area.sizeY-2||!area.firmAt(p.x,p.y)) ||
        wallLegs({anchors,closed}).some(([a,b])=>Math.hypot(a.x-b.x,a.y-b.y)<.001))
        throw Error('Place a nonzero wall with all corners on the interior floor.');
    return doc.apply({type:'brush', tool:'paint', radius:.5, strength:1, curve:{
        id, base:old?.version ?? null, version:crypto.randomUUID(), anchors, ...(closed?{closed:true}:{}), ...(shape==='road'?{}:{shapePreset:shape}),
        featureKind:'palisade', authoringOnly:true, layerId:'palisades', profile:{...old?.profile,dryStone:withWallFeatures(old?.profile.dryStone ?? {...DRY_STONE,cornerRadius:0},features ?? attachedWallFeatures(old?.profile.dryStone))},
    }});
}

// Translate the straight host, not its generated pieces. The shared edit
// transaction derives the attached feature poses from their unchanged stations.
export function translatedArchitectWall(curve, start) {
    const [a]=curve.anchors;
    return curve.anchors.map(p=>({x:start.x+(p.x-a.x),y:start.y+(p.y-a.y)}));
}

export function moveArchitectWall(doc,id,start) {
    const curve=doc.area.paintCurves.find(c=>c.id===id);
    if(!curve)throw Error('Select the host wall.');
    return applyArchitectWall(doc,id,translatedArchitectWall(curve,start));
}

function wallLegs({anchors,closed}) {
    const legs=anchors.slice(1).map((b,i)=>[anchors[i],b]);
    if(closed && anchors.length>1)legs.push([anchors.at(-1),anchors[0]]);
    return legs;
}
const architectWallLength=curve=>wallLegs(curve).reduce((sum,[a,b])=>sum+Math.hypot(b.x-a.x,b.y-a.y),0);

export function architectWallHit(curves, p, tolerance) {
    let hit=null, best=tolerance;
    for(const curve of curves) {
        let run=0;
        for(const [a,b] of wallLegs(curve)) {
            const dx=b.x-a.x, dy=b.y-a.y, length=Math.hypot(dx,dy);
            if(!length)continue;
            const offset=Math.min(length,Math.max(0,((p.x-a.x)*dx+(p.y-a.y)*dy)/length));
            const x=a.x+dx*offset/length, y=a.y+dy*offset/length;
            const distance=Math.hypot(p.x-x,p.y-y);
            if(distance<best){best=distance;hit={curve,offset:run+offset,x,y};}
            run+=length;
        }
    }
    return hit;
}

function architectDoorFeatures(curve, offset, id) {
    const fraction=offset/architectWallLength(curve);
    if(!Number.isFinite(fraction)||fraction<=0||fraction>=1)throw Error('Enter an offset inside the wall.');
    const features=attachedWallFeatures(curve.profile.dryStone);
    const existing=features.find(f=>f.id===id);
    return existing ? features.map(f=>f.id===id?{...f,fraction}:f) :
        [...features,{id,choice:'wall-field',fraction}];
}

export function applyArchitectDoor(doc,wallId,offset,id='door') {
    const curve=doc.area.paintCurves.find(c=>c.id===wallId);
    if(!curve)throw Error('Select the host wall.');
    return applyArchitectWall(doc,wallId,curve.anchors,architectDoorFeatures(curve,offset,id));
}

export function removeArchitectOpening(doc,wallId,id) {
    const curve=doc.area.paintCurves.find(c=>c.id===wallId);
    const features=attachedWallFeatures(curve?.profile?.dryStone);
    if(!curve||!features.some(f=>f.id===id))throw Error('Choose an existing opening.');
    return applyArchitectWall(doc,wallId,curve.anchors,features.filter(f=>f.id!==id));
}

export function architectFloor(signal,sidebar) {
    const root = document.createElement('section');
    root.className = 'architect-floor';
    const title = document.createElement('h2');
    title.textContent = 'Architect floor';
    const rail = document.createElement('section'), views = document.createElement('div');
    views.className = 'architect-floor-views';
    const status = document.createElement('output'), renderStatus=document.createElement('p');
    renderStatus.className='architect-render-status'; renderStatus.setAttribute('role','status');
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 640;
    canvas.setAttribute('aria-label','Floor plan, north up, 40 metres square');
    const frame = document.createElement('iframe');
    frame.title = 'Interactive Landscaper cutaway';
    const preview = document.createElement('section'), previewHeader = document.createElement('header');
    const previewTitle = document.createElement('h3'), previewNote = document.createElement('p');
    preview.className='architect-scene-preview'; preview.id='architect-scene-preview'; preview.hidden=true;
    preview.setAttribute('aria-labelledby','architect-scene-preview-title'); previewTitle.id='architect-scene-preview-title';
    previewHeader.append(previewTitle); preview.append(previewHeader,previewNote,frame);
    const workspace=document.createElement('div');
    workspace.className='architect-floor-workspace';
    function dockColumn(side) {
        const column=document.createElement('div'), top=document.createElement('div'), bottom=document.createElement('div');
        column.className='architect-dock-column';
        column.dataset.side=side;
        top.id='architect-dock-'+side;
        bottom.id=top.id+'-bottom';
        column.append(top,bottom);
        return {column,top,bottom};
    }
    const left=dockColumn('left'), right=dockColumn('right');
    workspace.append(left.column,views,right.column);
    rail.id='architect-wall-options'; const optionsTitle=document.createElement('h3');optionsTitle.textContent='Wall options';rail.append(optionsTitle);
    const layers=document.createElement('section');layers.id='architect-floor-layers';
    layers.setAttribute('aria-label','Layers');
    left.top.append(rail);right.top.append(layers);
    const toolbar=document.createElement('div');toolbar.className='architect-floor-tools';
    root.append(title,toolbar,workspace,renderStatus,status); views.append(canvas,preview);
    let mode = 'draw';
    let doc = new CanvasDocument(newArchitectFloor()), points = [], selected = null, renderer, previewLoad;
    let viewMode='Plan';
    const slot = 'finux.architect.disposable.floor.v1';
    function button(label, action, parent=toolbar) {
        const b = document.createElement('button'); b.type='button'; b.textContent=label;
        b.onclick = async () => { try { await action(); } catch(e) { status.textContent=e.message; } };
        parent.append(b); return b;
    }
    function number(label) {
        const field=document.createElement('label'), input=document.createElement('input');
        field.append(label,input); input.type='number'; input.step='any'; rail.append(field); return input;
    }
    let activeLayer=null, doorDraft=null;
    const panel=mountLayerPanel(layers,{getState:()=>stateOf(doc.area),getActive:()=>activeLayer,
        onActive:id=>{activeLayer=id;},compactRanges:true,onOperation:op=>{
            doc.apply({type:'properties',layerOperation:op});draw();
        }});
    signal.addEventListener('abort',()=>panel.destroy(),{once:true});
    mountDockZones(workspace,[left.top,left.bottom,right.top,right.bottom],
        ['Upper Left','Lower Left','Upper Right','Lower Right'],'finux.architect.floor.docks.v1',signal);
    const shapeLabel=document.createElement('label'), wallShape=document.createElement('select');
    shapeLabel.append('Wall path',wallShape);rail.append(shapeLabel);
    for(const [id,label] of [['road','Straight span'],['open-polyline','Connected run'],['rectangle','Rectangular perimeter']])
        wallShape.add(new Option(label,id));
    const length = number('Length (m)'), bearing = number('Angle (° east to north)');
    wallShape.onchange=()=>{
        points=[];doorDraft=null;length.disabled=bearing.disabled=wallShape.value!=='road';draw();
        status.textContent=wallShape.value==='rectangle'?'Click opposite corners.':'Click the first wall point.';
    };
    function draftAnchors() {
        if(wallShape.value==='rectangle' && points.length===2 && points[0].x!==points[1].x && points[0].y!==points[1].y)
            return generateShape('rectangle',points[0],points[1],4);
        return points;
    }
    bearing.value='0';
    function draw() {
        const g=canvas.getContext('2d'), unit=canvas.width/doc.area.sizeX;
        g.fillStyle='#302e2a'; g.fillRect(0,0,640,640);
        g.fillStyle='#e1d3b8'; g.fillRect(2*unit,2*unit,36*unit,36*unit);
        function line(a,b,color,width) {
            g.beginPath(); g.moveTo(a.x*unit,640-a.y*unit); g.lineTo(b.x*unit,640-b.y*unit);
            g.strokeStyle=color; g.lineWidth=width; g.stroke();
        }
        for(let i=0;i<=40;i++) {
            const color=i%10?'#c8bda6':'#85785e';
            line({x:i,y:0},{x:i,y:40},color,1); line({x:0,y:i},{x:40,y:i},color,1);
        }
        for(const c of doc.area.paintCurves) {
            if(!curveLayer(doc.area,c).visible)continue;
            const {courses,features}=dryStoneFeaturePlacement(doc.area,c);
            for(const course of courses)
                for(const leg of wallLegs({anchors:course,closed:c.closed && !features.length}))
                    line(...leg,c.id===selected?'#21678a':'#443d32',8);
            for(const feature of features) line(...feature.gap,'#b56820',3);
        }
        const host=doc.area.paintCurves.find(c=>c.id===selected);
        const moving=mode==='move' && host && curveLayer(doc.area,host).visible && points.length===1;
        const draft=moving ? {anchors:translatedArchitectWall(host,points[0]),closed:host.closed} :
            {anchors:draftAnchors(),closed:wallShape.value==='rectangle'};
        for(const leg of wallLegs(draft))line(...leg,'#248b74',4);
        if(mode==='opening' && doorDraft && host && curveLayer(doc.area,host).visible) {
            const color=doorDraft.error?'#ad3228':'#087f65';
            if(doorDraft.gap)line(...doorDraft.gap,color,6);
            g.beginPath();g.arc(doorDraft.x*unit,640-doorDraft.y*unit,5,0,Math.PI*2);
            g.strokeStyle=color;g.lineWidth=2;g.stroke();
        }
        for(const p of points){g.fillStyle='#17614f';g.fillRect(p.x*unit-4,640-p.y*unit-4,8,8);}
        panel.refresh();
        if(renderer && !preview.hidden) renderer.showArchitectFloor(doc.area,
            viewMode==='Exterior' ? null : id=>selectWall(doc.area.paintCurves.find(c=>c.id===id)),
            s=>{renderStatus.textContent=s;},{exterior:viewMode==='Exterior'});
    }
    canvas.onclick=e=>{
        const box=canvas.getBoundingClientRect();
        const cursor={x:(e.clientX-box.left)*40/box.width,y:40-(e.clientY-box.top)*40/box.height};
        const p={x:Math.round(cursor.x),y:Math.round(cursor.y)};
        const visible=doc.area.paintCurves.filter(c=>curveLayer(doc.area,c).visible);
        if(mode==='opening') {
            const hit=architectWallHit(visible,cursor,12*40/Math.min(box.width,box.height));
            if(!hit){doorDraft=null;draw();status.textContent='Click directly on a visible wall.';return;}
            if(selected!==hit.curve.id)selectWall(hit.curve);
            station.value=hit.offset.toFixed(3);
            previewDoor(hit);
            return;
        }
        if(mode==='move') {
            if(!doc.area.paintCurves.some(c=>c.id===selected && curveLayer(doc.area,c).visible)) {
                status.textContent='Select a visible host wall first.';return;
            }
            points=[p];draw();status.textContent='Wall translation ready to apply.';return;
        }
        if(mode==='select') {
            selectWall(architectWallHit(visible,cursor,12*40/Math.min(box.width,box.height))?.curve);return;
        }
        const connected=wallShape.value==='open-polyline';
        if(points.length===2 && !connected) points=[];
        if(points.length===20){status.textContent='Apply this run before starting another.';return;}
        points.push(p); draw();
        status.textContent=points.length===1 ?
            (wallShape.value==='rectangle'?'Click the opposite corner.':connected?'Click a corner or endpoint.':'Choose the endpoint or enter a length and angle.') :
            (connected?'Click another corner or Apply wall.':'Wall draft ready to apply.');
    };
    button('Apply wall',()=>{
        if(mode!=='draw'||!points.length) throw Error('Choose Draw wall and mark the start on the plan.');
        if(wallShape.value==='rectangle' && (points.length!==2||points[0].x===points[1].x||points[0].y===points[1].y))
            throw Error('Mark two opposite corners of the rectangle.');
        let anchors=draftAnchors();
        if(wallShape.value==='road' && length.value!=='') {
            const d=length.valueAsNumber, angle=bearing.valueAsNumber*Math.PI/180;
            if(!(d>0)||!Number.isFinite(angle)) throw Error('Enter a positive length and a finite angle.');
            anchors=[points[0],{x:points[0].x+d*Math.cos(angle),y:points[0].y+d*Math.sin(angle)}];
        }
        const id=crypto.randomUUID(); applyArchitectWall(doc,id,anchors,undefined,wallShape.value);
        selectWall(doc.area.paintCurves.find(c=>c.id===id)); status.textContent='Wall applied.';
    },rail);
    const opening=document.createElement('select'), openingLabel=document.createElement('label');
    openingLabel.append('Opening',opening);rail.append(openingLabel);
    const station=number('Door offset from start (m)');
    const newDoorId=()=> 'd'+crypto.randomUUID().replaceAll('-','').slice(0,15);
    function previewDoor(hit) {
        const id=opening.value||newDoorId();
        const host=hit.curve;
        doorDraft={...hit,id};
        try {
            const dryStone=withWallFeatures(host.profile.dryStone,architectDoorFeatures(host,hit.offset,id));
            const plan=dryStoneFeaturePlacement(doc.area,{...host,profile:{...host.profile,dryStone}});
            doorDraft.gap=plan.features.find(f=>f.id===id).gap;
            status.textContent='Opening fits. Apply door to cut the wall.';
        } catch(e) {doorDraft.error=e.message;status.textContent=e.message;}
        draw();
    }
    function syncOpening(curve,preferred) {
        opening.replaceChildren(new Option('Add a door',''));
        const features=attachedWallFeatures(curve?.profile?.dryStone);
        const length=curve&&architectWallLength(curve);
        for(const feature of features)opening.add(new Option('Opening at '+(length*feature.fraction).toFixed(2)+' m',feature.id));
        opening.value=features.some(f=>f.id===preferred)?preferred:'';
        const feature=features.find(f=>f.id===opening.value);
        station.value=feature ? String(length*feature.fraction) : '';
    }
    function selectWall(curve,preferred) {
        selected=curve?.id ?? null; points=[];doorDraft=null;
        syncOpening(curve,preferred);
        draw();status.textContent=curve?'Wall selected. Choose Openings to place a door.':'Choose a wall.';
    }
    opening.onchange=()=>{doorDraft=null;station.value='';const c=doc.area.paintCurves.find(c=>c.id===selected);syncOpening(c,opening.value);draw();};
    station.oninput=()=>{doorDraft=null;draw();};
    const tools=document.createElement('nav');tools.className='architect-tool-rail tool-group-options';
    tools.setAttribute('aria-label','Architect tools');sidebar.append(tools);
    signal.addEventListener('abort',()=>tools.remove(),{once:true});
    const choose=id=>{
        mode=id;points=[];doorDraft=null;
        if(id==='opening')status.textContent='Click a wall in Plan or Split to preview an opening.';
        if(id==='move')status.textContent='Select a wall, then mark its new start in Plan or Split and Apply move.';
        for(const b of tools.children){const on=b.dataset.tool===id;b.classList.toggle('active',on);b.setAttribute('aria-pressed',String(on));}
        draw();
    };
    for(const [id,label,key] of [['select','Select wall','V'],['draw','Draw wall','W'],['move','Move wall','M'],['opening','Openings','O']]){
        const {button:b,hint}=railToolButton(id,label,choose,(icon,name)=>{icon.innerHTML=name==='move' ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M12 3v18M3 12h18M9 6l3-3 3 3M9 18l3 3 3-3M6 9l-3 3 3 3m12-6 3 3-3 3"/></svg>' : ICONS[name==='opening'?'entrance':name]??ICONS.select;});
        b.title=label+' ('+key+')';b.setAttribute('aria-label',label);hint.textContent=key;tools.append(b);
    }
    choose('draw');
    document.getElementById('finuxToolView')?.addEventListener('keydown',e=>{
        if(e.target.closest('input,select,textarea')||e.ctrlKey||e.metaKey||e.altKey)return;
        if(e.key==='Escape'&&(points.length||doorDraft)){points=[];doorDraft=null;draw();status.textContent='Preview cleared.';e.stopPropagation();return;}
        if(e.key.toLowerCase()==='v')choose('select');else if(e.key.toLowerCase()==='w')choose('draw');else if(e.key.toLowerCase()==='m')choose('move');else if(e.key.toLowerCase()==='o')choose('opening');
    },{signal});
    button('Apply move',()=>{
        if(mode!=='move'||points.length!==1)throw Error('Choose Move wall and mark its new start in Plan or Split.');
        const curve=doc.area.paintCurves.find(c=>c.id===selected && curveLayer(doc.area,c).visible);
        if(!curve)throw Error('Select a visible host wall.');
        moveArchitectWall(doc,curve.id,points[0]);
        selectWall(doc.area.paintCurves.find(c=>c.id===curve.id));
        status.textContent='Wall and attached features moved.';
    },rail);
    button('Apply door',()=>{
        const curve=doc.area.paintCurves.find(c=>c.id===selected && curveLayer(doc.area,c).visible);
        if(!curve)throw Error('Select a visible host wall.');
        if(doorDraft?.error)throw Error(doorDraft.error);
        const id=doorDraft?.id||opening.value||newDoorId();
        applyArchitectDoor(doc,curve.id,doorDraft?.offset??station.valueAsNumber,id);
        selectWall(doc.area.paintCurves.find(c=>c.id===curve.id),id);
        status.textContent='Wall-owned door applied.';
    },rail);
    button('Remove opening',()=>{
        const curve=doc.area.paintCurves.find(c=>c.id===selected && curveLayer(doc.area,c).visible);
        if(!curve)throw Error('Select a visible host wall.');
        removeArchitectOpening(doc,curve.id,opening.value);
        selectWall(doc.area.paintCurves.find(c=>c.id===curve.id));
        status.textContent='Opening removed and wall restored.';
    },rail);
    for(const type of ['undo','redo']) button(type==='undo'?'Undo':'Redo',()=>{
        doc.apply({type});selectWall(doc.area.paintCurves.find(c=>c.id===selected));
    });
    const store=architectStore(signal);
    const recoverySlot='finux.architect.floor.recovery.v2';
    let savedVersion=null, cleanSnapshot=JSON.stringify(doc.area.toJSON({exactObjects:true})), busy=false;
    let exportedSnapshot=cleanSnapshot;
    watchDraftExit({label:'Architect floor or unfinished draft not exported',signal,dirty:()=>points.length>0 || JSON.stringify(doc.area.toJSON({exactObjects:true}))!==exportedSnapshot});
    const floorList=document.createElement('select');
    floorList.setAttribute('aria-label','Saved Architect floors');
    toolbar.append(floorList);
    function heading() { title.textContent='Architect floor · '+doc.area.name; }
    function preserveDraft() {
        const raw=JSON.stringify(doc.area.toJSON({exactObjects:true}));
        if(raw===cleanSnapshot)return;
        sessionStorage.setItem(recoverySlot,JSON.stringify({raw,version:savedVersion}));
    }
    function replaceFloor(area,version,message,clean=true) {
        preserveDraft();
        doc=new CanvasDocument(area); savedVersion=version; points=[]; selected=null; activeLayer=null;
        cleanSnapshot=clean?JSON.stringify(area.toJSON({exactObjects:true})):'';
        exportedSnapshot=cleanSnapshot;
        heading();selectWall(null);status.textContent=message;
    }
    function rememberOnExit() { try { preserveDraft(); } catch { /* storage unavailable; explicit saves are on disk */ } }
    signal.addEventListener('abort',rememberOnExit,{once:true});
    window.addEventListener('pagehide',rememberOnExit,{signal});
    async function refreshFloors(wanted) {
        const rows=await store.list();
        floorList.replaceChildren(new Option('Choose a saved floor',''),
            ...rows.map(row=>new Option(row.name,row.name)));
        if(rows.some(row=>row.name===wanted))floorList.value=wanted;
    }
    const floorAction=fn=>async()=>{
        if(busy)return;
        busy=true;
        try { await fn(); } finally { busy=false; }
    };
    button('Save floor',floorAction(async()=>{
        const area=doc.area, raw=architectSnapshot(area);
        const original=JSON.stringify(area.toJSON({exactObjects:true}));
        const version=await store.save(raw,savedVersion);
        if(signal.aborted || area!==doc.area)return;
        const unchanged=JSON.stringify(area.toJSON({exactObjects:true}))===original;
        area.name=area.module=raw.name;area.origin=ARCHITECT_ORIGIN;
        savedVersion=version;
        cleanSnapshot=JSON.stringify(Area.fromJSON(raw).toJSON({exactObjects:true}));
        heading();
        if(unchanged) {
            try {
                const previous=JSON.parse(sessionStorage.getItem(recoverySlot)??'null');
                if(previous?.raw && JSON.parse(previous.raw).created===area.created)sessionStorage.removeItem(recoverySlot);
            } catch { /* disk save succeeded even when browser recovery is unavailable */ }
        }
        status.textContent=unchanged?'Saved to Landscaper.':'Saved snapshot. Newer edits are still open.';
        void refreshFloors(raw.name).catch(()=>{});
    }));
    button('Open saved floor',floorAction(async()=>{
        if(!floorList.value)throw Error('Choose a saved Architect floor.');
        const {area,version}=await store.open(floorList.value);
        if(!signal.aborted)replaceFloor(area,version,'Saved floor opened from Landscaper.');
    }));
    button('New floor',floorAction(()=>{
        replaceFloor(newArchitectFloor(),null,'New floor. Unsaved changes from the previous floor can be recovered in this tab.');
        floorList.value='';
    }));
    button('Recover tab draft',floorAction(()=>{
        const recovery=JSON.parse(sessionStorage.getItem(recoverySlot)??'null');
        const raw=recovery?.raw??sessionStorage.getItem(slot);
        if(!raw)throw Error('No Architect draft is available in this tab.');
        replaceFloor(Area.fromJSON(JSON.parse(raw)),recovery?.version??null,'Draft recovered in this tab. Save floor to keep it on disk.',false);
    }));
    void refreshFloors().catch(()=>{floorList.replaceChildren(new Option('Saved floors unavailable',''));});
    const exportButton=button('Export floor to NWN',async()=>{
        const area=doc.area;
        exportButton.disabled=true;
        try {
            const [{api,failure},{areaRequest},{prepareDryStoneNative,dryStoneExportRevision,savedDryStone}]=await Promise.all([
                import('./api.js'),import('./export.js'),import('./dry-stone-native.js')
            ]);
            const cap=await api('/api/dry-stone-native',{signal});
            if(!cap.ok || (await cap.json()).revision<dryStoneExportRevision(savedDryStone(area)))
                throw Error('The workspace engine cannot compile this wall revision.');
            status.textContent='Fitting native wall courses…';
            const snapshot=JSON.stringify(area.toJSON({exactObjects:true}));
            const dryStoneNative=await prepareDryStoneNative(area);
            if(signal.aborted || area!==doc.area || JSON.stringify(area.toJSON({exactObjects:true}))!==snapshot)
                throw Error('The floor changed while fitting. Export again.');
            const {query,body}=areaRequest({area,dryStoneNative});
            status.textContent='Building '+area.name+'.mod…';
            const result=await api('/api/export?'+query,{method:'POST',headers:{'Content-Type':'application/octet-stream'},body,signal});
            if(!result.ok)throw Error(await failure(result));
            const report=await result.json();exportedSnapshot=snapshot;status.textContent='Exported '+report.name+'.mod and '+report.hak+'.';
        }finally{exportButton.disabled=false;}
    });
    const viewButtons = new Map();
    button('Fit view',()=>renderer?.fitArchitectView(),previewHeader);
    renderStatus.hidden=true;
    for(const mode of ['Plan','Split','3D cutaway','Exterior']) {
        const b=button(mode,async()=>{
            viewMode=mode;
            const exterior=mode==='Exterior';
            canvas.hidden=mode==='3D cutaway'; preview.hidden=mode==='Plan'; renderStatus.hidden=preview.hidden;
            for(const [name,control] of viewButtons) control.setAttribute('aria-pressed',String(name===mode));
            previewTitle.textContent=exterior?'Exterior composite':'3D cutaway';
            previewNote.hidden=!exterior;
            previewNote.textContent='Read-only · Applied walls and openings · No roof authored';
            frame.title=exterior?'Architect exterior composite':'Interactive Landscaper cutaway';
            renderer?.setArchitectPreviewVisible(!preview.hidden);
            if(!preview.hidden && !renderer) renderStatus.textContent='Loading Landscaper models…';
            if(!preview.hidden && !frame.hasAttribute('srcdoc')) {
                previewLoad ??= suiteTemplate('native-look',null,signal);
                let html;
                try { html=await previewLoad; }
                catch(error) { previewLoad=null; throw error; }
                if(signal.aborted || !root.isConnected) return;
                if(!frame.hasAttribute('srcdoc')) {
                    frame.onload=async()=>{
                        try {
                            const look=frame.contentWindow.landscaperLook;
                            await look.ready(); if(signal.aborted || !root.isConnected) return;
                            renderer=look; draw();
                        } catch(e){renderStatus.textContent=e.message;}
                    };
                    frame.srcdoc=html;
                }
            }
            draw();
        });
        b.setAttribute('aria-pressed',String(mode===viewMode)); b.setAttribute('aria-controls',preview.id);
        viewButtons.set(mode,b);
    }
    heading();
    status.textContent='Click the wall start. Grid snap 1 m. Dark lines mark 10 m tile seams.';
    bindChromeCollapse(toolbar,{label:'floor menu',key:'finux.architect.floorTopCollapsed.v1'});
    const wallShade=bindChromeCollapse(rail,{keep:[optionsTitle,rail.querySelector(':scope > .dock-grip')],label:'Wall options',key:'finux.architect.wallShade.v1'});
    rail.prepend(wallShade.button);
    const shadeTitle=document.createElement('h3');shadeTitle.className='suite-layer-shade-title';shadeTitle.textContent='Layers';layers.prepend(shadeTitle);
    const layerShade=bindChromeCollapse(layers,{keep:[shadeTitle,layers.querySelector(':scope > .dock-grip')],label:'Layers',key:'finux.architect.layersShade.v1'});
    layers.prepend(layerShade.button);
    draw(); return root;
}
