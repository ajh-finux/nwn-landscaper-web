// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The Scatter tool: a mix of placeables, picked in its panel, strewn under the brush at a density and a range of sizes (Shift
// clears them). The stroke itself is strokes.js's; this file makes its edit, which commands.js applies.

import { $, el, say } from './dom.js';
import { QUICK, models, modelResults, fillSources, searchSoon, appearanceOf } from './place.js';
import { GROUPS } from './models.js';
import { baseOf, firmUnder } from './footing.js';
import { edit } from './edits.js';
import { carryOutward, REACH } from './carry.js';
import { saveSoon } from './save.js';

/** What app.js gives this file (initScatter): `area()`, `readOnly()`, `busy()` (a stroke under way) and `view`. */
let ctx = null;

/** The models in the mix: name → its share (how often it is picked against the others'; DEFAULT_SHARE when added). */
export const scatterMix = new Map();
export const DEFAULT_SHARE = 10;

/** Each share as a whole percentage of the mix's total (0 when the total is 0), for the panel. */
export function sharePercents(shares) {
    const total = shares.reduce((a, b) => a + b, 0);
    return shares.map(v => (total > 0 ? Math.round((100 * v) / total) : 0));
}

let scatterShown = null;
/** Fills the Scatter panel with the models matching its search box (rocks when empty), unless they already show. */
export async function showScatterables() {
    const query = $('scatterSearch').value.trim() || 'rock';
    const source = $('scatterFrom').value;
    if (scatterShown?.query === query && scatterShown.source === source) return;
    scatterShown = { query, source };
    const pick = model => {
        if (scatterMix.has(model)) scatterMix.delete(model);
        else scatterMix.set(model, DEFAULT_SHARE);
        markMix();
    };
    await modelResults($('scatterResults'), query, pick, { source, count: $('scatterCount'), shown: markMix, first: scatterMix });
    fillSources($('scatterFrom'));
    markMix();
}
function markMix() {
    for (const b of $('scatterResults').children) b.classList.toggle('active', scatterMix.has(b.dataset.model));
    showShares();
}

/** The mix's list under the sliders: each model with its share, and the share as a percentage of them all. */
function showShares() {
    const list = $('scatterShares');
    const names = [...scatterMix.keys()];
    list.hidden = names.length < 2;
    $('scatterSharesNote').hidden = names.length < 2;
    const percents = sharePercents(names.map(n => scatterMix.get(n)));
    list.replaceChildren(
        ...names.map((name, k) => {
            const box = el('input', { type: 'number', min: '0', max: '1000', step: '1', value: String(scatterMix.get(name)) });
            box.setAttribute('aria-label', `${models.nameOf(name)}'s share`);
            box.oninput = () => {
                const v = Number(box.value);
                if (!Number.isFinite(v) || v < 0) return;
                scatterMix.set(name, v);
                const now = sharePercents([...scatterMix.values()]);
                for (const [j, out] of [...list.querySelectorAll('output')].entries()) out.textContent = `${now[j]}%`;
            };
            const remove = el('button', { type: 'button', className: 'share-remove', textContent: '×', title: 'Take it out of the mix' });
            remove.onclick = () => {
                scatterMix.delete(name);
                markMix();
            };
            return el(
                'div',
                { className: 'share-row' },
                el('span', { className: 'share-name', textContent: models.nameOf(name), title: `${models.nameOf(name)} (${name})` }),
                box,
                el('output', { textContent: `${percents[k]}%` }),
                remove,
            );
        }),
    );
}

/** Whether the ground under object `o`'s base suits it (footing.js firmUnder), from its model's `flat`. */
export function groundSuits(area, o, flat) {
    return firmUnder(area, o, baseOf(flat));
}

/** The edit a scatter stroke makes (commands.js), from the panel: Shift's `erase`, or the mix's models (`flats`: [model, flat]
 *  read when the stroke began, each object in before the next try checks the spacing), at the panel's density and sizes. */
export function scatterCommand(erase, flats, radius) {
    return {
        type: 'stroke',
        tool: 'scatter',
        radius,
        erase,
        seed: newSeed(),
        density: +$('scatterDensity').value,
        min: +$('scatterMin').value,
        max: +$('scatterMax').value,
        ...(+$('scatterLean').value && { lean: (+$('scatterLean').value * Math.PI) / 180 }),
        steep: $('scatterSteep').checked,
        solid: $('scatterSolid').checked,
        models: flats.map(([model, flat]) => ({
            model,
            appearance: appearanceOf(model),
            base: baseOf(flat),
            share: scatterMix.get(model) ?? DEFAULT_SHARE,
        })),
        points: [],
    };
}

/** A new command's seed for what it does at random. */
export const newSeed = () => Math.floor(Math.random() * 2 ** 31);

/** Draws what a scatter stroke's points changed (commands.js applyStrokePoints). */
export function showScatter(r) {
    for (const o of r?.added ?? []) ctx.view.addObject(o);
    if (r?.removed.length) ctx.view.removeObjects(new Set(r.removed));
}

/** A group's chip makes the mix: a few of each kind of the group's plants (models.js groupMix), in place of the mix there was; they
 *  lead the results. */
function mixGroup(chip) {
    const mix = models.groupMix(GROUPS[chip], $('scatterFrom').value);
    if (!mix.length) return;
    scatterMix.clear();
    for (const m of mix) scatterMix.set(m, DEFAULT_SHARE);
    say(
        `The mix: ${mix.length} ${chip}, a few of each kind (no cacti or reeds: their own chip or a search finds them). Click one to take it out or add another.`,
    );
}

/** "Carry the scenery outward": the band filled with scenery like that near the area's edge (carry.js), one undo step. */
async function carryScenery() {
    const area = ctx.area();
    if (!area || ctx.readOnly() || ctx.busy()) return;
    if (!area.band) {
        say('A cave or an interior has no band of scenery past its edge.');
        return;
    }
    const names = [...new Set(area.objects.filter(o => !o.model.startsWith('@import:')).map(o => o.model))];
    const flats = new Map(
        (
            await Promise.all(
                names.map(m =>
                    models.flat(m).then(
                        f => [m, f],
                        () => null,
                    ),
                ),
            )
        ).filter(Boolean),
    );
    if (area !== ctx.area()) return;
    const added = carryOutward(area, flats);
    if (!added.length) {
        say(`Nothing to carry: nothing stands within ${REACH} m of the area's edge, or the band there is steep or under water.`);
        return;
    }
    let id = area.nextObjectId;
    for (const o of added) o.id = id++;
    ctx.view.addObjects(edit(area, { type: 'add', list: 'objects', values: added }).added);
    saveSoon();
    say(
        `${added.length} objects on the band, like those within ${REACH} m of the edge: the game shows them past the edge, never in the way. Undo takes them all back.`,
    );
}

/** Sets up the Scatter panel. */
export function initScatter(c) {
    ctx = c;
    $('scatterCarry').onclick = carryScenery;
    for (const q of QUICK) {
        const b = document.createElement('button');
        b.type = 'button';
        b.textContent = q;
        b.onclick = async () => {
            $('scatterSearch').value = q;
            if (GROUPS[q]) {
                // The mix first, so its models lead the results.
                await models.load();
                await models.loadGroups();
                mixGroup(q);
                scatterShown = null;
            }
            await showScatterables();
        };
        $('scatterChips').appendChild(b);
    }
    $('scatterSearch').oninput = () => searchSoon(showScatterables);
    $('scatterFrom').onchange = showScatterables;
    const showScatterSliders = () => {
        $('scatterDensityOut').textContent = `${$('scatterDensity').value} per 100 m²`;
        $('scatterMinOut').textContent = `${Math.round($('scatterMin').value * 100)}%`;
        $('scatterMaxOut').textContent = `${Math.round($('scatterMax').value * 100)}%`;
        $('scatterLeanOut').textContent = `${$('scatterLean').value}°`;
    };
    for (const id of ['scatterDensity', 'scatterMin', 'scatterMax', 'scatterLean']) $(id).oninput = showScatterSliders;
    showScatterSliders();
}
