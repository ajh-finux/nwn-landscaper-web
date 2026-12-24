// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// What a creature blueprint looks like: the server bakes it (nwn-bake, through the review service) into a scene of posed,
// dressed meshes and textures. Built once into a model the area view stands on the map (creatureModel) and the thumbnail
// renderer (thumbnail.js) draws from the front into a small picture (creaturePreview). One bake at a time (the server bakes one
// at a time too), each kept for the page's life; a creature it can't show resolves to null and keeps its marker.

import * as THREE from 'three';
import { api } from './api.js';
import { thumbnail } from './thumbnail.js';

const SIZE = 112;
const models = new Map(),
    pictures = new Map();
let chain = Promise.resolve();

// (unlike api.js's json, which reads a failed answer as {}: here a failure means no picture)
const okJson = r => (r.ok ? r.json() : Promise.reject(new Error(r.statusText)));

/** The baked `scene`'s meshes as one group, in the editor's axes (x east, y up, z south), facing north as baked. */
function build(scene, textures) {
    const group = new THREE.Group();
    for (const m of scene.meshes) {
        // NWN's axes (x east, y north, z up) to the editor's (x east, y up, z south).
        const pos = new Float32Array(m.position.length),
            nor = new Float32Array(m.normal.length);
        for (let i = 0; i < m.position.length; i += 3) {
            pos[i] = m.position[i];
            pos[i + 1] = m.position[i + 2];
            pos[i + 2] = -m.position[i + 1];
            nor[i] = m.normal[i];
            nor[i + 1] = m.normal[i + 2];
            nor[i + 2] = -m.normal[i + 1];
        }
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
        g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
        g.setAttribute('uv', new THREE.Float32BufferAttribute(m.uv, 2));
        g.setIndex(m.index);
        const mat = new THREE.MeshStandardMaterial({
            map: m.file ? (textures.get(m.file) ?? null) : null,
            color: m.file ? 0xffffff : new THREE.Color(...m.diffuse),
            roughness: 0.8,
            metalness: 0.05,
            alphaTest: m.alpha ? 0.5 : 0,
            transparent: m.hint > 0,
            opacity: m.materialAlpha,
            side: THREE.DoubleSide,
        });
        group.add(new THREE.Mesh(g, mat));
    }
    return group;
}

/** A picture of `model` from the front, a little above. */
function draw(model) {
    const three = new THREE.Scene();
    three.add(new THREE.HemisphereLight(0xffffff, 0x555560, 1.7));
    const sun = new THREE.DirectionalLight(0xffffff, 1.4);
    sun.position.set(-2, 4, -5);
    three.add(sun);
    const group = new THREE.Group();
    for (const m of model.children) group.add(new THREE.Mesh(m.geometry, m.material));
    three.add(group);
    const box = new THREE.Box3().setFromObject(group);
    const c = box.getCenter(new THREE.Vector3()),
        size = box.getSize(new THREE.Vector3());
    const camera = new THREE.PerspectiveCamera(30, 1, 0.05, 200);
    const dist = (Math.max(size.y, size.x, 0.5) / 2 / Math.tan(THREE.MathUtils.degToRad(15))) * 1.12;
    // A creature faces north (-z here): the camera stands in front of it, a little above.
    camera.position.set(c.x, c.y + size.y * 0.08, box.min.z - dist);
    camera.lookAt(c);
    return thumbnail(three, camera, SIZE);
}

/** The model creature thing `t` is drawn as, by name: `creature:<blueprint>`, with `@<row>` when it wears another look
 *  (appearance.2da) than its blueprint's; null when it has no blueprint. */
export function creatureName(t) {
    const resref = t.blueprint || t.resref;
    if (!resref) return null;
    const look = t.fields?.Appearance_Type;
    return `creature:${resref}${look != null && look !== '' && Number.isInteger(Number(look)) ? `@${Number(look)}` : ''}`;
}

async function make(name) {
    const [resref, look] = name.split('@');
    const worn = look === undefined ? '' : `&look=${look}`;
    const { key, look: drawn } = await api(`/api/preview/creature?resref=${encodeURIComponent(resref)}${worn}`).then(okJson);
    // (an older engine answers with the blueprint's own look: no picture is better than the wrong creature)
    if (worn && drawn !== Number(look)) throw new Error('this engine draws a blueprint in its own look only');
    // The review service's name for the picture: 64 hexadecimal digits (anything else, `../` or a `?`, would make these
    // requests to other paths of the engine).
    if (!/^[0-9a-f]{64}$/.test(key ?? '')) throw new Error('no picture');
    const base = `/api/preview-file/${key}`;
    const scene = await api(`${base}/scene.json`).then(okJson);
    const loader = new THREE.TextureLoader();
    const textures = new Map();
    await Promise.all(
        [...new Set(scene.meshes.map(m => m.file).filter(Boolean))].map(async file => {
            try {
                const t = await loader.loadAsync(`${base}/tex/${encodeURIComponent(file)}`);
                t.colorSpace = THREE.SRGBColorSpace;
                t.wrapS = t.wrapT = THREE.RepeatWrapping;
                textures.set(file, t);
            } catch {
                /* a mesh without its picture is drawn in its colour */
            }
        }),
    );
    const model = build(scene, textures);
    if (!model.children.length) throw new Error('nothing to draw');
    return model;
}

/** The creature blueprint `resref` (or `resref@look`, creatureName's) as a model (a group of meshes, facing north, standing on its
 *  origin), or null if it can't be shown. Shared: the map's copies and the picture use its geometry and materials, so it is never disposed. */
export function creatureModel(resref) {
    if (!models.has(resref)) {
        const job = chain.then(() => make(resref)).catch(() => null);
        chain = job.then(
            () => {},
            () => {},
        );
        models.set(resref, job);
    }
    return models.get(resref);
}

/** A data URL of the creature blueprint `resref`, or null if it can't be shown. */
export function creaturePreview(resref) {
    if (!pictures.has(resref))
        pictures.set(
            resref,
            creatureModel(resref).then(m => (m ? draw(m) : null)),
        );
    return pictures.get(resref);
}

// Each placeable's or door's blueprint's model, asked for once: kind:resref -> Promise<name or null>.
const blueprintModels = new Map();
// What it says of that blueprint: `{ state, static }` (emitters.js's stateOf), by the same key.
const blueprintStates = new Map();

/** The model a placeable's or door's blueprint `resref` names (its appearance's): a name, null when it names none or the engine
 *  has no such blueprint, undefined when the engine couldn't be asked (asked again next time). Asked once a blueprint: the
 *  list's pictures and an area's hundreds of doors share it. */
export function blueprintModel(kind, resref) {
    const key = `${kind}:${resref}`;
    if (!blueprintModels.has(key))
        blueprintModels.set(
            key,
            api(`/api/blueprint-model?kind=${kind}&resref=${encodeURIComponent(resref)}`)
                .then(r =>
                    r.ok
                        ? r.json().then(j => {
                              blueprintStates.set(key, j);
                              return j.model || null;
                          })
                        : r.status < 500
                          ? null
                          : Promise.reject(new Error()),
                )
                .catch(() => {
                    blueprintModels.delete(key);
                    return undefined;
                }),
        );
    return blueprintModels.get(key);
}

/** What the engine said of a placeable's or door's blueprint when its model was asked for (blueprintModel): `{ state, static }`, or
 *  undefined. */
export const blueprintState = (kind, resref) => blueprintStates.get(`${kind}:${resref}`);

/** What a placeable's or door's blueprint looks like: the model its appearance names, drawn by the model cache (the
 *  same small picture the Place tool's list has). `models` is the view's ModelCache. Null if it names none. */
export async function modelPreview(models, kind, resref) {
    const model = await blueprintModel(kind, resref);
    return model ? (await models.thumbnail(model)) || null : null;
}

// Each item's icon, asked for once.
const icons = new Map();

/** An item blueprint's inventory icon (the review service says which one it is and draws it): a URL, or null. */
export function itemPreview(resref) {
    if (!icons.has(resref)) {
        icons.set(
            resref,
            api(`/api/preview/item?resref=${encodeURIComponent(resref)}`)
                .then(okJson)
                .then(({ key }) => (key ? `/api/preview-icon/${encodeURIComponent(key)}.png` : null))
                .catch(() => null),
        );
    }
    return icons.get(resref);
}
