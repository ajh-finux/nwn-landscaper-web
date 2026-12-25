// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT
import {
    MAX_ELEVATION_FILE_BYTES,
    validateElevationImport,
    reviewElevationImport,
    elevationDisplay,
} from '../procedural/elevation-import.js';

const make = (tag, text) => {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    return node;
};

// No source mutation while reading or reviewing. The caller commits exactly
// one history operation only after full-detail review and explicit Apply.
export function mountRegionalElevationPanel({ host, getContext, readDetail, onApply, onRemove, status, elevationPixels }) {
    const panel = make('details');
    const heading = make('summary', 'Elevation / Import');
    const note = make(
        'p',
        'Import calibrated numeric heights. No interpretation of image colours. Existing source terrain remains unchanged until Apply.',
    );
    const file = make('input');
    file.type = 'file';
    file.accept = '.json,application/json';
    file.setAttribute('aria-label', 'Calibrated elevation JSON file');
    const input = make('textarea');
    input.rows = 8;
    input.placeholder = 'Paste calibrated elevation JSON here, or choose a file.';
    input.setAttribute('aria-label', 'Elevation import JSON');
    const example = make('button', 'Load JSON template');
    example.type = 'button';
    const review = make('button', 'Review full detail');
    review.type = 'button';
    const apply = make('button', 'Apply reviewed import');
    apply.type = 'button';
    apply.disabled = true;
    const remove = make('button', 'Remove saved elevation import');
    remove.type = 'button';
    const report = make('pre');
    report.setAttribute('aria-live', 'polite');
    report.style.whiteSpace = 'pre-wrap';
    report.style.overflowWrap = 'anywhere';
    report.style.maxHeight = '18rem';
    report.style.overflow = 'auto';
    const pictures = make('div');
    const beforeLabel = make('p', 'Before (physical metres, explicit datum mapping)');
    const afterLabel = make('p', 'After (overview-resolution heatmap; full detail reviewed separately)');
    const before = make('canvas'),
        after = make('canvas');
    for (const c of [before, after]) {
        c.width = 320;
        c.height = 320;
        c.style.width = '100%';
        c.style.height = 'auto';
        c.style.imageRendering = 'pixelated';
    }
    pictures.append(beforeLabel, before, afterLabel, after);
    pictures.hidden = true;
    panel.append(heading, note, file, input, example, review, apply, remove, report, pictures);
    host.append(panel);
    let revision = 0,
        ready = null,
        lastHistory = null,
        lastSaved = null,
        busy = false;
    const invalidate = () => {
        revision++;
        ready = null;
        apply.disabled = true;
        pictures.hidden = true;
        report.textContent = '';
    };
    const draw = (canvas, doc, range) => {
        const es = doc.region.areaIndex,
            as = new Map(doc.areas.map(a => [a.id, a]));
        const west = Math.min(...es.map(e => e.placement.x)),
            south = Math.min(...es.map(e => e.placement.y));
        const east = Math.max(...es.map(e => e.placement.x + e.width)),
            north = Math.max(...es.map(e => e.placement.y + e.height));
        const scale = Math.min(480 / (east - west), 480 / (north - south));
        canvas.width = Math.max(1, Math.round((east - west) * scale));
        canvas.height = Math.max(1, Math.round((north - south) * scale));
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#d4dde3';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.imageSmoothingEnabled = false;
        for (const e of es) {
            const g = as.get(e.areaId)?.elevation;
            if (!g || e.placement.z === null) continue;
            const tmp = make('canvas');
            tmp.width = g.width;
            tmp.height = g.height;
            tmp.getContext('2d').putImageData(new ImageData(elevationPixels(g, range, e.placement.z), g.width, g.height), 0, 0);
            ctx.drawImage(
                tmp,
                (e.placement.x - west) * scale,
                (north - e.placement.y - e.height) * scale,
                e.width * scale,
                e.height * scale,
            );
        }
    };
    const show = (doc, recipe, result) => {
        const old = elevationDisplay(doc, recipe, { before: true, approximate: true }),
            next = elevationDisplay(doc, recipe, { approximate: true });
        const range = {
            min: Math.min(old.region.physicalElevationRange.min, next.region.physicalElevationRange.min),
            max: Math.max(old.region.physicalElevationRange.max, next.region.physicalElevationRange.max),
        };
        draw(before, old, range);
        draw(after, next, range);
        pictures.hidden = false;
        const conflicts = result.seams.filter(s => s.maxDifference > 1e-4);
        report.textContent = [
            'Source: ' + recipe.source.name + ' — ' + recipe.source.reference,
            'Datum: ' + recipe.datum.name + ' — ' + recipe.datum.reference,
            'Shared heatmap range: ' + range.min.toFixed(2) + ' to ' + range.max.toFixed(2) + ' m',
            result.areas.length +
                ' covered areas; ' +
                result.changedSamples +
                ' changed samples; ' +
                result.movedPlacements +
                ' explicit placements moved',
            result.areas.filter(a => a.datumAssigned).length + ' explicitly resolved area offsets',
            ...result.areas.map(
                a =>
                    a.areaId +
                    ': ' +
                    a.changedSamples +
                    ' changed samples, ' +
                    a.movedPlacements +
                    ' moved, max delta ' +
                    a.maxAbsDelta.toFixed(2) +
                    ' m' +
                    (a.datumAssigned ? ' (explicit datum ' + a.datum + ' m)' : ''),
            ),
            result.seams.length + ' compared seams; ' + conflicts.length + ' residual discrepancies (not worsened)',
            ...conflicts
                .slice(0, 20)
                .map(s => s.areaIds.join(' / ') + ': ' + s.beforeMaxDifference.toFixed(3) + ' → ' + s.maxDifference.toFixed(3) + ' m'),
            ...(result.uncompared.length ? ['Uncompared neighboring unknown datums: ' + result.uncompared.join(', ')] : []),
            ...(result.waterAreas.length ? ['Water review required: ' + result.waterAreas.join(', ')] : []),
            'Water bodies and route definitions retained; flood extent, depth, flow and route grading are not recalculated.',
            'Covered numeric samples replace existing heights; nodata/outside coverage preserve them. Existing height ownership conflicts are refused.',
            'Apply records a single regional edit; export/import edits preserves the numeric source and calibration.',
        ].join('\n');
    };
    const refresh = () => {
        const { history, source } = getContext();
        panel.hidden = !history;
        const saved = history?.elevationImport ?? null;
        if (history !== lastHistory || saved !== lastSaved) {
            invalidate();
            lastHistory = history;
            lastSaved = saved;
            input.value = saved ? JSON.stringify(saved, null, 2) : '';
        }
        const locked = !!history?.authoringLayers.layers.find(l => l.id === 'base')?.locked;
        note.textContent =
            'Import calibrated numeric heights; no interpretation of image colours. Source terrain is unchanged. ' +
            (locked ? 'Base terrain is locked: unlock it in Layers before Apply.' : 'Apply records one undoable regional edit.');
        review.disabled = !source || busy;
        remove.disabled = !saved || busy || locked;
        apply.disabled = !ready || busy || locked;
    };
    input.addEventListener('input', invalidate);
    file.addEventListener('change', async () => {
        const f = file.files[0];
        file.value = '';
        if (!f) return;
        invalidate();
        const ticket = revision,
            ctx = getContext();
        try {
            if (!f.size || f.size > MAX_ELEVATION_FILE_BYTES) throw Error('Elevation JSON must be nonempty and at most 8 MiB');
            const value = await f.text();
            if (ticket !== revision || getContext().history !== ctx.history) return;
            input.value = value;
            report.textContent = 'Loaded ' + f.name + '; Review full detail before applying.';
        } catch (e) {
            if (ticket === revision) status(e.message, true);
        }
    });
    example.addEventListener('click', () => {
        const { source } = getContext();
        if (!source) return;
        invalidate();
        const loaded = source.region.areaIndex.filter(e => e.availability === 'loaded');
        const w = Math.min(...loaded.map(e => e.placement.x)),
            s = Math.min(...loaded.map(e => e.placement.y)),
            e = Math.max(...loaded.map(a => a.placement.x + a.width)),
            n = Math.max(...loaded.map(a => a.placement.y + a.height));
        const recipe = {
            format: 'finux-elevation-import',
            version: 1,
            source: { name: '', reference: '' },
            sourceBounds: [0, 0, 1, 1],
            regionBounds: [w, s, e, n],
            axes: { x: 'east', y: 'north' },
            units: 'm',
            datum: { name: 'unknown', sourceHeight: null, regionHeightM: null, reference: '' },
            areaOffsets: Object.fromEntries(loaded.filter(a => a.placement.z === null).map(a => [a.areaId, null])),
            grid: { width: 2, height: 2, values: [null, null, null, null] },
            policy: 'replace-covered-preserve-nodata',
        };
        input.value = JSON.stringify(recipe, null, 2);
        report.textContent =
            'Template only: replace blank provenance, datum references, unknown offsets and numeric grid. Remove offsets outside your chosen coverage. No example heights are assigned.';
    });
    review.addEventListener('click', async () => {
        invalidate();
        const ticket = revision,
            { history, source } = getContext();
        const snapshot = history?.snapshot();
        const current = () =>
            ticket === revision &&
            getContext().history === history &&
            history?.routes === snapshot?.routes &&
            history?.authoringLayers === snapshot?.authoringLayers &&
            history?.elevationImport === (snapshot?.elevationImport ?? null);
        busy = true;
        refresh();
        try {
            if (!history || !source) throw Error('Open a regional source first');
            if (new TextEncoder().encode(input.value).length > MAX_ELEVATION_FILE_BYTES) throw Error('Elevation JSON exceeds 8 MiB');
            const recipe = validateElevationImport(source, JSON.parse(input.value));
            const result = await reviewElevationImport(source, recipe, id => readDetail(id, history), {
                current,
                onProgress: (id, i, n) => {
                    report.textContent = 'Verifying original detail ' + i + ' / ' + n + ': ' + id;
                },
            });
            if (!current()) return;
            show(source, recipe, result);
            ready = { history, recipe, snapshot, result };
            status('Elevation review complete; Apply to record one undoable regional edit.');
        } catch (e) {
            if (current()) {
                report.textContent = e.message;
                status('Cannot review elevation: ' + e.message, true);
            }
        } finally {
            busy = false;
            refresh();
        }
    });
    apply.addEventListener('click', () => {
        const r = ready;
        if (!r) return;
        const { history } = getContext();
        if (
            history !== r.history ||
            history.routes !== r.snapshot.routes ||
            history.authoringLayers !== r.snapshot.authoringLayers ||
            history.elevationImport !== (r.snapshot.elevationImport ?? null)
        ) {
            invalidate();
            refresh();
            status('Regional edit changed; review again.', true);
            return;
        }
        try {
            if (history.elevationImport && !window.confirm('Replace the previous elevation import with this reviewed source?')) return;
            onApply(r.recipe, r.result);
            refresh();
            show(getContext().source, r.recipe, r.result);
            status('Elevation import recorded. Export edits to save the calibrated source.');
        } catch (e) {
            status(e.message, true);
        }
    });
    remove.addEventListener('click', () => {
        try {
            onRemove();
            refresh();
        } catch (e) {
            status(e.message, true);
        }
    });
    return { refresh, invalidate };
}
