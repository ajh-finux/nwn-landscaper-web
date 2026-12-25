// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

// The host is still the sole authority: history is derived from successful
// commands and the engine-authenticated contributor, never from guest carries.
// Reuse upstream's sparse sample revert for independent terrain. Coupled edits
// (groups, curves, layers, water, resources) use an exact atomic before/after
// guard until their ownership-aware three-way reverts are implemented.
import { fromBase64, same, UNDO_STEPS } from './area.js';
import { carryChange, flip, revert } from './revert.js';
import { guardLayerCommand } from './authoring-tools.js';
import { isWaterfallCommand, flipWaterfall } from './shared-waterfalls.js';

const NONEDIT = new Set(['presence', 'camera', 'select', 'focus', 'check', 'checkpoint']);
const BUDGET = 64 << 20;
const bits = a => new Uint32Array(a.buffer, a.byteOffset, a.length);
const bytes = value => new TextEncoder().encode(JSON.stringify(value)).byteLength;
const gridKeys = ['h', 'm', 'b', 'ch'];

function snapshot(area) {
    area.band?.sync(area);
    return { ...area.sharedSnapshot(), bandFirst: area.band?.first, bandLegacy: area.band?.legacy };
}

function equalArray(a, b) {
    if (a.length !== b.length) return false;
    const x = a instanceof Float32Array ? bits(a) : a;
    const y = b instanceof Float32Array ? bits(b) : b;
    return x.every((v, i) => v === y[i]);
}

function equalBand(area, a, b) {
    if (!a || !b) return a === b;
    if (a.h.length !== b.h.length || !area.band) return false;
    const ah = bits(a.h),
        bh = bits(b.h);
    for (let k = 0; k < ah.length; k++) {
        if (area.band.inArea(k % area.band.nx, Math.floor(k / area.band.nx), area)) continue;
        if (ah[k] !== bh[k] || a.m[k] !== b.m[k] || a.b[k] !== b.b[k]) return false;
    }
    return true;
}

function equalSnapshot(area, a, b) {
    return (
        a.chNull === b.chNull &&
        same(a.meta, b.meta) &&
        gridKeys.every(k => equalArray(a[k], b[k])) &&
        equalBand(area, a.band, b.band) &&
        a.bandFirst === b.bandFirst &&
        a.bandLegacy === b.bandLegacy
    );
}

function weight(s) {
    let n = bytes(s.meta) + gridKeys.reduce((sum, k) => sum + s[k].byteLength, 0);
    if (s.band) for (const k of ['h', 'm', 'b']) n += s.band[k].byteLength;
    // Account conservatively for the referenced first-fill arrays too.
    for (const record of [s.bandFirst?.made, s.bandFirst?.from])
        for (const v of Object.values(record ?? {})) if (ArrayBuffer.isView(v)) n += v.byteLength;
    return n;
}

function makeEntry(area, cmd, before, after) {
    if (equalSnapshot(area, before, after)) return null;
    // No generated height ownership, water-source dependencies or metadata
    // change may enter this sparse path. Other commands remain atomic.
    if (
        cmd.type === 'terrain' &&
        !before.meta.paintCurves?.length &&
        !before.meta.water?.length &&
        same(before.meta, after.meta) &&
        before.chNull === after.chNull &&
        ['m', 'b', 'ch'].every(k => equalArray(before[k], after[k])) &&
        equalBand(area, before.band, after.band) &&
        before.bandFirst === after.bandFirst &&
        before.bandLegacy === after.bandLegacy
    ) {
        const carry = carryChange(area, { grids: before });
        if (carry?.grid?.h && !carry.grid.p && !carry.grid.c) {
            return { kind: 'height', carry, guard: before.meta, size: bytes(carry) + bytes(before.meta) };
        }
    }
    return { kind: 'atomic', before, after, size: weight(before) + weight(after) };
}

function requireExpectedHeights(area, grid) {
    const mask = fromBase64(grid.h.mask);
    const u = fromBase64(grid.h.a);
    const expected = new Uint32Array(u.buffer, u.byteOffset, u.byteLength / 4);
    const h = bits(area.heights);
    const { i0, i1, j0, j1 } = grid.rect;
    let n = 0;
    for (let j = j0, k = 0; j <= j1; j++)
        for (let i = i0; i <= i1; i++, k++)
            if ((mask[k >> 3] >> (k & 7)) & 1)
                if (h[j * area.nx + i] !== expected[n++]) throw new Error('A later edit overlaps your terrain; nothing was undone');
    if (n !== expected.length) throw new Error('Invalid retained undo history');
}

export class ParticipantHistory {
    constructor({ limit = UNDO_STEPS, budget = BUDGET } = {}) {
        this.limit = limit;
        this.budget = budget;
        this.clear();
    }
    clear() {
        this.entries = [];
        this.order = 0;
    }
    discard(contributor) {
        this.entries = this.entries.filter(e => e.contributor !== contributor);
    }
    run(doc, contributor, command, legacySource = null) {
        if (NONEDIT.has(command.type)) return doc.apply(command, legacySource);
        if (typeof contributor !== 'string' || !contributor) throw new Error('Authenticated contributor required');
        const area = doc.area;
        if (command.type === 'undo' || command.type === 'redo') {
            const undo = command.type === 'undo';
            const own = this.entries.filter(e => e.contributor === contributor && e.undone === !undo);
            const entry = undo ? own.at(-1) : own.reduce((a, e) => (!a || e.undoOrder > a.undoOrder ? e : a), null);
            if (!entry) throw new Error('No retained ' + command.type + ' step of your own');
            const restore = a => {
                if (entry.kind === 'height') {
                    guardLayerCommand(doc, { type: 'terrain' });
                    if (!same(a.sharedSnapshot().meta, entry.guard))
                        throw new Error('Terrain dependencies changed since your edit; nothing was undone');
                    const carry = undo ? entry.carry : flip(entry.carry);
                    requireExpectedHeights(a, carry.grid);
                    const outcome = revert(a, carry);
                    if (outcome.kept || !outcome.done) throw new Error('Undo conflict; nothing was changed');
                } else {
                    const expected = undo ? entry.after : entry.before;
                    const target = undo ? entry.before : entry.after;
                    if (!equalSnapshot(a, snapshot(a), expected))
                        throw new Error('A later edit changed this map; this coupled undo must remain atomic');
                    a.restoreShared(target);
                    if (a.band) {
                        a.band.first = target.bandFirst;
                        a.band.legacy = target.bandLegacy;
                    }
                }
            };
            const result = entry.kind === 'waterfall'
                ? doc.applyWaterfallChange(undo ? flipWaterfall(entry.change) : entry.change)
                : doc.apply({ type: command.type }, null, restore);
            if (result.changed) {
                entry.undone = undo;
                if (undo) entry.undoOrder = ++this.order;
            }
            return result;
        }
        const waterfall = isWaterfallCommand(command);
        const before = waterfall ? null : snapshot(area);
        const result = doc.apply(command, legacySource);
        if (!result.changed) return result;
        try {
            const change = waterfall ? structuredClone(result.patch.waterfallChange) : null;
            const entry = waterfall ? { kind: 'waterfall', change, size: bytes(change) } : makeEntry(area, command, before, snapshot(area));
            if (!entry) return result;
            this.entries = this.entries.filter(e => !(e.contributor === contributor && e.undone));
            if (entry.size > this.budget || this.limit < 1) {
                // A barrier prevents silently skipping a large unretained own edit.
                this.discard(contributor);
                return { ...result, historyWarning: 'Edit exceeds retained participant undo budget; your earlier steps were cleared' };
            }
            this.entries.push({ ...entry, contributor, undone: false });
            while (this.entries.length > this.limit || this.entries.reduce((n, e) => n + e.size, 0) > this.budget) this.entries.shift();
        } catch (err) {
            // The edit already succeeded; history bookkeeping must not turn
            // that acknowledged edit into a failed receipt.
            this.discard(contributor);
            return { ...result, historyWarning: 'Could not retain participant undo: ' + err.message };
        }
        return result;
    }
}
