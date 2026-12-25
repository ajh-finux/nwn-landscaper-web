// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The game's placeables, the module's haks' with them, from landscaper serve
// (/api/placeables, /api/model/<resref>, /api/texture/<name>): the list to
// search, each model as a three.js group (its textured triangles, at rest),
// and small thumbnails.
//
// Models come in NWN axes (x east, y north, z up); a group has three.js's
// (x, z, -y), so an object stands with position (x, height, size - y) and
// turns by rotation.y = its bearing.

import * as THREE from 'three';
import { api, json } from './api.js';
import { thumbnail } from './thumbnail.js';
import { AGED, BRICKS, agedMaterial } from './aged.js';
import { MOSS_TEXTURE } from './mossy.js';

/** Where the engine gives model `name`, one aged (area.js drawnModel) too. */
function modelPath(name) {
    const [model, age] = name.split('?age=');
    return `/api/model/${encodeURIComponent(model)}${age ? `?age=${age}` : ''}`;
}

/** What a search shows at a time; "Show more" adds as many again. */
export const PAGE = 48;

/** The plant groups the engine measures (plants.rs), by the chip that shows each. */
export const GROUPS = { 'small plants': 'small', 'large plants': 'large' };
/** The engine's source for the buildings it cuts from the game's tiles: models with no placeables.2da row, so baked only. */
export const BUILDINGS = 'buildings';
/** What such a model's name starts with. */
const BUILDING = '@building:';
export const isBuilding = model => String(model).startsWith(BUILDING);

/** The quick buttons' searches match whole words, and these forms of them: `rock` finds rocks and rocky ground but not a
 *  rocking chair. Anything typed matches anywhere in a word, as before. */
export const WHOLE = {
    rock: ['rock', 'rocks', 'rocky'],
    boulder: ['boulder', 'boulders'],
    tree: ['tree', 'trees'],
    bush: ['bush', 'bushes', 'bushy'],
    cactus: ['cactus', 'cacti', 'cactuses'],
    ruin: ['ruin', 'ruins', 'ruined'],
    pillar: ['pillar', 'pillars'],
    statue: ['statue', 'statues'],
    fence: ['fence', 'fences', 'fencing'],
    building: ['building', 'buildings', 'house', 'houses', 'cottage', 'cottages', 'barn', 'barns', 'hut', 'huts', 'windmill', 'windmills'],
};
/** Things that show something else: a placeable named for one of these is that thing, not what it shows, so a quick button
 *  passes over "Painting, burning tree" and "Statue, man carrying a boulder" (#254). */
const SHOWS = new Set(
    [
        'painting paintings portrait portraits tapestry tapestries banner banners pennant pennants flag flags screen screens',
        'sign signs signpost plaque plaques poster posters map maps rug rugs carpet carpets curtain curtains window windows',
        'mural murals drawing drawings relief reliefs sculpture sculptures statue statues statuette bust busts idol idols',
        'icon icons emblem emblems shield shields',
    ]
        .join(' ')
        .split(' '),
);
/** Words that start what a thing stands on or carries: "Jungle tree on standing rock" is a tree, "Roofed shrine with statue" a
 *  shrine. */
const BESIDE = /\b(?:on|with|carrying|holding|before|atop|beside|behind|under|near)\b.*/;
const wordsOf = s => s.split(/[^a-z]+/).filter(Boolean);

/** What a placeable's name and label say it is, for the quick buttons: `own`, the words naming the thing (each comma part up
 *  to an "on" or "with", and the model's), and `head`, the words before the first comma ("Painting" in "Painting, tree"). */
export function kindWords({ name = '', label = '', model = '' }) {
    const own = new Set(wordsOf(String(model).toLowerCase()));
    const head = new Set();
    for (const text of [name, label]) {
        const parts = String(text ?? '')
            .toLowerCase()
            .split(/[,(]/);
        for (const w of wordsOf(parts[0])) head.add(w);
        for (const part of parts) for (const w of wordsOf(part.replace(BESIDE, ''))) own.add(w);
    }
    return { own, head };
}

/** Whether a placeable of kind `kind` ([`kindWords`]) is one of quick button `forms` (a [`WHOLE`] entry): a word naming it is one
 *  of them, and it isn't a painting, banner or statue of one. */
export function isKind(kind, forms) {
    return forms.some(w => kind.own.has(w)) && ![...kind.head].some(w => SHOWS.has(w) && !forms.includes(w));
}

/** At most this many models in the mix a group's chip gives Scatter: enough variety, few enough to see and change. */
export const MIX = 12;
/** Kinds a group's mix leaves out: they grow in their own places (deserts, wet ground). Their chip or a search finds them. */
const OWN_PLACES = new Set(['cactus', 'reed']);

/** A model's stand-in while the engine has no such model (an area from another install, or a model the web demo lacks): a
 *  translucent box at the object's place, trees taller. Its size in metres, `[width, height]`. */
export function standInSize(model) {
    const words = String(model)
        .toLowerCase()
        .split(/[^a-z]+/);
    return words.includes('tree') ? [3, 8] : [1.5, 1.5];
}

/** A stand-in's shape for what reads a model's (place.js): no triangles and no footprint, so it stands at its origin. */
export const STAND_IN_FLAT = Object.freeze({
    positions: [],
    uvs: [],
    groups: [],
    transparency: [],
    footprint: [],
    min: [0, 0, 0],
    max: [0, 0, 0],
    standIn: true,
});

/** A stand-in's box: drawn, picked and moved as a model is, but casting no shadow (the engine bakes none for it). */
class StandInMesh extends THREE.Mesh {
    get castShadow() {
        return false;
    }
    set castShadow(_) {}
}

let standInLook = null;

/** The stand-in group for `model` ([`standInSize`]): a translucent box with its edges drawn, its base at the origin. */
function standIn(model) {
    standInLook ??= {
        fill: new THREE.MeshBasicMaterial({ color: 0xd8a24a, transparent: true, opacity: 0.3, depthWrite: false, side: THREE.DoubleSide }),
        edges: new THREE.LineBasicMaterial({ color: 0xd8a24a, transparent: true, opacity: 0.9 }),
    };
    const [w, h] = standInSize(model);
    const geo = new THREE.BoxGeometry(w, h, w);
    geo.translate(0, h / 2, 0);
    const g = new THREE.Group();
    g.add(new StandInMesh(geo, standInLook.fill), new THREE.LineSegments(new THREE.EdgesGeometry(geo), standInLook.edges));
    g.userData.flat = STAND_IN_FLAT;
    g.userData.standIn = true;
    return g;
}

/** The game's placeable models from the engine: the list to search, each model's outline (`flat`), its 3D group, its textures
 *  and a thumbnail, each loaded once and kept. */
export class ModelLibrary {
    constructor() {
        this.list = null; // [{ row, label, name, model, source }]: source is a hak, `game`, `buildings` (row null), or null: nowhere
        this.lamps = new Map(); // row -> the light the game hangs on it, `{ color, at }`
        this.index = []; // one entry a model there is, in the list's order: { p, text (lower case), source }
        this.plants = null; // model -> { kind, height, width, large }, once asked for (loadGroups)
        this.flats = new Map(); // model -> Promise<flat JSON>
        this.loadedFlats = new Map(); // model -> flat JSON, once in (loadedFlat)
        this.groups = new Map(); // model -> Promise<THREE.Group>
        this.textures = new Map(); // name -> THREE.Texture
        this.loaded = new Map(); // name -> Promise (settles when the image is in)
        this.thumbs = new Map(); // model -> { url: Promise<data URL>, wants: [() => still wanted] }
        this.missing = new Set(); // models the engine has none of (404): drawn as stand-ins
        this.agedSize = { value: 0 }; // how far the area runs north (m), for what is drawn by its place in it (the view sets it)
        this.onMissing = null; // called when one is found missing (missingmodels.js)
    }

    /** The list, asked for until the engine gives it (so a search after it starts finds them). */
    async load() {
        if (this.list?.length) return this.list;
        const res = await api('/api/placeables');
        this.setList(res.ok ? ((await json(res)).placeables ?? []) : []);
        return this.list;
    }

    /** Takes the engine's list, and indexes it once for search: a module's haks give 21,201 rows, searched on every key. */
    setList(list) {
        this.list = list;
        this.lamps = new Map(list.filter(p => p.lamp && p.row != null).map(p => [p.row, p.lamp]));
        this.index = [];
        this.trees = null;
        const seen = new Set();
        for (const p of list) {
            // A row whose model is nowhere can't be drawn or baked (an engine before sources said none: all are there).
            if (p.source === null || seen.has(p.model)) continue;
            seen.add(p.model);
            const source = p.source ?? 'game';
            this.index.push({ p, source, text: `${p.name} ${p.label} ${p.model}`.toLowerCase(), kind: kindWords(p) });
        }
    }

    /** The light the game hangs on a placeable of placeables.2da's row `row`, if any (and the list is in). */
    lampOf(row) {
        return this.lamps.get(row);
    }

    /** The plants, measured by the engine once (it reads each plant's model for its size): asked for when a group's chip is
     *  first used, not at start. None from an engine without it. */
    async loadGroups() {
        if (this.plants) return this.plants;
        this.groupsAsked ??= api('/api/placeable-groups')
            .then(r => (r.ok ? json(r) : { plants: [] }))
            .catch(() => ({ plants: [] }));
        const { plants = [] } = await this.groupsAsked;
        this.plants = new Map(plants.map(p => [p.model, p]));
        return this.plants;
    }

    /** The group `group` (`small` or `large`) of model `model`, null when it is no plant (or the plants aren't loaded). */
    groupOf(model) {
        const p = this.plants?.get(model);
        return p ? (p.large ? 'large' : 'small') : null;
    }

    /** A mix of group `group`'s models (from `source` alone when given) for Scatter: at most [`MIX`], a few of each kind in turn
     *  (bushes, ferns, flowers, grass, other plants), spread across each kind's models rather than its first few (often one
     *  model's variants side by side), without the kinds of [`OWN_PLACES`]. */
    groupMix(group, source = '', most = MIX) {
        const byKind = new Map();
        for (const e of this.index) {
            const p = this.plants?.get(e.p.model);
            if (!p || this.groupOf(e.p.model) !== group || (source && e.source !== source) || OWN_PLACES.has(p.kind)) continue;
            if (!byKind.has(p.kind)) byKind.set(p.kind, []);
            byKind.get(p.kind).push(e.p.model);
        }
        // Each kind's share: one each in turn until the mix is full (a kind with few models leaves the rest to the others).
        const kinds = [...byKind.values()];
        const share = kinds.map(() => 0);
        let n = 0;
        while (n < most && share.some((c, i) => c < kinds[i].length)) {
            for (let i = 0; i < kinds.length && n < most; i++) {
                if (share[i] < kinds[i].length) {
                    share[i]++;
                    n++;
                }
            }
        }
        // Spread evenly over each kind's list, the kinds taken in turn.
        const picks = kinds.map((k, i) => Array.from({ length: share[i] }, (_, j) => k[Math.floor((j * k.length) / share[i])]));
        const out = [];
        for (let j = 0; j < Math.max(0, ...share); j++) for (const p of picks) if (j < p.length) out.push(p[j]);
        return out;
    }

    /** Whether `model` is a tree, as the Place tool's tree chip finds them; by the model's own name when the list lacks it. */
    isTree(model) {
        if (!model) return false;
        if (!this.trees) {
            this.trees = new Map();
            for (const e of this.index) this.trees.set(e.p.model, isKind(e.kind, WHOLE.tree));
        }
        return this.trees.get(model) ?? isKind(kindWords({ model }), WHOLE.tree);
    }

    /** The name a placeable of `model` shows in the panels (its model's when none has one, or the list isn't loaded). */
    nameOf(model) {
        return this.index?.find(e => e.p.model === model)?.p.name || model;
    }

    /** Where the models come from, the game first, then each hak by how many it gives: [{ source, count }]. */
    sources() {
        const count = new Map();
        for (const e of this.index) count.set(e.source, (count.get(e.source) ?? 0) + 1);
        return [...count]
            .map(([source, n]) => ({ source, count: n }))
            .sort((a, b) => (a.source === 'game' ? -1 : b.source === 'game' ? 1 : b.count - a.count));
    }

    /** Placeables (one a model) whose name, label or model has every word of `query`, from `source` alone when one is
     *  given: `{ results, total }`, `limit` of them from the `offset`th, and how many match in all. A group's chip name
     *  (`small plants`) gives that group's models ([`GROUPS`]; loadGroups first). The models in `first` (a Set) come first; whole
     *  buildings lead the building chip's; those in `keep` (a Set) show whatever the query and source. */
    search(query, { offset = 0, limit = PAGE, source = '', first = null, keep = null } = {}) {
        const group = GROUPS[query.trim().toLowerCase()];
        const whole = WHOLE[query.trim().toLowerCase()];
        const matches = whole ? e => isKind(e.kind, whole) : e => words.every(w => e.text.includes(w));
        // (An underscore parts words, as a space does: "saguaro_cactus" finds the label Saguaro_Cactus and the name "Saguaro cactus".)
        const words = group
            ? []
            : query
                  .toLowerCase()
                  .split(/[\s_]+/)
                  .filter(Boolean);
        const results = [];
        let total = 0;
        const leads = e => first?.has(e.p.model) || (whole === WHOLE.building && e.source === BUILDINGS);
        const order =
            first?.size || whole === WHOLE.building ? [...this.index.filter(leads), ...this.index.filter(e => !leads(e))] : this.index;
        for (const e of order) {
            if (!keep?.has(e.p.model)) {
                if (source && e.source !== source) continue;
                if (group ? this.groupOf(e.p.model) !== group : !matches(e)) continue;
            }
            if (total >= offset && results.length < limit) results.push(e.p);
            total++;
        }
        return { results, total };
    }

    /** The engine's flattened model (rejects when it has none: see [`shape`] for a stand-in's). */
    flat(model) {
        if (!this.flats.has(model)) {
            this.flats.set(
                model,
                api(modelPath(model)).then(
                    r => {
                        if (r.ok)
                            return r.json().then(f => {
                                this.loadedFlats.set(model, f);
                                return f;
                            });
                        if (r.status === 404 && !this.missing.has(model)) {
                            this.missing.add(model);
                            this.onMissing?.(model.split('?age=')[0]);
                        }
                        if (r.status !== 404) this.again(model, r.status);
                        return Promise.reject(new Error(`no model ${model}`));
                    },
                    err => {
                        this.again(model, 0);
                        throw err;
                    },
                ),
            );
        }
        return this.flats.get(model);
    }

    /** Lets a model whose answer failed otherwise than with a 404 be asked for again: always when the engine was away (stopped or
     *  restarting: api()'s 503, a proxy's 502 or 504, no answer at all, `status` 0), else once more (the engine failing on it). */
    again(model, status) {
        this.retried ??= new Set();
        if (status === 0 || (status >= 502 && status <= 504)) {
            this.flats.delete(model);
            return;
        }
        if (this.retried.has(model)) return;
        this.retried.add(model);
        this.flats.delete(model);
    }

    /** Null when every one of `list`'s models is in (or the engine has none of it); else asks for them and resolves when they
     *  are, or after `ms`: what an edit that moves objects with the ground waits for, so it carries their bases. */
    settled(list, ms) {
        const want = [...new Set(list)].filter(m => !this.loadedFlats.has(m) && !this.missing.has(m));
        if (!want.length) return null;
        return Promise.race([
            Promise.allSettled(want.map(m => this.flat(m).catch(() => this.flat(m)))),
            new Promise(r => setTimeout(r, ms)),
        ]);
    }

    /** The model's flat if it is in already, a stand-in's when the engine has no such model, else null: for what can't wait. */
    loadedFlat(model) {
        return this.loadedFlats.get(model) ?? (this.missing.has(model) ? STAND_IN_FLAT : null);
    }

    /** The model's shape for placing and moving an object: its flat, or a stand-in's when the engine has no such model. */
    shape(model) {
        return this.flat(model).catch(err => {
            if (this.missing.has(model)) return STAND_IN_FLAT;
            throw err;
        });
    }

    texture(name) {
        if (!this.textures.has(name)) {
            let done;
            this.loaded.set(
                name,
                new Promise(r => {
                    done = r;
                }),
            );
            const t = new THREE.TextureLoader().load(
                `/api/texture/${encodeURIComponent(name)}`,
                () => done(),
                undefined,
                () => done(),
            );
            t.colorSpace = THREE.SRGBColorSpace;
            t.wrapS = t.wrapT = THREE.RepeatWrapping;
            this.textures.set(name, t);
        }
        return this.textures.get(name);
    }

    /** Texture `name` for a model's particles (effectsview.js): its colours as stored, which the game mixes as they are. */
    particleTexture(name) {
        const key = `particles:${name}`;
        if (!this.textures.has(key)) {
            this.loaded.set(
                key,
                new Promise(done => {
                    const t = new THREE.TextureLoader().load(
                        `/api/texture/${encodeURIComponent(name)}`,
                        () => done(),
                        undefined,
                        () => done(),
                    );
                    t.wrapS = t.wrapT = THREE.RepeatWrapping;
                    this.textures.set(key, t);
                }),
            );
        }
        return this.textures.get(key);
    }

    /** A picture at `url` (an imported thing's ground patch), loaded once. */
    picture(url) {
        if (!this.textures.has(url)) {
            const t = new THREE.TextureLoader().load(url);
            t.colorSpace = THREE.SRGBColorSpace;
            t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
            this.textures.set(url, t);
        }
        return this.textures.get(url);
    }

    /** Forgets tile `key`'s pieces of import `name` (`@import:<name>:<key>` and `..._<k>`) and their ground patches: a tile swap
     *  replaced their files under the same names. */
    forgetPieces(name, key) {
        const m = `@import:${name}:${key}`.toLowerCase();
        const mine = s => s.toLowerCase() === m || s.toLowerCase().startsWith(`${m}_`);
        for (const map of [this.flats, this.loadedFlats, this.groups]) for (const k of [...map.keys()]) if (mine(k)) map.delete(k);
        const patch = `/api/import-file/${encodeURIComponent(name)}/decal_${key}`;
        for (const [k, t] of [...this.textures]) {
            if (!k.includes(patch)) continue;
            t.dispose();
            this.textures.delete(k);
        }
    }

    /** Lets go of the aged models (area.js drawnModel) none of `used` names: each step of an age slider makes one. */
    forgetAged(used) {
        for (const [k, made] of [...this.groups]) {
            if (!k.includes('?age=') || used.has(k)) continue;
            this.groups.delete(k);
            this.flats.delete(k);
            this.loadedFlats.delete(k);
            made.then(
                g => {
                    for (const m of g.children) {
                        m.geometry?.dispose();
                        m.material?.dispose();
                    }
                },
                () => {},
            );
        }
    }

    /** Draws mesh `geo` of model `f` (its triangles from corner `at` on) as aged. */
    ageMesh(geo, material, f, at, count) {
        const moss = new Float32Array(count),
            soil = new Float32Array(count * 2);
        for (let k = 0; k < count; k++) {
            moss[k] = f.moss[at + k];
            soil.set(f.soil[at + k], k * 2);
        }
        geo.setAttribute('aMoss', new THREE.BufferAttribute(moss, 1));
        geo.setAttribute('aSoil', new THREE.BufferAttribute(soil, 2));
        agedMaterial(material, this.texture(MOSS_TEXTURE), this.texture(BRICKS), this.agedSize);
    }

    /** The model as a group to clone (shared geometry and materials). */
    group(model) {
        if (!this.groups.has(model)) {
            this.groups.set(
                model,
                this.flat(model).then(
                    f => {
                        const g = new THREE.Group();
                        for (const [n, [texture, first, count]] of f.groups.entries()) {
                            const pos = new Float32Array(count * 9),
                                uv = new Float32Array(count * 6);
                            for (let k = 0; k < count * 3; k++) {
                                const [x, y, z] = f.positions[first * 3 + k];
                                pos.set([x, z, -y], k * 3);
                                uv.set(f.uvs[first * 3 + k], k * 2);
                            }
                            const geo = new THREE.BufferGeometry();
                            geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
                            geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
                            const own = f.normals?.length === f.positions.length;
                            if (own) {
                                const normal = new Float32Array(count * 9);
                                for (let k = 0; k < count * 3; k++) {
                                    const [x, y, z] = f.normals[first * 3 + k];
                                    normal.set([x, z, -y], k * 3);
                                }
                                geo.setAttribute('normal', new THREE.BufferAttribute(normal, 3));
                            } else geo.computeVertexNormals();
                            // Cut-outs (leaves) as the game draws them; opaque ones are untouched.
                            const material = new THREE.MeshLambertMaterial({
                                map: this.texture(texture),
                                alphaTest: 0.3,
                                // (an aged one has insides of its own, and is seen from one side as the game draws it)
                                side: own ? THREE.FrontSide : THREE.DoubleSide,
                            });
                            if (f.tones?.[n] === AGED) this.ageMesh(geo, material, f, first * 3, count * 3);
                            g.add(new THREE.Mesh(geo, material));
                        }
                        g.userData.flat = f;
                        return g;
                    },
                    err => {
                        if (this.missing.has(model)) return standIn(model);
                        // (asked again next time, as flat() is: kept, an aged model asked for while the engine was away never drew)
                        this.groups.delete(model);
                        throw err;
                    },
                ),
            );
        }
        return this.groups.get(model);
    }

    /** A small picture of the model (a data URL), rendered once, one at a time. `wanted()` says whether it is still wanted when
     *  its turn comes: a search's results replaced by the next search's before their pictures were drawn are skipped ('', and
     *  asked again next time), so a few searches through a module's thousands of placeables don't queue hundreds of pictures. */
    thumbnail(model, wanted = () => true) {
        const kept = this.thumbs.get(model);
        if (kept) {
            kept.wants.push(wanted);
            return kept.url;
        }
        const entry = { wants: [wanted], url: null };
        entry.url = this.thumbQueue = (this.thumbQueue ?? Promise.resolve())
            .then(async () => {
                if (!entry.wants.some(w => w())) {
                    this.thumbs.delete(model);
                    return '';
                }
                // (A turn of the event loop between pictures: the page answers clicks and keys while a page of them is drawn.)
                await new Promise(r => setTimeout(r));
                return this.render(model);
            })
            .catch(() => '');
        this.thumbs.set(model, entry);
        return entry.url;
    }

    async render(model) {
        const g = await this.group(model);
        if (!this.thumbScene) {
            this.thumbScene = new THREE.Scene();
            this.thumbScene.add(new THREE.HemisphereLight(0xffffff, 0x444444, 2.2));
            const sun = new THREE.DirectionalLight(0xffffff, 1.6);
            sun.position.set(-1, 2, 1);
            this.thumbScene.add(sun);
            this.thumbCamera = new THREE.PerspectiveCamera(35, 1, 0.05, 500);
        }
        // Its textures in first: an untextured mesh draws black.
        await Promise.all(g.userData.flat.groups.map(([texture]) => this.loaded.get(texture)));
        const box = new THREE.Box3().setFromObject(g);
        const centre = box.getCenter(new THREE.Vector3()),
            size = box.getSize(new THREE.Vector3()).length() || 1;
        // Drawn as a copy that shares the model's arrays and pictures, freed from the thumbnail renderer afterwards: the model
        // stays in the view's renderer, and the thumbnail renderer keeps nothing.
        const copy = new THREE.Group(),
            made = [];
        for (const m of g.children) {
            const geo = new THREE.BufferGeometry();
            for (const [name, attribute] of Object.entries(m.geometry.attributes)) geo.setAttribute(name, attribute);
            geo.setIndex(m.geometry.index);
            const material = m.material.clone();
            if (material.map) material.map = material.map.clone();
            copy.add(new THREE.Mesh(geo, material));
            made.push(geo, material, material.map);
        }
        this.thumbScene.add(copy);
        this.thumbCamera.position.copy(centre).add(new THREE.Vector3(-0.6, 0.55, 0.75).normalize().multiplyScalar(size * 1.45));
        this.thumbCamera.lookAt(centre);
        const url = thumbnail(this.thumbScene, this.thumbCamera, 96);
        this.thumbScene.remove(copy);
        for (const x of made) x?.dispose();
        return url;
    }
}
