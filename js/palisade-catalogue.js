// SPDX-License-Identifier: MIT
// Finux registered and effective catalogue, registration 45b8d457.
import * as dm from './dmath.js';
import { SPACING } from './area.js';
export const PALISADE_PROVIDER = 'fxp_4a58abd65c58';
export const PALISADE_STAKES = Object.freeze(
    [
        {
            appearance_id: 16869,
            resref: 'fx_palis041',
            label: 'Palisade Pointed Weathered Grey 36L x 32W x 278H cm',
            finish: 'Weathered Grey',
            cap: 'pointed',
            length_along_wall_m: 0.36,
            width_across_wall_m: 0.32,
            height_above_pivot_m: 2.78,
            buried_depth_m: 0.65,
            mesh_bounds_m: [
                [-0.18, -0.16, -0.65],
                [0.18, 0.19795805827233173, 2.78],
            ],
            axis: '+X',
            straight_overlap_m: 0.025,
        },
        {
            appearance_id: 16870,
            resref: 'fx_palis042',
            label: 'Palisade Squared Weathered Grey 36L x 32W x 276H cm',
            finish: 'Weathered Grey',
            cap: 'squared',
            length_along_wall_m: 0.36,
            width_across_wall_m: 0.32,
            height_above_pivot_m: 2.764694082221554,
            buried_depth_m: 0.65,
            mesh_bounds_m: [
                [-0.18, -0.16, -0.65],
                [0.18, 0.19795805827233173, 2.764694082221554],
            ],
            axis: '+X',
            straight_overlap_m: 0.025,
        },
        {
            appearance_id: 16871,
            resref: 'fx_palis043',
            label: 'Palisade Pointed Natural Brown 49L x 43W x 307H cm',
            finish: 'Natural Brown',
            cap: 'pointed',
            length_along_wall_m: 0.49,
            width_across_wall_m: 0.43,
            height_above_pivot_m: 3.07,
            buried_depth_m: 0.65,
            mesh_bounds_m: [
                [-0.245, -0.2599964635743294, -0.65],
                [0.245, 0.215, 3.07],
            ],
            axis: '+X',
            straight_overlap_m: 0.025,
        },
        {
            appearance_id: 16872,
            resref: 'fx_palis044',
            label: 'Palisade Squared Natural Brown 49L x 43W x 305H cm',
            finish: 'Natural Brown',
            cap: 'squared',
            length_along_wall_m: 0.49,
            width_across_wall_m: 0.43,
            height_above_pivot_m: 3.0527658696945816,
            buried_depth_m: 0.65,
            mesh_bounds_m: [
                [-0.245, -0.2599964635743294, -0.65],
                [0.245, 0.215, 3.0527658696945816],
            ],
            axis: '+X',
            straight_overlap_m: 0.025,
        },
        {
            appearance_id: 16873,
            resref: 'fx_palis045',
            label: 'Palisade Pointed Dark Bark 62L x 54W x 330H cm',
            finish: 'Dark Bark',
            cap: 'pointed',
            length_along_wall_m: 0.62,
            width_across_wall_m: 0.54,
            height_above_pivot_m: 3.3,
            buried_depth_m: 0.65,
            mesh_bounds_m: [
                [-0.31, -0.27, -0.65],
                [0.31, 0.3319986200105835, 3.3],
            ],
            axis: '+X',
            straight_overlap_m: 0.025,
        },
        {
            appearance_id: 16874,
            resref: 'fx_palis046',
            label: 'Palisade Squared Dark Bark 62L x 54W x 329H cm',
            finish: 'Dark Bark',
            cap: 'squared',
            length_along_wall_m: 0.62,
            width_across_wall_m: 0.54,
            height_above_pivot_m: 3.2887725982063825,
            buried_depth_m: 0.65,
            mesh_bounds_m: [
                [-0.31, -0.27, -0.65],
                [0.31, 0.3319986200105835, 3.2887725982063825],
            ],
            axis: '+X',
            straight_overlap_m: 0.025,
        },
    ].map(s => Object.freeze({ ...s, mesh_bounds_m: Object.freeze(s.mesh_bounds_m.map(p => Object.freeze(p))) })),
);
export const PALISADE_LIMIT = 512;
export const byRef = new Map(PALISADE_STAKES.map(s => [s.resref, s]));
const fail = (ok, message) => {
    if (!ok) throw new Error(message);
};
export const defaultPalisade = () => ({ variants: PALISADE_STAKES.map(s => s.resref), mode: 'cycle', seed: 1, lower: 0, offsets: [] });
export function bermLimits(settings) {
    const stakes = settings.variants.map(ref => byRef.get(ref));
    const maxHeight = Math.max(...stakes.map(s => s.height_above_pivot_m));
    const bury = Math.max(...stakes.map(s => s.buried_depth_m));
    const minHeight = Math.ceil(10 * Math.max(0.5, maxHeight * 0.2, bury * 0.8)) / 10;
    const lean = Math.min(45, Math.abs(settings.leanDeg ?? 0) + (settings.angleImperfection ?? 0) * 0.45);
    const gateReach = Math.max(0, ...(settings.gates ?? []).filter(g => g.bermMode !== 'through').flatMap(g => gateByKind.get(g.kind).openLeafCollision.map(b => b[4])));
    const footing = Math.max(...stakes.map(s => {
        const [lo, hi] = s.mesh_bounds_m;
        const tail = dm.hypot(-lo[2], Math.max(-lo[0], hi[0]));
        return Math.max(-lo[1], hi[1]) + tail * dm.sin(lean * Math.PI / 180);
    }));
    // Bilinear terrain can reach the opposite corner of a cell at a diagonal crossing.
    const crest = 2 * (Math.max(footing, gateReach) + SPACING * Math.SQRT2);
    return { minHeight, crest, minWidth: Math.ceil(10 * crest) / 10 };
}
export function palisadeSettings(raw) {
    fail(raw && typeof raw === 'object' && !Array.isArray(raw), 'Missing palisade settings');
    const { variants, mode, seed, lower, offsets = [], gates, gapCm, imperfection = 0, leanDeg, tilt = 0, angleImperfection = 0, berm } = raw;
    fail(leanDeg === undefined || (Number.isFinite(leanDeg) && Math.abs(leanDeg) <= 45), 'Lean must fit ±45 degrees');
    fail(Number.isInteger(tilt) && tilt >= 0 && tilt <= 100, 'Tilt must be an integer from 0 to 100');
    fail(Number.isInteger(angleImperfection) && angleImperfection >= 0 && angleImperfection <= 100, 'Angular imperfection must be 0–100');
    fail(!tilt || !angleImperfection, 'Choose either angular imperfection or the old tilt setting');
    fail(Number.isInteger(imperfection) && imperfection >= 0 && imperfection <= 100, 'Spacing variance must be an integer from 0 to 100');
    fail(gapCm === undefined || (Number.isFinite(gapCm) && gapCm >= -10 && gapCm <= 100), 'Stake spacing must be −10 to +100 cm');
    fail(
        Array.isArray(variants) && variants.length >= 1 && variants.length <= 24 && variants.every(v => byRef.has(v)),
        'Choose a sequence of 1–24 registered palisade variants',
    );
    fail(
        ['cycle', 'seeded'].includes(mode) && Number.isInteger(seed) && seed >= 0 && seed <= 0xffffffff,
        'Invalid palisade sequence or seed',
    );
    fail(Number.isFinite(lower) && lower >= 0 && lower <= 0.3, 'Palisade lowering must be 0–0.30 m');
    fail(
        Array.isArray(offsets) &&
            offsets.length <= PALISADE_LIMIT &&
            offsets.every(
                v =>
                    Array.isArray(v) &&
                    v.length === 2 &&
                    Number.isInteger(v[0]) &&
                    v[0] >= 0 &&
                    v[0] < PALISADE_LIMIT &&
                    Number.isFinite(v[1]) &&
                    v[1] >= -0.3 &&
                    v[1] <= 0,
            ) &&
            new Set(offsets.map(v => v[0])).size === offsets.length,
        'Invalid or duplicate per-stake lowering',
    );
    const checkedGates = gates === undefined ? undefined : gateSettings(gates);
    if (berm !== undefined) {
        fail(berm && ['existing', 'fresh'].includes(berm.mode), 'Choose an existing-terrain or fresh-dirt berm');
        const limits = bermLimits({ variants, gates: checkedGates, leanDeg, angleImperfection });
        fail(Number.isFinite(berm.height) && berm.height >= limits.minHeight && berm.height <= 5,
            'Berm height must be ' + limits.minHeight + '–5 m for these stakes');
        fail(Number.isFinite(berm.width) && berm.width >= limits.minWidth && berm.width <= 40,
            'Berm width must be ' + limits.minWidth + '–40 m for this barrier footing');
        fail(berm.bias === undefined || (Number.isInteger(berm.bias) && berm.bias >= -100 && berm.bias <= 100),
            'Berm slope bias must be −100 to 100');
        fail(berm.crestWidth === undefined || (Number.isFinite(berm.crestWidth) && berm.crestWidth >= limits.crest && berm.crestWidth <= berm.width),
            'Berm crest width must fit between the stake footing and the base width');
        fail(berm.crestShift === undefined || (Number.isInteger(berm.crestShift) && Math.abs(berm.crestShift) <= 100),
            'Berm crest shift must be −100 to 100');
    }
    return {
        variants: [...variants],
        mode,
        seed,
        lower,
        offsets: offsets.map(v => [...v]).sort((a, b) => a[0] - b[0]),
        ...(checkedGates === undefined ? {} : { gates: checkedGates }),
        ...(gapCm === undefined ? {} : { gapCm }),
        ...(imperfection === 0 ? {} : { imperfection }),
        ...(leanDeg === undefined ? {} : { leanDeg }),
        ...(tilt ? { tilt } : {}),
        ...(angleImperfection ? { angleImperfection } : {}),
        ...(berm ? { berm: { mode: berm.mode, width: berm.width, height: berm.height, ...(berm.bias ? { bias: berm.bias } : {}), ...(berm.crestWidth === undefined ? {} : { crestWidth: berm.crestWidth }), ...(berm.crestShift ? { crestShift: berm.crestShift } : {}) } } : {}),
    };
}

// Effective staged gate catalogue, canonical 7eb0c92d; UTD Appearance=0,
// GenericType_New selects the registered genericdoors row. No inferred IDs.
export const PALISADE_GATES = Object.freeze(
    [
        {
            kind: 'foot',
            frame: 'fx_pgate01f',
            door: 'fx_pgate01d',
            frameAppearance: 16876,
            doorGenericType: 3208,
            terminals: [-1.33, 1.33],
            widthOpen: 1.3250000029802322,
            widthBetweenPosts: 1.6799999475479126,
            openLeafCollision: [[0.48500002920627594, 0.1315000057220459, 0, 0.7370000183582306, 1.7184999585151672, 2.3987808227539062]],
            finish: 'Weathered Grey',
        },
        {
            kind: 'double',
            frame: 'fx_pgate02f',
            door: 'fx_pgate02d',
            frameAppearance: 16877,
            doorGenericType: 3209,
            terminals: [-2.28, 2.28],
            widthOpen: 2.610000044107437,
            widthBetweenPosts: 3.319999933242798,
            openLeafCollision: [
                [-1.5570000112056732, 0.1315000057220459, 0, -1.3050000220537186, 1.705500066280365, 2.5992653369903564],
                [1.3050000220537186, 0.1315000057220459, 0, 1.5570000112056732, 1.705500066280365, 2.5982160568237305],
            ],
            finish: 'Natural Brown',
        },
        {
            kind: 'cart',
            frame: 'fx_pgate03f',
            door: 'fx_pgate03d',
            frameAppearance: 16878,
            doorGenericType: 3210,
            terminals: [-3.1799999999999997, 3.1799999999999997],
            widthOpen: 4.210000187158585,
            widthBetweenPosts: 4.920000076293945,
            openLeafCollision: [
                [-2.357000082731247, 0.1315000057220459, 0, -2.1050000935792923, 2.5054998993873596, 2.7834033966064453],
                [2.1050000935792923, 0.1315000057220459, 0, 2.357000082731247, 2.5054998993873596, 2.7956767082214355],
            ],
            finish: 'Dark Bark',
        },
    ].map(g =>
        Object.freeze({
            ...g,
            terminals: Object.freeze(g.terminals),
            openLeafCollision: Object.freeze(g.openLeafCollision.map(b => Object.freeze(b))),
        }),
    ),
);
export const gateByKind = new Map(PALISADE_GATES.map(g => [g.kind, g]));
export const gateByBlueprint = new Map(
    PALISADE_GATES.flatMap(g => [
        [g.frame, g],
        [g.door, g],
    ]),
);
export function gateSettings(gates) {
    fail(Array.isArray(gates) && gates.length <= 16, 'Choose at most 16 palisade gate markers');
    const ids = new Set();
    return gates
        .map(g => {
            fail(
                g &&
                    typeof g.id === 'string' &&
                    /^[A-Za-z0-9_-]{1,64}$/.test(g.id) &&
                    !ids.has(g.id) &&
                    gateByKind.has(g.kind) &&
                    Number.isFinite(g.distance) &&
                    g.distance > 0 &&
                    g.distance <= 10000,
                'Invalid or duplicate gate marker (kind and distance from spline start in metres required)',
            );
            fail(g.bermMode === undefined || g.bermMode === 'on' || g.bermMode === 'through',
                'Choose On berm or Through berm for this gate.');
            ids.add(g.id);
            return { id: g.id, kind: g.kind, distance: g.distance, ...(g.bermMode === 'through' && { bermMode: 'through' }) };
        })
        .sort((a, b) => a.distance - b.distance || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

// A simple named filter maps to the immutable catalogue. Keep the exact
// sequence on load; filtering is only an explicit user action.
export const stakeGap = settings => (settings.gapCm ?? -2.5) / 100;
export function namedStakeVariants(size = 'all', top = 'all') {
    const variants = PALISADE_STAKES.filter(
        s => (size === 'all' || String(s.length_along_wall_m) === size) && (top === 'all' || s.cap === top),
    ).map(s => s.resref);
    fail(variants.length, 'Choose a registered stake size and top');
    return variants;
}
export function stakeChoiceState(variants) {
    for (const size of ['all', '0.36', '0.49', '0.62'])
        for (const top of ['all', 'pointed', 'squared']) {
            const refs = namedStakeVariants(size, top);
            if (refs.length === variants.length && refs.every((v, i) => v === variants[i])) return { size, top };
        }
    return { size: 'custom', top: 'all' };
}
