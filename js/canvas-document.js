// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

// The same bounded semantic commands for human pointers and AI. Only the host
// calls apply(); guests receive its patches, including authenticated participant undo.
import { guardLayerCommand, prepareLayerEdit } from './authoring-tools.js';
import { relinquishGeneratedHeights } from './authoring-generation.js';
import { stamp } from './tools.js';
import { watchCurves } from './roads.js';
import { releaseStreams } from './streams.js';
import { terrainStanding, followTerrain, terrainOriginalAnchors } from './footing.js';
import { prepareEdit } from './canvas-edits.js';
import { buildingPlacementKey, readBuildingPlacements } from './landscaper-building-placement.js';
import { prepareSplineCullEdit } from './spline-cull-edit.js';
import { isWaterfallCommand, prepareWaterfall, planWaterfallChange, waterfallVersion } from './shared-waterfalls.js';
import { prepareLegacyPurge } from './legacy-purge.js';
import { prepareGroupMove } from './group-move.js';
import { leanTargetOptions } from './lean-capability.js';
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
// Contiguous changed samples of the band's exterior only. The interior is
// derived from the ordinary area patch and must not be transmitted twice.
function bandPatch(a, before) {
    const b = a.band,
        runs = [];
    if (!b || !before) return runs;
    let run = null;
    for (let j = 0, k = 0; j < b.ny; j++)
        for (let i = 0; i < b.nx; i++, k++) {
            if (b.inArea(i, j, a) || (b.heights[k] === before.h[k] && b.materials[k] === before.m[k] && b.blend[k] === before.b[k])) {
                run = null;
                continue;
            }
            if (!run) {
                run = [k, [], [], []];
                runs.push(run);
            }
            run[1].push(b.heights[k]);
            run[2].push(b.materials[k]);
            run[3].push(b.blend[k]);
        }
    return runs;
}
const finite = (x, lo, hi, label) => {
    if (!Number.isFinite(x) || x < lo || x > hi) throw new Error(`${label}: expected ${lo} to ${hi}`);
    return x;
};
export class CanvasDocument {
    constructor(area, originals = [], leanOptions = undefined) {
        this.area = area;
        this.originals = originals;
        // Explicit injection is the isolated test seam. Production checks
        // the server-derived grant against the current target on each edit.
        const testOptions = leanOptions === undefined ? null : Object.freeze({ leanQualified: leanOptions.leanQualified === true, cedarPitchQualified: leanOptions.cedarPitchQualified === true });
        Object.defineProperty(this, 'leanOptions', {
            get: () => testOptions ?? Object.freeze(leanTargetOptions(this.area)),
        });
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
    apply(c, legacySource = null, historyRestore = null) {
        const a = this.area;
        if (!c || typeof c.type !== 'string') throw new Error('command type required');
        if (historyRestore && !['undo', 'redo'].includes(c.type)) throw new Error('invalid history operation');
        if (isWaterfallCommand(c)) return this.applyWaterfallChange(prepareWaterfall(a, c));
        if (a.canvas && (c.curve || c.conversion || c.legacyPurge || c.layerOperation || ['group', 'group-transform'].includes(c.type)))
            throw new Error('This edit requires a single area until multi-area piece metadata supports Finux edits.');
        guardLayerCommand(this, c);
        const culling = c.curve?.action === 'cullHandles';
        const layerEdit = culling ? prepareSplineCullEdit(this, c) : prepareLayerEdit(this, c);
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
        const edit = layerEdit ?? legacy?.edit ?? (c.type === 'group' ? preparePersistentGroup(this, c) : prepareEdit(this, c));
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
        // Settle the previous region step before capturing the command boundary.
        a.settle(a.undoStack.at(-1));
        const before = a.sharedSnapshot();
        const fillRelated =
            !!c.curve?.fill ||
            !!c.monolithCircle ||
            !!c.wallAccessory ||
            c.curve?.featureKind === 'palisade' ||
            before.curves.some(curve => curve.fill || curve.generation) ||
            (c.type === 'redo' && a.redoStack.at(-1)?.meta?.paintCurves?.some(curve => curve.fill || curve.generation)) ||
            (c.type === 'undo' && a.undoStack.at(-1)?.meta?.paintCurves?.some(curve => curve.fill || curve.generation));
        const rollback =
            layerEdit || fillRelated || !!a.curves?.length || c.type === 'brush' || c.type === 'undo' || c.type === 'redo'
                ? {
                      undo: structuredClone(a.undoStack),
                      redo: structuredClone(a.redoStack),
                      undoBase: structuredClone(a.undoBase),
                      bandBase: structuredClone(a.bandBase),
                      lastChange: a.lastChange,
                      nextObjectId: a.nextObjectId,
                      nextThingId: a.nextThingId,
                      entranceNextId: a.entranceNextId,
                      nextCurveId: a.nextCurveId,
                      bandFirst: a.band?.first,
                      bandLegacy: a.band?.legacy,
                  }
                : null;
        const restoreRejected = () => {
            a.restoreShared(before);
            if (a.band) {
                a.band.first = rollback.bandFirst;
                a.band.legacy = rollback.bandLegacy;
            }
            a.undoBase = rollback.undoBase;
            a.bandBase = rollback.bandBase;
            a.undoStack = rollback.undo;
            a.redoStack = rollback.redo;
            a.lastChange = rollback.lastChange;
            a.nextObjectId = rollback.nextObjectId;
            a.nextThingId = rollback.nextThingId;
            a.entranceNextId = rollback.entranceNextId;
            a.nextCurveId = rollback.nextCurveId;
        };
        const painting = c.type === 'brush' && c.tool === 'paint' && !legacy;
        const undoBeforePaint = painting ? a.undoStack.slice() : null;
        const redoBeforePaint = a.redoStack;
        const movingGround = ['brush', 'terrain'].includes(c.type) && ['raise', 'lower', 'smooth', 'flatten', 'dig'].includes(c.tool);
        const standing = movingGround ? terrainStanding(a, terrainOriginalAnchors(this.originals)) : null;
        let changed = true;
        if (historyRestore) {
            // Only the host's authenticated receipt history supplies this callback.
            // Never deserialize a carried revert supplied by a participant.
            try {
                a.beginStroke();
                historyRestore(a);
            } catch (err) {
                restoreRejected();
                throw err;
            }
        } else if (c.type === 'undo') changed = a.undo();
        else if (c.type === 'redo') changed = a.redo();
        else {
            a.beginStroke();
            const watch = !culling && a.curves?.length ? watchCurves(a) : null;
            try {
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
            } finally {
                watch?.done();
            }
            if (!culling && a.curves?.length) releaseStreams(a);
        }
        if (!changed) return { changed: false };
        if (standing) followTerrain(a, standing);
        if (a.authoringLayers && !['undo', 'redo'].includes(c.type)) {
            const assignments = a.authoringLayers.assignments.filter(
                x =>
                    x.areaId !== undefined ||
                    !['objects', 'things'].includes(x.collection) ||
                    !before.meta[x.collection].some(o => o.id === x.id) ||
                    a[x.collection].some(o => o.id === x.id),
            );
            if (assignments.length !== a.authoringLayers.assignments.length) a.authoringLayers = { ...a.authoringLayers, assignments };
        }
        if (!layerEdit && !['undo', 'redo'].includes(c.type)) relinquishGeneratedHeights(a, before.h, before.curves);
        a.noteChange(before);
        const rect = a.lastChange.rect,
            bandRuns = bandPatch(a, before.band),
            legacyCurvesChanged = JSON.stringify(a.curves) !== JSON.stringify(before.meta.curves);
        if (painting && !layerEdit) {
            if (
                !rect &&
                !bandRuns.length &&
                !legacyCurvesChanged &&
                a.palette.length === before.meta.palette.length &&
                a.paintCurves === before.curves
            ) {
                a.undoStack = undoBeforePaint;
                a.redoStack = redoBeforePaint;
                return { changed: false };
            }
        } else a.floodWater();
        // Material-only edits do not need to resend a rectangle of unchanged floats.
        // This keeps a full 320 m × 320 m filled lot well within the relay limit.
        const sendHeights = !fillRelated || !!a.lastChange.heights;
        const heights = [],
            materials = [],
            blend = [],
            chasm = [];
        let blendChanged = false,
            chasmChanged = false;
        if (rect)
            for (let j = rect.j0; j <= rect.j1; j++)
                for (let i = rect.i0; i <= rect.i1; i++) {
                    const k = j * a.nx + i;
                    if (sendHeights) heights.push(a.heights[k]);
                    materials.push(a.materials[k]);
                    blend.push(a.blend[k]);
                    chasm.push(a.chasm?.[k] ?? 0);
                    blendChanged ||= a.blend[k] !== before.b[k];
                    chasmChanged ||= chasm.at(-1) !== before.ch[k];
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
                ...(blendChanged ? { blend } : {}),
                ...(bandRuns.length ? { bandRuns } : {}),
                ...(chasmChanged ? { chasm, chasmNull: a.chasm === null } : {}),
                palette: copy(a.palette),
                ...(JSON.stringify(a[buildingPlacementKey]) !== JSON.stringify(before.meta[buildingPlacementKey])
                    ? { [buildingPlacementKey]: copy(a[buildingPlacementKey]) } : {}),
                ...(a.paintCurves !== before.curves ? { paintCurves: a.paintCurves } : {}),
                ...(legacyCurvesChanged ? { curves: copy(a.curves), nextCurveId: a.nextCurveId } : {}),
                ...(JSON.stringify(a.authoringLayers) !== JSON.stringify(before.meta.authoringLayers)
                    ? { authoringLayers: copy(a.authoringLayers) }
                    : {}),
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
                ...(a.groupPolicy !== before.meta.groupPolicy ? { groupPolicy: a.groupPolicy } : {}),
            },
            object:
                c.type === 'move' && !group
                    ? this.find(object.identity)
                    : c.type === 'create'
                      ? this.find(`${c.kind}:${c.kind === 'object' ? a.nextObjectId - 1 : a.nextThingId - 1}`)
                      : undefined,
        };
        if (
            rollback &&
            (historyRestore ||
                layerEdit ||
                fillRelated ||
                legacyCurvesChanged ||
                blendChanged ||
                bandRuns.length ||
                JSON.stringify(a.authoringLayers) !== JSON.stringify(before.meta.authoringLayers))
        ) {
            try {
                const { patch, ...receipt } = result;
                assertFillPayload(a.toJSON({ exactObjects: true }), patch, receipt);
            } catch (err) {
                // No result/patch has escaped. Restore the entire pre-command state
                // and the exact undo/redo boundary, including monotonic counters.
                restoreRejected();
                throw err;
            }
        }
        return result;
    }
    // Only the host's validated command or retained participant history calls
    // this method. Guests receive the exact, metadata-only patch instead.
    applyWaterfallChange(change) {
        const a = this.area;
        guardLayerCommand(this, { type: 'properties', waterfall: {} });
        const plan = planWaterfallChange(a, change);
        if (!plan.changed) return { changed: false };
        const patch = { waterfallChange: copy(change), nextCurveId: plan.nextCurveId };
        const receipt = { changed: true, waterfall: { id: change.id, version: waterfallVersion(change.after) } };
        const snapshot = a.toJSON({ exactObjects: true });
        if (plan.curves.length) snapshot.curves = plan.curves;
        else delete snapshot.curves;
        snapshot.nextCurveId = plan.nextCurveId;
        // Preflight even the first fall, before creating any undo boundary.
        assertFillPayload(snapshot, patch, receipt);
        a.beginStroke();
        a.curves = plan.curves;
        a.nextCurveId = plan.nextCurveId;
        a.lastChange = { rect: null, heights: null, entrances: [], shadow: false };
        return { ...receipt, patch };
    }
    patch(p) {
        const a = this.area;
        if (Object.hasOwn(p, 'waterfallChange')) {
            const plan = planWaterfallChange(a, p.waterfallChange, true);
            if (p.nextCurveId !== plan.nextCurveId) throw new Error('Waterfall patch counter mismatch; resync required.');
            if (!plan.changed) return;
            a.curves = plan.curves;
            a.nextCurveId = plan.nextCurveId;
            a.lastChange = { rect: null, heights: null, entrances: [], shadow: false };
            return;
        }
        const buildingPlacements = Object.hasOwn(p, buildingPlacementKey)
            ? readBuildingPlacements(p, { width: a.sizeX, height: a.sizeY }) : null;
        const before = a.sharedSnapshot();
        if (p.rect) {
            if (p.chasm) a.chasm ??= new Uint8Array(a.heights.length);
            let k = 0;
            for (let j = p.rect.j0; j <= p.rect.j1; j++)
                for (let i = p.rect.i0; i <= p.rect.i1; i++) {
                    if (p.heights) a.heights[j * a.nx + i] = p.heights[k];
                    if (p.materials) a.materials[j * a.nx + i] = p.materials[k];
                    if (p.blend) a.blend[j * a.nx + i] = p.blend[k];
                    if (p.chasm) a.chasm[j * a.nx + i] = p.chasm[k];
                    k++;
                }
        }
        if (p.chasmNull) a.chasm = null;
        if (p.bandRuns && a.band) {
            for (const [start, heights, materials, blend] of p.bandRuns) {
                a.band.heights.set(heights, start);
                a.band.materials.set(materials, start);
                a.band.blend.set(blend, start);
            }
        }
        for (const key of [
            'palette',
            'paintCurves',
            'curves',
            'nextCurveId',
            'authoringLayers',
            'groups',
            'groupPolicy',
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
        if (buildingPlacements !== null) a[buildingPlacementKey] = buildingPlacements;
        a.noteChange(before);
        a.floodWater();
    }
}
