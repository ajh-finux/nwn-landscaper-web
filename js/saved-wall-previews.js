// SPDX-License-Identifier: MIT
import * as THREE from 'three';
import { SPACING } from './area.js';
import { curveLayer } from './authoring-tools.js';
import { dryStoneRequest } from './dry-stone-profile.js';
import { dryStoneUV } from './dry-stone-uv.js';
import { samplePreviewTerrain } from './ground-overgrowth.js';
import { applyDryStoneWeather, dryStoneWeedCards } from './dry-stone-weather.js';
import { lightCycleWall } from './light-cycle-wall.js';
import { buildDryStoneMoss, softenMossBoundaries } from './dry-stone-moss.js';

const same=(a,b)=>a?.length===b?.length && (!a||a.every((v,i)=>Object.is(v,b[i])));
// Cache only immutable saved designs, never dirty drafts. A single worker
// bounds concurrent memory; a stale request cannot publish into a new area.
export function savedWallPreviews(scene,{makeWorker=()=>new Worker(new URL('./dry-stone-worker.js',import.meta.url)),
    makeMesh,report=()=>{},fitDetail=true,loadTexture=null}={}){
    let area=null,heights=null,water=null,chasm=null,kind=null,selected=null,covered=false,active=null,serial=0;
    const entries=new Map(),textures=new Map();
    let target=null, far=false, moving=false, motionTimer=0, queued=0;
    const counts={fits:0,localInvalidations:0};
    const cameraCutoff=130;
    const proxyTexture=texture('finux-fieldstone-v1.webp');
    proxyTexture.wrapS=proxyTexture.wrapT=THREE.RepeatWrapping;
    proxyTexture.minFilter=THREE.LinearMipmapLinearFilter;proxyTexture.generateMipmaps=true;
    const painted=new THREE.MeshBasicMaterial({map:proxyTexture,side:THREE.DoubleSide,color:0xc2c2c2});
    function wake(){
        if(!fitDetail||queued||active)return;
        if(typeof requestAnimationFrame==='undefined'){pump();return;}
        queued=requestAnimationFrame(()=>{queued=0;pump();});
    }
    function texture(file){
        if(!textures.has(file)){
            const t=loadTexture?loadTexture(file):new THREE.TextureLoader().load(new URL('../vendor/dry-stone-e04/'+file,import.meta.url).href,()=>visibility(),undefined,()=>{t.userData.failed=true;visibility();});
            t.colorSpace=THREE.SRGBColorSpace;
            if(file.endsWith('.webp')){t.minFilter=t.magFilter=THREE.LinearFilter;t.generateMipmaps=false;}
            textures.set(file,t);
        }
        return textures.get(file);
    }
    function dispose(mesh){
        if(!mesh)return;
        mesh.removeFromParent();mesh.traverse(o=>{o.geometry?.dispose();o.material?.dispose();});
    }
    function render(result,req,a){
        const group=new THREE.Group(),vertices=result.vertices;
        const toWorld=values=>{
            const p=new Float32Array(values.length);
            for(let i=0;i<values.length;i+=3){p[i]=req.origin[0]+values[i];p[i+1]=values[i+2];p[i+2]=a.sizeY-req.origin[1]-values[i+1];}
            return p;
        };
        const part=(positions,uv,tint,file,alpha,boundary)=>{
            if(!positions.length)return;
            const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.BufferAttribute(toWorld(positions),3));
            g.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));g.setAttribute('color',new THREE.Float32BufferAttribute(tint,3));
            if(boundary)g.setAttribute('mossBoundary',new THREE.Float32BufferAttribute(boundary,3));
            const mat=new THREE.MeshBasicMaterial({map:texture(file),vertexColors:true,side:THREE.DoubleSide,...(alpha?{alphaTest:alpha}:{})});
            group.add(new THREE.Mesh(g,boundary?softenMossBoundaries(mat):mat));
        };
        const xyz=new Float32Array(vertices.length*3/10);
        for(let i=0,j=0;i<vertices.length;i+=10,j+=3)xyz.set(vertices.subarray(i,i+3),j);
        const surface=dryStoneUV(vertices,result.instances);
        const weeds=applyDryStoneWeather({vertices,instances:result.instances,ground:result.ground,tint:surface.tint,
            appearance:req.appearance,overgrowth:req.overgrowth,seed:req.spec.seed,terrainAt:(x,y)=>samplePreviewTerrain(req.terrain,x+req.origin[0],y+req.origin[1])});
        part(xyz,surface.uv,surface.tint,'finux-fieldstone-faces-v3.webp');
        const w=dryStoneWeedCards(weeds);part(w.position,w.uv,w.tint,'field-edge-weeds.svg',.50);
        const moss=buildDryStoneMoss({vertices,instances:result.instances,ground:result.ground,appearance:req.appearance,seed:req.spec.seed});
        part(moss.position,moss.uv,moss.tint,'moss001-velvet.png',.44,moss.boundary);
        return group;
    }
    function meshReady(mesh){
        let ready=!!mesh;
        mesh?.traverse(o=>{
            const m=o.material;
            if(!m?.map)return;
            if(m.map.userData.failed){m.map=null;m.needsUpdate=true;}
            else if(!m.map.image)ready=false;
        });
        return ready;
    }
    function visibility(){
        for(const [id,e] of entries){
            const show=!(id===selected&&covered);
            const detail=fitDetail&&show&&!moving&&!far&&meshReady(e.mesh);
            if(e.mesh)e.mesh.visible=detail||(fitDetail&&!e.proxy&&show);
            if(e.proxy){
                e.proxy.visible=show&&!detail;
                e.proxy.material=!moving&&!e.error&&proxyTexture.image?painted:e.solid;
            }
        }
    }
    function retire(){if(!active)return;const job=active;active=null;clearTimeout(job.timer);job.worker?.terminate();}
    function remove(id){const e=entries.get(id);if(!e)return;if(active?.entry===e)retire();dispose(e.mesh);e.proxy?.removeFromParent();e.proxy?.geometry.dispose();e.solid?.dispose();entries.delete(id);}
    function status(){
        const all=[...entries.values()];
        const faces=m=>{let n=0;m?.traverse(o=>{n+=(o.geometry?.attributes.position?.count??0)/3;});return n;};
        report({total:all.length,ready:all.filter(e=>e.mesh).length,pending:fitDetail?all.filter(e=>!e.mesh&&!e.error).length:0,
            failures:all.filter(e=>e.error).map(e=>`${e.id}: ${e.error}`),proxies:all.filter(e=>e.proxy?.visible).length,
            detail:all.filter(e=>e.mesh?.visible).length,moving,far,...counts,
            proxyFaces:all.reduce((n,e)=>n+(e.proxy?.visible?faces(e.proxy):0),0),detailFaces:all.reduce((n,e)=>n+(e.mesh?.visible?faces(e.mesh):0),0)});
    }
    function priority(e){
        if(!target)return 0;
        const b=e.proxy?.geometry.boundingSphere;
        if(!b)return Infinity;
        // Centre priority keeps a map-spanning ring from starving short local work.
        return Math.hypot(b.center.x-target.x,b.center.z-target.z)+b.radius*.35;
    }
    function prepare(a,id,record){
        const e={id,signature:JSON.stringify(record),record:structuredClone(record),mesh:null,proxy:null,req:null,error:null,
            solid:new THREE.MeshBasicMaterial({color:0x39bde2,side:THREE.DoubleSide})};
        try{e.req=dryStoneRequest(a,record.anchors,!!record.closed,record.profile.dryStone,id,SPACING,record.shapePreset,{compactTaper:!!record.junctionStubOf});}
        catch(err){e.error=err.message;}
        if(e.req)try{e.proxy=lightCycleWall(a,record,e.req,{solid:e.solid});if(e.proxy){e.proxy.userData.wallId=id;scene.add(e.proxy);}}
        catch(err){e.error??=err.message;}
        if(e.error)e.solid.color.setHex(0xe9a05c);
        return e;
    }
    function pump(){
        if(active)return;
        const entry=[...entries.values()].filter(e=>!e.mesh&&!e.error&&!(e.id===selected&&covered)).sort((a,b)=>priority(a)-priority(b))[0];
        if(!entry){status();return;}
        const req=entry.req, job={entry,area,requestId:++serial,timer:null,worker:null};
        active=job;
        function finish(result,error){
            if(active!==job)return;
            retire();
            if(area===job.area&&entries.get(entry.id)===entry){
                try{
                    if(error||result?.requestId!==job.requestId||result?.status!=='preview-ready'||!result.vertices)
                        throw new Error(error||result?.findings?.[0]?.message||'Wall fit returned invalid data');
                    entry.mesh=(makeMesh??render)(result,req,area);
                    entry.mesh.userData.wallId=entry.id;scene.add(entry.mesh);visibility();
                }catch(err){entry.error=err.message;entry.solid.color.setHex(0xe9a05c);}
            }
            status();wake();
        }
        try{
            const worker=makeWorker();job.worker=worker;counts.fits++;
            worker.onmessage=({data})=>finish(data);
            worker.onerror=()=>finish(null,'Saved wall preview worker failed');
            worker.onmessageerror=()=>finish(null,'Saved wall preview worker returned unreadable data');
            job.timer=setTimeout(()=>finish(null,'Saved wall preview timed out'),90000);
            worker.postMessage({requestId:job.requestId,...req});
        }catch(err){finish(null,err.message);}
        status();
    }
    return {
        view(camera,lookAt,{motion=false}={}){
            if(!lookAt||!camera?.position)return;
            target=lookAt;const f=camera.position.distanceTo(lookAt)>cameraCutoff;
            const changed=f!==far||motion&&!moving;far=f;
            if(motion){moving=true;clearTimeout(motionTimer);motionTimer=setTimeout(()=>{moving=false;visibility();status();},200);}
            if(changed){visibility();status();}
        },
        pick(raycaster){
            let nearest=Infinity,id=null;
            for(const entry of entries.values()){
                const m=entry.mesh?.visible?entry.mesh:entry.proxy?.visible?entry.proxy:null;
                if(!m)continue;
                const hit=raycaster.intersectObject(m,true)[0];
                if(hit&&hit.distance<nearest){nearest=hit.distance;id=entry.id;}
            }
            return id;
        },
        select(id,hasDraftMesh=false){if(selected===id&&covered===hasDraftMesh)return;selected=id;covered=hasDraftMesh;visibility();wake();},
        sync(a){
            const newArea=area!==a, ground=newArea||!same(heights,a.heights), special=newArea||kind!==a.kind||!same(water,a.waterLevel)||!same(chasm,a.chasm);
            if(newArea){for(const id of [...entries.keys()])remove(id);area=a;}
            if(ground)heights=a.heights.slice();
            if(special){kind=a.kind;water=a.waterLevel?.slice();chasm=a.chasm?.slice();}
            const wanted=new Map((a.paintCurves??[]).filter(c=>c.profile?.dryStone&&curveLayer(a,c)?.visible).map(c=>[c.id,c]));
            for(const [id,e] of entries){
                const r=wanted.get(id), edited=r&&JSON.stringify(r)!==e.signature;
                const local=r&&((ground&&localFitGroundChanged(a,e.req))||(special&&(!e.req||!!e.req.openings?.length))) ;
                if(r&&local&&!edited)counts.localInvalidations++;
                if(!r||edited||local)remove(id);
            }
            for(const [id,r] of wanted)if(!entries.has(id))entries.set(id,prepare(a,id,r));
            visibility();status();wake();
        },
        adopt(a,id,version,meshFactory){
            this.sync(a);if(!fitDetail)return;const e=entries.get(id);
            if(!e||e.record.version!==version||e.mesh||!e.req)return;
            if(active?.entry===e)retire();
            e.mesh=meshFactory();e.mesh.userData.wallId=id;e.error=null;scene.add(e.mesh);visibility();status();wake();
        },
        stats:()=>({ ...counts, subsets:[...entries.values()].map(e=>({id:e.id,fitted:!!e.mesh,proxy:!!e.proxy?.visible,detail:!!e.mesh?.visible,error:e.error,textured:e.proxy?.visible&&!!e.proxy?.material?.map})) }),
        dispose(){retire();if(queued)cancelAnimationFrame(queued);clearTimeout(motionTimer);queued=0;for(const id of [...entries.keys()])remove(id);
            area=null;heights=water=chasm=null;for(const t of textures.values())t.dispose();textures.clear();painted.dispose();status();},
    };
}

function localFitGroundChanged(area, req){
    if(!req)return true;
    const {lowX,lowY,nx,ny,values,sizeX,sizeY}=req.terrain;
    if(sizeX!==area.sizeX||sizeY!==area.sizeY)return true;
    for(let j=0;j<ny;j++)for(let i=0;i<nx;i++)
        if(!Object.is(values[j*nx+i],area.heights[(j+lowY)*area.nx+i+lowX]))return true;
    return false;
}
