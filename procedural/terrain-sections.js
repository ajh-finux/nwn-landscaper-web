// SPDX-License-Identifier: MIT
import { sampleRoute, splineSegments, isTerrainRoute } from './route-spline.js';
import { routeSections, assertTerrainSectionsSupported } from './route-sections.js';

const EPS = 1e-7;
const fail = (ok, message) => {
    if (!ok) throw new Error(message);
};
const clamp = (v, min, max) => Math.min(max, Math.max(min, v));

// Old design records never silently become generation commands.
export const supportsGeneration = route =>
    isTerrainRoute(route) ||
    (!!route && ['forest-edge', 'cliff'].includes(route.kind) && route.properties?.terrainGeneration?.version === 1);
export const canConfigureGeneration = route => isTerrainRoute(route) || (!!route && ['forest-edge', 'cliff'].includes(route.kind));

function profile(route, section) {
    const p = section.properties;
    const kind = route.kind;
    const result = {
        width: p.width,
        depth: p.depth ?? route.properties.depthM ?? 1,
        crown: p.crown ?? route.properties.crownM ?? 0.03,
        side: p.side ?? 'both',
        height: p.height ?? 4,
        falloff: p.falloff ?? 1,
        density: p.density ?? 0.5,
        blocking: p.blocking ?? false,
    };
    fail(Number.isFinite(result.width) && result.width > 0 && result.width <= 100, 'Invalid terrain section width');
    if (kind === 'forest-edge' || kind === 'cliff') {
        fail(
            Number.isFinite(result.height) &&
                result.height >= 0 &&
                result.height <= 100 &&
                Number.isFinite(result.falloff) &&
                result.falloff >= 0 &&
                result.falloff <= 100 &&
                Number.isFinite(result.density) &&
                result.density >= 0 &&
                result.density <= 1 &&
                ['left', 'right', 'both'].includes(result.side) &&
                typeof result.blocking === 'boolean',
            'Invalid forest/cliff section profile',
        );
    }
    return result;
}
export function sectionReach(route, p) {
    return ['forest-edge', 'cliff'].includes(route.kind) && p.side !== 'both' ? p.width : p.width / 2;
}
export function routeReach(route) {
    return Math.max(...routeSections(route).map(s => sectionReach(route, profile(route, s))));
}
export const filledRoute = route => ['forest-edge', 'cliff'].includes(route.kind) && route.properties?.terrainGeneration?.filled === true;

// Sample the original cubic with its complete control hull. A property
// break must not recompute auto handles at a sliced spline endpoint.
export function terrainSegments(route) {
    assertTerrainSectionsSupported(route);
    const sections = routeSections(route);
    const spline = route.properties.spline;
    const result = [];
    const push = (points, section) => {
        const p = profile(route, section);
        for (let i = 1; i < points.length; i++) {
            fail(result.length < 16383, 'Section sampling exceeds route vertex limit');
            result.push({ a: points[i - 1], b: points[i], sectionId: section.id, profile: p, reach: sectionReach(route, p) });
        }
    };
    if (!route.properties.sections || !spline) {
        push(sampleRoute(route), sections[0]);
    } else {
        const cubics = splineSegments(spline);
        const index = new Map(spline.anchors.map((a, i) => [a.id, i]));
        const toleranceWidth = Math.min(route.width, ...sections.map(s => s.properties.width));
        for (const section of sections) {
            for (let i = index.get(section.startAnchorId); i < index.get(section.endAnchorId); i++) {
                const [a, b, c, d] = cubics[i];
                const start = { ...spline.anchors[i], outgoing: { x: b[0] - a[0], y: b[1] - a[1] } };
                const end = { ...spline.anchors[i + 1], incoming: { x: c[0] - d[0], y: c[1] - d[1] } };
                push(
                    sampleRoute({ width: toleranceWidth, properties: { spline: { type: 'cubic-bezier', anchors: [start, end] } } }),
                    section,
                );
            }
        }
    }
    if (filledRoute(route)) {
        fail(sections.length === 1 && result.length >= 2, 'Filled forest/cliff requires at least three nodes and one section');
        const a = result.at(-1).b,
            b = result[0].a;
        if (Math.hypot(a[0] - b[0], a[1] - b[1]) > EPS) push([a, b], sections[0]);
        fail(result.length <= 2048, 'Filled outline exceeds 2048 segments');
        const cross = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
        let area = 0;
        for (const [i, s] of result.entries()) {
            area += s.a[0] * s.b[1] - s.b[0] * s.a[1];
            for (let j = i + 2; j < result.length; j++) {
                if (i === 0 && j === result.length - 1) continue;
                const t = result[j];
                const ab =
                    Math.max(s.a[0], s.b[0]) >= Math.min(t.a[0], t.b[0]) &&
                    Math.max(t.a[0], t.b[0]) >= Math.min(s.a[0], s.b[0]) &&
                    Math.max(s.a[1], s.b[1]) >= Math.min(t.a[1], t.b[1]) &&
                    Math.max(t.a[1], t.b[1]) >= Math.min(s.a[1], s.b[1]);
                fail(
                    !ab || cross(s.a, s.b, t.a) * cross(s.a, s.b, t.b) > 0 || cross(t.a, t.b, s.a) * cross(t.a, t.b, s.b) > 0,
                    'Filled outline self-intersects',
                );
            }
        }
        fail(Math.abs(area) > EPS, 'Filled outline has no area');
    }
    return result;
}

// Tie-break independent of traversal direction, including curved corner
// side tests where equally close segments have different tangents.
export function terrainSegmentBefore(a, b) {
    if (a.sectionId !== b.sectionId) return a.sectionId < b.sectionId;
    const key = s => [JSON.stringify(s.a.slice(0, 2)), JSON.stringify(s.b.slice(0, 2))].sort().join(':');
    return key(a) < key(b);
}
export function projectTerrainSegment(x, y, s) {
    const dx = s.b[0] - s.a[0],
        dy = s.b[1] - s.a[1];
    const length = Math.hypot(dx, dy);
    fail(length > EPS, 'Degenerate terrain segment');
    const t = clamp(((x - s.a[0]) * dx + (y - s.a[1]) * dy) / (length * length), 0, 1);
    const d = Math.hypot(x - s.a[0] - t * dx, y - s.a[1] - t * dy);
    const signed = (dx * (y - s.a[1]) - dy * (x - s.a[0])) / length;
    return { d, t, signed };
}
export function inFilledOutline(x, y, segments) {
    let inside = false;
    for (const { a, b } of segments) {
        if (a[1] > y !== b[1] > y && x < a[0] + ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1])) inside = !inside;
    }
    return inside;
}
export function insideTerrain(route, segment, hit, filled) {
    if (filled) return true;
    if (hit.d > segment.reach + EPS) return false;
    if (!['forest-edge', 'cliff'].includes(route.kind)) return true;
    return segment.profile.side === 'both' || (segment.profile.side === 'left' ? hit.signed >= -EPS : hit.signed <= EPS);
}
export function cliffDelta(segment, distance, filled) {
    const { height, falloff } = segment.profile;
    if (filled) return height * (falloff === 0 ? 1 : clamp(distance / falloff, 0, 1));
    return height * (falloff === 0 ? 1 : clamp((segment.reach - distance) / Math.min(falloff, segment.reach), 0, 1));
}

// A deterministic integer hash, independent of area iteration/order.
export function forestRandom(id, i, j, channel = 0) {
    let h = 2166136261;
    for (const c of id + ':' + i + ':' + j + ':' + channel) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
    h ^= h >>> 16;
    h = Math.imul(h, 0x7feb352d);
    h ^= h >>> 15;
    return (h >>> 0) / 4294967296;
}

const blueprintName = v => typeof v === 'string' && /^[a-z0-9_]{1,16}$/.test(v);
const hash = v => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v);
const object = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const clone = v => JSON.parse(JSON.stringify(v));
const modelName = v => typeof v === 'string' && /^[A-Za-z0-9_:@. -]{1,160}$/.test(v);
const appearanceRow = v => Number.isInteger(v) && v >= 0 && v <= 65535;
const same = (a, b) => {
    if (a === b) return true;
    if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false;
    const keys = Object.keys(a);
    return keys.length === Object.keys(b).length && keys.every(k => Object.hasOwn(b, k) && same(a[k], b[k]));
};

// Source identity, not model-name similarity, establishes the blueprint.
// The native writer must still resolve and verify that UTP in its target.
export function forestModels(areas) {
    const models = new Map();
    const ambiguous = new Set();
    for (const a of areas) {
        if (!hash(a.source?.sha256) || a.extensions?.proceduralDetail?.level === 'overview') continue;
        for (const f of a.features) {
            const p = f.properties,
                q = f.provenance;
            if (
                f.kind !== 'placeable' ||
                q?.owner === 'procedural-generation' ||
                f.geometry?.type !== 'Point' ||
                !object(p) ||
                !q ||
                p.proceduralForest
            )
                continue;
            const key = JSON.stringify([a.id, f.id]);
            if (models.has(key)) {
                ambiguous.add(key);
                continue;
            }
            const evidence = { key, areaId: a.id, featureId: f.id, sourceSha256: a.source.sha256 };
            if (['thing', 'things'].includes(q.collection)) {
                if (
                    p.kind !== 'placeable' ||
                    !blueprintName(p.blueprint) ||
                    (p.resref !== undefined && p.resref !== p.blueprint) ||
                    !Number.isSafeInteger(p.id) ||
                    p.id < 0 ||
                    !Number.isSafeInteger(q.index) ||
                    q.index < 0 ||
                    q.originalId !== p.id ||
                    (p.fields !== undefined && !object(p.fields)) ||
                    (p.scale !== undefined && p.scale !== 1)
                )
                    continue;
                // The saved Thing is an explicit blueprint reference. Model/row
                // are optional evidence, never invented for a bare blueprint.
                if ((p.model !== undefined || p.appearance !== undefined) && !(modelName(p.model) && appearanceRow(p.appearance))) continue;
                models.set(key, {
                    ...evidence,
                    collection: 'thing',
                    index: q.index,
                    originalId: p.id,
                    blueprint: p.blueprint,
                    blueprintSource: 'saved-thing-blueprint',
                    fields: clone(p.fields ?? {}),
                    ...(p.model === undefined ? {} : { model: p.model, appearance: p.appearance }),
                    scale: 1,
                    solid: p.solid !== false,
                    collisionEvidence: 'blueprint-model-native-verification-required',
                });
                continue;
            }
            if (['original', 'originals'].includes(q.collection)) {
                // /api/originals resref is TemplateResRef; its preview is the
                // actual instance appearance, which can differ from the UTP.
                const raw = q.source,
                    preview = p.preview;
                const retained = a.extensions?.originalPlacements;
                const records = Array.isArray(retained) ? retained : retained?.originals;
                if (
                    !object(raw) ||
                    !Array.isArray(records) ||
                    !Number.isSafeInteger(q.index) ||
                    q.index < 0 ||
                    !same(records[q.index], raw) ||
                    records.filter(g => g.key === raw.key).length !== 1 ||
                    q.key !== raw.key ||
                    p.key !== raw.key ||
                    raw.kind !== 'placeable' ||
                    p.kind !== 'placeable' ||
                    !blueprintName(raw.resref) ||
                    p.resref !== raw.resref ||
                    (p.blueprint !== undefined && p.blueprint !== raw.resref) ||
                    (raw.blueprint !== undefined && raw.blueprint !== raw.resref) ||
                    !object(preview) ||
                    preview.error !== undefined ||
                    !same(preview, raw.preview) ||
                    preview.source !== 'instance appearance in imported hak/TLK context' ||
                    !modelName(preview.model) ||
                    p.model !== preview.model ||
                    raw.model !== preview.model ||
                    !appearanceRow(preview.appearance) ||
                    (p.appearance !== undefined && p.appearance !== preview.appearance) ||
                    (raw.appearance !== undefined && raw.appearance !== preview.appearance) ||
                    !object(p.fields) ||
                    !object(raw.fields)
                )
                    continue;
                const originalSource = a.extensions?.originalsSource;
                if (originalSource !== undefined && !hash(originalSource.sha256)) continue;
                if (originalSource === undefined && !hash(a.extensions?.regionSource?.convertedSha256)) continue;
                models.set(key, {
                    ...evidence,
                    collection: 'original',
                    index: q.index,
                    originalKey: raw.key,
                    blueprint: raw.resref,
                    blueprintSource: 'original-template-resref',
                    model: preview.model,
                    appearance: preview.appearance,
                    preview: clone(preview),
                    fields: clone(p.fields),
                    originalFields: clone(raw.fields),
                    ...(originalSource ? { originalsSha256: originalSource.sha256 } : {}),
                    scale: 1,
                    solid: p.solid !== false,
                    collisionEvidence: 'blueprint-model-native-verification-required',
                });
                continue;
            }
            // Legacy model-only exemplars retain the existing preview contract;
            // they require an independent explicit blueprint mapping to stage.
            if (
                !['object', 'objects'].includes(q.collection) ||
                !modelName(p.model) ||
                !appearanceRow(p.appearance) ||
                (p.solid !== undefined && typeof p.solid !== 'boolean') ||
                !Number.isFinite(p.scale ?? 1) ||
                (p.scale ?? 1) < 0.1 ||
                (p.scale ?? 1) > 5
            )
                continue;
            models.set(key, { ...evidence, model: p.model, appearance: p.appearance, solid: p.solid ?? true, scale: p.scale ?? 1 });
        }
    }
    return [...models.values()].filter(m => !ambiguous.has(m.key)).sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
}
