// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

// The same bounded semantic commands for human pointers and AI. Only the host
// calls apply(); guests receive its patches, including the outcome of global undo.
import { stamp } from './tools.js';
import { prepareEdit } from './canvas-edits.js';
import { prepareLegacyPurge } from './legacy-purge.js';
import { prepareGroupMove } from './group-move.js';
import { preparePersistentGroup, groupTransformCommand, requireWholeGroups, resolveGroupMembers } from './persistent-groups.js';
const copy = x => structuredClone(x);
// Match serve::body_max::AREA (ack, save, export). Leave room for relay
// sequence/result envelope. Measure UTF-8, not JS string length.
export const FILL_ACK_LIMIT = (8 << 20) - 1024;
export function assertFillPayload(snapshot, patch, result = {}) {
    const bytes = new TextEncoder().encode(JSON.stringify({ snapshot, patch, result })).byteLength;
    if (bytes > FILL_ACK_LIMIT)
        throw new Error('Filled curve edit exceeds the 8 MiB shared acknowledgement limit; reduce fragmented paint or map data first.');
}
const finite = (x, lo, hi, label) => {
    if (!Number.isFinite(x) || x < lo || x > hi) throw new Error(`${label}: expected ${lo} to ${hi}`);
    return x;
};
export class CanvasDocument {
    constructor(area, originals = []) {
        this.area = area;
        this.originals = originals;
    }
    objects() {
        const a = this.area;
        return [
            ...a.objects.map(o => ({ ...o, identity: `object:${o.id}`, name: o.name || o.model, kind: 'placeable' })),
            ...a.things.map(o => ({ ...o, identity: `thing:${o.id}`, name: o.name || o.tag || o.blueprint })),
            ...this.originals
                .filter(o => !a.originals.removed.includes(o.key))
                .map(o => {
                    const moved = a.originals.moved[o.key],
                        edited = a.originals.edited[o.key];
                    // Original outlines without a reshape override follow the
                    // original's current translated origin, just as ghosts() draws them.
                    const outline =
                        moved && !moved.outline && Array.isArray(o.outline) && Number.isFinite(moved.x) && Number.isFinite(moved.y)
                            ? o.outline.map(([x, y]) => [x + moved.x - o.x, y + moved.y - o.y])
                            : (moved?.outline ?? o.outline);
                    return {
                        ...o,
                        ...moved,
                        ...edited,
                        ...(outline !== undefined ? { outline } : {}),
                        fields: { ...o.fields, ...edited?.fields },
                        identity: `original:${o.key}`,
                    };
                }),
        ];
    }
    find(identity) {
        const all = this.objects();
        const exact = all.find(o => o.identity === identity);
        if (exact) return exact;
        const named = all.filter(o => [o.name, o.tag].some(n => n && n.toLowerCase() === identity?.toLowerCase()));
        if (named.length !== 1) throw new Error(named.length ? 'ambiguous name: use stable identity' : 'object not found');
        return named[0];
    }
    apply(c, legacySource = null) {
        const a = this.area;
        if (!c || typeof c.type !== 'string') throw new Error('command type required');
        const legacy = Object.hasOwn(c, 'legacyPurge') ? prepareLegacyPurge(a, c, legacySource) : null;
        if (legacy?.preview || legacy?.edit.noop) return { changed: false, legacyPurge: legacy.summary };
        if (c.type === 'select' || c.type === 'focus') return { changed: false, selection: this.find(c.identity) };
        if (c.type === 'camera') {
            for (const key of ['position', 'target']) {
                if (!Array.isArray(c[key]) || c[key].length !== 3) throw new Error('camera needs position and target');
                for (const n of c[key]) finite(n, -4000, 4000, 'camera coordinate');
            }
            return { changed: false, camera: { position: c.position, target: c.target } };
        }
        if (c.type === 'presence') {
            const cursor = c.cursor ? { x: finite(c.cursor.x, 0, a.sizeX, 'east'), y: finite(c.cursor.y, 0, a.sizeY, 'north') } : null;
            return {
                changed: false,
                cursor,
                selection: c.selection || null,
                tool: String(c.tool || '').slice(0, 40),
                radius: c.radius,
                strength: c.strength,
            };
        }
        if (c.type === 'check' || c.type === 'checkpoint') return { changed: false };
        const edit = legacy?.edit ?? (c.type === 'group' ? preparePersistentGroup(this, c) : prepareEdit(this, c));
        if (edit?.noop) return { changed: false };
        let object, group;
        if (c.type === 'group-transform') {
            const command = groupTransformCommand(this, c);
            group = prepareGroupMove(this, command, command);
            if (group.noop) return { changed: false };
        } else if (c.type === 'move') {
            if (Object.hasOwn(c, 'members')) {
                if (Array.isArray(c.members)) {
                    const ids = c.members.map(m => m?.identity);
                    requireWholeGroups(a, ids);
                    for (const g of a.groups ?? [])
                        if (g.members.some(id => ids.includes(id)))
                            resolveGroupMembers(
                                this,
                                g.members.map(id => c.members.find(m => m?.identity === id)),
                            );
                }
                group = prepareGroupMove(this, c);
                if (group.noop) return { changed: false };
            } else {
                object = this.find(c.identity);
                requireWholeGroups(a, [object.identity]);
                finite(c.x, 0, a.sizeX, 'east');
                finite(c.y, 0, a.sizeY, 'north');
                if (c.bearing != null) finite(c.bearing, -Math.PI * 2, Math.PI * 2, 'bearing');
            }
        } else if (c.type === 'terrain') {
            if (!['raise', 'lower', 'smooth'].includes(c.tool)) throw new Error('shared terrain supports Raise, Lower and Smooth');
            finite(c.radius, 0.5, 50, 'radius');
            finite(c.strength, 0, 1, 'strength');
            if (!Array.isArray(c.points) || !c.points.length || c.points.length > 64) throw new Error('1 to 64 points required');
            let extent = 0;
            for (let i = 0; i < c.points.length; i++) {
                const pt = c.points[i];
                finite(pt.x, 0, a.sizeX, 'east');
                finite(pt.y, 0, a.sizeY, 'north');
                finite(pt.dt, 0.001, 0.1, 'seconds per point');
                if (i) extent += Math.hypot(pt.x - c.points[i - 1].x, pt.y - c.points[i - 1].y);
            }
            finite(extent, 0, 64, 'stroke extent in metres');
        } else if (!edit && !['undo', 'redo'].includes(c.type)) throw new Error('unsupported shared command');
        const before = a.snapshot();
        const fillRelated =
            !!c.curve?.fill ||
            before.curves.some(curve => curve.fill) ||
            (c.type === 'redo' && a.redoStack.at(-1)?.curves?.some(curve => curve.fill)) ||
            (c.type === 'undo' && a.undoStack.at(-1)?.curves?.some(curve => curve.fill));
        const rollback = fillRelated
            ? {
                  undo: a.undoStack.slice(),
                  redo: a.redoStack.slice(),
                  lastChange: a.lastChange,
                  nextObjectId: a.nextObjectId,
                  nextThingId: a.nextThingId,
                  entranceNextId: a.entranceNextId,
              }
            : null;
        const painting = c.type === 'brush' && c.tool === 'paint' && !legacy;
        let changed = true;
        if (c.type === 'undo') changed = a.undo();
        else if (c.type === 'redo') changed = a.redo();
        else {
            if (!painting) a.beginStroke(before);
            if (edit) edit();
            else if (group) group.apply();
            else if (c.type === 'move') {
                const bearing = c.bearing ?? object.bearing ?? 0;
                if (object.identity.startsWith('original:')) {
                    const old = a.originals.moved[object.key] || {};
                    const dx = c.x - object.x,
                        dy = c.y - object.y;
                    a.originals.moved[object.key] = {
                        ...old,
                        x: c.x,
                        y: c.y,
                        bearing,
                        ...(object.outline ? { outline: object.outline.map(([x, y]) => [x + dx, y + dy]) } : {}),
                    };
                } else {
                    const list = object.identity.startsWith('object:') ? a.objects : a.things;
                    const o = list.find(o => o.id === object.id);
                    if (o.outline) o.outline = o.outline.map(([x, y]) => [x + c.x - o.x, y + c.y - o.y]);
                    if (Number.isFinite(o.z)) o.z += a.heightAt(c.x, c.y) - a.heightAt(o.x, o.y);
                    Object.assign(o, { x: c.x, y: c.y, bearing });
                }
            } else for (const pt of c.points) stamp(a, c.tool, pt.x, pt.y, c.radius, c.strength, pt.dt);
        }
        if (!changed) return { changed: false };
        a.noteChange(before);
        const rect = a.lastChange.rect;
        if (painting) {
            if (!rect && a.palette.length === before.p.length && a.paintCurves === before.curves) return { changed: false };
            a.beginStroke(before);
        } else a.floodWater();
        // Material-only edits do not need to resend a rectangle of unchanged floats.
        // This keeps a full 320 m × 320 m filled lot well within the relay limit.
        const sendHeights = !fillRelated || !!a.lastChange.heights;
        const heights = [],
            materials = [];
        if (rect)
            for (let j = rect.j0; j <= rect.j1; j++)
                for (let i = rect.i0; i <= rect.i1; i++) {
                    if (sendHeights) heights.push(a.heights[j * a.nx + i]);
                    materials.push(a.materials[j * a.nx + i]);
                }
        const updated = group ? new Map(this.objects().map(o => [o.identity, o])) : null;
        const result = {
            changed: true,
            ...(legacy ? { legacyPurge: legacy.summary } : {}),
            ...(group ? { objects: group.identities.map(identity => updated.get(identity)) } : {}),
            patch: {
                rect,
                ...(sendHeights ? { heights } : {}),
                materials,
                palette: copy(a.palette),
                ...(a.paintCurves !== before.curves ? { paintCurves: a.paintCurves } : {}),
                water: copy(a.water),
                entrances: copy(a.entrances),
                atmosphere: copy(a.atmosphere),
                settings: copy(a.settings),
                shadow: a.shadow,
                roof: a.roof,
                clearance: a.clearance,
                module: a.module,
                nextObjectId: a.nextObjectId,
                nextThingId: a.nextThingId,
                entranceNextId: a.entranceNextId,
                objects: copy(a.objects),
                things: copy(a.things),
                originals: copy(a.originals),
                groups: copy(a.groups ?? []),
            },
            object:
                c.type === 'move' && !group
                    ? this.find(object.identity)
                    : c.type === 'create'
                      ? this.find(`${c.kind}:${c.kind === 'object' ? a.nextObjectId - 1 : a.nextThingId - 1}`)
                      : undefined,
        };
        if (fillRelated) {
            try {
                const { patch, ...receipt } = result;
                assertFillPayload(a.toJSON(), patch, receipt);
            } catch (err) {
                // No result/patch has escaped. Restore the entire pre-command state
                // and the exact undo/redo boundary, including monotonic counters.
                a.restore(before);
                a.undoStack = rollback.undo;
                a.redoStack = rollback.redo;
                a.lastChange = rollback.lastChange;
                a.nextObjectId = rollback.nextObjectId;
                a.nextThingId = rollback.nextThingId;
                a.entranceNextId = rollback.entranceNextId;
                throw err;
            }
        }
        return result;
    }
    patch(p) {
        const a = this.area;
        const before = a.snapshot();
        if (p.rect) {
            let k = 0;
            for (let j = p.rect.j0; j <= p.rect.j1; j++)
                for (let i = p.rect.i0; i <= p.rect.i1; i++) {
                    if (p.heights) a.heights[j * a.nx + i] = p.heights[k];
                    if (p.materials) a.materials[j * a.nx + i] = p.materials[k];
                    k++;
                }
        }
        for (const key of [
            'palette',
            'paintCurves',
            'groups',
            'water',
            'entrances',
            'atmosphere',
            'settings',
            'shadow',
            'roof',
            'clearance',
            'module',
            'nextObjectId',
            'nextThingId',
            'entranceNextId',
        ])
            if (key in p) a[key] = copy(p[key]);
        a.objects = copy(p.objects);
        a.things = copy(p.things);
        a.originals = copy(p.originals);
        a.noteChange(before);
        a.floodWater();
    }
}
