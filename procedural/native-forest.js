// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

// Pure validation/materialization of regional forest placement intent. No model
// catalog lookup or collision-volume certification is implied by source evidence.
import { routeSections } from './route-sections.js';

const EPS = 1e-7;
const MAX_WORK = 32000000;
const MAX_PLACEMENTS = 8192;
const check = (ok, message) => {
    if (!ok) throw new Error(message);
};
const copy = value => JSON.parse(JSON.stringify(value));
const close = (a, b) => Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= EPS;
const hash = v => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v);
export const forestKind = kind => kind === 'forest-edge';
export const cliffKind = kind => kind === 'cliff';

// The same conservative point/outline clearance evidence used by the generator.
export function placementBounds(geometry) {
    if (geometry?.type === 'Point') {
        const [x, y] = geometry.coordinates;
        return { west: x, east: x, south: y, north: y };
    }
    if (geometry?.type !== 'Polygon') return null;
    const points = geometry.coordinates.flat();
    check(points.length > 0, 'Invalid source placement outline');
    let west = Infinity,
        east = -Infinity,
        south = Infinity,
        north = -Infinity;
    for (const [x, y] of points) {
        west = Math.min(west, x);
        east = Math.max(east, x);
        south = Math.min(south, y);
        north = Math.max(north, y);
    }
    return { west, east, south, north };
}

function distanceToBounds(x, y, b) {
    return Math.hypot(Math.max(b.west - x, x - b.east, 0), Math.max(b.south - y, y - b.north, 0));
}

function nativeHeight(grid, x, y) {
    const u = Math.max(0, Math.min(grid.width - 1, x / grid.spacing));
    const v = Math.max(0, Math.min(grid.height - 1, y / grid.spacing));
    const i = Math.floor(u),
        j = Math.floor(v),
        q = Math.min(i + 1, grid.width - 1),
        r = Math.min(j + 1, grid.height - 1);
    const at = (col, row) => grid.values[row * grid.width + col];
    const lerp = (a, b, t) => a * (1 - t) + b * t;
    return lerp(lerp(at(i, j), at(q, j), u - i), lerp(at(i, r), at(q, r), u - i), v - j);
}

const modelName = v => typeof v === 'string' && /^[A-Za-z0-9_:@. -]{1,160}$/.test(v);
const appearanceRow = v => Number.isInteger(v) && v >= 0 && v <= 65535;
const blueprintName = v => typeof v === 'string' && /^[a-z0-9_]{1,16}$/.test(v);
function equal(a, b) {
    if (Object.is(a, b)) return true;
    if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false;
    const keys = Object.keys(a);
    return keys.length === Object.keys(b).length && keys.every(k => Object.hasOwn(b, k) && equal(a[k], b[k]));
}

function sourceModel(feature, route, regionDoc, validatedSources) {
    const m = feature.provenance.modelSource;
    const config = route.properties.terrainGeneration;
    check(
        m &&
            typeof m.areaId === 'string' &&
            typeof m.featureId === 'string' &&
            m.key === JSON.stringify([m.areaId, m.featureId]) &&
            config?.modelKey === m.key,
        'Forest model source key does not match route configuration: ' + feature.id,
    );
    const area = regionDoc.areas.find(a => a.id === m.areaId);
    const original = area?.features.find(f => f.id === m.featureId);
    const source = validatedSources.get(m.areaId);
    check(
        area &&
            source &&
            original?.kind === 'placeable' &&
            original.geometry?.type === 'Point' &&
            original.provenance?.owner !== 'procedural-generation' &&
            hash(m.sourceSha256) &&
            m.sourceSha256 === area.source.sha256 &&
            source.binding.sha256 === m.sourceSha256 &&
            m.convertedSha256 === regionDoc.region.sourceHashes[m.areaId] &&
            source.convertedSha256 === m.convertedSha256,
        'Missing or stale forest model source evidence: ' + feature.id,
    );
    const p = original.properties,
        q = original.provenance;
    let model, appearance, scale, solid;
    if (['object', 'objects'].includes(q.collection)) {
        const raw = source.saved.objects?.[q.index];
        check(
            raw &&
                raw.model === p.model &&
                raw.appearance === p.appearance &&
                (raw.scale ?? 1) === (p.scale ?? 1) &&
                (raw.solid ?? true) === (p.solid ?? true) &&
                raw.x === p.x &&
                raw.y === p.y &&
                m.blueprint === undefined,
            'Forest exemplar does not match original saved object: ' + feature.id,
        );
        model = p.model;
        appearance = p.appearance;
        scale = p.scale ?? 1;
        solid = p.solid ?? true;
    } else if (['thing', 'things'].includes(q.collection)) {
        const raw = source.saved.things?.[q.index];
        check(
            raw?.kind === 'placeable' &&
                p.kind === 'placeable' &&
                blueprintName(raw.blueprint) &&
                raw.blueprint === p.blueprint &&
                m.blueprint === raw.blueprint &&
                m.blueprintSource === 'saved-thing-blueprint' &&
                m.collection === 'thing' &&
                m.index === q.index &&
                m.originalId === raw.id &&
                q.originalId === raw.id &&
                raw.x === p.x &&
                raw.y === p.y &&
                equal(raw.fields ?? {}, m.fields) &&
                (raw.model === undefined || raw.model === p.model) &&
                (raw.appearance === undefined || raw.appearance === p.appearance),
            'Forest exemplar does not match saved Thing blueprint: ' + feature.id,
        );
        check((p.scale ?? 1) === 1, 'Native Things placeables cannot preserve non-unit forest scale');
        model = p.model;
        appearance = p.appearance;
        scale = 1;
        solid = p.solid !== false;
    } else if (['original', 'originals'].includes(q.collection)) {
        // The exact imported /api/originals response and raw GIT custody are
        // verified upstream. The converter preserves that response and the
        // unmodified projection in provenance.source; editable overrides are
        // not a substitute for either.
        const records = Array.isArray(source.originals) ? source.originals : source.originals?.originals;
        const raw = records?.[q.index],
            preview = p.preview;
        check(
            Array.isArray(records) &&
                source.originalsSource &&
                hash(source.originalsSource.sha256) &&
                m.originalsSha256 === source.originalsSource.sha256 &&
                raw &&
                records.filter(v => v.key === raw.key).length === 1 &&
                equal(raw, q.source) &&
                raw.kind === 'placeable' &&
                p.kind === 'placeable' &&
                q.key === raw.key &&
                p.key === raw.key &&
                m.collection === 'original' &&
                m.index === q.index &&
                m.originalKey === raw.key &&
                blueprintName(raw.resref) &&
                p.resref === raw.resref &&
                m.blueprint === raw.resref &&
                m.blueprintSource === 'original-template-resref' &&
                (p.blueprint === undefined || p.blueprint === raw.resref) &&
                (raw.blueprint === undefined || raw.blueprint === raw.resref) &&
                preview &&
                preview.error === undefined &&
                equal(preview, raw.preview) &&
                equal(preview, m.preview) &&
                preview.source === 'instance appearance in imported hak/TLK context' &&
                p.model === preview.model &&
                raw.model === preview.model &&
                modelName(preview.model) &&
                appearanceRow(preview.appearance) &&
                (p.appearance === undefined || p.appearance === preview.appearance) &&
                (raw.appearance === undefined || raw.appearance === preview.appearance) &&
                equal(p.fields, m.fields) &&
                equal(raw.fields, m.originalFields),
            'Missing or contradictory imported original forest blueprint/preview evidence: ' + feature.id,
        );
        model = preview.model;
        appearance = preview.appearance;
        scale = 1;
        solid = p.solid !== false;
    } else throw new Error('Unsupported forest exemplar collection: ' + feature.id);
    check(
        ((model === undefined && appearance === undefined && blueprintName(m.blueprint)) ||
            (modelName(model) && appearanceRow(appearance))) &&
            typeof m.solid === 'boolean' &&
            Number.isFinite(m.scale) &&
            m.scale >= 0.1 &&
            m.scale <= 5 &&
            m.model === model &&
            m.appearance === appearance &&
            m.solid === solid &&
            m.scale === scale,
        'Invalid or contradictory forest appearance/scale/collision evidence: ' + feature.id,
    );
    return m;
}

// Source bindings for all exemplar/nearby clearance areas are needed even if
// only a subset will be emitted. Never produce an output for evidence alone.
export function forestEvidenceAreas(regionDoc, features) {
    check(features.length <= MAX_PLACEMENTS, 'Forest placement count exceeds native staging limit');
    const needed = new Set();
    let work = 0;
    const entries = new Map(regionDoc.region.areaIndex.map(e => [e.areaId, e]));
    for (const { areaId, feature, route } of features) {
        const entry = entries.get(areaId),
            p = feature.properties;
        const spacing = route.properties.terrainGeneration?.spacing;
        check(
            Number.isFinite(spacing) && spacing >= 0.625 && spacing <= 20 && Number.isFinite(p.x) && Number.isFinite(p.y),
            'Invalid forest spacing or point',
        );
        const sourceId = feature.provenance?.modelSource?.areaId;
        check(
            typeof sourceId === 'string' && entries.get(sourceId)?.availability === 'loaded',
            'Missing verified forest model source area',
        );
        needed.add(sourceId);
        const x = entry.placement.x + p.x,
            y = entry.placement.y + p.y;
        for (const e of entries.values()) {
            check(++work <= MAX_WORK, 'Forest source evidence exceeds work limit');
            if (e.availability !== 'loaded') continue;
            const b = { west: e.placement.x, east: e.placement.x + e.width, south: e.placement.y, north: e.placement.y + e.height };
            if (distanceToBounds(x, y, b) < spacing + EPS) needed.add(e.areaId);
        }
    }
    return needed;
}

// Explicit, source-bound mapping receipt supplied by the networked verifier.
// The blueprint-model lookup resolves the actual blueprint, not merely a
// similarly named catalog entry. The saved receipt is evidence, not a live
// lookup; the import/export coordinator must verify it against the target.
export function forestBlueprint(model, mappings, used) {
    const m = mappings[model.key];
    check(
        Object.hasOwn(mappings, model.key) &&
            m &&
            m.version === 1 &&
            m.sourceSha256 === model.convertedSha256 &&
            modelName(m.model) &&
            appearanceRow(m.appearance) &&
            (model.model === undefined || m.model === model.model) &&
            (model.appearance === undefined || m.appearance === model.appearance) &&
            blueprintName(m.blueprint) &&
            (model.blueprint === undefined || m.blueprint === model.blueprint),
        'Verified forest blueprint mapping required for ' + model.key,
    );
    const e = m.evidence;
    check(
        e &&
            e.blueprint?.resref === m.blueprint &&
            ['game', 'module', 'mine'].includes(e.blueprint.source) &&
            e.blueprintModel?.resref === m.blueprint &&
            e.blueprintModel.kind === 'placeable' &&
            e.blueprintModel.model === m.model &&
            e.placeable?.model === m.model &&
            e.placeable.row === m.appearance &&
            typeof e.placeable.source === 'string' &&
            e.placeable.source.length > 0 &&
            hash(e.blueprintSha256) &&
            typeof e.target === 'string' &&
            e.target.length > 0,
        'Incomplete or contradictory forest blueprint evidence: ' + model.key,
    );
    // Instance appearance is not an allowed Things override. Verify the UTP's
    // actual appearance independently, not only the catalog model name.
    check(e.blueprintAppearance === m.appearance, 'Forest blueprint appearance does not match exemplar: ' + model.key);
    check(model.scale === 1, 'Native Things placeables cannot preserve non-unit forest scale: ' + model.key);
    used.add(model.key);
    return copy(m);
}

export function validateForestPlacements(regionDoc, features, validatedSources, forestBlueprints = {}) {
    check(forestBlueprints && typeof forestBlueprints === 'object' && !Array.isArray(forestBlueprints), 'Invalid forest blueprint map');
    const used = new Set();
    const byArea = new Map(),
        seen = new Set(),
        accepted = [];
    const areas = new Map(regionDoc.areas.map(a => [a.id, a]));
    const entries = new Map(regionDoc.region.areaIndex.map(e => [e.areaId, e]));
    let work = 0;
    const spend = () => check(++work <= MAX_WORK, 'Forest placement verification exceeds work limit');
    check(features.length <= MAX_PLACEMENTS, 'Forest placement count exceeds native staging limit');
    for (const { areaId, feature, route } of features) {
        const p = feature.properties,
            q = feature.provenance,
            a = areas.get(areaId),
            e = entries.get(areaId);
        const config = route.properties.terrainGeneration,
            spacing = config?.spacing;
        check(
            a &&
                e &&
                validatedSources.has(areaId) &&
                route.enabled &&
                forestKind(route.kind) &&
                config?.version === 1 &&
                feature.layerId === route.layerId &&
                feature.kind === 'placeable' &&
                feature.geometry?.type === 'Point' &&
                q.owner === 'procedural-generation' &&
                q.revision === 1 &&
                q.parentRouteId === route.id &&
                typeof feature.id === 'string' &&
                feature.id.length <= 900 &&
                !seen.has(feature.id),
            'Invalid generated forest placement provenance',
        );
        seen.add(feature.id);
        const coords = feature.geometry.coordinates;
        check(
            Array.isArray(coords) &&
                coords.length === 2 &&
                close(coords[0], p.x) &&
                close(coords[1], p.y) &&
                p.x >= 0 &&
                p.x < a.width &&
                p.y >= 0 &&
                p.y < a.height &&
                close(p.z, nativeHeight(a.elevation, p.x, p.y)) &&
                Number.isFinite(p.bearing) &&
                p.bearing >= 0 &&
                p.bearing < 2 * Math.PI &&
                p.baked === false &&
                p.placementIntent === true &&
                typeof p.solid === 'boolean',
            'Invalid generated forest local pose or movable placement intent: ' + feature.id,
        );
        const model = sourceModel(feature, route, regionDoc, validatedSources);
        const blueprint = forestBlueprint(model, forestBlueprints, used);
        const section = routeSections(route).find(s => s.id === q.sectionId);
        check(
            section &&
                p.solid === (section.properties.blocking ?? false) &&
                (!p.solid || model.solid) &&
                p.model === model.model &&
                p.appearance === model.appearance &&
                p.scale === model.scale &&
                p.blueprint === model.blueprint &&
                (p.fields === undefined || equal(p.fields, { Static: 0, Useable: 1 })),
            'Forest placement disagrees with verified model or blocking section: ' + feature.id,
        );
        const x = e.placement.x + p.x,
            y = e.placement.y + p.y;
        const i = Math.round(x / spacing - 0.5),
            j = Math.round(y / spacing - 0.5);
        check(
            Number.isSafeInteger(i) &&
                Number.isSafeInteger(j) &&
                close(x, (i + 0.5) * spacing) &&
                close(y, (j + 0.5) * spacing) &&
                feature.id === 'generated:forest:' + route.id + ':' + i + ':' + j,
            'Forest placement is not on its declared stable lattice: ' + feature.id,
        );
        const k = Math.round(p.y / a.elevation.spacing) * a.elevation.width + Math.round(p.x / a.elevation.spacing);
        check(
            !a.rasters.some(r => (r.kind === 'water' && Number.isFinite(r.values[k])) || (r.kind === 'chasm' && r.values[k] > 0)),
            'Forest placement intersects original water/chasm: ' + feature.id,
        );
        for (const [otherId, originalArea] of areas) {
            const other = entries.get(otherId);
            const bounds = {
                west: other.placement.x,
                east: other.placement.x + other.width,
                south: other.placement.y,
                north: other.placement.y + other.height,
            };
            if (distanceToBounds(x, y, bounds) >= spacing + EPS) continue;
            check(validatedSources.has(otherId), 'Missing verified neighboring forest clearance source: ' + otherId);
            for (const f of originalArea.features) {
                spend();
                const b = placementBounds(f.geometry);
                if (b)
                    check(
                        distanceToBounds(x - other.placement.x, y - other.placement.y, b) >= spacing - EPS,
                        'Forest placement intersects source point/outline clearance: ' + feature.id,
                    );
            }
        }
        for (const prior of accepted) {
            spend();
            // Generator processes routes in stable ID order; later route's own
            // spacing is the clearance rule (within a route the spacings match).
            const limit = prior.routeId < route.id ? spacing : prior.spacing;
            check(Math.hypot(x - prior.x, y - prior.y) >= limit - EPS, 'Overlapping generated forest placements: ' + feature.id);
        }
        accepted.push({ x, y, spacing, routeId: route.id });
        if (!byArea.has(areaId)) byArea.set(areaId, []);
        byArea.get(areaId).push({ feature, route, blueprint, sampleIndex: k });
    }
    check(
        Object.keys(forestBlueprints).every(key => used.has(key)),
        'Forest blueprint map contains unused mappings',
    );
    return byArea;
}

// Real native placements are Things, not Area.objects with baked:false.
// Keep all original object and thing records exactly; allocate only from the
// Things counter and preserve the generator's string identity as provenance.
export function prepareNativeForest({ saved, placements, regionId, areaId, sourceSha256 }) {
    check(
        Array.isArray(saved.things) && Array.isArray(saved.objects) && hash(sourceSha256),
        'Missing original placement lists/source hash',
    );
    const ids = new Set(),
        tags = new Set();
    let highest = 0;
    for (const thing of saved.things) {
        check(!thing.proceduralForest, 'Generated forest cannot be reused as an original source; reset to immutable original');
        if (typeof thing.tag === 'string') tags.add(thing.tag.toLowerCase());
        if (thing.id == null) continue;
        check(Number.isSafeInteger(thing.id) && thing.id >= 0 && !ids.has(thing.id), 'Invalid or duplicate original thing ID');
        ids.add(thing.id);
        highest = Math.max(highest, thing.id);
    }
    let nextThingId = saved.nextThingId;
    check(Number.isSafeInteger(nextThingId) && nextThingId > highest, 'Stale or invalid original thing allocation counter');
    const start = nextThingId;
    const additions = [],
        identityMap = [];
    for (const { feature, route, blueprint } of [...placements].sort((a, b) =>
        a.feature.id < b.feature.id ? -1 : a.feature.id > b.feature.id ? 1 : 0,
    )) {
        check(Number.isSafeInteger(nextThingId + 1) && !ids.has(nextThingId), 'Native forest thing allocation overflow');
        const id = nextThingId++;
        const p = feature.properties;
        // Native placeables do not offer a per-instance scale or appearance
        // override, and their collision derives from the blueprint/model.
        check(p.scale === 1 && blueprint?.blueprint, 'Unrepresentable forest native placeable');
        const tag = saved.name + '_forest_' + id;
        check(tag.length <= 32 && !tags.has(tag.toLowerCase()), 'Generated forest tag collision or overflow');
        tags.add(tag.toLowerCase());
        const ownership = {
            version: 1,
            regionId,
            areaId,
            sourceSha256,
            featureId: feature.id,
            routeId: route.id,
            sectionId: feature.provenance.sectionId,
            modelSource: copy(feature.provenance.modelSource),
            blueprint: copy(blueprint),
            blockingIntent: p.solid,
        };
        additions.push({
            id,
            kind: 'placeable',
            blueprint: blueprint.blueprint,
            x: p.x,
            y: p.y,
            z: p.z,
            bearing: p.bearing,
            tag,
            fields: { Static: 0, Useable: 1 },
            proceduralForest: ownership,
        });
        identityMap.push({ featureId: feature.id, nativeThingId: id, tag, routeId: route.id, sourceSha256 });
    }
    return {
        things: [...saved.things, ...additions],
        nextThingId,
        summary: {
            sourceThingCount: saved.things.length,
            sourceObjectCount: saved.objects.length,
            generatedPlacements: additions.length,
            firstAllocatedId: additions.length ? start : null,
            nextThingId,
            identityMap,
            policy: 'native Things placeables using verified blueprint receipts; blocking intent retained, native collision not certified',
        },
    };
}
