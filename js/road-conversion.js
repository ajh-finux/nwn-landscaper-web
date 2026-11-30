// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

import { validateAnchors } from './paint-curve.js';
import { appendPaintRun } from './paint-ownership.js';

// Adoption does not repaint the imported road. Its exact, possibly mixed-material
// footprint becomes the first editable version. The fourth run value is the
// current material; the third is clean ground restored when that version moves.
// All preconditions and records are checked before the single undo boundary.
export function prepareRoadConversion(area, conversion) {
    const { palette, existing, curves, clean, textures = [] } = conversion;
    if (JSON.stringify(palette) !== JSON.stringify(area.palette) || JSON.stringify(existing) !== JSON.stringify(area.paintCurves))
        throw new Error('Road conversion is stale. Generate it from the current map.');
    if (!Array.isArray(curves) || !curves.length || curves.length + existing.length > 128)
        throw new Error('Invalid conversion curve count');
    if (!Array.isArray(clean)) throw new Error('Conversion needs clean ground runs');
    if (!Array.isArray(textures) || textures.some(id => typeof id !== 'string' || !/^[a-zA-Z0-9_:@.-]{1,64}$/.test(id)))
        throw new Error('Invalid conversion textures');
    const nextPalette = [...new Set([...palette, ...textures])];
    if (nextPalette.length > 255) throw new Error('Conversion palette full');
    const ids = new Set(existing.map(c => c.id));
    const checkRuns = (runs, adoption) => {
        if (!Array.isArray(runs)) throw new Error('Invalid conversion footprint');
        let end = 0,
            count = 0;
        for (const run of runs) {
            const [start, length, under, owned] = run;
            if (
                run.length !== (adoption ? 4 : 3) ||
                !Number.isInteger(start) ||
                !Number.isInteger(length) ||
                start < end ||
                length < 1 ||
                start + length > area.materials.length ||
                !Number.isInteger(under) ||
                under < 0 ||
                under >= nextPalette.length
            )
                throw new Error('Invalid conversion ground run');
            end = start + length;
            count += length;
            if (adoption) {
                if (!Number.isInteger(owned) || owned < 0 || owned >= palette.length) throw new Error('Invalid conversion owned material');
                for (let k = start; k < end; k++)
                    if (area.materials[k] !== owned || area.blend[k] !== 0)
                        throw new Error('Road ground changed or contains soft paint. Regenerate a hard-paint conversion.');
            }
        }
        if (count > area.materials.length || (adoption && count > 100000)) throw new Error('Conversion footprint too large');
    };
    checkRuns(clean, false);
    const ground = new Map();
    for (const [start, count, material] of clean) for (let k = start; k < start + count; k++) ground.set(k, material);
    const occupied = new Set();
    for (const curve of existing)
        for (const [start, count, under] of curve.runs) if (under >= 0) for (let k = start; k < start + count; k++) occupied.add(k);
    const adopted = curves.map(curve => {
        if (
            typeof curve.id !== 'string' ||
            typeof curve.version !== 'string' ||
            !/^[a-zA-Z0-9_-]{1,64}$/.test(curve.id) ||
            ids.has(curve.id) ||
            !/^[a-zA-Z0-9_-]{1,64}$/.test(curve.version)
        )
            throw new Error('Invalid conversion identity');
        ids.add(curve.id);
        if (
            curve.name != null &&
            (typeof curve.name !== 'string' || curve.name.length > 100 || Array.from(curve.name).some(c => c.charCodeAt(0) < 32))
        )
            throw new Error('Invalid conversion name');
        if (
            !nextPalette.includes(curve.texture) ||
            !Number.isFinite(curve.radius) ||
            curve.radius < 0.5 ||
            curve.radius > 50 ||
            !Number.isFinite(curve.strength) ||
            curve.strength < 0 ||
            curve.strength > 1
        )
            throw new Error('Invalid conversion paint settings');
        const anchors = validateAnchors(area, curve.anchors);
        checkRuns(curve.runs, true);
        if (!curve.runs.length) throw new Error('Empty adopted footprint');
        for (const [start, count, under] of curve.runs)
            for (let k = start; k < start + count; k++) {
                if (ground.get(k) !== under) throw new Error('Adopted footprint lacks clean ground');
                if (occupied.has(k)) throw new Error('Adopted road overlaps an owned curve');
                occupied.add(k);
            }
        return {
            id: curve.id,
            version: curve.version,
            ...(curve.name ? { name: curve.name } : {}),
            anchors,
            radius: curve.radius,
            strength: curve.strength,
            texture: curve.texture,
            runs: structuredClone(curve.runs),
        };
    });
    // Existing human curves may also have imported road in their old underlay.
    // Rebase only that saved underlay; never repaint their current owned samples.
    const rebased = existing.map(curve => {
        const runs = [];
        for (const run of curve.runs) {
            const [start, count, under, owned = palette.indexOf(curve.texture), underBlend = 0, ownedBlend = 0] = run;
            for (let k = start; k < start + count; k++) {
                const replaced = under >= 0 && ground.has(k);
                const value = replaced ? ground.get(k) : under;
                appendPaintRun(runs, k, value, owned, replaced ? 0 : underBlend, ownedBlend, run.length >= 4);
            }
        }
        return { ...curve, runs };
    });
    return () => {
        area.palette = nextPalette;
        area.paintCurves = [...rebased, ...adopted];
    };
}
