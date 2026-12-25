// SPDX-License-Identifier: MIT
// Reusable placement-tool controller. Does not define the construction file schema,
// allocate Area storage, qualify a closed room, or bypass CanvasDocument history.
// Coordinate conventions verified in Landscaper view.js and engine objects.rs.
import * as dm from './dmath.js';
const finite = (v, name) => {
    if (!Number.isFinite(v)) throw new TypeError(`${name} must be finite`);
    return v;
};
const copy = structuredClone;
function validated(result) {
    if(result===false || typeof result?.then==='function')throw new Error('Synchronous construction qualification required');
}
function sameRecord(a,b) {
    return !!a&&a.id===b.id&&JSON.stringify(a.source)===JSON.stringify(b.source)&&
        ['x','y','z','bearing'].every(k=>a.pose?.[k]===b.pose[k]);
}
export function checkedBuildingPose(p) {
    return {x:finite(p.x,'east'), y:finite(p.y,'north'), z:finite(p.z,'elevation'), bearing:finite(p.bearing,'bearing')};
}
// Local x east, y up, z south. Area x east, y north, z elevation.
// Positive bearing rotates east toward north, exactly as the native object contract.
export function buildingPointToArea(point, pose) {
    const p=checkedBuildingPose(pose), x=finite(point.x,'local east'), y=finite(point.y,'local up'), z=finite(point.z,'local south');
    const c=dm.cos(p.bearing), s=dm.sin(p.bearing);
    return {x:p.x+c*x+s*z, y:p.y+s*x-c*z, z:p.z+y};
}
export function areaPointToBuilding(point, pose) {
    const p=checkedBuildingPose(pose), e=finite(point.x,'east')-p.x, n=finite(point.y,'north')-p.y;
    const c=dm.cos(p.bearing), s=dm.sin(p.bearing);
    return {x:c*e+s*n, y:finite(point.z,'elevation')-p.z, z:s*e-c*n};
}
export function buildingScenePose(pose,sizeY) {
    const p=checkedBuildingPose(pose);
    return {position:{x:p.x,y:p.z,z:finite(sizeY,'area north extent')-p.y},rotationY:p.bearing};
}
export function buildingAreaBounds(points,pose) {
    if (!Array.isArray(points)||!points.length) throw new Error('Qualified construction bounds required');
    const bounds={min:{x:Infinity,y:Infinity,z:Infinity},max:{x:-Infinity,y:-Infinity,z:-Infinity}};
    for(const local of points){
        const q=buildingPointToArea(local,pose);
        for(const k of ['x','y','z']){bounds.min[k]=Math.min(bounds.min[k],q[k]);bounds.max[k]=Math.max(bounds.max[k],q[k]);}
    }
    return bounds;
}
const needed=['getArea','readOnly','validateSource','validatePlacement','showPreview','clearPreview','newId','makeCommand','submit','findPlacement','openArchitect'];
// Adapter port, NOT a persistence schema. Existing interchange code must supply:
// validateSource(parsed): throw unless full existing construction qualification passes;
// validatePlacement({area,source,pose}): throw unless valid for this area (including full footprint);
// makeCommand({id,source,pose},area): one real shared/history command, no mutation;
// submit(command): normal app submission, returns {changed:true} on committed edit;
// findPlacement(area,id): returns canonical record projected to {id,source,pose}, not a cache.
// source is the unchanged parsed construction JSON; no geometry translation is applied to it.
export function createBuildingPlacementWorkflow(port) {
    for(const k of needed) if(typeof port[k]!=='function') throw new TypeError(`Missing building placement port: ${k}`);
    let draft=null, generation=0, busy=false, uncertain=null;
    function writable(area){
        if(!area||port.readOnly(area))throw new Error('Read-only or unavailable area');
    }
    function clear(){draft=null;generation++;port.clearPreview();}
    function cancel(){if(busy) return false;clear();return true;}
    function usable(){
        if(busy)throw new Error('Building placement is committing');
        if(uncertain)throw new Error('Previous placement result unknown; reconcile before another placement');
    }
    async function importFile(file){
        usable();
        const area=port.getArea();writable(area);
        clear();const token=generation;
        if(!file?.name?.toLowerCase().endsWith('.finux-building.json'))throw new Error('Choose a .finux-building.json file');
        if(typeof file.text!=='function')throw new Error('Building file is unreadable');
        const raw=await file.text();
        if(token!==generation||area!==port.getArea())return false;
        writable(area);
        const source=JSON.parse(raw);
        // The validator may normalize its own copy, but must not rewrite the imported source.
        validated(port.validateSource(copy(source)));
        draft={area,source,pose:null};return true;
    }
    function preview(pose){
        usable();if(!draft)return false;
        if(draft.area!==port.getArea()){clear();return false;}
        try{writable(draft.area);const p=checkedBuildingPose(pose);
            validated(port.validatePlacement({area:draft.area,source:copy(draft.source),pose:copy(p)}));
            port.showPreview({source:copy(draft.source),pose:copy(p)});
            draft.pose=p;return true;
        }catch(e){draft.pose=null;port.clearPreview();throw e;}
    }
    async function commit(pose){
        usable();if(!draft)throw new Error('Import a building first');
        // Recheck the clicked location, not the last pointermove; do not commit an invalid ghost.
        if(!preview(pose))throw new Error('Building preview is no longer active');
        const area=draft.area;writable(area);
        const id=port.newId();if(typeof id!=='string'||!id||port.findPlacement(area,id))throw new Error('Placement identity is not unique');
        const record={id,source:copy(draft.source),pose:copy(draft.pose)};
        const command=port.makeCommand(copy(record),area);
        if(!command||typeof command!=='object'||Array.isArray(command))throw new Error('Exactly one placement command is required');
        busy=true;
        try{
            const result=await port.submit(command);
            if(result?.changed!==true)throw new Error('No confirmed building edit');
            // In a shared editor the Area might be replaced; the caller must reconcile if so.
            const saved=port.findPlacement(port.getArea(),id);
            if(port.getArea()!==area||!sameRecord(saved,record))throw new Error('Committed placement did not read back exactly');
            return copy(record);
        }catch(e){uncertain={id,area,record:copy(record)};throw e;}
        finally{busy=false;clear();}
    }
    // Explicit reconciliation only; never resubmit on a missing or uncertain receipt.
    // The host must establish whether the authoritative edit was committed before unlocking.
    function reconcile(resolution){
        if(!uncertain)return false;
        if(!['confirmed-committed','confirmed-not-committed'].includes(resolution))throw new Error('Authoritative reconciliation required');
        const current=port.getArea();
        if(current!==uncertain.area)throw new Error('Reopen original area to reconcile placement');
        const found=port.findPlacement(current,uncertain.id);
        if(resolution==='confirmed-committed'){
            if(!sameRecord(found,uncertain.record))throw new Error('Exact placement readback is required');
        }else if(found)throw new Error('Placement exists; cannot mark uncommitted');
        uncertain=null;return true;
    }
    function editCopy(id){
        usable();const area=port.getArea();const record=port.findPlacement(area,id);
        if(!record||record.id!==id)throw new Error('Select a placed building');
        validated(port.validateSource(copy(record.source)));
        // Open editable local source, not transformed world geometry. World pose is contextual only.
        return port.openArchitect({source:copy(record.source),placementId:record.id,worldPose:checkedBuildingPose(record.pose)});
    }
    return {importFile,preview,commit,cancel,editCopy,reconcile,
        hidePreview(){if(draft){draft.pose=null;port.clearPreview();}},
        get active(){return !!draft;},get committing(){return busy;},get unresolvedId(){return uncertain?.id??null;}};
}

// Hook the EXISTING viewport dispatch to these handlers, before terrain tools.
// Do not attach an independent pointerdown listener alongside the normal brush.
// View.pick returns Area x/east, y/north, z/elevation (verified view.js).
// getBearing returns radians; getElevationOffset is relative to the picked ground.
export function buildingViewportHandlers({workflow,view,getBearing,getElevationOffset,report,onCommitted=()=>{}}) {
    function pose(event){
        const hit=view.pick(event.clientX,event.clientY);
        if(!hit)return null;
        return checkedBuildingPose({...hit,z:hit.z+finite(getElevationOffset(),'elevation offset'),bearing:getBearing()});
    }
    function feedback(error){report(error.message);}
    return {
        async importSelectedFile(input){
            const file=input.files?.[0];input.value='';if(!file)return false;
            try{return await workflow.importFile(file);}catch(e){feedback(e);return false;}
        },
        pointerMove(event){
            if(!workflow.active&&!workflow.committing)return false;
            if(workflow.committing)return true;
            try{const p=pose(event);if(p)workflow.preview(p);else workflow.hidePreview();}catch(e){workflow.hidePreview();feedback(e);}
            return true;
        },
        // Dispatch on the normal click/placement event, after camera drag detection.
        // Always consume an active placement click, even if validation fails.
        async click(event){
            if(!workflow.active&&!workflow.committing)return false;
            if(workflow.committing||event.button!==0)return true;
            try{const p=pose(event);if(!p)throw Error('Choose valid ground');const result=await workflow.commit(p);onCommitted(result);}catch(e){feedback(e);}
            return true;
        },
        cancel(){return workflow.cancel();},
        openSelected(id){try{return workflow.editCopy(id);}catch(e){feedback(e);return null;}}
    };
}
