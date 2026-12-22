// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The path check's warnings as markers on the map (view.js setMarkers) and as the report's lines (report.js). The engine adds
// kinds as it learns to check more (a bridge not crossed, ambience left out): one it has a place for is marked there, labelled
// by its kind, and a kind this editor doesn't know yet still shows, never breaking the map or the report.

const RED = 0xe0402a,
    ORANGE = 0xff9a1f;

/** Where warning `w` is ([x, y] m), or null when it says no place. */
function placeOf(w) {
    const pt = p => Array.isArray(p) && p.length >= 2 && p.every(Number.isFinite);
    if (pt(w.stops_at)) return w.stops_at;
    if (pt(w.at)) return w.at;
    if (pt(w.from) && pt(w.to)) return [(w.from[0] + w.to[0]) / 2, (w.from[1] + w.to[1]) / 2];
    return null;
}

/** Warning `w`'s marker: `{ at, label, color }`, or null when it has no place on the map. */
export function markerOf(w) {
    const at = placeOf(w);
    if (!at) return null;
    switch (w.kind) {
        case 'failed_route':
            return { at, label: 'Route stops here', color: RED };
        case 'closed_passage':
            return { at, label: 'Passage closed', color: ORANGE };
        case 'expensive_crossing':
            return { at, label: Array.isArray(w.tile) ? `Tile ${w.tile[0]},${w.tile[1]}: too winding` : 'Too winding', color: ORANGE };
        case 'bridge_not_crossed':
            return { at, label: 'Bridge not crossed', color: ORANGE };
        case 'entrance_not_reached':
            return { at, label: 'Entrance door not reached', color: RED };
        case 'gate_not_reached':
            return { at, label: `Gate ${w.gate} of wall ${w.wall} missed: slide it along`, color: RED };
        case 'unwalked_surface': {
            const stop = w.routes > 0 ? `: ${w.routes} route${w.routes > 1 ? 's stop' : ' stops'}` : '';
            return { at, label: `${Array.isArray(w.rows) ? 'Water' : 'Ground'} not walked in the game${stop}`, color: RED };
        }
        case 'ambience_skipped':
            return { at, label: 'Ambience left out', color: ORANGE };
        default:
            return { at, label: String(w.kind ?? 'Warning').replaceAll('_', ' '), color: ORANGE };
    }
}

/** The warnings the map marks: a route stopped by ground the game doesn't walk is left to its stretch's one marker (the
 *  engine's `unwalked_surface`, which counts it), so a lake doesn't drown in a marker for every route across it. */
export function onTheMap(warnings) {
    const stretch = w => `${w.surface}/${w.stretch}`;
    const shown = new Set(warnings.filter(w => w.kind === 'unwalked_surface').map(stretch));
    return warnings.filter(w => !(w.kind === 'failed_route' && w.cause === 'unwalked_surface' && shown.has(stretch(w))));
}

/** The kinds the report counts on lines of their own; any other is listed with its reason. */
export const COUNTED = ['failed_route', 'closed_passage', 'expensive_crossing', 'bridge_not_crossed'];
