// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// look.html: the editor's 3D view alone, for an AI participant's pictures (mcp/look.js drives it in a headless browser). It
// shows an area it is handed, lit as the game lights it, with its objects and the imported area's own doors and placeables,
// and takes pictures from any camera. Nothing here saves, joins a live session or changes the engine: it only reads.

import * as THREE from 'three';
import { blueprintModel } from './preview.js';
import { palisadeSpineFor } from './select-spines.js';
import { savedWallPreviews } from './saved-wall-previews.js';
import { Area } from './area.js';
import { curveLayer } from './authoring-tools.js';
import { View } from './view.js';
import { TextureLibrary } from './textures.js';
import { ModelLibrary } from './models.js';
import { chosenSky, skyPicture } from './sky.js';
import { api, json } from './api.js';

const view = new View(document.getElementById('viewport'));
// (drawn only for a picture: the view's own loop draws every frame, which on software GL takes the page's whole time)
view.covered = true;
const library = new TextureLibrary();
const models = new ModelLibrary();
view.models = models;
const ready = (async () => {
    await api('/api/me');
    if (await library.load()) view.setLibrary(library);
    await models.load();
})();

/** The model a door or placeable of the import's own is drawn as (the engine reads it from the area's file). */
view.thingModel = t => (t.kind === 'door' || t.kind === 'placeable' ? t.model || null : null);

let shown = null; // { key, area }
let originals = { name: null, list: [] };

/** The import's own doors and placeables where the area's edits have them now (removed ones gone, moved ones moved). */
function ownObjects(a) {
    const o = a.originals ?? { removed: [], moved: {} };
    return originals.list
        .filter(g => (g.kind === 'door' || g.kind === 'placeable') && g.model && !o.removed?.includes(g.key))
        .map(g => ({ ...g, id: g.key, ...(o.moved?.[g.key] ?? {}) }));
}

/** Shows area `text` (as a save holds it), unless it is the one shown: `key` names it (its session and edit number). */
async function show(key, text) {
    await ready;
    if (shown?.key === key) return;
    const a = Area.fromJSON(JSON.parse(text));
    if (originals.name !== a.name) {
        const r = await api(`/api/originals?name=${encodeURIComponent(a.name)}`);
        originals = { name: a.name, list: r.ok ? ((await json(r)).originals ?? []) : [] };
    }
    view.setArea(a);
    const night = a.atmosphere.time === 'night';
    view.setAtmosphere(a.atmosphere, night);
    view.setSky(a.enclosed() ? null : skyPicture(chosenSky(a), night, 'panorama', a.name));
    view.setThings([], null, null, [], null, true);
    view.setThings(ownObjects(a), null, null, [], null, true);
    shown = { key, area: a };
}

const frame = () => new Promise(ok => requestAnimationFrame(() => ok()));

/** Waits until what the view draws has arrived: the palette's textures, the objects' models and their textures. */
async function settled(timeout = 60000, includeOriginalPreviews = false) {
    const end = performance.now() + timeout;
    for (;;) {
        const a = shown.area;
        const waiting = [...models.groups.values(), ...models.loaded.values()];
        await Promise.race([Promise.allSettled(waiting), new Promise(ok => setTimeout(ok, 2000))]);
        await frame();
        const done =
            (!view.library || view.paletteShown === a.palette.join(',')) &&
            !view.dirty &&
            !view.objectsLoading &&
            (!includeOriginalPreviews || (!view.previewLoading && !view.previewQueue?.length)) &&
            [...models.groups.values(), ...models.loaded.values()].length === waiting.length;
        if (done || performance.now() > end) return done;
    }
}

/** The view's point for game point (x, y) at height z. */
const point = (a, x, y, z) => new THREE.Vector3(x, z, a.sizeY - y);

/**
 * Pictures of the area shown: `shots`, each `{ from: { x, y, height }, to: { x, y, height }, fov }` (metres; heights above
 * the ground there; fov degrees top to bottom), the page's size each. JPEG data URLs, in order, and whether everything drawn
 * had arrived.
 */
async function pictures(shots) {
    const a = shown.area;
    const complete = await settled();
    view.resize();
    const out = [];
    for (const s of shots) {
        const eye = point(a, s.from.x, s.from.y, a.groundAt(s.from.x, s.from.y) + s.from.height);
        const at = point(a, s.to.x, s.to.y, a.groundAt(s.to.x, s.to.y) + (s.to.height ?? 0));
        view.camera.fov = s.fov ?? 50;
        view.camera.updateProjectionMatrix();
        view.camera.position.copy(eye);
        view.controls.target.copy(at);
        view.controls.update();
        view.camera.lookAt(at);
        // (the fog and the canvas's full-detail window follow the camera: a few frames for them, then the picture, drawn here
        // and read before the browser clears it)
        for (let k = 0; k < 3; k++) await frame();
        // (the editor's tile grid and marks are for working, not for seeing what is there)
        if (view.grid) view.grid.visible = false;
        if (view.markers) view.markers.visible = false;
        view.renderer.render(view.scene, view.camera);
        out.push(view.renderer.domElement.toDataURL('image/jpeg', 0.85));
    }
    return { complete, pictures: out };
}

/** What is still on its way (for a check by hand). */
function state() {
    const a = shown?.area;
    return {
        palette: !view.library || view.paletteShown === a?.palette.join(','),
        dirty: !!view.dirty,
        objectsLoading: !!view.objectsLoading,
        models: models.groups.size,
        textures: models.loaded.size,
        importLayer: view.uniforms.uImportLayer.value,
    };
}

/** A metre-registered, north-up image, with the same model and texture pipeline used by the main view. */
async function orthographicReference(bounds, cut) {
    if (!shown) throw Error('No area is loaded.');
    const { west, south, width, height }=bounds;
    if (![west,south,width,height,cut].every(Number.isFinite) || width<=0 || height<=0 || width>400 || height>400)
        throw Error('Invalid reference bounds.');
    const a=shown.area;
    const pose=a.originals ?? {removed:[],moved:{}};
    const stored=originals.list.filter(g=>['door','placeable'].includes(g.kind)&&!pose.removed?.includes(g.key))
        .map(g=>({...g,...(pose.moved?.[g.key]??{})}));
    // Follow the main editor's original-object path. Loose model names can lose imported resource context.
    view.setThings([],null,null,[],null,true);
    view.setOriginalPreviews(stored);
    if (!(await settled(80000,true))) throw Error('The native scene did not finish loading.');
    const x=west+width/2, z=a.sizeY-south-height/2;
    const camera=new THREE.OrthographicCamera(-width/2,width/2,height/2,-height/2,.1,1500);
    camera.up.set(0,0,-1);
    camera.position.set(x,700,z);
    camera.lookAt(x,0,z);
    view.setAtmosphere(null,false);
    view.setCut(cut);
    if(view.grid)view.grid.visible=false;
    if(view.markers)view.markers.visible=false;
    view.renderer.setPixelRatio(1);
    const resolution=Math.min(20,1200/Math.max(width,height));
    view.renderer.setSize(Math.ceil(width*resolution),Math.ceil(height*resolution),false);
    const entries=[...view.originalPreviews.values()];
    const rendered=entries.filter(entry=>entry.status==='rendered');
    for(const entry of entries)if(entry.label)entry.label.visible=false;
    view.renderer.render(view.scene,camera);
    return {url:view.renderer.domElement.toDataURL('image/png'),missing:entries.length-rendered.length,
        originalDoors:rendered.filter(entry=>entry.object.kind==='door').length,
        originalPlaceables:rendered.filter(entry=>entry.object.kind==='placeable').length};
}
let architectWalls, architectArea, architectReport, architectExterior=false;
const architectModels = new Map();
function fitArchitectView() {
    const area=architectArea;
    if (!area) return;
    if (!architectExterior) { view.frame(); return; }
    const points=area.paintCurves.filter(c=>c.profile?.dryStone && curveLayer(area,c)?.visible).flatMap(c=>c.anchors);
    const bounds=points.length ? points.reduce(([x0,y0,x1,y1],p)=>[
        Math.min(x0,p.x),Math.min(y0,p.y),Math.max(x1,p.x),Math.max(y1,p.y)], [Infinity,Infinity,-Infinity,-Infinity]) :
        [0,0,area.sizeX,area.sizeY];
    const [x0,y0,x1,y1]=bounds, x=(x0+x1)/2, y=(y0+y1)/2;
    const site=Math.max(7,Math.hypot(x1-x0,y1-y0)), aspect=Math.max(.4,Math.min(1.5,view.camera.aspect||1));
    const distance=site/Math.min(1,aspect), h=area.floorAt(x,y)+1;
    view.controls.target.copy(point(area,x,y,h));
    view.camera.position.copy(point(area,x+distance*.6,y-distance*1.1,h+distance*.62));
    view.controls.update();
}
function setArchitectPreviewVisible(visible) { view.covered=!visible; }
function showArchitectFloor(area, selectWall, report, {exterior=false}={}) {
    architectReport=report;
    setArchitectPreviewVisible(true);
    const changedArea=architectArea!==area, changedView=architectExterior!==exterior;
    architectExterior=exterior;
    if (changedArea) {
        architectArea = area;
        view.setArea(area);
    }
    if (changedArea || changedView) {
        view.setCut(exterior ? null : area.floorAt(20,20) + 1.7);
        if(view.grid)view.grid.visible=!exterior;
        if(view.markers)view.markers.visible=!exterior;
        view.resize();
        fitArchitectView();
    }
    architectWalls ??= savedWallPreviews(view.scene,{report:s=>{
        architectReport(s.failures.join(' · ') || (s.pending?'Fitting masonry…':s.ready+' fitted walls'+(architectExterior?'':' · double-click to select')));
    }});
    architectWalls.sync(area);
    const pending = area.things.filter(t=>!architectModels.has(t.blueprint));
    for(const t of pending) {
        architectModels.set(t.blueprint,null);
        blueprintModel(t.kind,t.blueprint).then(model=>{
            if(model) architectModels.set(t.blueprint,model);
            if(architectArea===area) view.redrawThings();
        });
    }
    view.thingModel=t=>architectModels.get(t.blueprint);
    view.setThings(area.things);
    view.renderer.domElement.ondblclick=selectWall ? e=>{
        const id=view.pickThing(e.clientX,e.clientY,true);
        const owner=palisadeSpineFor(area,'thing:'+id);
        view.aim(e.clientX,e.clientY);
        const wall=owner?.slice(5) ?? architectWalls.pick(view.raycaster);
        if(wall) selectWall(wall);
    } : null;
    view.resize();
}
window.landscaperLook = { showArchitectFloor, setArchitectPreviewVisible, fitArchitectView, show, pictures, orthographicReference, state, ready: () => ready.then(() => true) };
