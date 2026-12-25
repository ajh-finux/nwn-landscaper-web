// SPDX-License-Identifier: MIT
import * as THREE from 'three';
import {meshShape} from './architect-part-mesh.js';
import {OrbitControls} from 'three/addons/controls/OrbitControls.js';
import {primitives,snapSettings,roundStep,partGeometry,createPrimitive,resizedPrimitive,fitPrimitive,
    facePoint,keepJoinedContacts,alignmentLabels,supportingPrimitive,alignPrimitive,placementOnGrid} from './architect-assembly-model.js';

import {constructionDraftRoot,legacyConstruction,loadConstruction,saveConstruction} from './architect-construction-drafts.js';

import {finishStyles,reviewDefaults,pickerAdornments,flatFinish,adornmentMark,adornmentNeedsReview,clipPreviewAtGrade,floorAdjustment,ages,damages,categories} from './architect-design-review.js';

import {trustedShell,deckLevels,roomOnDeck,applyBuildingCommand,constructionDiagnostics} from './architect-building-layout.js';

const settingsKey=constructionDraftRoot+'.settings';
const steps=['Setup','Assembly','Floors','Rooms','Doors','Decorating','Design Options','Refinement','Review'];
const stage={floors:2,rooms:3,doors:4,decorate:5,design:6,refine:7,review:8};
const primitiveColor=Object.freeze({block:0x789fb8,cube:0xc99659,wedge:0x7ebaa3,cylinder:0xa995c8,cone:0xe58c88,pyramid:0xd3c675,prism:0x9daddb,sphere:0xd78bb1});
const handles={scale:'Uniform scale',height:'Height',radius:'Radius',depth:'Length',width:'Width'};
const el=(tag,label)=>{
    const e=document.createElement(tag);if(label)e.textContent=label;return e;
};
const load=(key,fallback)=>{try{return localStorage.getItem(key)??fallback;}catch{return fallback;}};


export function mountArchitectAssembly(signal,{draftId=legacyConstruction}={}) {
    const root=el('section');root.className='architect-assembly';
    const heading=el('h2','Geometric assembly');
    const tabs=el('nav');tabs.className='architect-assembly-tabs';tabs.setAttribute('aria-label','Building workflow');
    const contents=el('div');contents.className='architect-assembly-body';
    const preview=el('section');preview.className='architect-assembly-viewport';
    const controls=el('div');controls.className='architect-assembly-controls';
    const canvasHost=el('div');canvasHost.className='architect-assembly-canvas';
    const banner=el('p');banner.className='architect-workflow-banner';preview.append(banner);
    const right=el('aside');right.className='architect-assembly-tools';
    const status=el('output');status.setAttribute('role','status');
    root.append(heading,tabs,contents,status);contents.append(preview,right);preview.append(controls,canvasHost,banner);
    const on=(target,event,fn)=>target.addEventListener(event,fn,{signal});
    const say=s=>{status.textContent=s;};
    function button(name,fn,parent) {
        const b=el('button',name);b.type='button';parent.append(b);
        on(b,'click',()=>{try{fn();}catch(err){say(err.message);}});
        return b;
    }
    let renderer;
    try {renderer=new THREE.WebGLRenderer({antialias:true,alpha:false});}
    catch {say('This browser could not open the 3D viewport. Enable WebGL and reopen Geometric assembly.');return root;}
    renderer.setPixelRatio(Math.min(devicePixelRatio,1.65));
    renderer.localClippingEnabled=true;
    const canvas=renderer.domElement;canvas.tabIndex=0;
    canvas.setAttribute('aria-label','Editable assembly viewport. Pick a shape, then click or use arrows and Enter to place it.');
    canvasHost.append(canvas);
    const compass=el('div');compass.className='architect-assembly-compass';compass.setAttribute('role','img');
    compass.setAttribute('aria-label','World compass; north is negative Z');
    const cardinal=[['N',0,-1],['E',1,0],['S',0,1],['W',-1,0]].map(([name,x,z])=>{
        const tag=el('span',name);compass.append(tag);return {tag,x,z};
    });
    canvasHost.append(compass);
    const scene=new THREE.Scene();scene.background=new THREE.Color(0x19252f);
    scene.add(new THREE.HemisphereLight(0xf9fbff,0x60707d,1.65));
    const key=new THREE.DirectionalLight(0xffffff,2.2); key.position.set(5,10,7);scene.add(key);
    const pieces=new THREE.Group(), overlay=new THREE.Group(), gizmo=new THREE.Group(), trim=new THREE.Group(), datums=new THREE.Group();
    const majorGrid=new THREE.GridHelper(48,48,0x7a8c96,0x394f5d);
    let minorGrid;
    scene.add(pieces,overlay,gizmo,trim,datums,majorGrid);
    const camera=new THREE.PerspectiveCamera(44,1,.1,900);
    camera.position.set(13,13,17);
    const orbit=new OrbitControls(camera,canvas);orbit.target.set(0,1,0);
    orbit.mouseButtons={LEFT:null,MIDDLE:THREE.MOUSE.PAN,RIGHT:THREE.MOUSE.ROTATE};
    orbit.maxPolarAngle=Math.PI/2-.025;orbit.minDistance=2;orbit.maxDistance=140;orbit.update();
    const ray=new THREE.Raycaster(), floor=new THREE.Plane(new THREE.Vector3(0,1,0),0);
    const gradeClip=new THREE.Plane(new THREE.Vector3(0,1,0),0);
    const meshes=new Map();
    const menu=el('div');menu.className='architect-assembly-menu';menu.hidden=true;menu.setAttribute('role','group');
    menu.setAttribute('aria-label','Resize handles');canvasHost.append(menu);
    let parts=[], savedRaw=null, invalidStorage=false, settings=snapSettings(), selected=null, armed=null, moving=false;
    const priorStepKey=constructionDraftRoot+'.step.'+draftId, stepKey=constructionDraftRoot+'.layout-step.'+draftId;
    let step=0, planMode=false, wire=false, undo=[], redo=[], keyboard=[0,0,0],elevation=0,snapFaces=true,snapGrade=true,allowBelow=false;
    try{
        const current=sessionStorage.getItem(stepKey),prev=Number(current??sessionStorage.getItem(priorStepKey));
        const mapped=current===null&&prev>=2?prev+4:prev;
        if(mapped===-1||steps[mapped])step=mapped;
    }catch{}

    let modifying=false, aligning=false, drag=null, swallowClick=false, heldScale=1, precisionOpen=false,positionPrecisionOpen=false;
    const reviewKey=constructionDraftRoot+'.review.'+draftId;
    let review=reviewDefaults(), finishView=true, adornment=null, marks=[], agePreview='New',damagePreview='Intact';
    try{review=reviewDefaults(JSON.parse(sessionStorage.getItem(reviewKey)||'{}'));}catch{}
    const rememberReview=()=>{try{sessionStorage.setItem(reviewKey,JSON.stringify(review));}catch{}};
    let floorHeight=3,floorProposed=3,strataPreview=true,floorWire=true,floorReady=false;
    let shellWidth=10,shellDepth=12,shellHeight=3,storeys=2,greatRoom=false,roomLevel=0,roomStart=null,roomArmed=false;
    const isWire=()=>step===stage.floors?floorWire:wire;
    const datumLabel=el('span');datumLabel.className='architect-assembly-handle-label';datumLabel.hidden=true;canvasHost.append(datumLabel);
    let datumPoint=null;
    const handleLabels=[];
    try{({parts,raw:savedRaw}=loadConstruction(localStorage,draftId));}
    catch{invalidStorage=true;say('The prior draft could not be read; it will not be overwritten.');}
    try{settings=snapSettings(JSON.parse(load(settingsKey,'{}')));}catch{}
    function configureGrid(){
        if(minorGrid){scene.remove(minorGrid);minorGrid.dispose();}
        const count=Math.ceil(8/settings.hotspot);
        minorGrid=new THREE.GridHelper(count*settings.hotspot*2,count*2,0x6b899a,0x526d80);
        minorGrid.material.opacity=.34;minorGrid.material.transparent=true;
        scene.add(minorGrid);placeGrid();
    }
    function placeGrid(){
        const y=step===stage.rooms?roomLevel:snapGrade?0:elevation, displayY=step===stage.rooms?roomLevel:step>=stage.floors?0:y;
        floor.constant=-y;majorGrid.position.y=displayY-.006;
        if(minorGrid)minorGrid.position.y=displayY-.012;
    }
    configureGrid();
    const supported=()=>parts.filter(p=>partGeometry(p));
    const active=()=>parts.find(p=>p.id===selected);
    const resizeRender=()=>{
        const {clientWidth:w,clientHeight:h}=canvasHost;if(!w||!h)return;
        renderer.setSize(w,h,false);camera.aspect=w/h;camera.updateProjectionMatrix();render();
    };
    const render=()=>{
        if(signal.aborted)return;
        renderer.render(scene,camera);
        const w=canvasHost.clientWidth,h=canvasHost.clientHeight;
        const rightAxis=new THREE.Vector3(1,0,0).applyQuaternion(camera.quaternion);
        const len=Math.hypot(rightAxis.x,rightAxis.z)||1, rx=rightAxis.x/len,rz=rightAxis.z/len;
        for(const {tag,x,z} of cardinal){
            tag.style.left=(29+21*(x*rx+z*rz))+'px';
            tag.style.top=(29+21*(z*rx-x*rz))+'px';
        }
        datumLabel.hidden=!datumPoint;
        if(datumPoint){
            const at=datumPoint.clone().project(camera);
            datumLabel.hidden=at.z>1||at.z<-1||Math.abs(at.x)>1||Math.abs(at.y)>1;
            datumLabel.style.left=((1+at.x)*w/2)+'px';datumLabel.style.top=((1-at.y)*h/2)+'px';
        }
        for(const {tip,label} of handleLabels){
            const at=tip.position.clone().project(camera);
            label.hidden=at.z>1||at.z<-1||Math.abs(at.x)>1||Math.abs(at.y)>1;
            label.style.left=((1+at.x)*w/2)+'px';label.style.top=((1-at.y)*h/2)+'px';
        }
    };
    const observer=new ResizeObserver(resizeRender);observer.observe(canvasHost);
    orbit.addEventListener('change',render);
    function disposeGroup(group) {
        for(const child of [...group.children]){
            group.remove(child);child.geometry?.dispose();child.material?.dispose();
        }
    }
    signal.addEventListener('abort',()=>{observer.disconnect();orbit.dispose();disposeGroup(pieces);disposeGroup(overlay);disposeGroup(gizmo);disposeGroup(trim);disposeGroup(datums);
        majorGrid.dispose();minorGrid?.dispose();renderer.dispose();renderer.forceContextLoss();},{once:true});
    function showScene(previewPart){
        disposeGroup(pieces); meshes.clear(); clearGhost(false);
        for(const committed of supported()){
            const p=previewPart?.id===committed.id?previewPart:committed;
            const g=partGeometry(p), role=p.metadata?.floorRole;
            const interiorView=step>=stage.rooms&&step<=stage.decorate;
            const room=role==='room',deck=role==='ground-deck'||role==='upper-deck';
            if(interiorView&&!(room&&p.metadata.floorY===roomLevel||deck&&Math.abs(p.pose[1]+p.geometry.height-roomLevel)<1e-6))continue;
            if(!interiorView&&room)continue;
            const mat=new THREE.MeshStandardMaterial({
                color:step>=stage.design&&finishView?flatFinish(g.kind,p.metadata?.finishRole,review.style):
                    room?(p.id===selected?0xdab66a:0x78b6c8):
                    step===stage.floors&&role==='upper-deck'?0x8ee3b5:primitiveColor[g.kind],roughness:.9,wireframe:isWire(),
                side:THREE.DoubleSide,clippingPlanes:clipPreviewAtGrade(p,step)?[gradeClip]:[],
            });
            const mesh=new THREE.Mesh(meshShape(g),mat);mesh.position.set(...g.center);
            mesh.userData.part=p;pieces.add(mesh);meshes.set(p.id,mesh);
            if(p.id===selected&&(step===1||interiorView)){
                const outline=new THREE.LineSegments(new THREE.EdgesGeometry(mesh.geometry,24),
                    new THREE.LineBasicMaterial({color:0xffedb5,depthTest:true}));
                outline.position.copy(mesh.position);outline.scale.setScalar(1.003);pieces.add(outline);
                mesh.userData.outline=outline;
            }
        }
        showHandles(previewPart);drawAdornments();drawDatums();render();
    }
    function drawDatums(){
        disposeGroup(datums);datumPoint=null;
        if(step<stage.floors||step>stage.decorate)return;
        const interior=step>=stage.rooms;
        const reserved=parts.find(p=>Array.isArray(p.metadata?.reservedStair))?.metadata.reservedStair;
        if(reserved){
            const [a,b,c,d]=reserved,y=(interior?roomLevel:floorProposed)+.03;
            const line=new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints([[a,c],[b,c],[b,d],[a,d]].map(([x,z])=>new THREE.Vector3(x,y,z))),
                new THREE.LineBasicMaterial({color:0xf0b56d,depthTest:false}));
            line.renderOrder=12;datums.add(line);
        }
        if(interior||!strataPreview)return;
        const bounds=new THREE.Box3().setFromObject(pieces);
        const [x0,x1,z0,z1]=bounds.isEmpty()?[-4,4,-4,4]:[bounds.min.x-.5,bounds.max.x+.5,bounds.min.z-.5,bounds.max.z+.5];
        const pts=[[x0,z0],[x1,z0],[x1,z1],[x0,z1]].map(([x,z])=>new THREE.Vector3(x,floorProposed,z));
        const geometry=new THREE.BufferGeometry().setFromPoints(pts);
        const loop=new THREE.LineLoop(geometry,new THREE.LineBasicMaterial({color:0x84deba,depthTest:false}));loop.renderOrder=10;
        datums.add(loop);datumPoint=pts[1];
        datumLabel.textContent='Upper floor · '+floorProposed.toFixed(2)+' m';

    }
    function drawAdornments(hover=null){
        disposeGroup(trim);
        if(step<stage.refine)return;
        for(const m of hover?[...marks,hover]:marks){
            if(adornmentNeedsReview(m,parts))continue;
            const color=new THREE.Color(m.component.type==='Window'?0x7baabc:
                m.component.type==='Door'?0xa87954:0x9d8b76);
            if(m.age==='Weathered')color.multiplyScalar(.84);
            if(m.age==='Old')color.multiplyScalar(.68);
            if(m.damage!=='Intact')color.lerp(new THREE.Color(0x825b52),m.damage==='Damaged'?.48:.25);
            const box=new THREE.Mesh(new THREE.BoxGeometry(...m.dims),new THREE.MeshStandardMaterial({
                color,transparent:true,opacity:m===hover?.38:.68,wireframe:wire,depthWrite:false,roughness:.88,
                clippingPlanes:clipPreviewAtGrade(parts.find(p=>p.id===m.hostId),step)?[gradeClip]:[],
            }));box.position.set(...m.center);trim.add(box);
        }
    }
    function showHandles(p=active()){
        disposeGroup(gizmo);
        for(const entry of handleLabels.splice(0))entry.label.remove();
        const g=partGeometry(p);
        if(!g||p.locked||!modifying||step!==1||armed||moving)return;
        const [x,y,z]=g.half;
        const options=[
            ['height',[0,y,0],[0,1,0],0xcba8f3],
            ['width',[x,0,0],[1,0,0],0x87d9ff],
            ['depth',[0,0,z],[0,0,1],0x7be3c1],
            ['radius',[x,0,0],[1,0,0],0x87d9ff],
            ['scale',[x,y,z],[1,1,1],0xf4c270],
        ];
        for(const [field,at,dir,color] of options){
            if(field!=='scale'&&!g.fields.includes(field))continue;
            const origin=new THREE.Vector3(...g.center).add(new THREE.Vector3(...at));
            const axis=new THREE.Vector3(...dir).normalize(), f=Math.max(.55,Math.min(2,g.half.reduce((a,b)=>a+b,0)*.16));
            const tip=new THREE.Mesh(new THREE.SphereGeometry(Math.max(.16,Math.min(.45,f*.36)),12,8),
                new THREE.MeshBasicMaterial({color,depthTest:false}));
            tip.position.copy(origin).addScaledVector(axis,f);tip.userData={field,axis};
            tip.renderOrder=12;gizmo.add(tip);
            const shaft=new THREE.Line(new THREE.BufferGeometry().setFromPoints([origin,tip.position]),
                new THREE.LineBasicMaterial({color,depthTest:false}));
            shaft.renderOrder=11;gizmo.add(shaft);
            const label=el('span',field==='scale'?'Scale':handles[field]);
            label.className='architect-assembly-handle-label';label.setAttribute('aria-hidden','true');
            canvasHost.append(label);handleLabels.push({tip,label});
        }
    }
    function clearGhost(draw=true){disposeGroup(overlay);if(draw)render();}
    function drawGhost(result,failed=null){
        disposeGroup(overlay);
        const candidate=result?.part??failed, geom=partGeometry(candidate);
        if(geom){
            const mesh=new THREE.Mesh(meshShape(geom),new THREE.MeshBasicMaterial({
                color:result?primitiveColor[geom.kind]:0xdc7676,transparent:true,opacity:.47,depthWrite:false,side:THREE.DoubleSide}));
            mesh.position.set(...geom.center);overlay.add(mesh);
        }
        const port=result?.port;
        if(port){
            const verts=[],h=settings.hotspot;
            const intervals=port.radii.map(r=>Math.min(24,Math.floor(r/h)));
            // Restrict the first preview to a neighborhood around the active point.
            const origin=result.hotspot;
            for(let i=-intervals[0];i<=intervals[0];i++)for(let j=-intervals[1];j<=intervals[1];j++){
                const p=[...origin];p[port.tangents[0]]+=i*h;p[port.tangents[1]]+=j*h;
                const ds=port.tangents.map(t=>p[t]-port.point[t]);
                if(ds.some((v,k)=>Math.abs(v)>port.radii[k]+1e-6)||(port.disk&&Math.hypot(...ds)>port.radii[0]))continue;
                p[port.axis]+=.012*port.sign;verts.push(...p);
            }
            const tips=new THREE.BufferGeometry();tips.setAttribute('position',new THREE.Float32BufferAttribute(verts,3));
            overlay.add(new THREE.Points(tips,new THREE.PointsMaterial({color:0x9ef3d1,size:4,sizeAttenuation:false,depthTest:false})));
        }
        render();
    }
    function persist(){
        if(invalidStorage)throw Error('Draft is open but the unreadable saved file was left untouched.');
        savedRaw=saveConstruction(localStorage,draftId,parts,savedRaw);
    }
    function commit(next,message){
        undo.push(parts);if(undo.length>75)undo.shift();redo=[];
        parts=keepJoinedContacts(next);moving=false;armed=null;heldScale=1;refresh();
        try{persist();say(message);}catch(err){say(err.message);}
    }
    function replay(back){
        const from=back?undo:redo,to=back?redo:undo;if(!from.length)return;
        to.push(parts);parts=from.pop();
        if(!active())selected=null;
        armed=null;moving=false;heldScale=1;refresh();
        try{persist();say(back?'Undid assembly edit.':'Redid assembly edit.');}catch(err){say(err.message);}
    }
    function setView(top){
        planMode=top;orbit.enableRotate=!top;
        const target=orbit.target;
        if(top)camera.position.set(target.x,target.y+24,target.z+.001);
        else camera.position.set(target.x+13,target.y+12,target.z+17);
        orbit.update();planButton.setAttribute('aria-pressed',String(top));threeButton.setAttribute('aria-pressed',String(!top));render();
    }
    function fitView(){
        const bounds=new THREE.Box3().setFromObject(pieces);
        if(bounds.isEmpty()){orbit.target.set(0,1,0);setView(planMode);return;}
        const mid=bounds.getCenter(new THREE.Vector3()),size=bounds.getSize(new THREE.Vector3());
        const dist=Math.max(8,size.length()*.9/Math.min(1,camera.aspect));
        orbit.target.copy(mid);
        camera.position.copy(mid).add(planMode?new THREE.Vector3(0,dist,.001):new THREE.Vector3(.7,.65,1).multiplyScalar(dist));
        orbit.update();render();
    }
    const planButton=button('Plan',()=>setView(true),controls);
    const threeButton=button('3D',()=>setView(false),controls);
    button('Fit view',fitView,controls);
    const undoButton=button('Undo',()=>replay(true),controls);
    const redoButton=button('Redo',()=>replay(false),controls);
    const wireButton=button('Wireframe',()=>{
        if(step===stage.floors)floorWire=!floorWire;else wire=!wire;
        wireButton.setAttribute('aria-pressed',String(isWire()));showScene();
    },controls);
    wireButton.setAttribute('aria-pressed','false');setView(false);
    function navigate(i){
        step=i;try{sessionStorage.setItem(stepKey,String(i));}catch{}
        armed=null;moving=false;heldScale=1;modifying=false;aligning=false;adornment=null;roomStart=null;roomArmed=false;
        if(i>=stage.rooms&&i<=stage.decorate)setView(true);
        refresh();
    }
    const typeButton=button('Type',()=>navigate(-1),tabs);
    const tabButtons=steps.map((name,i)=>button((i+1)+'. '+name,()=>navigate(i),tabs));
    function cursorHit(e) {
        const r=canvas.getBoundingClientRect();if(!r.width||!r.height)return {};
        ray.setFromCamera({x:2*(e.clientX-r.left)/r.width-1,y:1-2*(e.clientY-r.top)/r.height},camera);
        const shapes=[...meshes.values()].filter(m=>!(moving&&m.userData.part.id===selected));
        const hit=ray.intersectObjects(shapes,false)[0], base=ray.ray.intersectPlane(floor,new THREE.Vector3());
        return {hit,base};
    }
    function hoveredFace(impact){
        if(!impact?.face)return null;
        const host=impact.object.userData.part, g=partGeometry(host), point=impact.point.toArray();
        const face=g?.ports.find(port=>Math.abs(point[port.axis]-port.point[port.axis])<1e-4&&
            Math.abs(impact.face.normal.getComponent(port.axis))>.999);
        return face?{host,face,point}:null;
    }
    function roomPoint(e){
        const base=cursorHit(e).base?.toArray();
        return base?placementOnGrid(base,roomLevel,settings.hotspot):null;
    }
    function fitRoom(p){
        const g=partGeometry(p);if(!g)return;
        orbit.target.set(p.pose[0],p.pose[1],p.pose[2]);
        setView(true);
        const distance=Math.max(2,1.5*Math.max(p.geometry.width,p.geometry.depth)/Math.min(1,camera.aspect));
        camera.position.set(p.pose[0],p.pose[1]+distance,p.pose[2]+.001);orbit.update();render();
    }
    function trimAt(e){
        if(!adornment)return null;
        const hit=hoveredFace(cursorHit(e).hit);
        if(!hit)return null;
        const mark=adornmentMark(hit.host,hit.face.id,hit.point,adornment,settings.hotspot);
        return mark?{...mark,component:adornment,age:agePreview,damage:damagePreview}:null;
    }
    function proposal(e=null){
        const use=active(), hit=e?cursorHit(e):{}, base=e?hit.base?.toArray():keyboard;
        if(!base)return null;
        const pos=placementOnGrid(base,snapGrade?0:elevation,settings.hotspot,{belowGrade:allowBelow});
        if(!pos)return null;
        let part=moving?{...use,pose:pos,belowGrade:allowBelow}:createPrimitive(armed,pos,'preview',{belowGrade:allowBelow});
        if(heldScale!==1)part=resizedPrimitive(part,'scale',heldScale,settings.resize);
        let hint=null;
        if(!snapFaces)return {result:{part:{...part,anchor:null},anchor:null},part};
        if(hit.hit?.face){
            const hitFace=hoveredFace(hit.hit), dest=hitFace?.face;
            const source=partGeometry(part).ports.find(v=>dest&&v.axis===dest.axis&&v.sign===-dest.sign);
            if(source){
                const hot=facePoint(dest,hitFace.point,settings.hotspot);
                if(dest.axis===1&&dest.sign<0&&!allowBelow)return {result:null,part};
                part={...part,belowGrade:allowBelow,pose:part.pose.map((v,i)=>dest.axis!==1&&i===1?v:v+hot[i]-source.point[i])};
                hint={host:hitFace.host.id,port:dest.id,point:hitFace.point};
            }else return {result:null,part};
        }
        return {result:fitPrimitive(part,supported(),{...settings,intersections:true,keepElevation:true,excludeHost:moving?use.anchor?.host:null},hint),part};
    }
    function put(p){
        if(!p?.result){say('No compatible placement here. Aim at a flat face or open ground.');return;}
        if(moving&&active()?.locked){say('Unlock this piece to move it.');return;}
        const {part,anchor}=p.result, id=moving?selected:crypto.randomUUID();
        const next={...part,id,anchor};
        if(next.pose[1]>=0)delete next.belowGrade;
        selected=id;
        const moved=moving;
        const updated=moved?parts.map(other=>other.id===id?next:other):[...parts,next];
        commit(updated,anchor?(moved?'Moved and snapped to ':'Placed and snapped to ')+anchor.hostFace+' face.':
            moved?'Moved piece on the assembly grid.':'Placed on the assembly grid.');
    }
    function armMove(){
        const p=active();if(!p||p.locked)throw Error('Unlock this piece to move it.');
        moving=true;armed=null;heldScale=1;modifying=false;aligning=false;elevation=allowBelow?p.pose[1]:Math.max(0,p.pose[1]);placeGrid();refresh();canvas.focus();
        say('Click a new spot to move the piece. Wheel scales it while held.');
    }
    on(canvas,'pointermove',e=>{
        if(drag&&e.pointerId===drag.id){previewHandle(e);return;}
        if(step===stage.rooms&&roomArmed&&roomStart&&!e.buttons){
            const pt=roomPoint(e);if(!pt)return;
            try{drawGhost({part:roomOnDeck(parts,roomLevel,roomStart,pt,()=> 'room-preview')});}catch{clearGhost();}
            return;
        }
        if(step===stage.refine&&adornment&&!e.buttons){drawAdornments(trimAt(e));render();return;}
        if(step!==1||!(armed||moving)||e.buttons)return;
        const p=proposal(e);if(p)drawGhost(p.result,p.part);else clearGhost();
    });
    on(canvas,'pointerleave',()=>{if(step===stage.refine){drawAdornments();render();}else if(!drag)clearGhost();});
    canvas.addEventListener('wheel',e=>{
        if(step!==1||!(armed||moving)||!e.deltaY||drag)return;
        e.preventDefault();e.stopImmediatePropagation();
        const source=moving?active():createPrimitive(armed,[0,0,0],'preview');
        try{
            const next=Math.max(.1,Math.min(8,Math.round(100*heldScale*(e.deltaY<0?1.1:1/1.1))/100));
            resizedPrimitive(source,'scale',next,settings.resize);heldScale=next;
            const p=proposal(e);if(p)drawGhost(p.result,p.part);else clearGhost();
            say('Held shape scale: '+heldScale+'×. Click to place.');
        }catch(err){say(err.message);}
    },{signal,capture:true,passive:false});
    on(canvas,'pointerdown',startHandle);
    on(canvas,'pointerup',e=>finishHandle(e,true));
    on(canvas,'pointercancel',e=>finishHandle(e,false));
    on(canvas,'lostpointercapture',e=>finishHandle(e,false));
    on(canvas,'click',e=>{
        if(swallowClick){swallowClick=false;return;}
        if(step>=stage.rooms&&step<=stage.decorate){
            if(step===stage.rooms&&roomArmed){
                const hit=roomPoint(e);if(!hit)return;
                if(!roomStart){roomStart=hit;say('Click the opposite room corner on this floor.');return;}
                try{
                    const updated=applyBuildingCommand(parts,{type:'place-room',level:roomLevel,from:roomStart,to:hit});
                    selected=updated.at(-1).id;roomArmed=false;roomStart=null;
                    commit(updated,'Room footprint placed on the '+roomLevel+' m floor.');
                }catch(error){say(error.message);}
                return;
            }
            const p=cursorHit(e).hit?.object.userData.part;
            if(p?.metadata?.floorRole==='room'){selected=p.id;refresh();}
            return;
        }
        if(step===stage.refine&&adornment){
            const mark=trimAt(e);
            if(!mark){say('That is not a compatible flat face for this example part.');return;}
            if(marks.length>=24){say('Clear the preview to add more example parts.');return;}
            marks.push(mark);adornment=null;refresh();
            say('Previewed '+mark.component.label+'. No opening, collision, or native part was created.');return;
        }
        if(step!==1)return;menu.hidden=true;
        if(armed||moving){put(proposal(e));return;}
        const id=cursorHit(e).hit?.object.userData.part.id??null;
        if(id!==selected){modifying=false;aligning=false;}selected=id;refresh();
    });
    on(canvas,'contextmenu',e=>{
        if(step!==1)return;e.preventDefault();
        const id=cursorHit(e).hit?.object.userData.part.id??null;
        if(id!==selected){modifying=false;aligning=false;}selected=id;
        armed=null;moving=false;heldScale=1;
        refresh();if(!active())return;openMenu(e.clientX,e.clientY);
    });
    on(canvas,'keydown',e=>{
        if(step===stage.rooms&&e.key==='Escape'){roomArmed=false;roomStart=null;clearGhost();say('Room placement cancelled.');return;}
        if(step===stage.refine&&e.key==='Escape'){adornment=null;refresh();say('Adornment preview tool disarmed.');return;}
        if(step!==1)return;
        if(e.key==='Escape'){
            if(drag){finishHandle({pointerId:drag.id},false);return;}
            armed=null;moving=false;heldScale=1;modifying=false;aligning=false;menu.hidden=true;refresh();return;
        }
        if(e.key==='F10'&&e.shiftKey&&active()){e.preventDefault();const r=canvasHost.getBoundingClientRect();openMenu(r.left+20,r.top+20);return;}
        if(!(armed||moving))return;
        const deltas={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]};
        if(e.key in deltas){
            const [x,z]=deltas[e.key];keyboard[0]+=x*settings.hotspot;keyboard[2]+=z*settings.hotspot;
            const p=proposal();if(p)drawGhost(p.result,p.part);e.preventDefault();
        }else if(e.key==='Enter'){e.preventDefault();put(proposal());}
    });
    function resizeCandidate(p,field,val){
        const next=resizedPrimitive(p,field,val,settings.resize), old=partGeometry(p), fresh=partGeometry(next);
        const host=parts.find(other=>other.id===p.anchor?.host);
        const hostPort=partGeometry(host)?.ports.find(port=>port.id===p.anchor?.hostFace);
        const oldPort=old.ports.find(port=>port.id===p.anchor?.face),nextPort=fresh.ports.find(port=>port.id===p.anchor?.face);
        if(hostPort&&oldPort&&nextPort){
            const axis=hostPort.axis;next.pose[axis]+=oldPort.point[axis]-nextPort.point[axis];
        }
        if(!partGeometry(next))throw Error('That resize would go below the ground or outside the assembly.');
        return next;
    }
    function resizePart(field,val){
        const p=active();if(!p)return;
        const next=resizeCandidate(p,field,val);
        commit(parts.map(other=>other.id===p.id?next:other),'Resized '+partGeometry(p).label+'.');
    }
    function startHandle(e){
        if(e.button!==0||!modifying||step!==1||armed||moving)return;
        cursorHit(e); // Set the same scene ray used by part picking.
        const tip=ray.intersectObjects(gizmo.children.filter(o=>o.userData.field),false)[0]?.object;
        const p=active();if(!tip||!p)return;
        const a=tip.position.clone().project(camera),b=tip.position.clone().add(tip.userData.axis).project(camera);
        const r=canvas.getBoundingClientRect(), dx=(b.x-a.x)*r.width/2,dy=(a.y-b.y)*r.height/2;
        const lensq=dx*dx+dy*dy;
        if(lensq<9){say('Orbit to expose this handle, or use Precision.');return;}
        e.preventDefault();canvas.focus();
        const field=tip.userData.field, g=p.geometry;
        const value=field==='scale'?1:field==='radius'?g.width/2:g[field];
        drag={id:e.pointerId,part:p,field,value,dx,dy,lensq,x:e.clientX,y:e.clientY,next:null};
        orbit.enabled=false; canvas.setPointerCapture(e.pointerId);
        say('Dragging '+handles[field].toLowerCase()+'. Release to apply or Esc to cancel.');
    }
    function previewHandle(e){
        const d=drag;
        const delta=((e.clientX-d.x)*d.dx+(e.clientY-d.y)*d.dy)/d.lensq;
        if(Math.hypot(e.clientX-d.x,e.clientY-d.y)<3&&!d.moved)return;
        d.moved=true;
        try{
            const step=settings.resize,g=d.part.geometry;
            const val=d.field==='scale'?Math.max(.05,Math.round((1+delta/Math.max(g.width,g.depth,g.height))*20)/20):
                Math.max(step,roundStep(d.value+delta*(d.field==='radius'?1:2),step));
            // Height is anchored at grade, so it uses one metre per metre of handle travel.
            const resolved=d.field==='height'?Math.max(step,roundStep(d.value+delta,step)):val;
            d.next=resizeCandidate(d.part,d.field,resolved);
            const original=meshes.get(d.part.id);if(original){original.visible=false;if(original.userData.outline)original.userData.outline.visible=false;}
            drawGhost({part:d.next});showHandles(d.next);render();
            say(handles[d.field]+': '+resolved.toFixed(2)+(d.field==='scale'?'×':' m'));
        }catch(err){
            d.next=null;const original=meshes.get(d.part.id);if(original){original.visible=true;if(original.userData.outline)original.userData.outline.visible=true;}
            clearGhost(false);showHandles();render();say(err.message);
        }
    }
    function finishHandle(e,apply){
        if(!drag||drag.id!==e.pointerId)return;
        const d=drag;drag=null;orbit.enabled=true;
        if(canvas.hasPointerCapture(d.id)) canvas.releasePointerCapture(d.id);
        swallowClick=apply;setTimeout(()=>{swallowClick=false;},0);
        if(apply&&d.next)commit(parts.map(p=>p.id===d.part.id?d.next:p),'Resized '+partGeometry(d.part).label+' using '+handles[d.field].toLowerCase()+'.');
        else {showScene();if(!apply)say('Resize cancelled.');}
    }
    function openAlignment(){
        modifying=false;aligning=true;refresh();right.querySelector('[data-alignment-target]')?.focus();
        say('Choose a target and a world-aligned edge, or center the selected piece.');
    }
    function toggleLock(){
        const part=active(), g=partGeometry(part);if(!g)return;
        modifying=false;aligning=false;
        commit(parts.map(p=>p.id===part.id?{...p,locked:!part.locked}:p),
            part.locked?'Unlocked '+g.label+'.':'Locked '+g.label+'.');
    }
    function positionCandidate(axis,value){
        const part=active();if(!part||part.locked)throw Error('Unlock the selected piece to change its position.');
        if(!Number.isFinite(value)||Math.abs(value)>120)throw Error('Enter a coordinate within 120 m of the origin.');
        const pose=[...part.pose];pose[axis]=value;
        const next={...part,pose,belowGrade:allowBelow&&pose[1]<0};
        if(!partGeometry(next))throw Error('Enable Allow below grade before moving a piece underground.');
        return next;
    }
    function positionCoordinate(axis,value){
        const next=positionCandidate(axis,value);
        if(active().pose[axis]===value)return;
        commit(parts.map(p=>p.id===next.id?next:p),'Updated the piece position.');
    }
    function positionInput(axis,name,part,parent,readout){
        const initial=part.pose[axis];
        const field=input(name,initial,axis===1&&!allowBelow?0:-120,120,.01,v=>positionCoordinate(axis,v),parent);
        field.dataset.positionAxis=axis;
        const show=preview=>{
            showScene(preview);
            readout.textContent='Elevation: '+(preview??part).pose[1]+' m ';
        };
        field.oninput=()=>{
            try{show(positionCandidate(axis,field.valueAsNumber));}
            catch{show();}
        };
        on(field,'blur',()=>{if(field.isConnected)show();});
        on(field,'keydown',event=>{
            if(!['Enter','Escape'].includes(event.key))return;
            event.preventDefault();event.stopPropagation();
            if(event.key==='Escape'){field.value=initial;show();return;}
            try{
                positionCoordinate(axis,field.valueAsNumber);
                right.querySelector('[data-position-axis="'+axis+'"]')?.focus();
            }catch(err){say(err.message);}
        });
    }
    function openMenu(x,y){
        const part=active(),g=partGeometry(part);if(!g)return;
        menu.replaceChildren();
        const r=canvasHost.getBoundingClientRect();
        menu.style.left=Math.max(0,Math.min(r.width-195,x-r.left))+'px';
        menu.style.top=Math.max(0,Math.min(r.height-254,y-r.top))+'px';menu.hidden=false;
        menu.append(el('strong',g.label));
        button('Modify',()=>{modifying=true;aligning=false;armed=null;moving=false;refresh();canvas.focus();
            say('Drag a handle on the shape to resize. Precision is available on the right.');},menu).disabled=Boolean(part.locked);
        button('Move',armMove,menu).disabled=Boolean(part.locked);
        button('Align…',openAlignment,menu).disabled=supported().length<2||Boolean(part.locked);
        button(part.locked?'Unlock':'Lock',toggleLock,menu);
        menu.querySelector('button:not(:disabled)')?.focus();
        on(menu,'keydown',closeMenu);
    }
    function closeMenu(e){if(e.key==='Escape'){menu.hidden=true;canvas.focus();}}
    const input=(label,value,min,max,increment,change,parent,dimension)=>{
        const row=el('label',label), n=el('input');n.type='number';n.min=min;n.max=max;n.step=increment;n.value=value;
        if(dimension)n.dataset.dimension=dimension;
        row.append(n);parent.append(row);
        n.onchange=()=>{try{change(n.valueAsNumber,n);}catch(err){n.value=value;say(err.message);}};
        return n;
    };
    const fieldset=(name,parent=right)=>{const p=el('fieldset');p.append(el('legend',name));parent.append(p);return p;};
    function selectSetting(parent,label,values,value,change){
        const row=el('label',label), select=el('select');select.setAttribute('aria-label',label);
        for(const [k,v] of Object.entries(values))select.add(new Option(v,k));
        select.value=value;select.onchange=()=>change(select.value);row.append(select);parent.append(row);return select;
    }
    function finishControls(parent){
        const row=el('label','Surface view'), select=el('select');select.setAttribute('aria-label','Surface view');
        for(const [key,title] of [['flat','Flat material preview'],['shape','Primitive colors']])select.add(new Option(title,key));
        select.value=finishView?'flat':'shape';select.onchange=()=>{finishView=select.value==='flat';showScene();};
        row.append(select);parent.append(row);
    }
    function refresh(){
        menu.hidden=true;right.replaceChildren();
        typeButton.setAttribute('aria-current',step===-1?'step':'false');
        for(const [i,b] of tabButtons.entries()) b.setAttribute('aria-current',i===step?'step':'false');
        const editing=step===1||step===stage.floors||step===stage.rooms;
        undoButton.disabled=!undo.length||!editing;redoButton.disabled=!redo.length||!editing;
        placeGrid();
        wireButton.setAttribute('aria-pressed',String(isWire()));
        banner.textContent=step<0?'Type is recorded before geometry. Preview types do not populate or replace your current draft.':
            step===0?'Set scale and snapping, then place the first primitive in Assembly.':
            step===1?'Modify and align the source geometry here. Refinement previews do not edit it.':
            step===stage.floors?'Set a proposed storey height and inspect what it would change upstream. The source geometry stays untouched.':
            step===stage.rooms?'Click two opposite corners on the selected floor. Room blocks describe footprints, not partition walls.':
            step===stage.doors?'Future door placement will snap to a room boundary; openings are not generated on this tab yet.':
            step===stage.decorate?'Future style templates populate one room at a time without blocking circulation.':
            step===stage.design?'Compare finish directions on the same geometry. These are color studies, not generated façades.':
            step===stage.refine?'Adornments are temporary preview shapes. They do not cut openings or change collision.':
            'Review only. This draft does not export a native building or change the active map.';
        if(step===-1){
            const types=fieldset('Construction type');
            types.append(el('p','Blank geometry · active. Start a new construction to create another draft.'));
            const choice=selectSetting(types,'Construction type',{blank:'Blank',house:'House · planned',villa:'Villa · planned',castle:'Castle · planned'},'blank',()=>{});
            for(const o of choice.options)o.disabled=o.value!=='blank';
        }else if(step===0){
            const setup=fieldset('Assembly snap');
            setup.append(el('p','Units: metres. Each snap control is independent.'));
            for(const [key,label] of [['resize','Resize increment (m)'],['hotspot','Surface grid spacing (m)'],['join','Join within (m)']]){
                input(label,settings[key],.05,4,.05,(v,n)=>{
                    if(!Number.isFinite(v)||v<.05||v>4)throw Error('Enter 0.05 to 4 m.');
                    settings={...settings,[key]:v};n.value=v;localStorage.setItem(settingsKey,JSON.stringify(settings));
                    if(key==='hotspot'){elevation=placementOnGrid([0,0,0],elevation,v,{belowGrade:allowBelow})?.[1]??0;configureGrid();render();}
                    say('Assembly snap settings saved.');
                },setup);
            }
            const massing=fieldset('Generate a shell');
            massing.append(el('p','A gabled exterior with one entrance. Floors are added in the next step.'));
            input('Width (m)',shellWidth,7,60,.25,v=>{shellWidth=v;},massing);
            input('Depth (m)',shellDepth,8,60,.25,v=>{shellDepth=v;},massing);
            input('Storey height (m)',shellHeight,2.5,6,.25,v=>{shellHeight=v;},massing);
            selectSetting(massing,'Storeys',{'1':'One storey','2':'Two storeys'},String(storeys),v=>{storeys=Number(v);});
            button('Generate shell',()=>{
                const next=applyBuildingCommand(parts,{type:'generate-shell',width:shellWidth,depth:shellDepth,height:shellHeight,storeys});
                floorHeight=next[0].metadata.shellSpec.height;floorProposed=floorHeight;floorReady=true;
                navigate(1);commit(next,'Exterior shell generated. Next: define floors.');
            },massing).disabled=parts.length>0;
        }else if(step===1){
            const tray=fieldset('Shape picker'), grid=el('div');grid.className='architect-primitive-grid';tray.append(grid);
            for(const [id,g] of Object.entries(primitives)){
                const b=button(g.label,()=>{armed=id;moving=false;heldScale=1;modifying=false;aligning=false;refresh();canvas.focus();say('Click to place '+g.label+'; wheel scales it while held.');},grid);
                b.setAttribute('aria-pressed',String(armed===id));
                const swatch=el('span');swatch.className='architect-primitive-swatch';
                swatch.setAttribute('aria-hidden','true');swatch.style.background='#'+primitiveColor[id].toString(16).padStart(6,'0');
                b.prepend(swatch);
            }
            const positioning=fieldset('3D placement');
            const faceLabel=el('label','Snap to faces'), faceSwitch=el('input');faceSwitch.type='checkbox';faceSwitch.checked=snapFaces;
            faceLabel.append(faceSwitch);positioning.append(faceLabel);
            faceSwitch.onchange=()=>{snapFaces=faceSwitch.checked;clearGhost();say(snapFaces?
                'Faces and the XYZ grid both snap.':'XYZ grid only. Overlapping pieces are allowed.');};
            const gradeLabel=el('label','Snap to grade'), gradeSwitch=el('input');gradeSwitch.type='checkbox';gradeSwitch.checked=snapGrade;
            gradeLabel.append(gradeSwitch);positioning.append(gradeLabel);
            gradeSwitch.onchange=()=>{snapGrade=gradeSwitch.checked;placeGrid();refresh();say(snapGrade?
                'Free placement sits at grade (0 m).':'Free placement uses the working height.');};
            const belowLabel=el('label','Allow below grade'), belowSwitch=el('input');belowSwitch.type='checkbox';belowSwitch.checked=allowBelow;
            belowLabel.append(belowSwitch);positioning.append(belowLabel);
            belowSwitch.onchange=()=>{allowBelow=belowSwitch.checked;if(!allowBelow&&elevation<0)elevation=0;
                placeGrid();refresh();say(allowBelow?'Turn off Snap to grade to set a negative working height.':'New placements stay at or above grade.');};
            const heightControl=input('Placement height (m)',snapGrade?0:elevation,allowBelow?-120:0,120,settings.hotspot,(v,n)=>{
                const next=placementOnGrid([0,0,0],v,settings.hotspot,{belowGrade:allowBelow});
                if(!next)throw Error('Enter a height in range. Negative heights require Allow below grade.');
                elevation=next[1];n.value=elevation;placeGrid();clearGhost();
                say('Placement grid at '+elevation+' m.');
            },positioning);
            heightControl.disabled=snapGrade;heightControl.dataset.placementHeight='';
            const picker=fieldset('Placed pieces'), list=el('select');list.setAttribute('aria-label','Select a placed piece');
            list.add(new Option('Choose a piece',''));
            for(const [i,p] of parts.entries()){
                const g=partGeometry(p);if(g)list.add(new Option(g.label+' '+(i+1)+(p.locked?' · locked':''),p.id));
            }
            list.value=selected??'';list.onchange=()=>{selected=list.value||null;armed=null;moving=false;heldScale=1;modifying=false;aligning=false;refresh();};picker.append(list);
            const p=active(), g=partGeometry(p);
            if(g){
                const position=fieldset('Position '+g.label.toLowerCase());
                button('Move',armMove,position).disabled=Boolean(p.locked);
                button('Align…',openAlignment,position).disabled=Boolean(p.locked)||supported().length<2;
                button(p.locked?'Unlock':'Lock',toggleLock,position);
                const gradeView=el('label','Show below grade in preview'), showBelow=el('input');
                showBelow.type='checkbox';showBelow.checked=p.showBelowGrade===true;gradeView.append(showBelow);position.append(gradeView);
                showBelow.onchange=()=>commit(parts.map(other=>other.id===p.id?{...other,showBelowGrade:showBelow.checked}:other),
                    showBelow.checked?'This piece stays visible below grade in the previews.':'This piece clips at grade in the previews.');
                const elevationRow=el('div');elevationRow.setAttribute('role','group');
                elevationRow.setAttribute('aria-label','Piece elevation');
                const readout=el('span','Elevation: '+p.pose[1]+' m ');
                elevationRow.append(readout);
                for(const [direction,label,symbol] of [[-1,'Lower shape','−'],[1,'Raise shape','+']]){
                    const minimum=allowBelow?-120:0;
                    const next=Math.max(minimum,Math.min(120,Number((p.pose[1]+direction*settings.hotspot).toFixed(6))));
                    const b=button(symbol,()=>{
                        positionCoordinate(1,next);
                        const controls=right.querySelectorAll('[aria-label="Piece elevation"] button');
                        (controls[direction===1?1:0]?.disabled ? controls[direction===1?0:1] : controls[direction===1?1:0])?.focus();
                    },elevationRow);
                    b.setAttribute('aria-label',label);
                    b.title=label+' by '+settings.hotspot+' m';
                    b.disabled=Boolean(p.locked)||direction*(next-p.pose[1])<=0;
                }
                position.append(elevationRow);
                if(p.locked)position.append(el('p','Locked. Other shapes can still snap to this piece.'));
                else{
                    const precise=el('details');precise.open=positionPrecisionOpen;precise.append(el('summary','Position precision'));
                    precise.ontoggle=()=>{if(precise.isConnected)positionPrecisionOpen=precise.open;};position.append(precise);
                    for(const [axis,name] of ['X east (m)','Height (m)','Z south (m)'].entries()){
                        positionInput(axis,name,p,precise,readout);
                    }
                }
            }
            if(g&&!p.locked&&aligning){
                const align=fieldset('Align '+g.label.toLowerCase()), below=supportingPrimitive(p,supported());
                const target=el('select');target.dataset.alignmentTarget='';target.setAttribute('aria-label','Alignment target');
                target.add(new Option('Choose a placed piece',''));
                for(const [i,other] of parts.entries()){
                    const info=partGeometry(other);if(!info||other.id===p.id)continue;
                    target.add(new Option(info.label+' '+(i+1)+(below?.id===other.id?' · below':''),other.id));
                }
                target.value=below?.id??'';align.append(target);
                for(const [which,label] of Object.entries(alignmentLabels)){
                    button(label,()=>{
                        const host=parts.find(other=>other.id===target.value);
                        const next=alignPrimitive(p,host,which,parts,{intersections:true});
                        aligning=false;
                        commit(parts.map(other=>other.id===p.id?next:other),'Aligned '+g.label+' · '+label+'.');
                    },align);
                }
                button('Cancel alignment',()=>{aligning=false;refresh();},align);
            }else if(g&&!p.locked){
                const ins=fieldset('Resize '+g.label.toLowerCase());
                const state=button(modifying?'Hide handles':'Modify',()=>{modifying=!modifying;refresh();canvas.focus();
                    say(modifying?'Drag an on-shape handle, or open Precision.':'Resize handles hidden.');},ins);
                state.setAttribute('aria-pressed',String(modifying));
                const precise=el('details');precise.open=precisionOpen;precise.append(el('summary','Precision'));
                precise.ontoggle=()=>{if(precise.isConnected)precisionOpen=precise.open;};ins.append(precise);
                for(const field of g.fields){
                    const value=field==='radius'?p.geometry.width/2:p.geometry[field];
                    input(handles[field]+' (m)',value,Math.min(settings.resize,value),100,settings.resize,v=>resizePart(field,v),precise,field);
                }
                input('Uniform scale (×)',1,.05,10,.05,v=>resizePart('scale',v),precise,'scale');
                button('Remove piece',()=>{const id=selected;selected=null;commit(parts.filter(x=>x.id!==id).map(x=>x.anchor?.host===id?{...x,anchor:null}:x),'Removed piece. Undo restores it.');},ins);
            }
        }else if(step===stage.floors){
            const spec=trustedShell(parts), levels=deckLevels(parts);
            if(spec&&!floorReady){floorHeight=spec.height;floorProposed=spec.height;floorReady=true;}
            const pane=fieldset('Floor datums');
            pane.append(el('p','Grade / ground floor: 0.00 m'));
            if(parts.some(p=>p.metadata?.sample==='great-room')){
                const decks=parts.filter(p=>p.metadata?.floorRole==='upper-deck').length;
                pane.append(el('p','Great-room example: '+decks+' upper-deck blocks surround the original 4 × 5 m opening. Green wireframe marks deck blocks.'));
            }
            input('Current upper floor (m)',floorHeight,.25,40,.25,(v)=>{
                if(!Number.isFinite(v)||v<.25||v>40)throw Error('Enter a height from 0.25 to 40 m.');
                floorHeight=roundStep(v,.25);refresh();
            },pane);
            input('Proposed upper floor (m)',floorProposed,.25,40,.25,(v)=>{
                if(!Number.isFinite(v)||v<.25||v>40)throw Error('Enter a height from 0.25 to 40 m.');
                floorProposed=roundStep(v,.25);refresh();
            },pane);
            const label=el('label','Show proposed datum'),show=el('input');show.type='checkbox';show.checked=strataPreview;
            show.onchange=()=>{strataPreview=show.checked;drawDatums();render();};label.append(show);pane.append(label);
            const decks=fieldset('Floor blocks');
            decks.append(el('p',levels.length?'Existing decks: '+levels.map(y=>y.toFixed(2)+' m').join(', ')+'. The stair blockout is shown in amber.':
                'A generated shell can receive a deck and an upper stair opening.'));
            if(spec?.storeys===2){
                const label=el('label','Leave a great-room opening'), check=el('input');check.type='checkbox';check.checked=greatRoom;
                check.onchange=()=>{greatRoom=check.checked;};label.append(check);decks.append(label);
            }
            button('Generate floor decks',()=>{
                const next=applyBuildingCommand(parts,{type:'generate-decks',greatRoom});
                roomLevel=deckLevels(next).at(-1)??0;
                commit(next,'Floor blocks generated. Next: Rooms.');
            },decks).disabled=!spec||levels.length>0;
            const upstream=fieldset('Back-propagation preview'), impact=floorAdjustment(parts,floorHeight,floorProposed);
            const delta=floorProposed-floorHeight;
            upstream.append(el('p',delta===0?'Change the proposed height to preview adjustments.':
                (delta>0?'+':'')+delta.toFixed(2)+' m · Assembly is unchanged.'));
            for(const [label,items] of [['Stretch or shorten walls',impact.extend],['Move supported pieces',impact.move],['Needs a decision',impact.review]]){
                upstream.append(el('p',label+': '+(items.length?items.join(', '):'none')));
            }
            button('Apply to assembly · not wired',()=>{},upstream).disabled=true;
        }else if(step>=stage.rooms&&step<=stage.decorate){
            const levels=deckLevels(parts), pane=fieldset(step===stage.rooms?'Room block layout':
                step===stage.doors?'Room doors · planned':'Interior decorating · planned');
            if(!levels.length)pane.append(el('p','Generate floor decks in Floors first.'));
            else{
                if(!levels.includes(roomLevel))roomLevel=levels[0];
                selectSetting(pane,'Active floor',Object.fromEntries(levels.map((y,i)=>[String(y),i===0?'Ground floor · '+y.toFixed(2)+' m':'Upper floor · '+y.toFixed(2)+' m'])),
                    String(roomLevel),value=>{roomLevel=Number(value);selected=null;roomStart=null;roomArmed=false;refresh();});
                const rooms=parts.filter(p=>p.metadata?.floorRole==='room'&&p.metadata.floorY===roomLevel);
                if(rooms.length){
                    selectSetting(pane,'Room',{'':'Choose a room',...Object.fromEntries(rooms.map(r=>[r.id,r.metadata.label]))},
                        rooms.some(r=>r.id===selected)?selected:'',value=>{selected=value||null;refresh();});
                    button('Fit Room',()=>fitRoom(active()),pane).disabled=!rooms.some(r=>r.id===selected);
                }
                if(step===stage.rooms){
                    const b=button('Lay out room block',()=>{roomArmed=true;roomStart=null;setView(true);canvas.focus();say('Click the first room corner on the deck.');},pane);
                    b.setAttribute('aria-pressed',String(roomArmed));
                    if(rooms.some(r=>r.id===selected))button('Remove room block',()=>{
                        const id=selected;selected=null;commit(parts.filter(p=>p.id!==id),'Removed room footprint. Undo restores it.');
                    },pane);
                    pane.append(el('p','Rooms cannot cover deck openings, the stair blockout, or other rooms on this floor.'));
                }else if(step===stage.doors){
                    pane.append(el('p','Door placement will attach to a room boundary and leave a walkable opening. Not available in this preview.'));
                    button('Add a door · not wired',()=>{},pane).disabled=true;
                }else{
                    selectSetting(pane,'Style template preview',{tudor:'Tudor common room',rustic:'Rustic guest room',civic:'Stone hall'},review.style,
                        value=>{review={...review,style:value};rememberReview();say('Style selected for review. No furniture or finish applied.');});
                    pane.append(el('p','Templates will suggest furniture and materials without filling stairs or door clearances.'));
                    button('Populate selected room · not wired',()=>{},pane).disabled=true;
                }
            }
        }else if(step===stage.design){
            const options=fieldset('Design options'), names=Object.fromEntries(Object.entries(finishStyles).map(([id,f])=>[id,f.label]));
            selectSetting(options,'Style direction',names,review.style,value=>{review={...review,style:value};rememberReview();refresh();});
            options.append(el('p',finishStyles[review.style].description));
            finishControls(options);
            const partsNote=el('p',parts.length?'Geometry stays put while you compare colors.':'Add shapes in Assembly to see this color study.');
            options.append(partsNote);
            button('Next style',()=>{
                const ids=Object.keys(finishStyles);
                review={...review,style:ids[(ids.indexOf(review.style)+1)%ids.length]};rememberReview();refresh();
            },options);
            button('Skip Design Options',()=>navigate(stage.refine),options);
        }else if(step===stage.refine){
            const refinement=fieldset('Refinement · preview');
            refinement.append(el('p',finishStyles[review.style].label+' · surface snap '+settings.hotspot+' m'));
            finishControls(refinement);
            const previewMode=fieldset('Adornment picker'), label=el('label','Filter by style'), check=el('input');
            check.type='checkbox';check.checked=review.filter;label.append(check);previewMode.append(label);
            check.onchange=()=>{review={...review,filter:check.checked};adornment=null;rememberReview();refresh();};
            selectSetting(previewMode,'Part category',Object.fromEntries(categories.map(k=>[k,k])),review.category,
                value=>{review={...review,category:value};adornment=null;rememberReview();refresh();});
            for(const choice of pickerAdornments(review)){
                const b=button(choice.label,()=>{adornment=choice;refresh();canvas.focus();say(choice.type==='Chimney'?
                    'Click a compatible flat top face to preview the chimney.':'Click a compatible flat wall face to preview the '+choice.type.toLowerCase()+'.');
                },previewMode);
                b.setAttribute('aria-pressed',String(adornment?.id===choice.id));
            }
            const wear=fieldset('Next preview part');
            selectSetting(wear,'Age',Object.fromEntries(ages.map(k=>[k,k])),agePreview,value=>{agePreview=value;});
            selectSetting(wear,'Damage',Object.fromEntries(damages.map(k=>[k,k])),damagePreview,value=>{damagePreview=value;});
            wear.append(el('p','Color study only. Damage does not alter geometry.'));
            const stale=marks.filter(m=>adornmentNeedsReview(m,parts));
            if(stale.length){
                const warning=el('p',stale.length+' '+(stale.length===1?'preview needs':'previews need')+' review after Assembly changed. Hidden until replaced or the source edit is undone.');
                warning.className='architect-review-warning';wear.append(warning);
                button('Remove outdated previews',()=>{marks=marks.filter(m=>!adornmentNeedsReview(m,parts));refresh();},wear);
            }
            if(marks.length)button('Clear '+marks.length+' preview '+(marks.length===1?'part':'parts'),()=>{marks=[];adornment=null;refresh();say('Adornment previews cleared.');},wear);
            const hidden=fieldset('Derived shell · planned');
            hidden.append(el('p','Cull buried contact faces after assembly. Preserve source parts, interior faces and openings.'));
            button('Optimize shell · not wired',()=>{},hidden).disabled=true;
        }else{
            const summary=fieldset('Review this construction');
            const stale=marks.filter(m=>adornmentNeedsReview(m,parts)).length;
            const diagnostics=constructionDiagnostics(parts);
            const values=[
                diagnostics.levels.length+' deck levels and '+diagnostics.rooms+' room footprints',
                supported().length+' editable '+(supported().length===1?'primitive':'primitives'),
                finishStyles[review.style].label+' · flat color study',
                marks.length+' temporary adornment '+(marks.length===1?'preview':'previews')+(stale?' ('+stale+' need review)':''),
                'Interior and exterior: matching dimensions by default',
                'Proposed upper floor: '+floorProposed.toFixed(2)+' m (not applied)',
                'Legacy larger interior: not connected in this preview',
            ];
            const list=el('ul');for(const value of [...values,...diagnostics.issues])list.append(el('li',value));summary.append(list);
            button('Back to editable assembly',()=>navigate(1),summary);
            const output=fieldset('Not included in this review build');
            output.append(el('p','No generated partition walls, optimized mesh, placement into Landscaper, native door links, or game export.'));
            button('Export to NWN · not wired',()=>{},output).disabled=true;
        }
        const nav=el('div');nav.className='architect-step-controls';right.append(nav);
        if(step>=0)button('Back',()=>navigate(step-1),nav);
        if(step<steps.length-1)button(step===-1?'Continue to Setup':'Next',()=>navigate(step+1),nav);
        showScene();
    }
    refresh();if(!invalidStorage)say('Assembly drafts are saved in this browser only. No map or module changes.');
    return root;
}
