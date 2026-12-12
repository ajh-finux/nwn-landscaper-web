// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// File > New area from a 3D model: a diorama GLB sent to the engine, which answers with a preview and the model's colour
// groups; the builder gives each group a texture and a role, ticks what to draw, and Create makes the area. The engine makes
// the ground and its paint; the editor then lays the model's pictures over it as references and draws the roads, lakes,
// rivers, tree patches and building pins it found with its own edits (glbimport.js), one undo step each.

import { $, el, say } from './dom.js';
import { api, engine } from './api.js';
import { ask } from './ask.js';
import { Area } from './area.js';
import { browserCopy, flushSave, saveNew } from './save.js';
import { edit } from './edits.js';
import { categoriesOf } from './palette.js';
import { scatterMix, DEFAULT_SHARE, newSeed } from './scatter.js';
import { models, appearanceOf } from './place.js';
import { baseOf } from './footing.js';
import { newPictureId, PICTURES_MAX } from './pictures.js';
import {
    ROLES,
    TILES_DEFAULT,
    confirmBody,
    confirmPath,
    dataUrlBytes,
    drawSteps,
    featureSteps,
    referenceValue,
    reportText,
    textureFor,
    uploadPath,
} from './glbimport.js';

/** What app.js gives this file (initModelImport): `setArea(a)`, `library`, `readOnly()`, `refreshAll()`, `view`, `me()`. */
let ctx = null;
/** The engine's answer to the upload (`job`, `preview`, `groups`), or null before one; and the builder's choices by group id. */
let upload = null;
const choices = {};
/** The trees a tree patch plants, by model. */
const plants = new Set();
let busy = false;

/** How many trees the dialog picks by default when Scatter's mix is empty. */
const PLANTS_DEFAULT = 3;
const ODD_TREES = /snow|dead|burn|palm|stump|fallen|log/i;
/** The roles as the dialog names them. */
const ROLE_NAMES = {
    grass: 'Grass',
    earth: 'Bare earth',
    rock: 'Rock',
    road: 'Road',
    water: 'Water',
    white_water: 'White water',
    tree: 'Trees',
    roof: 'Roofs',
    other: 'Other',
};

const status = text => {
    $('modelStatus').textContent = text;
};

/** Whether the person may make an area here: the engine is up and not the page's own, and they aren't viewing another's
 *  workspace or a guest; an engine that says whether it has the route (`import_glb`) decides. */
export function modelImportShown(me, { readOnly = false, guest = false, web = false } = {}) {
    if (!engine.up || web || readOnly || guest) return false;
    return me?.import_glb !== false;
}

/** Sets the dialog busy (a request on its way): its buttons and fields off. */
function setBusy(on) {
    busy = on;
    for (const id of ['modelRead', 'modelGo', 'modelFile', 'modelTiles', 'modelExaggerate', 'modelSmooth', 'modelName'])
        $(id).disabled = on || (id === 'modelGo' && !upload);
    $('modelGo').classList.toggle('busy', on);
}

/** A texture picker: the library's textures by the Paint panel's categories, `value` chosen, with its swatch beside it. */
function texturePicker(value, onPick) {
    const lib = ctx.library;
    const select = el('select', { className: 'model-texture' });
    for (const category of categoriesOf(lib.catalog)) {
        const group = el('optgroup', { label: category });
        for (const t of lib.catalog.filter(c => c.category === category))
            group.append(el('option', { value: t.id, textContent: t.name, selected: t.id === value }));
        select.append(group);
    }
    if (!lib.byId.has(value))
        select.prepend(el('option', { value: '', textContent: value ? `${value} (not in the library)` : 'None', selected: true }));
    const img = el('img', { className: 'model-swatch', alt: '' });
    const show = () => {
        img.hidden = !lib.byId.has(select.value);
        if (!img.hidden) img.src = lib.swatchUrl(select.value);
    };
    select.onchange = () => {
        show();
        onPick(select.value || null);
    };
    show();
    return [img, select];
}

/** The colour groups: each a swatch of its colour, its share of the ground, its role and its texture. */
function showGroups() {
    const rows = upload.groups.map(g => {
        const c = choices[g.id];
        const [r, gr, b] = g.srgb ?? [128, 128, 128];
        const swatch = el('span', { className: 'model-colour', title: `rgb(${r}, ${gr}, ${b})` });
        swatch.style.background = `rgb(${r}, ${gr}, ${b})`;
        const role = el('select', { className: 'model-role', ariaLabel: `Group ${g.id}'s role` });
        for (const x of ROLES) role.append(el('option', { value: x, textContent: ROLE_NAMES[x], selected: x === c.role }));
        role.onchange = () => {
            c.role = role.value;
        };
        const [img, picker] = texturePicker(c.texture, t => {
            c.texture = t;
        });
        picker.setAttribute('aria-label', `Group ${g.id}'s texture`);
        return el(
            'div',
            { className: 'model-group' },
            swatch,
            el('span', { className: 'model-share', textContent: `${Math.round((g.share ?? 0) * 100)}%${g.steep ? ' · steep' : ''}` }),
            role,
            img,
            picker,
        );
    });
    $('modelGroups').replaceChildren(...rows);
}

/** The trees offered for the tree patches: Scatter's mix when it has one, else the first the tree search finds. */
async function showPlants() {
    const box = $('modelTrees');
    try {
        await models.load();
    } catch {
        /* none: the note says so */
    }
    const list = models?.list ?? [];
    if (!list.length) {
        box.replaceChildren();
        $('modelTreesNote').textContent = 'No placeables from the engine: tree patches are left out.';
        return;
    }
    if (!plants.size) {
        // (a green tree for a model's woods: not a snowy, dead, burnt or palm one)
        const trees = models.search('tree', { limit: 200 }).results;
        const green = trees.filter(p => !ODD_TREES.test(p.name));
        const start = scatterMix.size ? [...scatterMix.keys()] : (green.length ? green : trees).slice(0, PLANTS_DEFAULT).map(p => p.model);
        for (const m of start) plants.add(m);
    }
    const found = models.search('tree', { limit: 24, first: plants }).results;
    box.replaceChildren(
        ...found.map(p => {
            const b = el(
                'button',
                { type: 'button', className: 'swatch', title: `${p.name} (${p.model})` },
                el('span', { textContent: p.name }),
            );
            b.classList.toggle('active', plants.has(p.model));
            b.onclick = () => {
                if (!plants.delete(p.model)) plants.add(p.model);
                b.classList.toggle('active', plants.has(p.model));
                notePlants();
            };
            return b;
        }),
    );
    notePlants();
}
const notePlants = () => {
    $('modelTreesNote').textContent = plants.size
        ? `Tree patches plant ${plants.size} kind${plants.size === 1 ? '' : 's'} of tree (click to change). Scatter's mix, when you have one, is the default.`
        : 'No trees picked: tree patches are left out.';
};

/** Sends the chosen file to the engine and shows its answer. */
async function readModel() {
    const file = $('modelFile').files[0];
    if (!file) {
        status('Choose a .glb file first.');
        return;
    }
    setBusy(true);
    upload = null;
    $('modelStep2').hidden = true;
    status(`Reading ${file.name} (${(file.size / 2 ** 20).toFixed(1)} MB): the engine finds its ground, colours and features…`);
    try {
        const path = uploadPath({ tiles: $('modelTiles').value, exaggerate: $('modelExaggerate').value, smooth: $('modelSmooth').value });
        const res = await api(path, { method: 'POST', body: file, headers: { 'Content-Type': 'model/gltf-binary' } });
        const r = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(r.error || res.statusText);
        if (!r.job || !Array.isArray(r.groups)) throw new Error("the engine's answer has no job or colour groups");
        upload = r;
        for (const k of Object.keys(choices)) delete choices[k];
        for (const g of r.groups) choices[g.id] = { role: ROLES.includes(g.role) ? g.role : 'other', texture: g.suggested ?? null };
        const p = r.preview ?? {};
        $('modelTop').src = p.top_png ?? '';
        $('modelHeight').src = p.height_png ?? '';
        const fp = p.footprint_m;
        $('modelSize').textContent = [
            fp ? `Footprint ${Array.isArray(fp) ? fp.map(v => Math.round(v)).join(' by ') : Math.round(fp)} m` : null,
            Number.isFinite(p.relief_m) ? `${Math.round(p.relief_m)} m from its lowest ground to its highest` : null,
        ]
            .filter(Boolean)
            .join('; ');
        if (!$('modelName').value)
            $('modelName').value =
                file.name
                    .replace(/\.glb$/i, '')
                    .toLowerCase()
                    .replace(/[^a-z0-9_]/g, '')
                    .slice(0, 9) || 'model';
        showGroups();
        await showPlants();
        $('modelStep2').hidden = false;
        status('Give each colour group a texture and a role, tick what to draw, then Create.');
    } catch (err) {
        status(`The engine couldn't read ${file.name}: ${err.message}`);
    } finally {
        setBusy(false);
    }
}

/** Whether an area called `name` exists: in the engine's list, or kept in this browser. */
async function nameTaken(name) {
    if (browserCopy(name) !== null) return true;
    try {
        const res = await api('/api/areas');
        if (res.ok) return ((await res.json()).areas ?? []).some(a => a.name === name);
    } catch {
        /* no list: the engine's answer decides */
    }
    return false;
}

/** The trees the forests plant, as the Draw tool's forest takes them (each model's footprint read first), or null. */
async function plantsCommand() {
    if (!plants.size) return null;
    const flats = (
        await Promise.all(
            [...plants].map(m =>
                models.flat(m).then(
                    f => [m, f],
                    () => null,
                ),
            ),
        )
    ).filter(Boolean);
    if (!flats.length) return null;
    return {
        models: flats.map(([model, flat]) => ({
            model,
            appearance: appearanceOf(model),
            base: baseOf(flat),
            share: scatterMix.get(model) ?? DEFAULT_SHARE,
        })),
        min: 0.8,
        max: 1.25,
    };
}

/** Keeps the route's reference pictures with area `a`: each sent to the engine, then laid as one edit. Answers how many. */
async function addReferences(a, refs) {
    let n = 0;
    for (const ref of refs ?? []) {
        if ((a.underlays ?? []).length >= PICTURES_MAX) break;
        const pic = dataUrlBytes(ref.png);
        if (!pic) continue;
        const id = newPictureId();
        const res = await api(`/api/underlay?name=${encodeURIComponent(a.name)}&picture=${id}`, {
            method: 'PUT',
            body: new Blob([pic.bytes], { type: pic.mime }),
        });
        if (!res.ok) continue;
        let aspect = 1;
        try {
            const bmp = await createImageBitmap(new Blob([pic.bytes], { type: pic.mime }));
            aspect = bmp.width / bmp.height;
            bmp.close();
        } catch {
            /* square, as the route's are */
        }
        edit(a, { type: 'picture', action: 'put', id, value: referenceValue({ x: a.sizeX, y: a.sizeY }, ref.name, !!ref.look, aspect) });
        n++;
    }
    return n;
}

/** Create: the engine makes the area; it opens, takes its references and its features are drawn. */
async function create() {
    if (!upload || busy) return;
    const form = $('modelDialog').querySelector('form');
    if (!form.reportValidity()) return;
    const name = $('modelName').value.trim().toLowerCase();
    let replace = false;
    if (await nameTaken(name)) {
        const yes = await ask({
            title: `Replace ${name}?`,
            text: `There is already an area called ${name}. A new area with that name replaces it: its ground, things and settings are lost.\n\nPick another name to keep it.`,
            ok: `Replace ${name}`,
            danger: true,
        });
        if (yes !== true) return $('modelName').focus();
        replace = true;
    }
    const kinds = Object.fromEntries(['roads', 'water', 'trees', 'buildings'].map(k => [k, $(`modelDraw_${k}`).checked]));
    setBusy(true);
    status('The engine makes the area: its ground, paint and features…');
    let r;
    try {
        await flushSave();
        const res = await api(confirmPath(upload.job, replace), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(confirmBody(name, choices, kinds)),
        });
        r = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(r.error || res.statusText);
    } catch (err) {
        status(`The area wasn't made: ${err.message}`);
        setBusy(false);
        return;
    }
    let a;
    try {
        a = r.area_json ? Area.fromJSON(r.area_json) : await openSaved(r.area ?? name);
        // (an engine that answers with the area alone has not kept it: it is saved as a new area's first save)
        if (r.area_json && !(await saveNew(a, true))) throw new Error('the engine refused to keep it');
    } catch (err) {
        status(`The area was made but couldn't be opened: ${err.message}`);
        setBusy(false);
        return;
    }
    ctx.setArea(a);
    const lib = ctx.library;
    const has = id => lib.byId.has(id);
    const textures = {
        road: textureFor('road', upload.groups, choices, has),
        bed: textureFor('water', upload.groups, choices, has),
        lake: textureFor('water', upload.groups, choices, has),
    };
    const refs = await addReferences(a, r.references);
    const steps = featureSteps(
        r.features,
        { x: a.sizeX, y: a.sizeY, band: a.band?.offset ?? 0 },
        { ...kinds, textures, plants: kinds.trees ? await plantsCommand() : null, seed: newSeed() },
    );
    const result = await drawSteps(
        steps,
        cmd => {
            edit(a, cmd);
            return { ok: true };
        },
        () => a,
        (k, n, s) => status(`Drawing ${s.label} (${k + 1} of ${n})…`),
    );
    ctx.refreshAll();
    ctx.view.syncFalls?.();
    setBusy(false);
    upload = null;
    $('modelDialog').close('ok');
    const text = `${a.name} made from the model, with ${refs} reference picture${refs === 1 ? '' : 's'} (Underlay). ${reportText(result)}`;
    say(text);
    if (result.refused.length)
        await ask({
            title: `Made ${a.name}`,
            text: `${text}\n\n${result.refused.map(x => `${x.label}: ${x.why}`).join('\n')}`,
        });
}

/** The area the engine saved as `name`. */
async function openSaved(name) {
    const res = await api(`/api/area?name=${encodeURIComponent(name)}`);
    if (!res.ok) throw new Error(`the engine has no area ${name}`);
    return Area.fromJSON(await res.json());
}

/** Wires the dialog. `c`: { setArea, library, readOnly, refreshAll, view } from app.js. */
export function initModelImport(c) {
    ctx = c;
    $('btnNewModel').onclick = () => {
        if (ctx.readOnly()) return;
        upload = null;
        $('modelStep2').hidden = true;
        $('modelName').value = '';
        $('modelTiles').value = TILES_DEFAULT;
        status('');
        setBusy(false);
        $('modelDialog').returnValue = '';
        $('modelDialog').showModal();
    };
    $('modelRead').onclick = readModel;
    $('modelFile').onchange = () => {
        upload = null;
        $('modelStep2').hidden = true;
        setBusy(false);
        status('');
    };
    $('modelGo').onclick = e => {
        e.preventDefault();
        create();
    };
    // (not closed while the engine works: Create opens the area when done)
    $('modelDialog').addEventListener('cancel', e => {
        if (busy) e.preventDefault();
    });
    $('modelCancel').addEventListener('click', e => {
        if (busy) e.preventDefault();
    });
}
