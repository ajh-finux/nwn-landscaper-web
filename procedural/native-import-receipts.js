// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT
import { isDeepStrictEqual } from 'node:util';

const check = (ok, why) => {
    if (!ok) throw new Error(why);
};
const same = (a, b, why) => check(isDeepStrictEqual(a, b), why);
const owned = x => x.provenance?.owner === 'procedural-generation';

// Match the native adapter's required evidence set, including untouched
// exemplar and neighboring source areas. The adapter independently verifies it.
export function requiredImportBindings(region, generated) {
    const affected = new Set(),
        required = new Set();
    if (generated.document.generation?.elevationImport !== undefined) {
        for (const a of generated.report.affectedAreas) {
            affected.add(a.areaId);
            required.add(a.areaId);
        }
        return { affected, required };
    }
    const forests = [];
    const entries = new Map(region.region.areaIndex.map(e => [e.areaId, e]));
    const routes = new Map(generated.document.region.routes.map(r => [r.id, r]));
    for (const a of generated.document.areas) {
        const features = a.features.filter(owned);
        if (a.rasters.some(owned) || features.length) {
            affected.add(a.id);
            required.add(a.id);
        }
        for (const feature of features) {
            const route = routes.get(feature.provenance.parentRouteId);
            check(feature.kind === 'placeable' && route?.kind === 'forest-edge', 'Unsupported owned placement: ' + feature.id);
            forests.push({ areaId: a.id, feature, route });
        }
    }
    let work = 0;
    for (const { areaId, feature, route } of forests) {
        const entry = entries.get(areaId),
            p = feature.properties;
        const spacing = route.properties.terrainGeneration?.spacing;
        const exemplar = feature.provenance.modelSource?.areaId;
        check(
            entries.get(exemplar)?.availability === 'loaded' && Number.isFinite(spacing) && spacing >= 0.625 && spacing <= 20,
            'Missing forest source or spacing',
        );
        required.add(exemplar);
        const x = entry.placement.x + p.x,
            y = entry.placement.y + p.y;
        for (const e of entries.values()) {
            check(++work <= 32000000, 'Forest binding work limit');
            if (e.availability !== 'loaded') continue;
            const dx = Math.max(e.placement.x - x, x - e.placement.x - e.width, 0);
            const dy = Math.max(e.placement.y - y, y - e.placement.y - e.height, 0);
            if (Math.hypot(dx, dy) < spacing + 1e-7) required.add(e.areaId);
        }
    }
    return { affected, required };
}

// Never treat a new thing or an allocation counter as an unrestricted
// writable field. Reconstruct every expected addition from the adapter's
// allocation receipt, generator feature and verified blueprint mapping.
export function verifyForestReceipt({ before, after, receipt, preview, regionId, areaId, sourceSha256, forestBlueprints }) {
    const features = preview.features.filter(owned);
    if (!receipt) {
        check(features.length === 0, 'Missing forest receipt');
        same(after.things, before.things, 'Unreceipted Things change');
        same(after.nextThingId, before.nextThingId, 'Unreceipted Things counter change');
        return;
    }
    const source = before.things;
    check(
        Array.isArray(source) &&
            Array.isArray(after.things) &&
            Array.isArray(before.objects) &&
            Number.isSafeInteger(before.nextThingId) &&
            before.nextThingId > 0,
        'Invalid original Things allocation',
    );
    check(
        receipt.sourceThingCount === source.length &&
            receipt.sourceObjectCount === before.objects.length &&
            receipt.generatedPlacements === features.length &&
            features.length > 0 &&
            receipt.firstAllocatedId === before.nextThingId &&
            receipt.nextThingId === before.nextThingId + features.length &&
            after.nextThingId === receipt.nextThingId &&
            Array.isArray(receipt.identityMap) &&
            receipt.identityMap.length === features.length,
        'Forest receipt allocation mismatch',
    );
    same(after.things.slice(0, source.length), source, 'Forest modified original Things');
    check(after.things.length === source.length + features.length, 'Unreceipted Things addition');
    const sorted = [...features].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    const ids = new Set(source.map(t => t.id));
    const tags = new Set(source.filter(t => typeof t.tag === 'string').map(t => t.tag.toLowerCase()));
    for (const [i, feature] of sorted.entries()) {
        const id = before.nextThingId + i;
        const tag = before.name + '_forest_' + id;
        const q = feature.provenance,
            p = feature.properties;
        const mapping = forestBlueprints[q.modelSource?.key];
        check(
            !ids.has(id) &&
                !tags.has(tag.toLowerCase()) &&
                q.revision === 1 &&
                feature.kind === 'placeable' &&
                p.placementIntent === true &&
                p.baked === false &&
                mapping &&
                typeof mapping.blueprint === 'string',
            'Invalid forest identity or blueprint mapping',
        );
        ids.add(id);
        tags.add(tag.toLowerCase());
        same(
            receipt.identityMap[i],
            { featureId: feature.id, nativeThingId: id, tag, routeId: q.parentRouteId, sourceSha256 },
            'Forest identity receipt mismatch',
        );
        same(
            after.things[source.length + i],
            {
                id,
                kind: 'placeable',
                blueprint: mapping.blueprint,
                x: p.x,
                y: p.y,
                z: p.z,
                bearing: p.bearing,
                tag,
                fields: { Static: 0, Useable: 1 },
                proceduralForest: {
                    version: 1,
                    regionId,
                    areaId,
                    sourceSha256,
                    featureId: feature.id,
                    routeId: q.parentRouteId,
                    sectionId: q.sectionId,
                    modelSource: q.modelSource,
                    blueprint: mapping,
                    blockingIntent: p.solid,
                },
            },
            'Forest generated Thing differs from ownership receipt',
        );
    }
}
