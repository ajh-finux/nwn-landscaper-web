// SPDX-License-Identifier: MIT


// Whole review assemblies use their authored pivots. The Wattle kit is
// available here as individual pieces for manual placement at its sockets.
const pickets = [
    ['fx_p02test', 'Tied upright pickets'],
    ['fx_p09test', 'Arched-height pickets'],
];

const palisades = [
    ['fx_p03test', 'Staggered inclined pickets'],
    ['fx_p05test', 'Broad squared stockade'],
    ['fx_p06test', 'Palisade with projecting stakes'],
    ['fx_p07test', 'Horizontal crib-log palisade'],
    ['fx_p08test', 'Crossing low braced logs'],
    ['fx_ph12test', 'Palisade on battered stone'],
    ['fx_ph15test', 'Stone-toed upright palisade'],
    ['fx_ph21test', 'Heavy crib-log timber parapet'],
    ['fx_ph22test', 'Sloped timber screen'],
    ['fx_ph24test', 'Braced low log wall'],
];

const ends = [['l', 'left end'], ['m', 'middle'], ['r', 'right end']];
const wattle = [40, 60, 80].flatMap(width => [0, 1].flatMap(phase =>
    ends.map(([end, position]) => [
        'fx_wt' + width + phase + end, width + ' cm · ' + (phase === 0 ? 'A' : 'B') + ' · ' + position,
    ]),
));
for (let i = 0; i < 5; i++) wattle.push(['fx_wtpost' + i, 'Wattle post ' + (i + 1)]);

const palisadeAddOns = [
    ['fx_ph11test', 'Stone-footing fighting deck'],
    ['fx_ph13test', 'Boulder-mounted timber lookout'],
    ['fx_ph14test', 'Rubble-bank timber lookout'],
    ['fx_ph23test', 'Raised timber platform wall'],
];

export const BARRIER_GROUPS = [
    {
        label: 'Palisade', icon: 'barrier-palisade',
        styles: [['wood', 'Draw palisade', 'barrier-palisade']],
        sectionIcon: 'barrier-picket',
        sections: [['Picket samples', pickets], ['Whole visual-test assemblies', palisades], ['Lookouts and decks', palisadeAddOns]],
    },
    {
        label: 'Fence', icon: 'barrier-fence',
        styles: [['cedar', 'Cedar rail fence', 'barrier-fence'], ['wattle', 'Woven Wattle', 'barrier-wattle']],
        sections: [['Wattle assembled sample', [['fx_wtref240', 'Wattle 2.4 m assembled sample']]], ['Wattle components', wattle]],
    },
    {
        label: 'Wall', icon: 'barrier-wall',
        styles: [['dry-stone', 'Draw dry-stone wall (plain ends)', 'barrier-wall']],
        tileLabels: { 'dry-stone': 'Dry-stone wall' },
        sections: [],
    },
];
