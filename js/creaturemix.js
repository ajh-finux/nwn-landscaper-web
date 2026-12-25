// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Scatter's Creatures mode: its switch in the Scatter panel, its mix of creature blueprints and looks (searched as the Things
// tool's Creature list is), and the stroke command it makes (applied by creaturescatter.js). Kept apart from scatter.js, whose
// mix is of models.

import { $, el, say } from './dom.js';
import { api, failure, json } from './api.js';
import { sharePercents, DEFAULT_SHARE, newSeed } from './scatter.js';
import { CREATURE_CAP, CREATURE_DENSITY, CREATURE_DENSITY_MAX } from './creaturescatter.js';

/** The creatures in the mix: key (a blueprint's resref, a look's `look:<row>`) → { blueprint, label, name?, fields?, share }. */
export const creatureMix = new Map();

let mode = 'models';
/** Whether the Scatter panel is in its Creatures mode. */
export const creaturesOn = () => mode === 'creatures';

/** What tells two results apart: a look's row (every look shares its stock base's resref), else the resref. */
const keyOf = b => (b.source === 'look' ? `look:${b.look}` : b.resref);

/** A mix entry from search result `b` (the engine's /api/blueprints): a look is its stock creature wearing it, named after it,
 *  as the Things tool places one. */
export function mixEntry(b) {
    return {
        blueprint: b.resref,
        label: b.name,
        ...(b.thing?.name && { name: b.thing.name }),
        ...(b.thing?.fields && { fields: structuredClone(b.thing.fields) }),
        share: DEFAULT_SHARE,
    };
}

/** The edit a Creatures stroke makes (commands.js): Shift's `erase`, or the mix at the panel's density, at most CREATURE_CAP. */
export function creatureCommand(erase, radius, density = +$('scatterCreatureDensity').value) {
    return {
        type: 'stroke',
        tool: 'scatter',
        kind: 'creature',
        radius,
        erase,
        seed: newSeed(),
        density: Math.min(density, CREATURE_DENSITY_MAX),
        cap: CREATURE_CAP,
        creatures: erase ? [] : [...creatureMix.values()].map(c => structuredClone(c)),
        points: [],
    };
}

let seq = 0;
/** Fills the list with the creatures matching the search box. */
async function search() {
    const mine = ++seq,
        q = $('scatterCreatureSearch').value.trim();
    const res = await api(`/api/blueprints?kind=creature&q=${encodeURIComponent(q)}&limit=60`);
    const list = res.ok ? ((await json(res)).blueprints ?? []) : [];
    const why = res.ok ? '' : await failure(res);
    if (mine !== seq) return;
    const box = $('scatterCreatureResults');
    box.replaceChildren(
        ...list.map(b => {
            const e = el(
                'button',
                { type: 'button', className: 'bp' },
                el(
                    'span',
                    { className: 'txt' },
                    el('b', { textContent: b.name }),
                    el('small', {
                        textContent:
                            b.source === 'look'
                                ? `look · on a stock ${b.resref}`
                                : `${b.resref}${b.source === 'game' ? ' · stock' : b.source === 'mine' ? ' · mine' : ''}`,
                    }),
                ),
            );
            e.dataset.key = keyOf(b);
            e.onclick = () => {
                const k = keyOf(b);
                if (creatureMix.has(k)) creatureMix.delete(k);
                else creatureMix.set(k, mixEntry(b));
                mark();
            };
            return e;
        }),
    );
    if (!list.length) box.textContent = why || (q ? 'Nothing matches.' : 'Nothing found.');
    mark();
}

/** Marks the results in the mix, and lists the mix with each one's share. */
function mark() {
    for (const b of $('scatterCreatureResults').children) b.classList?.toggle('active', creatureMix.has(b.dataset.key));
    const list = $('scatterCreatureShares'),
        keys = [...creatureMix.keys()];
    list.hidden = !keys.length;
    $('scatterCreatureSharesNote').hidden = keys.length < 2;
    const percents = sharePercents(keys.map(k => creatureMix.get(k).share));
    list.replaceChildren(
        ...keys.map((k, n) => {
            const c = creatureMix.get(k);
            const box = el('input', { type: 'number', min: '0', max: '1000', step: '1', value: String(c.share) });
            box.setAttribute('aria-label', `${c.label}'s share`);
            box.oninput = () => {
                const v = Number(box.value);
                if (!Number.isFinite(v) || v < 0) return;
                c.share = v;
                const now = sharePercents([...creatureMix.values()].map(x => x.share));
                for (const [j, out] of [...list.querySelectorAll('output')].entries()) out.textContent = `${now[j]}%`;
            };
            const remove = el('button', { type: 'button', className: 'share-remove', textContent: '×', title: 'Take it out of the mix' });
            remove.onclick = () => {
                creatureMix.delete(k);
                mark();
            };
            return el(
                'div',
                { className: 'share-row' },
                el('span', { className: 'share-name', textContent: c.label, title: `${c.label} (${c.blueprint})` }),
                box,
                el('output', { textContent: `${percents[n]}%` }),
                remove,
            );
        }),
    );
}

/** Shows the panel in mode `m` ('models' or 'creatures'). */
function setMode(m) {
    mode = m;
    for (const b of $('scatterMode').children) {
        b.classList.toggle('active', b.dataset.mode === m);
        b.setAttribute('aria-pressed', String(b.dataset.mode === m));
    }
    $('scatterPanel').classList.toggle('creatures', m === 'creatures');
    $('scatterCreatures').hidden = m !== 'creatures';
    if (m === 'creatures' && !$('scatterCreatureResults').childElementCount) search();
}

/** What a Creatures stroke's points changed, said once its cap is reached. `stroke.placed` counts them. */
export function creaturesPlaced(stroke, r) {
    const was = stroke.placed ?? 0;
    stroke.placed = was + (r?.things?.length ?? 0);
    if (stroke.placed >= CREATURE_CAP && was < CREATURE_CAP)
        say(`A stroke places at most ${CREATURE_CAP} creatures: let go and drag again for more.`);
}

/** Sets up the Creatures mode of the Scatter panel. */
export function initCreatureMix() {
    for (const b of $('scatterMode').children) b.onclick = () => setMode(b.dataset.mode);
    let soon = 0;
    $('scatterCreatureSearch').oninput = () => {
        clearTimeout(soon);
        soon = setTimeout(search, 250);
    };
    const d = $('scatterCreatureDensity');
    d.max = String(CREATURE_DENSITY_MAX);
    d.value = String(CREATURE_DENSITY);
    const show = () => {
        $('scatterCreatureDensityOut').textContent = `${d.value} per 100 m²`;
    };
    d.oninput = show;
    show();
}
