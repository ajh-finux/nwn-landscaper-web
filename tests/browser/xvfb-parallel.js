// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Runs side by side must each get their own X display. Starts many Xvfb servers at once, as drivers run together do, and checks
// no two share a display; then opens two editors at once and makes an area in each.

import { openEditor, startXvfb } from './driver.js';

const COUNT = Number(process.argv[2] ?? 12);
const fail = msg => {
    console.error(`FAIL: ${msg}`);
    process.exitCode = 1;
};

const xs = await Promise.all(Array.from({ length: COUNT }, () => startXvfb({ width: 320, height: 240 })));
try {
    const displays = new Set(xs.map(x => x.display));
    if (displays.size !== COUNT) fail(`${COUNT} servers on ${displays.size} displays: ${xs.map(x => x.display).join(' ')}`);
    console.log(`${COUNT} Xvfb at once: ${[...displays].join(' ')}`);
} finally {
    await Promise.all(xs.map(x => x.stop()));
}

const eds = await Promise.all([openEditor(), openEditor()]);
try {
    await Promise.all(eds.map((ed, i) => ed.newArea(`side${i}`, { tiles: 4 })));
    const names = await Promise.all(eds.map(ed => ed.eval(() => window.landscaper.area().name)));
    if (names.join() !== 'side0,side1') fail(`areas made: ${names.join(' ')}`);
    else console.log('two editors at once: each made its area');
} finally {
    await Promise.all(eds.map(ed => ed.close()));
}
if (!process.exitCode) console.log('PASS');
