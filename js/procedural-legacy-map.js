// SPDX-License-Identifier: MIT
// Area-scoped presentation and tombstones. Native source is never mutated.

export function legacyMapState(raw, areaIds) {
    const state = new Map();
    if (!raw || raw.version !== 1 || !Array.isArray(raw.areas)) return state;
    for (const row of raw.areas) {
        if (!Array.isArray(row) || !areaIds.has(row[0]) || (row[1] !== null && typeof row[1] !== 'boolean') ||
            typeof row[2] !== 'boolean' || (row[1] === null && !row[2])) continue;
        state.set(row[0], { visible:row[1], removed:row[2] });
    }
    return state;
}

export function serializeLegacyMap(state) {
    return {version:1, areas:[...state].map(([id,s])=>[id,s.visible,s.removed])
        .sort(([a],[b])=>a.localeCompare(b))};
}

export function editLegacyMap(state, areaIds, id, action, layerDefault=true) {
    if (!areaIds.has(id)) return state;
    const before=state.get(id)??{visible:null, removed:false};
    const after={...before};
    switch(action) {
        case 'toggle': if (!before.removed) after.visible=!(before.visible??layerDefault); break;
        case 'remove': after.removed=true; break;
        case 'restore': after.removed=false; break;
        default: return state;
    }
    if (before.visible===after.visible && before.removed===after.removed) return state;
    const next=new Map(state);
    if (after.visible!==null||after.removed) next.set(id,after);
    else next.delete(id);
    return next;
}

export function legacyMapVisible(state, id, layerDefault=true) {
    const entry=state.get(id);
    return !entry?.removed && (entry?.visible??layerDefault);
}

export function isLegacyWaterRaster(raster) {
    return raster?.kind === 'water' && raster.provenance?.owner !== 'procedural-generation' &&
        !raster.provenance?.parentRouteId;
}

// Only reference linework/footprints: never objects, terrain or authored
// curves. Generated linework is by definition not legacy source.
export function isLegacyMapFeature(feature) {
    return feature.provenance?.owner !== 'procedural-generation' &&
        !feature.provenance?.parentRouteId && !feature.properties?.parentRouteId &&
        /^(road|path|river|stream|water|waterbody|water-body|lake|lake-footprint|water-footprint)$/.test(feature.kind) &&
        (feature.geometry?.type === 'LineString' || feature.geometry?.type === 'Polygon');
}
