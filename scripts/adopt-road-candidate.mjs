// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

// Offline validation uses the editor test module graph, without a live host.
import '../tests/browser.js';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
const { Area } = await import('../js/area.js');
const { CanvasDocument } = await import('../js/canvas-document.js');
const [source, command, destination] = process.argv.slice(2);
if (!source || !command || !destination || resolve(source) === resolve(destination))
    throw new Error('Usage: node scripts/adopt-road-candidate.mjs source.json command.json candidate.json');
const before = JSON.parse(readFileSync(source));
const doc = new CanvasDocument(Area.fromJSON(structuredClone(before)));
doc.apply(JSON.parse(readFileSync(command)));
const after = doc.area.toJSON();
for (const key of Object.keys(before))
    if (!['palette', 'paintCurves'].includes(key) && JSON.stringify(before[key]) !== JSON.stringify(after[key]))
        throw new Error(`Conversion changed protected source field: ${key}`);
writeFileSync(destination, JSON.stringify(after), { flag: 'wx' });
console.log(JSON.stringify({ curves: after.paintCurves.length, undoSteps: doc.area.undoStack.length, protectedFieldsUnchanged: true }));
