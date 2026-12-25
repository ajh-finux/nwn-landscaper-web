// SPDX-License-Identifier: MIT
import {
    applyLayerOperation,
    createAuthoringLayers,
    layerFor,
    layerOrderSnapshot,
    validateLayerJSON,
    projectProceduralLayers,
} from './authoring-layers.js';
import { captureLayerAsset, verifyAsset } from './layer-interchange-assets.js';
import { readUpstreamLayer } from './upstream-layer.js';
import { validateRegionalAuthoring, sourceHashes } from './region-editor.js';

// Uncompressed, self-contained JSON: no entry paths, archive expansion,
// external references or arbitrary URL resolution on import.
export const MAX_LAYER_BUNDLE_BYTES = 2 * 1024 * 1024;
export const MAX_SHARED_LAYER_COMMAND = 224 * 1024;
const check = (ok, message) => {
    if (!ok) throw new Error(message);
};
const copy = value => JSON.parse(JSON.stringify(value));
const bytes = value => new TextEncoder().encode(JSON.stringify(value)).length;
const token = v => typeof v === 'string' && /^[A-Za-z0-9_.:-]{1,128}$/.test(v);
const kindOK = l => l && ['vector', 'reference'].includes(l.kind) && !['base', 'objects'].includes(l.id);
const orderEqual = (a, b) => {
    if (a === b) return true;
    if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false;
    const keys = Object.keys(a);
    return keys.length === Object.keys(b).length && keys.every(k => Object.hasOwn(b, k) && orderEqual(a[k], b[k]));
};
const recordSnapshot = records => records.map(r => ({ id: r.id, version: r.version ?? null }));
const stable = obj => Object.fromEntries(Object.entries(obj).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
const supported = l =>
    check(
        kindOK(l),
        'Whole-layer copy supports vector and reference layers only; export base, raster, object or seasonal content with the existing map export instead.',
    );

export function areaLayerFrame(a) {
    check(a && !a.canvas && Number.isFinite(a.sizeX) && Number.isFinite(a.sizeY), 'Open a single area for layer interchange');
    return { kind: 'area', axes: 'southwest-metres', name: a.name, created: a.created ?? null, width: a.sizeX, height: a.sizeY };
}

export function regionLayerFrame(doc) {
    return {
        kind: 'region',
        axes: 'southwest-metres',
        id: doc.region.id,
        hashes: stable(sourceHashes(doc)),
        areas: doc.region.areaIndex
            .map(e => ({ id: e.areaId, width: e.width, height: e.height, placement: copy(e.placement), availability: e.availability }))
            .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)),
    };
}

function validateFrame(frame) {
    check(frame?.axes === 'southwest-metres', 'Unsupported layer coordinate system');
    if (frame.kind === 'area') {
        check(
            typeof frame.name === 'string' &&
                frame.name.length > 0 &&
                (frame.created === null || typeof frame.created === 'string') &&
                [frame.width, frame.height].every(n => Number.isFinite(n) && n > 0 && n <= 10000),
            'Invalid source area frame',
        );
    } else {
        check(
            frame.kind === 'region' &&
                typeof frame.id === 'string' &&
                frame.hashes &&
                Array.isArray(frame.areas) &&
                frame.areas.length <= 1024,
            'Invalid source region frame',
        );
        check(
            Object.values(frame.hashes).every(h => typeof h === 'string' && /^[a-f0-9]{64}$/.test(h)),
            'Invalid source hashes',
        );
        const ids = new Set();
        for (const a of frame.areas) {
            check(
                typeof a.id === 'string' &&
                    !ids.has(a.id) &&
                    [a.width, a.height, a.placement?.x, a.placement?.y].every(Number.isFinite) &&
                    a.width > 0 &&
                    a.height > 0,
                'Invalid region placement',
            );
            ids.add(a.id);
        }
    }
}

function portableCurve(record) {
    check(record.featureKind !== 'palisade', 'Palisade owns native Things; export the complete map instead.');
    const result = copy(record);
    // Generated underlay and ownership are not portable source truth.
    const generated = !!result.generation || (Array.isArray(result.runs) && result.runs.length > 0);
    delete result.generation;
    result.runs = [];
    if (generated) result.interchangeGeneratedIntent = true;
    return result;
}

function portableRoute(record) {
    const result = copy(record);
    // Lifted routes can retain an original native curve for provenance.
    if (result.properties?.curve) result.properties.curve = portableCurve(result.properties.curve);
    delete result.generation;
    delete result.runs;
    return result;
}

function collectionFor(frame) {
    return frame.kind === 'area' ? 'paintCurves' : 'routes';
}

function membership(state, collection, record, frame) {
    const fallback =
        frame.kind === 'region'
            ? record.layerId
            : record.authoringOnly
              ? ['stream', 'lake', 'coastline'].includes(record.featureKind)
                  ? 'water'
                  : 'roads'
              : 'base';
    return layerFor(state, collection, record.id, undefined, fallback)?.id;
}

export function collectAreaLayer(area, state, id) {
    const frame = areaLayerFrame(area);
    const layer = state.layers.find(l => l.id === id);
    supported(layer);
    const records = area.paintCurves.filter(c => membership(state, 'paintCurves', c, frame) === id);
    check(
        records.every(c => c.authoringOnly === true),
        'Layer contains baked terrain; export the map instead.',
    );
    const assigned = state.assignments.filter(a => a.layerId === id);
    check(
        assigned.every(a => a.collection === 'paintCurves' && a.areaId === undefined && records.some(r => r.id === a.id)),
        'Layer contains objects, scoped or missing records; export the map instead.',
    );
    check(
        state.images.filter(i => i.layerId === id).every(i => i.areaId === undefined),
        'Scoped reference image is not a local area record',
    );
    return collect(frame, state, layer, records.map(portableCurve), assigned);
}

export function collectRegionLayer(history, id) {
    const doc = history.doc;
    const state = history.authoringLayers;
    const frame = regionLayerFrame(doc);
    const layer = state.layers.find(l => l.id === id);
    supported(layer);
    const records = history.routes.filter(r => membership(state, 'routes', r, frame) === id);
    const assigned = state.assignments.filter(a => a.layerId === id);
    // Original source layers in a streamed overview may contain unobserved
    // raster or object records. Never claim a whole-layer export of that subset.
    if (doc.layers.some(l => l.id === id)) {
        check(
            !doc.region.streaming && doc.region.areaIndex.every(e => e.availability === 'loaded' && doc.areas.some(a => a.id === e.areaId)),
            'Original layer may contain unloaded content; open a complete region or export a new authored layer.',
        );
    }
    const sourceFeatures = doc.areas.flatMap(a => a.features.filter(f => f.layerId === id).map(f => ({ areaId: a.id, feature: f })));
    check(
        !doc.areas.some(a => a.rasters.some(r => r.layerId === id)),
        'Layer contains source rasters; export the complete region instead.',
    );
    check(
        sourceFeatures.every(({ feature }) => records.some(r => r.id === feature.properties?.parentRouteId)),
        'Layer contains local source features without a portable regional route; export the complete region instead.',
    );
    const sourceAssignments = assigned.filter(a => a.collection !== 'routes');
    check(
        sourceAssignments.every(
            a =>
                a.collection === 'paintCurves' &&
                a.areaId !== undefined &&
                sourceFeatures.some(
                    ({ areaId, feature }) =>
                        areaId === a.areaId && (feature.provenance?.originalId ?? feature.properties?.curve?.id) === a.id,
                ),
        ),
        'Layer contains non-route or unloaded source membership; export the complete region instead.',
    );
    const routes = assigned.filter(a => a.collection === 'routes');
    check(
        routes.every(a => a.areaId === undefined && records.some(r => r.id === a.id)),
        'Layer contains missing or scoped route records',
    );
    return collect(frame, state, layer, records.map(portableRoute), routes, sourceAssignments);
}

function collect(frame, state, layer, records, assigned, sourceAssignments = []) {
    const images = state.images.filter(i => i.layerId === layer.id);
    check(records.length <= 128 && images.length <= 32, 'Layer exceeds portable record limit');
    check(layer.kind === 'vector' || !records.length, 'Reference layer contains unsupported spline records');
    const collection = collectionFor(frame);
    return {
        format: 'finux-layer',
        version: 1,
        source: copy(frame),
        layer: copy(layer),
        records: copy(records),
        assignments: records.map(r => copy(assigned.find(a => a.id === r.id) ?? { collection, id: r.id, layerId: layer.id })),
        images: copy(images),
        sourceAssignments: copy(sourceAssignments),
    };
}

export async function exportLayerBundle(draft, readImage) {
    const bundle = copy(draft);
    for (const image of bundle.images) {
        image.asset = image.asset ? await verifyAsset(image.asset, true) : await captureLayerAsset(await readImage(image));
        check(bytes(bundle) <= MAX_LAYER_BUNDLE_BYTES, 'Layer bundle exceeds 2 MiB; reduce image sizes or split the layer');
    }
    validateBundle(bundle);
    return bundle;
}

export function validateBundle(bundle) {
    check(bundle && bytes(bundle) <= MAX_LAYER_BUNDLE_BYTES, 'Layer bundle exceeds 2 MiB');
    validateLayerJSON(bundle);
    check(bundle.format === 'finux-layer' && bundle.version === 1, 'Unsupported layer bundle version');
    validateFrame(bundle.source);
    supported(bundle.layer);
    const { layer, records, assignments, images, sourceAssignments } = bundle;
    const collection = collectionFor(bundle.source);
    check(
        Array.isArray(records) &&
            records.length <= 128 &&
            Array.isArray(assignments) &&
            assignments.length === records.length &&
            Array.isArray(images) &&
            images.length <= 32 &&
            Array.isArray(sourceAssignments) &&
            sourceAssignments.length <= 128,
        'Invalid portable layer collections',
    );
    check(layer.kind === 'vector' || !records.length, 'Reference layer cannot contain splines');
    const ids = new Set();
    for (const r of records) {
        const validId = collection === 'paintCurves' ? token(r?.id) : typeof r?.id === 'string' && r.id.length > 0 && r.id.length <= 1024;
        check(validId && !ids.has(r.id), 'Invalid or duplicate spline ID');
        ids.add(r.id);
        if (collection === 'paintCurves')
            check(
                r.authoringOnly === true && Array.isArray(r.runs) && !r.runs.length && r.generation === undefined,
                'Only unbaked authoring intent is portable',
            );
        else
            check(
                r.layerId === layer.id &&
                    r.generation === undefined &&
                    r.runs === undefined &&
                    (!r.properties?.curve ||
                        (r.properties.curve.generation === undefined &&
                            Array.isArray(r.properties.curve.runs) &&
                            !r.properties.curve.runs.length)),
                'Invalid portable route or ownership buffers',
            );
    }
    const assigned = new Set();
    for (const a of assignments) {
        check(
            a.collection === collection && a.layerId === layer.id && a.areaId === undefined && ids.has(a.id) && !assigned.has(a.id),
            'Invalid portable membership',
        );
        assigned.add(a.id);
    }
    for (const i of images) {
        check(
            i.layerId === layer.id &&
                i.asset &&
                /^[a-z0-9_]{1,9}$/.test(i.source?.name) &&
                (bundle.source.kind === 'region'
                    ? i.areaId === undefined || bundle.source.areas.some(a => a.id === i.areaId)
                    : i.areaId === undefined),
            'Invalid portable image scope or source',
        );
    }
    // Reuse canonical validation with the required defaults (including when
    // the exported layer is Roads or Streams itself).
    const state = createAuthoringLayers();
    state.layers = state.layers.filter(l => l.id !== layer.id);
    state.layers.push(copy(layer));
    state.assignments = copy(assignments);
    state.images = copy(images);
    createAuthoringLayers(state);
    return bundle;
}

export async function readLayerBundle(file) {
    check(file && file.size > 0 && file.size <= MAX_LAYER_BUNDLE_BYTES, 'Choose a finux-layer or ls-layer JSON file up to 2 MiB');
    const raw = await file.text();
    check(new TextEncoder().encode(raw).length <= MAX_LAYER_BUNDLE_BYTES, 'Layer bundle exceeds 2 MiB');
    const parsed = JSON.parse(raw);
    if (parsed?.format === 'ls-layer') return validateBundle(await readUpstreamLayer(parsed));
    const bundle = validateBundle(parsed);
    for (const image of bundle.images) await verifyAsset(image.asset, true);
    return bundle;
}

// Remap documented identity fields; preserve unknown metadata verbatim and
// never rewrite provenance or original-source IDs. Unrecognised future schema
// references are not interpreted by this version.
function remap(value, ids) {
    if (Array.isArray(value)) return value.map(v => remap(v, ids));
    if (!value || typeof value !== 'object') return value;
    const keys = new Set(['layerId', 'curveId', 'routeId', 'imageId', 'parentRouteId', 'authoringCurveId']);
    const arrays = new Set(['curveIds', 'routeIds', 'imageIds', 'layerIds']);
    return Object.fromEntries(
        Object.entries(value).map(([key, v]) => [
            key,
            ['provenance', 'source', 'asset', 'interchangeOrigin'].includes(key)
                ? copy(v)
                : keys.has(key) && ids.has(v)
                  ? ids.get(v)
                  : arrays.has(key) && Array.isArray(v)
                    ? v.map(id => ids.get(id) ?? id)
                    : remap(v, ids),
        ]),
    );
}

export function planLayerCopy(bundle, target, state, existingRecords, newId = () => 'copy-' + crypto.randomUUID()) {
    validateBundle(bundle);
    validateFrame(target);
    const source = bundle.source;
    check(source.kind === target.kind, 'Area and regional bundles use different coordinate systems; import into the matching editor');
    check(
        source.kind === 'area' ? source.width === target.width && source.height === target.height : orderEqual(source, target),
        'Source frame differs; use an area of the same dimensions or the exact original region/source hashes',
    );
    const occupied = new Set([
        ...state.layers.map(l => l.id),
        ...state.assignments.map(a => a.id),
        ...state.images.map(i => i.id),
        ...existingRecords.map(r => r.id),
    ]);
    const fresh = () => {
        const id = newId();
        check(token(id) && !occupied.has(id), 'Fresh ID conflicts; preview again');
        occupied.add(id);
        return id;
    };
    const ids = new Map([[bundle.layer.id, fresh()]]);
    for (const item of [...bundle.records, ...bundle.images]) {
        check(!ids.has(item.id), 'Ambiguous cross-record identity; repair the source layer first');
        ids.set(item.id, fresh());
    }
    const layer = remap(bundle.layer, ids);
    layer.id = ids.get(bundle.layer.id);
    // Preserve the old integer rank without changing the destination's
    // existing order fields. Equal ranks retain the model's stable ID tie-break.
    layer.interchangeOrigin = { source: copy(source), layer: copy(bundle.layer), sourceAssignments: copy(bundle.sourceAssignments) };
    const records = bundle.records.map(record => {
        const r = remap(record, ids);
        r.id = ids.get(record.id);
        if (source.kind === 'area') r.version = fresh();
        else r.layerId = layer.id;
        if (r.layerId !== undefined) r.layerId = layer.id;
        r.interchangeOrigin = {
            id: record.id,
            ...(record.version === undefined ? {} : { version: record.version }),
            ...(record.interchangeOrigin === undefined ? {} : { previous: copy(record.interchangeOrigin) }),
        };
        return r;
    });
    const assignments = bundle.assignments.map(a => ({ ...remap(a, ids), id: ids.get(a.id), layerId: layer.id }));
    const images = bundle.images.map(image => ({
        ...remap(image, ids),
        id: ids.get(image.id),
        layerId: layer.id,
        // The actual pixels are in asset. Keep the old source as provenance,
        // but never make it a capability to fetch from the destination.
        source: { kind: 'underlay', name: target.kind === 'area' ? target.name : image.source.name, layer: ids.get(image.id) },
        interchangeOrigin: {
            id: image.id,
            source: copy(image.source),
            ...(image.interchangeOrigin === undefined ? {} : { previous: copy(image.interchangeOrigin) }),
        },
    }));
    const op = {
        type: 'importLayerCopy',
        target: copy(target),
        expectedOrder: layerOrderSnapshot(state),
        expectedRecords: recordSnapshot(existingRecords),
        layer,
        records,
        assignments,
        images,
    };
    check(bytes(op) <= MAX_LAYER_BUNDLE_BYTES, 'Copied layer exceeds 2 MiB; reduce the source layer');
    applyLayerOperation(state, op);
    const conflicts = [bundle.layer.id, ...bundle.records.map(r => r.id), ...bundle.images.map(i => i.id)].filter(
        id =>
            state.layers.some(l => l.id === id) ||
            state.assignments.some(a => a.id === id) ||
            state.images.some(i => i.id === id) ||
            existingRecords.some(r => r.id === id),
    );
    return { op, conflicts, source, target };
}

export function validateCopyTarget(op, target, existingRecords) {
    check(
        op.type === 'importLayerCopy' && bytes(op) <= MAX_LAYER_BUNDLE_BYTES && orderEqual(op.target, target),
        'Copy target or source frame changed; preview again',
    );
    check(orderEqual(op.expectedRecords, recordSnapshot(existingRecords)), 'Spline identities or versions changed; preview again');
    const ids = new Set(existingRecords.map(r => r.id));
    check(Array.isArray(op.records) && Array.isArray(op.images) && op.layer, 'Invalid copied records');
    for (const id of [op.layer.id, ...op.records.map(r => r.id), ...op.images.map(i => i.id)])
        check(token(id) && !ids.has(id), 'Copied identity already exists');
    return op;
}

export function prepareRegionalCopy(history, op) {
    validateCopyTarget(op, regionLayerFrame(history.doc), history.routes);
    for (const route of op.records) {
        check(
            route.layerId === op.layer.id &&
                route.generation === undefined &&
                route.runs === undefined &&
                (!route.properties?.curve ||
                    (route.properties.curve.generation === undefined &&
                        Array.isArray(route.properties.curve.runs) &&
                        !route.properties.curve.runs.length)),
            'Invalid regional copy ownership',
        );
    }
    const state = applyLayerOperation(history.authoringLayers, op).state;
    const routes = [...history.routes, ...copy(op.records)];
    validateRegionalAuthoring(history.doc, state, routes);
    // Ensure projection includes the imported layer before history commit.
    check(
        projectProceduralLayers(state).some(l => l.id === op.layer.id),
        'Copied layer missing from projection',
    );
    return { routes, state };
}

export function previewLayerCopy(plan, confirm) {
    const { op, source, target, conflicts } = plan;
    const label = f =>
        f.kind === 'area'
            ? f.name + ' (' + f.width + ' × ' + f.height + ' m, ' + (f.created ?? 'legacy identity') + ')'
            : f.id + ' (' + Object.keys(f.hashes).length + ' source hashes, world metres)';
    return confirm(
        [
            'Import whole layer as a new copy?',
            op.layer.name + ' · ' + op.layer.kind + (op.layer.properties.upstreamLayerFile ? ' · upstream file; source order unavailable' : ' · original order ' + op.layer.order),
            op.records.length + ' splines/routes, ' + op.images.length + ' embedded reference images',
            ...op.records.slice(0, 6).map(r => '  ' + (r.featureKind ?? r.kind) + ' · ' + r.interchangeOrigin.id),
            ...op.images.slice(0, 4).map(i => '  image · ' + i.interchangeOrigin.id),
            ...(op.records.length > 6 || op.images.length > 4 ? ['  …additional records included'] : []),
            'Layer: ' +
                (op.layer.visible ? 'visible' : 'hidden') +
                ', ' +
                (op.layer.locked ? 'locked' : 'unlocked') +
                ', ' +
                Math.round(op.layer.opacity * 100) +
                '% opacity, ' +
                (op.layer.enabled ? 'enabled' : 'disabled'),
            'Source: ' + label(source),
            'Destination: ' + label(target),
            'Existing ID conflicts: ' + (conflicts.length ? conflicts.join(', ').slice(0, 400) : 'none') + '. All copied IDs are fresh.',
            'No existing layer, manual terrain or objects will be overwritten. Generated paint/water ownership is not copied; use normal explicit generation afterwards.',
            'OK = Apply copy; Cancel = leave the map unchanged.',
        ].join('\n'),
    );
}

export function downloadLayerBundle(bundle, doc = document) {
    const blob = new Blob([JSON.stringify(bundle)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = doc.createElement('a');
    link.href = url;
    link.download = bundle.layer.id.replace(/[^A-Za-z0-9_-]/g, '_') + '.finux-layer.json';
    doc.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function assertSharedLayerSize(op) {
    check(
        bytes({ type: 'properties', layerOperation: op }) <= MAX_SHARED_LAYER_COMMAND,
        'Shared layer copy exceeds 224 KiB; end the shared session and import locally, or reduce the layer/image size',
    );
}
