// SPDX-License-Identifier: MIT
import * as THREE from 'three';
import {buildingBundleLimit,readBuildingBundle,importConstructionCopy} from './architect-construction-interchange.js';
import {partGeometry} from './architect-assembly-model.js';
import {meshShape} from './architect-part-mesh.js';
import {buildingPlacementKey,makeBuildingPlacement,placedBuildingBundle} from './landscaper-building-placement.js';
import {createBuildingPlacementWorkflow,buildingViewportHandlers,buildingScenePose} from './building-placement-workflow.js';

const dimensions=a=>({width:a.sizeX,height:a.sizeY});
const origin=(p,id)=>({id,east:p.x,north:p.y,elevation:p.z,bearing:p.bearing});
const pose=row=>({x:row.origin.east,y:row.origin.north,z:row.origin.elevation,bearing:row.origin.bearing??0});
const empty=Object.freeze([]);
const records=a=>a?.[buildingPlacementKey]??empty;
const colors={block:0x789fb8,cube:0xc99659,wedge:0x7ebaa3,cylinder:0xa995c8,cone:0xe58c88,pyramid:0xd3c675,prism:0x9daddb,sphere:0xd78bb1};

function dispose(root){
    root.removeFromParent();
    root.traverse(o=>{o.geometry?.dispose();o.material?.dispose();});
}
function meshGroup(raw,ghost=false){
    const group=new THREE.Group();
    try{
        const parts=readBuildingBundle(raw),onlyBlockouts=parts.every(p=>p.metadata?.floorRole==='room');
        for(const part of parts){
            const g=partGeometry(part);
            if(!g)throw Error('Unsupported construction part');
            // Room volumes are editing blockouts, not exterior solid geometry.
            // Keep them in the original building bundle, as Architect does.
            if(part.metadata?.floorRole==='room'&&!onlyBlockouts)continue;
            const m=new THREE.Mesh(meshShape(g),new THREE.MeshStandardMaterial({
                color:ghost?0x83d8b5:colors[g.kind],roughness:.9,side:THREE.DoubleSide,
                wireframe:onlyBlockouts,transparent:ghost,opacity:ghost ? .5 : 1,depthWrite:!ghost,
            }));
            m.position.set(...g.center);m.userData.partId=part.id;group.add(m);
        }
        if(!group.children.length)throw Error('Construction has no exterior geometry to place.');
        return group;
    }catch(error){dispose(group);throw error;}
}
function at(group,p,area){
    const scene=buildingScenePose(p,area.sizeY);
    group.position.set(scene.position.x,scene.position.y,scene.position.z);
    group.rotation.y=scene.rotationY;group.updateMatrixWorld(true);
}

// The same View, Area and CanvasDocument used by the normal editor. This module
// owns only the transient interaction and scene nodes, not the durable records.
export function mountBuildingPlacementUI({view,getArea,readOnly,canSee,tool,selectTool,submit,openArchitect,report,viewport,fileMenu,placePanel,selectionPanel}){
    const canvas=view.renderer.domElement;
    const placed=new THREE.Group();view.scene.add(placed);
    let ghost=null,ghostRaw=null,selected=null,seenArea=null,seenRows=null,seenVisible=null;
    let loading=false,loadSerial=0,gesture=null,suppressClick=false;
    const button=(parent,label,fn)=>{const b=document.createElement('button');b.type='button';b.textContent=label;b.onclick=fn;parent.append(b);return b;};
    const file=document.createElement('input');file.type='file';file.accept='.finux-building.json,application/json';file.hidden=true;
    const panel=document.createElement('fieldset');const legend=document.createElement('legend');legend.textContent='Architect construction';panel.append(legend);placePanel.append(panel,file);
    const choose=button(panel,'Import building…',()=>file.click());
    const fileChoose=button(fileMenu,'Import building…',()=>file.click());fileChoose.className='menu-item';
    const label=(name,value,step)=>{const l=document.createElement('label'),i=document.createElement('input');i.type='number';i.value=String(value);i.step=String(step);i.setAttribute('aria-label',name);l.append(name+' ',i);panel.append(l);return i;};
    const yaw=label('Yaw (° east toward north)',0,15),lift=label('Elevation offset (m)',0,.25);
    yaw.min='-360';yaw.max='360';
    const message=document.createElement('p');message.className='note';message.setAttribute('role','status');panel.append(message);
    const selection=document.createElement('section');selectionPanel.append(selection);
    const selectionText=document.createElement('p');selectionText.className='note';selection.append(selectionText);
    const selectedRecord=()=>records(getArea()).find(r=>r.id===selected);
    function clearGhost(){if(ghost)dispose(ghost);ghost=null;ghostRaw=null;}
    const port={
        getArea,readOnly,
        validateSource(source){const parts=readBuildingBundle(JSON.stringify(source));if(!parts.length||parts.some(p=>!partGeometry(p))||parts.every(p=>p.metadata?.floorRole==='room'))throw Error('Empty or unsupported construction, or no exterior geometry.');},
        validatePlacement({area,source,pose:p}){makeBuildingPlacement(JSON.stringify(source),origin(p,'preview'),dimensions(area));},
        showPreview({source,pose:p}){const raw=JSON.stringify(source);if(!ghost||raw!==ghostRaw){clearGhost();ghost=meshGroup(raw,true);ghostRaw=raw;view.scene.add(ghost);}at(ghost,p,getArea());},
        clearPreview:clearGhost,newId:()=>crypto.randomUUID(),
        makeCommand:r=>({type:'building-place',source:JSON.stringify(r.source),origin:origin(r.pose,r.id)}),
        submit,
        findPlacement:(a,id)=>{const r=records(a).find(x=>x.id===id);return r&&{id:r.id,source:r.building,pose:pose(r)};},
        openArchitect({source,placementId,worldPose}){return openArchitect({raw:JSON.stringify(source),placementId,worldPose});},
    };
    const workflow=createBuildingPlacementWorkflow(port);
    const say=s=>{message.textContent=s;report(s);};
    const handlers=buildingViewportHandlers({workflow,view,getBearing:()=>yaw.valueAsNumber*Math.PI/180,getElevationOffset:()=>lift.valueAsNumber,report:s=>say(s),
        onCommitted:r=>{selectTool('select');setSelected(r.id);say('Building placed. Undo removes the whole placement.');}});
    const active=()=>loading||workflow.active||workflow.committing;
    function cancel(){
        if(workflow.committing)return false;
        loadSerial++;loading=false;gesture=null;workflow.cancel();clearGhost();sync();return true;
    }
    // Escape must also work from the placement fields. The editor's normal
    // keyboard handler intentionally leaves focused numeric inputs alone.
    panel.addEventListener('keydown',e=>{
        if(e.key!=='Escape'||e.isComposing||!active()||workflow.committing)return;
        e.preventDefault();e.stopPropagation();
        if(cancel()){selectTool('select');say('Building placement cancelled.');}
    });
    const cancelButton=button(panel,'Cancel placement',()=>{if(cancel()){selectTool('select');say('Building placement cancelled.');}});
    const reconcile=button(panel,'Resolve last placement',()=>{
        try{const id=workflow.unresolvedId;if(!id)return;const exists=records(getArea()).some(r=>r.id===id);
            workflow.reconcile(exists?'confirmed-committed':'confirmed-not-committed');say(exists?'Placement found in the area.':'No committed placement found.');
        }catch(e){say(e.message);}sync();
    });
    const openButton=button(selection,'Open editable copy in Architect',async()=>{
        try{const row=selectedRecord();if(!row||readOnly(getArea()))throw Error('Select a building in a writable local area.');await workflow.editCopy(row.id);}
        catch(error){say(error.message);}
    });
    const removeButton=button(selection,'Remove placed building',async()=>{
        const row=selectedRecord();if(!row||readOnly(getArea())||active())return;
        try{await submit({type:'building-remove',id:row.id});selected=null;sync();say('Building removed. Undo restores it.');}catch(e){say(e.message);}
    });
    function setSelected(id){selected=id;for(const g of placed.children)for(const m of g.children)m.material.emissive.setHex(g.userData.placementId===id?0x493c10:0);sync();}
    function sync(){
        const a=getArea(),rows=records(a),visible=!!a&&canSee(a);
        if(active()&&!workflow.committing&&readOnly(a)){loadSerial++;loading=false;gesture=null;workflow.cancel();}
        if(a!==seenArea||rows!==seenRows||visible!==seenVisible){
            if(a!==seenArea){selected=null;if(seenArea!==null&&active()&&!workflow.committing){loadSerial++;loading=false;workflow.cancel();}}
            for(const g of [...placed.children])dispose(g);
            if(visible)for(const r of rows){const g=meshGroup(placedBuildingBundle(r));g.userData.placementId=r.id;at(g,pose(r),a);placed.add(g);}
            seenArea=a;seenRows=rows;seenVisible=visible;
            if(!rows.some(r=>r.id===selected)||!visible)selected=null;
            for(const g of placed.children)for(const m of g.children)m.material.emissive.setHex(g.userData.placementId===selected?0x493c10:0);
        }
        const disabled=!a||readOnly(a)||active()||!!workflow.unresolvedId;
        choose.disabled=fileChoose.disabled=disabled;cancelButton.disabled=!active()||workflow.committing;
        yaw.disabled=lift.disabled=workflow.committing;reconcile.hidden=!workflow.unresolvedId;
        const row=selectedRecord();selection.hidden=!row;
        selectionText.textContent=row?`Construction ${row.id} · ${row.origin.east.toFixed(2)}, ${row.origin.north.toFixed(2)} · elevation ${row.origin.elevation.toFixed(2)} m · ${((row.origin.bearing??0)*180/Math.PI).toFixed(1)}°`:'';
        openButton.disabled=removeButton.disabled=disabled;
    }
    file.onchange=async()=>{
        const f=file.files?.[0];file.value='';if(!f)return;
        let n=null;
        try{
            if(readOnly(getArea())||active())throw Error('Finish the current edit and open a writable local surface area.');
            if(f.size>buildingBundleLimit)throw Error('Building file exceeds the 512 KiB limit.');
            if(!selectTool('place'))return;
            n=++loadSerial;loading=true;sync();
            const ok=await workflow.importFile(f);
            if(n!==loadSerial)return;
            loading=false;if(ok)say('Move over the map to preview; left-click to place. Right-drag to orbit. Escape cancels.');
        }catch(e){if(n===null||n===loadSerial){loading=false;say(e.message);}}finally{sync();}
    };
    function hit(event){
        if(!seenVisible||!placed.children.length)return null;
        view.aim(event.clientX,event.clientY);placed.updateMatrixWorld(true);
        const h=view.raycaster.intersectObject(placed,true)[0];
        let node=h?.object;while(node&&node.parent!==placed)node=node.parent;
        return node?.userData.placementId??null;
    }
    const consume=e=>{e.preventDefault();e.stopImmediatePropagation();};
    // Capture on the existing viewport ancestor, before the canvas brush and
    // OrbitControls. Only left gestures belonging to the building tool are
    // consumed; middle/right/wheel still go through normal camera controls.
    viewport.addEventListener('pointerdown',e=>{
        if(e.target!==canvas||e.button!==0)return;
        suppressClick=false;
        if(!active()&&(tool()!=='select'||readOnly(getArea())))return;
        const id=active()?null:hit(e);
        if(!active()&&!id){if(selected)setSelected(null);return;}
        gesture={pointer:e.pointerId,x:e.clientX,y:e.clientY,id,placing:active()};suppressClick=true;
        canvas.setPointerCapture?.(e.pointerId);consume(e);
    },true);
    viewport.addEventListener('pointermove',e=>{
        if(e.target!==canvas||!active()||e.buttons>1)return;
        if(!loading&&!workflow.committing)handlers.pointerMove(e);
        consume(e);
    },true);
    viewport.addEventListener('pointerup',async e=>{
        if(!gesture||gesture.pointer!==e.pointerId||e.button!==0)return;
        const g=gesture;gesture=null;consume(e);
        if(canvas.hasPointerCapture?.(e.pointerId))canvas.releasePointerCapture(e.pointerId);
        if(Math.hypot(e.clientX-g.x,e.clientY-g.y)>5)return;
        if(g.placing){if(!loading&&workflow.active&&!workflow.committing)await handlers.click(e);sync();}
        else if(tool()==='select'&&hit(e)===g.id)setSelected(g.id);
    },true);
    viewport.addEventListener('pointercancel',e=>{if(gesture?.pointer===e.pointerId){gesture=null;workflow.hidePreview();consume(e);}},true);
    viewport.addEventListener('click',e=>{if(e.target===canvas&&suppressClick){suppressClick=false;consume(e);}},true);
    canvas.addEventListener('pointerleave',()=>{if(active()&&!gesture)workflow.hidePreview();});
    // Preserve normal selection behavior on tool changes; only this module's
    // own selection highlight is cleared. The source remains in the Area.
    sync();return {sync,cancel,active,cancelToSelect(){if(cancel())selectTool('select');},clearSelection:()=>setSelected(null),openSelected:()=>openButton.click()};
}

// Use the existing copy importer: a new draft identity, unchanged part IDs.
export function openBuildingConstructionCopy({raw,storage,session,open}){
    const copy=importConstructionCopy(storage,raw);
    session.setItem('finux.architect.active-construction.v1',copy.id);
    return open('architect');
}
