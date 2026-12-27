// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// look.html: the editor's 3D view alone, for an AI participant's pictures (mcp/look.js drives it in a headless browser). It
// shows an area it is handed, lit as the game lights it, with its objects, creatures, doors and placeables, and takes pictures
// from any camera. Nothing here saves, joins a live session or changes the engine: it only reads.

import * as THREE from 'three';
import { Area, SHALLOW } from './area.js';
import { stateOf } from './emitters.js';
import { blueprintModel, blueprintState, creatureModel, creatureName } from './preview.js';
import { View } from './view.js';
import { STILL_AT } from './effectsview.js';
import { TextureLibrary } from './textures.js';
import { ModelLibrary } from './models.js';
import { kindsOf } from './ambience.js';
import { chosenSky, skyPicture } from './sky.js';
import { api, json } from './api.js';

const view = new View(document.getElementById('viewport'));
// (the ground as a player sees it: not the editor's red over what is too steep to walk)
view.showWalkability = false;
// (drawn only for a picture: the view's own loop draws every frame, which on software GL takes the page's whole time)
view.covered = true;
// (everything that moves held at one moment, a flame in mid-burn: the same area gives the same picture)
view.stillAt = STILL_AT;
const library = new TextureLibrary();
const models = new ModelLibrary();
view.models = models;
const ready = (async () => {
    await api('/api/me');
    if (await library.load()) view.setLibrary(library);
    await models.load();
    const pack = await api('/api/particles');
    if (pack.ok) view.setAmbienceKinds(kindsOf(await json(pack)));
})();

/** The kinds of thing a player sees, each drawn as its model. The rest (waypoints, sounds, triggers) shows nothing in the game. */
const SEEN = new Set(['creature', 'door', 'placeable']);
/** What each blueprint of a placed door or placeable is drawn as (`kind:resref`: a model's name, or null), asked in show(). */
const named = new Map();
const blueprintOf = t => t.blueprint || t.resref || '';

/** The model thing `t` is drawn as: an import's own names it (the engine reads it from the area's file), else its blueprint's. */
view.thingModel = t => {
    if (t.kind === 'creature') return creatureName(t);
    return t.model || named.get(`${t.kind}:${blueprintOf(t)}`) || null;
};
view.thingState = t => stateOf(t, blueprintState(t.kind, blueprintOf(t)), t.edited);
view.thingLamp = t => t.lamp ?? blueprintState(t.kind, blueprintOf(t))?.lamp;

let shown = null; // { key, area, things, baking }: `baking` until its creatures are in
let originals = { name: null, list: [] };

/** The import's own doors and placeables where the area's edits have them now (removed ones gone, moved ones moved). */
function ownObjects(a) {
    const o = a.originals ?? { removed: [], moved: {} };
    return originals.list
        .filter(g => (g.kind === 'door' || g.kind === 'placeable') && g.model && !o.removed?.includes(g.key))
        .map(g => ({ ...g, id: g.key, ...(o.moved?.[g.key] ?? {}), edited: o.edited?.[g.key], raise: o.edited?.[g.key]?.raise }));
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
    const placed = a.things.filter(t => SEEN.has(t.kind)),
        things = [...ownObjects(a), ...placed];
    await Promise.all(
        placed.map(async t => {
            const resref = blueprintOf(t);
            if (t.kind === 'creature' || t.model || !resref) return;
            const m = await blueprintModel(t.kind, resref);
            if (m !== undefined) named.set(`${t.kind}:${resref}`, m);
        }),
    );
    view.setArea(a);
    const night = a.atmosphere.time === 'night';
    view.setAtmosphere(a.atmosphere, night);
    view.setSky(a.enclosed() ? null : skyPicture(chosenSky(a), night, 'panorama', a.name));
    view.setThings([], null, null, [], null, true);
    view.setThings(things, null, null, [], null, true);
    // (the engine bakes them one at a time, each kept once done)
    const creatures = new Set(placed.filter(t => t.kind === 'creature').map(t => creatureName(t)?.slice('creature:'.length)));
    const now = { key, area: a, things, baking: creatures.size > 0 };
    Promise.all([...creatures].filter(Boolean).map(creatureModel)).then(() => {
        now.baking = false;
    });
    shown = now;
}

const frame = () => new Promise(ok => requestAnimationFrame(() => ok()));

/** Waits until what the view draws has arrived: the palette's textures, the objects' models and their textures, the
 *  sky's picture. */
async function settled(timeout = 60000) {
    const end = performance.now() + timeout;
    for (;;) {
        const a = shown.area;
        const waiting = [...models.groups.values(), ...models.loaded.values()],
            built = [...(view.wallModels?.values() ?? []), ...(view.bridgeModels?.values() ?? [])];
        let ready = false;
        const all = Promise.allSettled([...waiting, ...built]).then(() => {
            ready = true;
        });
        await Promise.race([all, new Promise(ok => setTimeout(ok, 2000))]);
        await frame();
        const done =
            ready &&
            !shown.baking &&
            (!view.library || view.paletteShown === a.palette.join(',')) &&
            !view.dirty &&
            !view.objectsLoading &&
            !view.thingsRedraw &&
            !view.effectsStale &&
            !view.skyLoading &&
            [...models.groups.values(), ...models.loaded.values()].length === waiting.length;
        if (done || performance.now() > end) return done;
    }
}

/** The things that have no model to draw (their blueprint names none, or the engine can't show it): `{ kind, blueprint, at }`. */
function undrawn() {
    return shown.things
        .filter(t => !view.thingLoaded?.get(view.thingModel(t)))
        .map(t => ({ kind: t.kind, blueprint: blueprintOf(t), at: [t.x, t.y] }));
}

/** What a camera's height is over at (x, y): the ground, or the water where it is deeper than a person wades. */
function standsAt(a, x, y) {
    const ground = a.groundAt(x, y);
    if (a.beyond(x, y)) return ground;
    const { i, j } = a.sampleAt(x, y),
        depth = a.depth(i, j);
    return depth > SHALLOW ? ground + depth : ground;
}

/** The view's point for game point (x, y) at height z. */
const point = (a, x, y, z) => new THREE.Vector3(x, z, a.sizeY - y);

/**
 * Pictures of the area shown: `shots`, each `{ from: { x, y, height }, to: { x, y, height }, fov }` (metres; heights above
 * the ground there; fov degrees top to bottom), the page's size each. JPEG data URLs, in order, and whether everything drawn
 * had arrived; `undrawn`: the things that are left out of them.
 */
async function pictures(shots) {
    const a = shown.area;
    const complete = await settled();
    // (its marks for things without a model)
    if (view.thingGroup) view.thingGroup.visible = false;
    view.resize();
    // (the editor's camera orbits over the ground, never level or looking up: it would be lifted off the eye it was given)
    Object.assign(view.controls, { maxPolarAngle: Math.PI, minDistance: 0, maxDistance: Infinity });
    const out = [];
    for (const s of shots) {
        const z = standsAt(a, s.from.x, s.from.y) + s.from.height,
            { i, j } = a.sampleAt(s.to.x, s.to.y);
        const eye = point(a, s.from.x, s.from.y, z);
        // (at a cave's rock: level, not at its top)
        const at = point(a, s.to.x, s.to.y, a.void(i, j) ? z : standsAt(a, s.to.x, s.to.y) + (s.to.height ?? 0));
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
        doorsAsBuilt(view.entranceGroup);
        view.renderer.render(view.scene, view.camera);
        out.push(view.renderer.domElement.toDataURL('image/jpeg', 0.85));
    }
    return { complete, pictures: out, undrawn: undrawn() };
}

/** The editor's marks of the doors in `group` (view.js updateEntrances) as the game shows them: none in an open mouth, dark and
 *  solid in a closed one. */
function doorsAsBuilt(group) {
    for (const o of group?.children ?? []) {
        if (!o.userData.doorMark) continue;
        o.visible = o.userData.doorMark === 'closed';
        o.material.color.set(0x2e241b);
        o.material.opacity = 1;
    }
}

/** What is still on its way (for a check by hand). */
function state() {
    const a = shown?.area;
    return {
        palette: !view.library || view.paletteShown === a?.palette.join(','),
        dirty: !!view.dirty,
        objectsLoading: !!view.objectsLoading,
        skyLoading: view.skyLoading,
        effects: view.effects.size,
        models: models.groups.size,
        textures: models.loaded.size,
        importLayer: view.uniforms.uImportLayer.value,
    };
}

window.landscaperLook = { show, pictures, state, ready: () => ready.then(() => true) };
