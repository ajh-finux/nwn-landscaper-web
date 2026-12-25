// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

// Prepare and validate semantic edits before taking an undo step. The host uses
// the editor's own terrain, water and entrance algorithms; guests apply patches.
import { groupPose, requireWholeGroups, stableIdentity } from './persistent-groups.js';
import { hasLeanVars, readLeanVars, readTiltVars } from './palisade-lean.js';
import { stamp, roomRect, cutRoom, rampPlan, cutRamp, descentPlan, cutDescent } from './tools.js';
import { carve, fitInTile } from './entrance.js';
import { prepareCurve } from './paint-curve.js';
import { prepareRoadConversion } from './road-conversion.js';
import { TILE, setWalkTop } from './area.js';
import { preparePull } from './reshape.js';
import { prepareMonolithCircle } from './monolith-circle.js';
import { prepareWallAccessory } from './wall-accessories.js';
import { StrokePaint } from './blend.js';
import { pickWeighted } from './commands.js';
import { streamWater } from './streams.js';
import { prepareBuildingCommand } from './landscaper-building-placement.js';
const clone = x => structuredClone(x);
export function number(x, lo, hi, label) {
    if (!Number.isFinite(x) || x < lo || x > hi) throw new Error(`${label}: expected ${lo} to ${hi}`);
    return x;
}
const text = (x, max, label) => {
    if (typeof x !== 'string' || x.length > max || Array.from(x).some(c => c.charCodeAt(0) < 32 && c !== '\n' && c !== '\t'))
        throw new Error(`invalid ${label}`);
    return x;
};
function data(value, label) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${label}: expected an object`);
    const raw = JSON.stringify(value);
    if (raw.length > 65536 || /"(?:__proto__|constructor|prototype)"\s*:/.test(raw)) throw new Error(`${label}: invalid or too large`);
    return clone(value);
}
const bool = (v, label) => {
    if (typeof v !== 'boolean') throw new Error(`invalid ${label}`);
    return v;
};
function point(a, p) {
    if (!p) throw new Error('point required');
    return { x: number(p.x, 0, a.sizeX, 'east'), y: number(p.y, 0, a.sizeY, 'north') };
}
function texture(a, id) {
    if (id == null) return undefined;
    text(id, 64, 'texture');
    if (!/^[a-zA-Z0-9_:@.-]+$/.test(id) || !a.canPaint(id)) throw new Error('invalid texture or full palette');
    return () => a.materialIndex(id);
}
const paintIndex = fn => fn?.();
function variables(vars) {
    if (!Array.isArray(vars) || vars.length > 256) throw new Error('variables need a list of at most 256 entries');
    for (const v of vars) {
        data(v, 'variable');
        text(v.name, 32, 'variable name');
        if (!['int', 'float', 'string'].includes(v.type)) throw new Error('invalid variable type');
        if (v.type === 'string') text(v.value, 4096, 'variable value');
        else number(v.value, -2147483648, 2147483647, 'variable value');
    }
}
function stock(list, key) {
    if (list === null) return;
    if (!Array.isArray(list) || list.length > 200) throw new Error(`invalid ${key} list`);
    for (const item of list) {
        data(item, key);
        if (!/^[a-zA-Z0-9_]{1,16}$/.test(item.resref)) throw new Error('invalid stock resref');
        if (key === 'equipment') text(item.slot, 32, 'equipment slot');
        if ('infinite' in item) bool(item.infinite, 'infinite stock');
    }
}
function fields(a, raw, kind) {
    const o = data(raw, 'properties');
    const allowed =
        kind === 'object'
            ? ['model', 'appearance', 'x', 'y', 'z', 'bearing', 'scale', 'solid', 'baked', 'name', 'tag', 'walkTop', 'walkSurface']
            : [
                  'kind',
                  'blueprint',
                  'x',
                  'y',
                  'z',
                  'bearing',
                  'name',
                  'tag',
                  'outline',
                  'vars',
                  'fields',
                  'scripts',
                  'inventory',
                  'equipment',
                  'creatures',
              ];
    for (const k of Object.keys(o)) if (!allowed.includes(k)) throw new Error(`unsupported ${kind} property: ${k}`);
    for (const k of ['x', 'y']) if (k in o) number(o[k], 0, k === 'x' ? a.sizeX : a.sizeY, k);
    if ('z' in o) number(o.z, -1000, 1000, 'height');
    if ('bearing' in o) number(o.bearing, -Math.PI * 2, Math.PI * 2, 'bearing');
    if ('scale' in o) number(o.scale, 0.1, 5, 'scale');
    if ('appearance' in o) number(o.appearance, 0, 65535, 'appearance');
    for (const k of ['solid', 'baked', 'walkTop']) if (k in o) bool(o[k], k);
    for (const k of ['name', 'tag', 'blueprint', 'model']) if (k in o) text(o[k], k === 'name' ? 256 : 160, k);
    if ('walkSurface' in o && !['stone', 'wood', 'dirt', 'grass', 'carpet', 'metal', 'sand', 'snow'].includes(o.walkSurface))
        throw new Error('invalid walk surface');
    if ('model' in o && !/^[a-zA-Z0-9_:@. -]+$/.test(o.model)) throw new Error('invalid model');
    if ('blueprint' in o && !/^[a-zA-Z0-9_]{0,16}$/.test(o.blueprint)) throw new Error('invalid blueprint resref');
    if ('kind' in o && !['creature', 'waypoint', 'trigger', 'sound', 'encounter', 'store', 'item', 'door', 'placeable'].includes(o.kind))
        throw new Error('invalid thing kind');
    if ('outline' in o) {
        if (!Array.isArray(o.outline) || o.outline.length < 3 || o.outline.length > 128) throw new Error('outline needs 3–128 points');
        for (const p of o.outline) {
            if (!Array.isArray(p) || p.length !== 2) throw new Error('invalid outline point');
            point(a, { x: p[0], y: p[1] });
        }
    }
    if ('vars' in o) variables(o.vars);
    if ('fields' in o) data(o.fields, 'fields');
    if ('scripts' in o) {
        data(o.scripts, 'scripts');
        for (const value of Object.values(o.scripts)) text(value, 16, 'script resref');
    }
    for (const key of ['inventory', 'equipment', 'creatures']) if (key in o) stock(o[key], key);
    return o;
}
// Keep normal editing and movement. Only introduction or alteration of
// the reserved authored angle requires the disposable target grant.
function guardLeanVars(doc, next, before = {}) {
    if (!hasLeanVars(next) && !hasLeanVars(before)) return;
    const angle = readLeanVars(next),
        old = readLeanVars(before);
    const tilt = readTiltVars(next),
        oldTilt = readTiltVars(before);
    if (((angle !== null && angle !== old) || (tilt !== null && tilt !== oldTilt)) && doc.leanOptions?.leanQualified !== true)
        throw new Error('Authored lean requires the qualified native rotation and restore contract');
}
export function prepareEdit(doc, c) {
    if (['building-place', 'building-remove'].includes(c.type)) return prepareBuildingCommand(doc.area, c);
    if (c.type === 'create' && c.kind === 'thing' && Object.hasOwn(c, 'wallAccessory')) return prepareWallAccessory(doc, c);
    if (c.type === 'create' && c.kind === 'thing' && c.monolithCircle) return prepareMonolithCircle(doc, c.monolithCircle);
    if (c.type === 'shapePaint') throw new Error('Immediate polygon fill is local-only; use Draw Shape in a shared session');
    const a = doc.area;
    if (c.type === 'brush' && ['delete', 'repaint'].includes(c.curve?.action)) {
        if (
            c.tool !== 'paint' ||
            Object.keys(c).some(k => !['type', 'tool', 'curve'].includes(k)) ||
            Object.keys(c.curve).some(k => !['action', 'id', 'base', 'version'].includes(k))
        )
            throw new Error(`Invalid curve ${c.curve.action} command`);
        return prepareCurve(a, c);
    }
    if (c.type === 'brush' && ['pullRoad', 'pullStream'].includes(c.tool)) {
        if (c.tool === 'pullStream') {
            const p = point(a, c.from),
                { i, j } = a.sampleAt(p.x, p.y);
            const body = a.bodyAt(i, j);
            if (streamWater(a, body)) throw new Error('Use the saved Draw curve to move its generated water.');
            const owner = body?.authoringCurveId;
            if (owner) {
                const kind = a.paintCurves.find(curve => curve.id === owner)?.featureKind;
                const label = kind === 'lake' ? 'lake outline' : kind === 'coastline' ? 'coastline spline' : 'stream spline';
                throw new Error('Use the saved ' + label + ' anchors to move its generated water.');
            }
        }
        return preparePull(a, c);
    }
    if (c.type === 'water') {
        const p = point(a, c),
            { i, j } = a.sampleAt(p.x, p.y),
            body = a.bodyAt(i, j);
        if (streamWater(a, body)) throw new Error('Edit or delete the saved Draw curve to change its generated water.');
        const owner = a.paintCurves.find(
            curve =>
                ['stream', 'lake', 'coastline'].includes(curve.generation?.kind) &&
                (curve.id === body?.authoringCurveId || curve.generation.heights.some(([k]) => k === j * a.nx + i)),
        );
        if (body?.authoringCurveId || owner) {
            const label =
                owner?.featureKind === 'lake' ? 'lake outline' : owner?.featureKind === 'coastline' ? 'coastline spline' : 'stream spline';
            throw new Error('Edit or delete the saved ' + label + ' to change its generated water.');
        }
        if (c.action === 'remove') {
            if (!body) throw new Error('no water at this point');
            return () => {
                a.water = a.water.filter(b => b !== body);
            };
        }
        if (c.action !== 'set') throw new Error('water action must be set or remove');
        const level = number(c.level, -1000, 1000, 'water level');
        const ground = a.heights[(body?.j ?? j) * a.nx + (body?.i ?? i)];
        if (level < ground + 0.05) throw new Error('water level must be at least 0.05 m above its seed ground');
        if (body && body.level === level) return Object.assign(() => {}, { noop: true });
        return () => {
            if (body) body.level = level;
            else a.water.push({ i, j, level, id: a.newWaterId() });
        };
    }
    if (c.type === 'brush') {
        if (!['raise', 'lower', 'smooth', 'flatten', 'paint', 'dig'].includes(c.tool)) throw new Error('invalid brush tool');
        number(c.radius, 0.5, 50, 'radius');
        number(c.strength, 0, 1, 'strength');
        if (c.conversion != null) {
            if (c.tool !== 'paint') throw new Error('Road conversion needs the paint tool');
            return prepareRoadConversion(a, c.conversion);
        }
        if (c.curve != null) {
            const index = texture(a, c.texture);
            if (c.tool !== 'paint' || !index) throw new Error('A curve needs a paint texture');
            return prepareCurve(a, c, index);
        }
        if (!Array.isArray(c.points) || !c.points.length || c.points.length > 64) throw new Error('1–64 points required');
        let extent = 0;
        for (let k = 0; k < c.points.length; k++) {
            point(a, c.points[k]);
            number(c.points[k].dt, 0.001, 0.1, 'seconds');
            if (k) extent += Math.hypot(c.points[k].x - c.points[k - 1].x, c.points[k].y - c.points[k - 1].y);
        }
        number(extent, 0, 64, 'stroke extent');
        if (c.tool === 'dig' && !a.enclosed()) throw new Error('Dig requires a cave or interior');
        if (c.tool === 'dig' && c.radius < 3) throw new Error('Dig radius must be at least 3 m');
        const level = ['flatten', 'dig'].includes(c.tool) ? number(c.level, -1000, 1000, 'floor level') : undefined;
        if (c.flattenProfile != null && (c.tool !== 'flatten' || c.flattenProfile !== 'level-core-v1')) throw new Error('invalid flatten profile');
        const tex = texture(a, c.texture);
        if (c.tool === 'paint' && !tex) throw new Error('Paint needs a texture');
        const softness = c.tool === 'paint' ? number(c.softness ?? 0, 0, 1, 'softness') : 0;
        return () => {
            const index = paintIndex(tex);
            const painter = softness > 0 ? new StrokePaint(a) : null;
            const band = a.band,
                bandPainter = band && softness > 0 ? new StrokePaint(band) : null;
            for (const p of c.points) {
                stamp(a, c.tool, p.x, p.y, c.radius, c.strength, p.dt, level, index, softness, painter, c.flattenProfile);
                if (!band || c.tool === 'dig') continue;
                if (p.x - c.radius > 0 && p.y - c.radius > 0 && p.x + c.radius < a.sizeX && p.y + c.radius < a.sizeY) continue;
                band.sync(a);
                stamp(band, c.tool, p.x + band.offset, p.y + band.offset, c.radius, c.strength, p.dt, level, index, softness, bandPainter, c.flattenProfile);
            }
            band?.sync(a);
        };
    }
    if (['room', 'ramp', 'descent'].includes(c.type)) {
        const from = point(a, c.from),
            to = point(a, c.to);
        if (c.type !== 'ramp' && !a.enclosed()) throw new Error('Rooms and descents require a cave or interior');
        const tex = texture(a, c.texture);
        if (c.type === 'room') {
            const level = number(c.level, -1000, 1000, 'floor level'),
                rect = roomRect(from, to, a.sizeX, a.sizeY);
            return () => cutRoom(a, rect, level, paintIndex(tex));
        }
        if (c.type === 'ramp') {
            number(c.width, 6, 50, 'ramp width');
            if (c.rise != null) number(c.rise, -1000, 1000, 'rise');
            if (c.step != null) number(c.step, 0.05, 2, 'stair step');
            const plan = rampPlan(a, from, to, { rise: c.rise ?? null, keepWalkable: c.keepWalkable !== false });
            return () => cutRamp(a, plan, c.width, c.step ?? null, c.carve === true);
        }
        number(c.floors, 2, 16, 'floors');
        if (!Number.isInteger(c.floors)) throw new Error('floors must be integer');
        number(c.drop, 0.1, 100, 'floor drop');
        number(c.clearance, 2, 20, 'headroom');
        const plan = descentPlan(a, from, to, { floors: c.floors, drop: c.drop, flip: c.flip === true });
        if (plan.error) throw new Error(plan.error);
        return () => {
            a.clearance = c.clearance;
            cutDescent(a, plan, paintIndex(tex));
        };
    }
    if (c.type === 'scatter') {
        const p = point(a, c);
        number(c.radius, 0.5, 50, 'radius');
        if (c.action === 'remove')
            return () => {
                a.objects = a.objects.filter(o => Math.hypot(o.x - p.x, o.y - p.y) > c.radius);
            };
        if (c.action !== 'add') throw new Error('invalid scatter action');
        number(c.count, 1, 100, 'count');
        number(c.seed, 0, 4294967295, 'seed');
        if (!Number.isInteger(c.count) || !Number.isInteger(c.seed)) throw new Error('count and seed must be integers');
        number(c.spacing, 0.1, 25, 'spacing');
        number(c.minScale, 0.1, 5, 'minimum scale');
        number(c.maxScale, c.minScale, 5, 'maximum scale');
        if (!Array.isArray(c.models) || !c.models.length || c.models.length > 32) throw new Error('scatter needs 1–32 models');
        const mix = c.models.map(raw => {
            const { share, ...properties } = data(raw, 'scatter model');
            const model = fields(a, properties, 'object');
            return share === undefined ? model : { ...model, share: number(share, 0, 1000, 'scatter share') };
        });
        if (mix.some(o => !o.model)) throw new Error('scatter model required');
        let seed = c.seed >>> 0;
        const random = () => {
            seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
            return seed / 4294967296;
        };
        const added = [];
        for (let k = 0; k < c.count * 20 && added.length < c.count; k++) {
            const angle = random() * Math.PI * 2,
                distance = c.radius * Math.sqrt(random());
            const x = p.x + Math.cos(angle) * distance,
                y = p.y + Math.sin(angle) * distance;
            if (x < 0.5 || y < 0.5 || x > a.sizeX - 0.5 || y > a.sizeY - 0.5) continue;
            if ([...a.objects, ...added].some(o => Math.hypot(o.x - x, o.y - y) < c.spacing)) continue;
            const sample = a.sampleAt(x, y);
            if (c.avoidSteep !== false && (!a.walkable(sample.i, sample.j) || a.depth(sample.i, sample.j) > 0)) continue;
            const model = { ...pickWeighted(mix, random()) };
            delete model.share;
            added.push({
                ...model,
                x,
                y,
                z: a.heightAt(x, y),
                scale: c.minScale + random() * (c.maxScale - c.minScale),
                bearing: random() * Math.PI * 2,
                baked: true,
                solid: c.solid !== false,
            });
        }
        return () => {
            for (const o of added) a.objects.push({ ...o, id: a.nextObjectId++ });
        };
    }
    if (c.type === 'create') {
        if (!['object', 'thing'].includes(c.kind)) throw new Error('create kind must be object or thing');
        const o = fields(a, c.properties, c.kind);
        point(a, o);
        if (c.kind === 'object' && !o.model) throw new Error('model required');
        if (c.kind === 'thing' && !o.kind) throw new Error('thing kind required');
        if (c.kind === 'thing') guardLeanVars(doc, o);
        return () => {
            const id = c.kind === 'object' ? a.nextObjectId++ : a.nextThingId++;
            const target = c.kind === 'object' ? a.objects : a.things;
            target.push({
                bearing: 0,
                ...(c.kind === 'object' ? { scale: 1, solid: true, baked: true } : { blueprint: '', vars: [], fields: {} }),
                ...o,
                id,
                z: o.z ?? a.heightAt(o.x, o.y),
            });
            if (c.kind === 'object') {
                const placed = target.at(-1);
                setWalkTop(placed, placed.baked !== false && !!placed.walkTop, placed.walkSurface);
            }
        };
    }
    if (c.type === 'restore' || c.type === 'revert') {
        const key = typeof c.identity === 'string' && c.identity.startsWith('original:') ? c.identity.slice(9) : null;
        if (!key || !doc.originals.some(o => o.key === key)) throw new Error('original object not found');
        if (c.type === 'restore')
            return () => {
                a.originals.removed = a.originals.removed.filter(k => k !== key);
            };
        if (c.part !== 'properties') requireWholeGroups(a, [c.identity]);
        if (!['movement', 'properties', 'all'].includes(c.part)) throw new Error('revert part must be movement, properties or all');
        return () => {
            if (c.part !== 'properties') delete a.originals.moved[key];
            if (c.part !== 'movement') delete a.originals.edited[key];
        };
    }
    if (c.type === 'remove') {
        if (Object.hasOwn(c, 'mapCreated') && c.mapCreated !== a.created) throw new Error('Map changed; reselect before removing');
        let targets;
        if (Object.hasOwn(c, 'members')) {
            if (Object.hasOwn(c, 'identity') || !Array.isArray(c.members) || !c.members.length || c.members.length > 1024)
                throw new Error('Remove needs 1–1024 selected objects');
            const all = new Map(),
                seen = new Set();
            for (const o of doc.objects()) {
                if (all.has(o.identity)) throw new Error('Ambiguous stable identity in this area');
                all.set(o.identity, o);
            }
            targets = Array.from(c.members, m => {
                if (!stableIdentity(m?.identity) || seen.has(m.identity)) throw new Error('Invalid or duplicate removal identity');
                seen.add(m.identity);
                const o = all.get(m.identity);
                if (!o) throw new Error('Selected object is missing; reselect before removing');
                const expected = m.expected,
                    actual = groupPose(o);
                if (
                    !expected ||
                    typeof expected !== 'object' ||
                    Array.isArray(expected) ||
                    Object.keys(expected).length !== Object.keys(actual).length ||
                    Object.keys(actual).some(k => expected[k] !== actual[k])
                )
                    throw new Error('Selected object changed; reselect before removing');
                return o;
            });
        } else targets = [doc.find(c.identity)];
        const ids = new Set(targets.map(o => o.identity));
        return () => {
            for (const o of targets) if (o.identity.startsWith('original:')) a.originals.removed.push(o.key);
            a.objects = a.objects.filter(o => !ids.has(`object:${o.id}`));
            a.things = a.things.filter(o => !ids.has(`thing:${o.id}`));
            // Explicit removal also removes membership, not the other objects.
            // A saved group needs at least two members; Undo restores both.
            a.groups = (a.groups ?? []).flatMap(g => {
                if (!g.members.some(id => ids.has(id))) return [g];
                const members = g.members.filter(id => !ids.has(id));
                return members.length >= 2 ? [{ ...g, members }] : [];
            });
        };
    }
    if (c.type === 'edit') {
        const object = doc.find(c.identity);
        const kind = object.identity.startsWith('object:') ? 'object' : 'thing';
        const props = fields(a, c.properties, kind);
        if (kind === 'thing' && (Object.hasOwn(props, 'vars') || Object.hasOwn(props, 'blueprint') || Object.hasOwn(props, 'kind')))
            guardLeanVars(doc, { ...object, ...props }, object);
        if (['x', 'y', 'z', 'bearing', 'outline', 'scale'].some(k => Object.hasOwn(props, k))) requireWholeGroups(a, [object.identity]);
        if (object.identity.startsWith('original:'))
            return () => {
                const movement = {},
                    edits = {};
                for (const [key, value] of Object.entries(props))
                    (['x', 'y', 'z', 'bearing', 'outline'].includes(key) ? movement : edits)[key] = value;
                a.originals.moved[object.key] = { ...a.originals.moved[object.key], ...movement };
                a.originals.edited[object.key] = { ...a.originals.edited[object.key], ...edits };
            };
        const target = (kind === 'object' ? a.objects : a.things).find(o => o.id === object.id);
        if (props.fields) props.fields = { ...target.fields, ...props.fields };
        if (!props.outline && target.outline && ('x' in props || 'y' in props))
            props.outline = target.outline.map(([x, y]) => [x + (props.x ?? target.x) - target.x, y + (props.y ?? target.y) - target.y]);
        return () => {
            Object.assign(target, props);
            if (kind === 'object' && ['baked', 'walkTop', 'walkSurface'].some(k => k in props))
                setWalkTop(target, target.baked !== false && !!target.walkTop, target.walkSurface);
        };
    }
    if (c.type === 'entrance') {
        const old = a.entrances.find(e => e.id === c.id);
        if (c.action === 'remove') {
            if (!old) throw new Error('entrance not found');
            return () => {
                a.entrances = a.entrances.filter(e => e.id !== c.id);
            };
        }
        if (!['create', 'update'].includes(c.action)) throw new Error('invalid entrance action');
        if (c.action === 'update' && !old) throw new Error('entrance not found');
        const e = { ...old, ...data(c.properties, 'entrance') };
        for (const key of Object.keys(e))
            if (!['id', 'x', 'y', 'dir', 'width', 'depth', 'floor', 'rock', 'target', 'link', 'name'].includes(key))
                throw new Error('unsupported entrance field');
        point(a, e);
        number(e.dir, -Math.PI * 2, Math.PI * 2, 'direction');
        number(e.width, 2.5, 8, 'width');
        number(e.depth, 1, 8, 'depth');
        number(e.floor, -1000, 1000, 'floor');
        for (const key of ['target', 'link', 'name']) if (key in e) text(e[key], 160, key);
        const tex = texture(a, e.rock);
        if (old && !Object.keys(c.properties).some(k => ['x', 'y', 'dir', 'width', 'depth', 'floor', 'rock'].includes(k)))
            return () => {
                Object.assign(old, e, { id: old.id });
            };
        fitInTile(e, TILE, a.sizeX, a.sizeY);
        return () => {
            e.id = old?.id ?? a.newEntranceId();
            if (old) a.entrances = a.entrances.filter(x => x !== old);
            a.entrances.push(e);
            carve(a, e, paintIndex(tex));
        };
    }
    if (c.type === 'properties') {
        const props = data(c.properties, 'area properties');
        for (const key of Object.keys(props))
            if (!['atmosphere', 'settings', 'shadow', 'clearance', 'roof', 'module'].includes(key))
                throw new Error(`unsupported area property: ${key}`);
        if ('shadow' in props) number(props.shadow, 0, 1, 'shadow');
        if ('roof' in props) number(props.roof, -1000, 1000, 'roof');
        if ('clearance' in props && props.clearance !== null) number(props.clearance, 2, 20, 'headroom');
        if (('roof' in props || 'clearance' in props) && !a.enclosed()) throw new Error('ceiling requires a cave or interior');
        if ('module' in props && !/^[a-zA-Z0-9_]{1,16}$/.test(props.module)) throw new Error('invalid module resref');
        if ('settings' in props) {
            const settings = data(props.settings, 'settings');
            for (const [key, value] of Object.entries(settings)) {
                if (key === 'vars') variables(value);
                else if (['scripts', 'weather', 'music', 'ambient'].includes(key)) {
                    data(value, key);
                    for (const v of Object.values(value)) key === 'scripts' ? text(v, 16, 'script') : number(v, -1000000, 1000000, key);
                } else if (['name', 'tag', 'comments'].includes(key)) text(value, key === 'comments' ? 4096 : 256, key);
                else if (key === 'noRest') bool(value, key);
                else if (['pvp', 'spot', 'listen', 'loadScreen', 'skyBox'].includes(key)) number(value, -127, 65535, key);
                else throw new Error(`unsupported setting: ${key}`);
            }
            props.settings = { ...(a.settings || {}), ...settings };
        }
        if ('atmosphere' in props) {
            const patch = data(props.atmosphere, 'atmosphere');
            const at = { ...a.atmosphere, ...patch };
            if (!['cycle', 'day', 'night'].includes(at.time)) throw new Error('invalid sky time');
            number(at.fogClip, 1, 9999, 'fog distance');
            const optional = ['sky', 'skyRow', 'water', 'grass', 'ground', 'download'];
            for (const key of Object.keys(patch))
                if (!['preset', 'time', 'fogClip', 'sun', 'moon', ...optional].includes(key)) throw new Error('invalid atmosphere field');
            if ('preset' in patch) text(patch.preset, 64, 'preset');
            // The two sky selectors are alternatives. A null optional field
            // explicitly clears it; omission retains an existing value.
            if (patch.sky != null && 'sky' in patch) {
                if (typeof patch.sky !== 'string' || !/^[a-zA-Z0-9_-]{1,64}$/.test(patch.sky)) throw new Error('invalid sky id');
                if (patch.skyRow != null && 'skyRow' in patch) throw new Error('choose one sky');
                delete at.skyRow;
            }
            if (patch.skyRow != null && 'skyRow' in patch) {
                if (!Number.isInteger(patch.skyRow)) throw new Error('invalid sky row');
                number(patch.skyRow, 0, 65535, 'sky row');
                delete at.sky;
            }
            if (patch.water != null && 'water' in patch) {
                const water = data(patch.water, 'water look');
                if (
                    Object.keys(water).some(k => !['texture', 'tint'].includes(k)) ||
                    typeof water.texture !== 'string' ||
                    !/^[a-zA-Z0-9_]{1,16}$/.test(water.texture) ||
                    ('tint' in water && !/^#[0-9a-fA-F]{6}$/.test(water.tint))
                )
                    throw new Error('invalid water look');
            }
            if (patch.grass != null && 'grass' in patch) {
                const grass = data(patch.grass, 'grass');
                if (Object.keys(grass).some(k => !['on', 'density', 'height'].includes(k))) throw new Error('invalid grass field');
                bool(grass.on, 'grass on');
                number(grass.density, 0, 100, 'grass density');
                number(grass.height, 0, 10, 'grass height');
            }
            if (patch.ground != null && 'ground' in patch && patch.ground !== 'blended') throw new Error('invalid ground mode');
            if (patch.download != null && 'download' in patch && patch.download !== 'smaller') throw new Error('invalid download mode');
            for (const key of optional) if (patch[key] === null) delete at[key];
            for (const side of ['sun', 'moon']) {
                at[side] = { ...a.atmosphere[side], ...data(at[side], side) };
                for (const key of Object.keys(at[side]))
                    if (!['ambient', 'diffuse', 'fog', 'fogAmount', 'shadows'].includes(key)) throw new Error('invalid sky field');
                for (const key of ['ambient', 'diffuse', 'fog'])
                    if (!/^#[0-9a-fA-F]{6}$/.test(at[side][key])) throw new Error('invalid sky colour');
                number(at[side].fogAmount, 0, 1000, 'fog amount');
                bool(at[side].shadows, 'sky shadows');
            }
            props.atmosphere = at;
        }
        return () => Object.assign(a, props);
    }
    return null;
}
