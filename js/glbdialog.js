// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// File > New area from a 3D model: a diorama GLB sent to the engine, which answers with a preview and the model's colour
// groups; the builder gives each group a texture and a role, ticks what to draw, and Create makes the area. The engine makes
// the ground and its paint; the editor then lays the model's pictures over it as references and draws the roads, lakes,
// rivers, tree patches and building pins it found with its own edits (glbimport.js), one undo step each.

import { $, el, say } from './dom.js';
import { api } from './api.js';
import { ask } from './ask.js';
import { Area } from './area.js';
import { browserCopy, flushSave, loadArea, saveNew } from './save.js';
import { edit } from './edits.js';
import { categoriesOf } from './palette.js';
import { scatterMix, DEFAULT_SHARE, newSeed } from './scatter.js';
import { models, appearanceOf, modelResults, searchSoon } from './place.js';
import { baseOf } from './footing.js';
import { newPictureId, PICTURES_MAX } from './pictures.js';
import {
    ROLES,
    TILES_DEFAULT,
    confirmBody,
    confirmPath,
    dataUrlBytes,
    defaultBoulders,
    fitRocks,
    rockSize,
    defaultTrees,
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

/** The trees the tree patches plant, chosen as Scatter's are: Scatter's mix when it has one, else the first green trees a search
 *  finds; searched and picked with each one's picture, the picked ones listed over the results to take out. */
async function showPlants() {
    try {
        await models.load();
    } catch {
        /* none: the note says so */
    }
    if (!(models?.list ?? []).length) {
        $('modelTrees').replaceChildren();
        $('modelTreesPicked').replaceChildren();
        $('modelTreesNote').textContent = 'No placeables from the engine: tree patches are left out.';
        return;
    }
    if (!plants.size) {
        const start = scatterMix.size ? [...scatterMix.keys()] : defaultTrees(models.search('tree', { limit: 200 }).results);
        for (const m of start) plants.add(m);
    }
    await showTreeResults();
}
async function showTreeResults() {
    const query = $('modelTreeSearch').value.trim() || 'tree';
    await modelResults($('modelTrees'), query, togglePlant, { count: $('modelTreeCount'), first: plants, shown: markPlants });
    markPlants();
}
function togglePlant(model) {
    if (!plants.delete(model)) plants.add(model);
    markPlants();
}
function markPlants() {
    for (const b of $('modelTrees').children) b.classList.toggle('active', plants.has(b.dataset.model));
    $('modelTreesPicked').replaceChildren(
        ...[...plants].map(m => {
            const p = models.list.find(x => x.model === m);
            const b = el(
                'button',
                { type: 'button', title: `Take ${p?.name ?? m} out` },
                el('img', { alt: '' }),
                el('span', { textContent: `${p?.name ?? m} ×` }),
            );
            b.onclick = () => togglePlant(m);
            models
                .thumbnail(m, () => b.isConnected)
                .then(url => {
                    if (url) b.querySelector('img').src = url;
                });
            return b;
        }),
    );
    $('modelTreesNote').textContent = plants.size
        ? `Tree patches plant ${plants.size === 1 ? 'this tree' : `these ${plants.size} trees`}. Search and click a picture to add or take one out; Scatter's mix, when you have one, is where they start.`
        : 'No trees picked: tree patches are left out. Search and click a picture to add one.';
}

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

/** The rocks boulders are placed as: the library's loose boulders, rocks and stones (defaultBoulders), each measured from its
 *  model, those shaped as boulders kept (fitRocks); or null. */
async function rocksCommand() {
    const found = ['boulder', 'rock', 'stone'].flatMap(q => models.search(q, { limit: 200 }).results);
    const flats = (
        await Promise.all(
            defaultBoulders(found).map(m =>
                models.flat(m).then(
                    f => [m, f],
                    () => null,
                ),
            ),
        )
    ).filter(Boolean);
    const rocks = flats.map(([model, f]) => ({ model, appearance: appearanceOf(model), ...rockSize(f) })).filter(r => r.width);
    return rocks.length ? { models: fitRocks(rocks) } : null;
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
    const kinds = Object.fromEntries(['roads', 'water', 'trees', 'buildings', 'boulders'].map(k => [k, $(`modelDraw_${k}`).checked]));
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
        // (the engine keeps the area it made, as a new area's first save; one that only answers with it has it kept here)
        a = await loadArea(r.area ?? name, false).catch(err => {
            if (!r.area_json) throw err;
            return null;
        });
        if (!a) {
            a = Area.fromJSON(r.area_json);
            if (!(await saveNew(a, true))) throw new Error('the engine refused to keep it');
        }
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
        {
            ...kinds,
            textures,
            plants: kinds.trees ? await plantsCommand() : null,
            rocks: kinds.boulders ? await rocksCommand() : null,
            seed: newSeed(),
        },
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
    const made = `${a.name} made from the model, with ${refs} reference picture${refs === 1 ? '' : 's'} (Underlay).`;
    say(`${made} ${reportText(result)}`);
    if (result.refused.length)
        await ask({
            title: `Made ${a.name}`,
            text: `${made} ${reportText(result, { why: false })}\n\nNot drawn, and why:\n\n${result.refused.map(x => `• ${x.label}: ${x.why}`).join('\n\n')}`,
        });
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
        showPlants();
    };
    $('modelTreeSearch').oninput = () => searchSoon(showTreeResults);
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
