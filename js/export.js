// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Export (the area built into the module) and Check paths (the export's planning and route simulation, nothing built): the
// area sent to the engine, its report shown.

import { thingsForExport } from './things.js';
import { mapExportReceipt, mapExported } from './save.js';
import { ambienceForExport } from './ambience.js';
import { fallsForExport } from './waterfalls.js';
import { api, engine, failure } from './api.js';
import { $, el, say } from './dom.js';
import { exportProgressOf } from './exportjob.js';
import { showReport, showError } from './report.js';
import { web } from './web.js';
import { downloadExport } from './webdemo.js';
import { shadersForExport } from './gamefolder.js';
import { streamFlowExportBlock } from './stream-flow-tool.js';
import { exportBlocked } from './missing.js';
import { supportsWallExport, prepareDryStoneNative, savedDryStone } from './dry-stone-native.js';
import { blendForSave } from './blend.js';
import { pieceOf } from './canvaspub.js';
import { askExportSettings } from './exportdialog.js';
import { bandSent, lastFrom, rememberKept, saveSettings, settingsOf } from './exportsettings.js';

/** What app.js gives this file (initExport): `area()`, `readOnly()`, `view`, `saveSoon()` and `flushSave()`. */
let ctx = null;

/** The area open, as landscaper serve takes it: the query string has its name and simple settings (tiles, shadow, kind, roof,
 *  clearance, module, halo: its band's samples a side); the body is its heights (its band's, with one) (f32 a sample), each sample's palette index (u8), then JSON with its lists and
 *  objects (palette, water, chasm, lights, entrances, atmosphere, objects, things, settings, originals, ambience, drawn waterfalls, and the
 *  blend layer when any sample has a weight). */
export function areaRequest({ allowPreviewTerrain = false, dryStoneNative, area = ctx.area() } = {}) {
    const a = area;
    if (a.finuxArchitectPlacements?.length) throw new Error('Native export and path checking are unavailable for Architect constructions: geometry and collision are not compiled yet. Save the editable area instead, or remove the placements.');
    const flowBlocked = streamFlowExportBlock(a);
    const previewCurves = a.curves.filter(c => c.flow != null).map(({ id, featureKind, flow }) => ({ id, featureKind, flow }));
    if (flowBlocked && !allowPreviewTerrain) throw new Error(flowBlocked);
    if (a.canvas) throw new Error('A canvas is exported and checked by its pieces, once it is cut into areas.');
    // With a band, its grids (the area's in their middle): the engine's halo, drawn past the edge in the game. The chasm and the
    // water stay in the area's own samples; the engine moves them into the larger grid.
    // (An import's band left as it came stays out: bandSent.)
    // (a cave's band follows its open edges while nobody shaped it: Band.follow)
    if (a.band?.follow(a)) ctx.view?.markBand?.();
    const band = bandSent(a);
    band?.sync(a);
    const extra = new TextEncoder().encode(
        JSON.stringify({
            palette: a.palette,
            water: a.water,
            chasm: a.chasmRuns(),
            lights: a.lightsForExport(),
            entrances: a.entrances,
            atmosphere: a.atmosphere,
            objects: a.objects,
            things: thingsForExport(a.things),
            settings: a.settings,
            originals: a.originals,
            ...(a.groups.length ? { groups: a.groups } : {}),
            ...(a.groupPolicy ? { groupPolicy: a.groupPolicy } : {}),
            // Keep the editor's original records separately from the sanitized
            // things used by the native generator.
            editorThings: a.things,
            paintCurves: a.paintCurves,
            dryStoneNative,
            ...(previewCurves.length && { curves: previewCurves }),
            nextObjectId: a.nextObjectId,
            nextThingId: a.nextThingId,
            created: a.created,
            layers: a.layers.length ? a.layers : undefined,
            ambience: ambienceForExport(a),
            falls: fallsForExport(a),
            // (Draw > Bridge, as saved; none for an area without them)
            bridges: a.bridges.length ? a.bridges : undefined,
            // (as saved, none when never chosen: the engine reads an older area's ground and download from its atmosphere)
            export: a.export ?? undefined,
            // (in the JSON, not after the paint: an engine from before the layer reads all that follows the paint as JSON)
            blend: blendForSave(band ? band.blend : a.blend) ?? undefined,
        }),
    );
    const h = band ? band.heights : a.heights,
        paint = band ? band.materials : a.materials;
    const heights = new Uint8Array(h.buffer, h.byteOffset, h.byteLength);
    const body = new Uint8Array(heights.byteLength + paint.byteLength + extra.byteLength);
    body.set(heights);
    body.set(paint, heights.byteLength);
    body.set(extra, heights.byteLength + paint.byteLength);
    const query = new URLSearchParams({ name: a.name, tiles: a.tiles, tilesY: a.tilesY });
    // Only generated masonry may use the extended export allowance.
    if (dryStoneNative?.walls?.length) query.set('fittedWalls', '1');
    if (a.shadow != null) query.set('shadow', a.shadow);
    if (band) query.set('halo', band.n);
    if (a.enclosed()) {
        query.set('kind', a.kind);
        query.set('roof', a.roof);
        if (a.clearance > 0) query.set('clearance', a.clearance);
    }
    query.set('module', a.module || a.name);
    return { query: query.toString(), body };
}

function canvasWallBlock(a) {
    return a.canvas && savedDryStone(a).length ? 'Dry-stone wall export is not yet supported for cut-up canvases.' : '';
}

async function nativeWallRequest(a) {
    if (!savedDryStone(a).length) return undefined;
    const res = await api('/api/dry-stone-native');
    const capability = res.ok ? await res.json() : null;
    if (!supportsWallExport(capability?.revision, savedDryStone(a), capability?.straightJunctions))
        throw new Error('This engine cannot export the dry-stone masonry. No files were changed.');
    say('Fitting dry-stone masonry for export…');
    const prepared = await prepareDryStoneNative(a);
    if (ctx.area() !== a || ctx.readOnly()) throw new Error('The open area changed while preparing the wall.');
    return prepared;
}

/** Sends the area to `what` (export or check), as `req` (areaRequest's) asks; its report, or throws. */
export async function sendArea(what, req = areaRequest()) {
    const { query, body } = req;
    const res = await api(`/api/${what}?${query}`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body });
    if (res.status === 404 || res.status === 501) throw new Error('This page is not being served by landscaper. Run: landscaper serve');
    if (!res.ok) throw new Error(await failure(res));
    return await res.json();
}

/** The Live check's last request and its answer (liveCheckArea), until an export: autosave asks for a check after every edit,
 *  edits the check doesn't read too (an underlay picture), and a large area's check takes the engine's cores for many seconds. */
let lastCheck = null;
/** How long an answer stands for the same request (ms): as long as the engine keeps a check's (serve/export.rs CHECK_KEPT). */
const CHECK_KEPT_MS = 120_000;

/** The path check of the area open, as the Live check asks for it: the last answer when it would send the same request again
 *  within CHECK_KEPT_MS and no export has run since, else the engine's. */
export async function liveCheckArea() {
    const a = ctx.area();
    const req = areaRequest();
    const l = lastCheck;
    if (l && l.area === a && l.query === req.query && Date.now() - l.at < CHECK_KEPT_MS && sameBytes(l.body, req.body)) return l.report;
    const report = await sendArea('check', req);
    lastCheck = { area: a, query: req.query, body: req.body, report, at: Date.now() };
    return report;
}

function sameBytes(x, y) {
    if (x.length !== y.length) return false;
    for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return false;
    return true;
}

/** How often a running export's progress is asked for (ms). */
const POLL_MS = 1000;

/** The report box while area `name` exports: its estimate, a bar with the step and time left, and Cancel when `cancel` is
 *  given (the engine stops between tiles; the browser page's engine can't be reached until it is done). `show(p)` updates it
 *  from the engine's progress. */
function progressBox(name, cancel) {
    const estimate = el('p', { className: 'export-eta', textContent: 'Estimating the time…' });
    const bar = el('progress', { className: 'export-bar', max: 1 });
    const step = el('p', { className: 'note export-step' });
    const stop = cancel
        ? el('button', {
              type: 'button',
              className: 'export-cancel',
              textContent: 'Cancel export',
              onclick: () => {
                  stop.disabled = true;
                  stop.textContent = 'Cancelling…';
                  cancel();
              },
          })
        : null;
    const title = el('h3', { className: 'export-title', textContent: `Exporting ${name}` });
    $('reportBody').replaceChildren(title, estimate, bar, step, ...(stop ? [stop] : []));
    $('report').hidden = false;
    // (The bar never goes back: a slower tile than expected stretches the time left, not the work done.)
    let most = 0;
    return {
        /** `label`: a canvas job's ("rivl: rivl02 (piece 2 of 3)"); its bar is the whole canvas's. */
        show(p, label) {
            const v = exportProgressOf(p);
            const piece = pieceOf(label, v.fraction ?? 0);
            if (piece) title.textContent = `Exporting ${name}: ${piece.piece}, piece ${piece.k} of ${piece.n}`;
            if (v.estimate) estimate.textContent = v.estimate;
            step.textContent = v.step;
            const f = piece ? piece.overall : v.fraction;
            if (f == null) bar.removeAttribute('value');
            else bar.value = most = Math.max(most, f);
        },
    };
}

/** Exports the area open as a job, its progress in the report box: its report, or throws. An engine older than the job route
 *  exports as before, with no progress. */
async function exportWithProgress(name) {
    const area = ctx.area();
    const { query, body } = areaRequest({ dryStoneNative: await nativeWallRequest(area), area });
    const res = await api(`/api/export/job?${query}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream' },
        body,
    });
    if (res.status === 404 || res.status === 501) return sendArea('export');
    return followJob(res, name);
}

/** Bake the exact saved area for a requested native module commit. Use the
 * ordinary export job/native wall request and all normal refusal guards, but
 * keep the already selected export settings and do not deploy anything. */
export async function exportForModule() {
    const area=ctx.area();
    if(!area||ctx.readOnly()||area.canvas)throw new Error('A single editable module area is required.');
    const blocked=canvasWallBlock(area)||streamFlowExportBlock(area)||exportBlocked();
    if(blocked)throw new Error(blocked);
    await ctx.flushSave();
    if(ctx.area()!==area||ctx.readOnly())throw new Error('The open area changed before the module bake.');
    return exportWithProgress(area.name);
}

/** Shared module terrain export uses the acknowledged snapshot, never the
 * mutable live area. Existing fitted masonry requires its separate adapter. */
export async function exportForSharedModule(area,stillOwned) {
    if(!stillOwned()||!area||area.canvas||savedDryStone(area).length)
        throw new Error('A terrain-only acknowledged snapshot is required for shared module export.');
    const blocked=streamFlowExportBlock(area)||exportBlocked();
    if(blocked)throw new Error(blocked);
    const req=areaRequest({area});
    const res=await api('/api/export/job?'+req.query,{method:'POST',headers:{'Content-Type':'application/octet-stream'},body:req.body});
    if(res.status===404||res.status===501)return sendArea('export',req);
    return followJob(res,area.name);
}

/** Follows the export job `res` started, its progress in the report box: its result, or throws. */
async function followJob(res, name) {
    if (!res.ok) throw new Error(await failure(res));
    const box = progressBox(name, () => api('/api/export/job/cancel', { method: 'POST' }));
    let job = await res.json();
    for (;;) {
        box.show(job.progress, job.area);
        if (!job.running) break;
        await new Promise(r => setTimeout(r, POLL_MS));
        const next = await api('/api/export/job');
        if (!next.ok) throw new Error(await failure(next));
        job = await next.json();
    }
    if (job.cancelled) throw Object.assign(new Error('The export was cancelled: the last export is as it was.'), { cancelled: true });
    if (job.error) throw new Error(job.error);
    return job.result;
}

/** Exports the area open in the browser page, whose engine says how far it is in its log (worker.js): its report. */
async function exportInPage(name) {
    const box = progressBox(name, null);
    web.progress = p => box.show(p);
    try {
        return await sendArea('export');
    } finally {
        web.progress = null;
    }
}

/** Keeps what the export of `a` with settings `s`, started at `started` (ms), measured: shown in its next Export dialog. */
function noteLast(a, report, s, started, receipt) {
    const unchanged = mapExportReceipt(a) === receipt;
    // (A check compares the area with its last export: the next one asks the engine.)
    lastCheck = null;
    a.lastExport = lastFrom(report, s, (performance.now() - started) / 1000);
    ctx.saveSoon?.();
    if (unchanged) mapExported(a,mapExportReceipt(a));
}

/** The markers of `report` (an export's or a path check's of area `a`) on the ground, when `a` is still the area open: another
 *  area opened meanwhile gets none of them, and the status line says whose the report is. */
function showMarkers(a, report) {
    if (ctx.area() === a) {
        ctx.view.setMarkers(report.warnings || []);
        say('');
    } else say(`The report is ${a.name}'s, which is no longer open: open it again to see where on the ground.`);
}

/** Exports every piece of canvas `a` into its module as one job: the canvas's report in the report box. */
export async function exportCanvas(a) {
    if (ctx.readOnly() || !a?.canvas) return;
    const btn = $('btnExport');
    btn.disabled = true;
    try {
        const blocked = canvasWallBlock(a) || streamFlowExportBlock(a);
        if (blocked) throw new Error(blocked);
        if (!a.canvas.pieces?.length) throw new Error('Cut the canvas into pieces first: Pieces, then Grid… makes an even grid.');
        await ctx.flushSave?.();
        say(`Exporting ${a.name}…`);
        const started = performance.now(), receipt = mapExportReceipt(a);
        const res = await api(`/api/canvas-export/job?name=${encodeURIComponent(a.name)}`, { method: 'POST' });
        if (res.status === 404 || res.status === 501)
            throw new Error('This engine has no canvas export yet: it needs the update that publishes canvases.');
        const report = await followJob(res, a.name);
        showCanvasReport(report);
        noteLast(a, report, settingsOf(a), started, receipt);
        say('');
    } catch (err) {
        say('');
        showError(err.message, err.cancelled ? 'Export cancelled' : engine.up ? 'Export failed' : 'Export needs the engine');
    } finally {
        btn.disabled = false;
    }
}

/** A canvas export's report: each piece's warnings and the routes across the canvas. */
function showCanvasReport(r) {
    const problems = r.routes?.problems ?? [];
    const warned = (r.pieces ?? []).reduce((n, p) => n + (p.report?.warnings?.length ?? 0), 0);
    const level = problems.length ? 'bad' : warned ? 'warn' : 'good';
    $('reportBody').replaceChildren(
        el('h3', {
            className: level,
            textContent: `Exported ${r.canvas}: ${r.pieces.length} piece${r.pieces.length === 1 ? '' : 's'} into ${r.module}.mod`,
        }),
        el(
            'ul',
            { className: 'findings' },
            ...r.pieces.map(p => {
                const w = p.report?.warnings?.length ?? 0;
                return el('li', {
                    className: `finding ${w ? 'warn' : ''}`,
                    textContent: `${p.name}: ${w ? `${w} path warning${w === 1 ? '' : 's'}` : 'no path warnings'}`,
                });
            }),
            ...problems.map(p => el('li', { className: 'finding error', textContent: `${p.piece}: ${p.why}` })),
        ),
        el('p', {
            className: 'note',
            textContent: problems.length
                ? "Some pieces can't be walked into from the start piece: Pieces mode marks them."
                : `Every piece can be walked into from ${r.routes?.start ?? 'the start piece'}. Open a piece to see its warnings on the ground.`,
        }),
    );
    $('report').hidden = false;
}

/** Sets up the Export and Check paths buttons. */
export function initExport(c) {
    ctx = c;
    $('btnExport').onclick = async () => {
        if (ctx.readOnly()) return;
        let a = ctx.area();
        if (!a) return;
        // Textures the library hasn't got: the engine would refuse the area anyway; this says which, and how to fix it.
        const refused = () => {
            const blocked = canvasWallBlock(a) || streamFlowExportBlock(a) || (!a.canvas && exportBlocked());
            if (blocked) showError(blocked, 'Export refused');
            return !!blocked;
        };
        if (refused()) return;
        // The export settings, every time: the area keeps them, so Enter exports as last time.
        const s = await askExportSettings(a);
        if (!s) return;
        const now = ctx.area();
        if (now !== a) {
            // (A live session loaded the same area again meanwhile, as the engine saved it: that one is exported. Another area
            // opened, or none, is not exported with settings chosen for this one.)
            if (!now || now.name !== a.name || !!now.canvas !== !!a.canvas || ctx.readOnly()) {
                say(`Export not started: ${a.name} is no longer open${ctx.readOnly() ? ' for editing' : ''}.`);
                return;
            }
            a = now;
            if (refused()) return;
        }
        if (JSON.stringify(a.export) !== JSON.stringify({ ...settingsOf(a), ...s })) {
            saveSettings(a, s);
            // (the dialog's choice is no undo step: the base moves past it, so the next step doesn't take it back)
            a.settle?.(null);
            ctx.saveSoon?.();
            // (the view shows relief on mixed tiles as the export's ground where textures meet gives it)
            ctx.view?.updateReliefTiles?.();
            // (and deep water the game won't walk on the row chosen, red)
            ctx.view?.markDirty?.(ctx.view.everything(), false);
        }
        if (a.canvas) return exportCanvas(a);
        const btn = $('btnExport');
        btn.disabled = true;
        const started = performance.now(), receipt = mapExportReceipt(a);
        try {
            // (In the browser: the game's shaders first, from the visitor's game folder, asked for once a visit.)
            const shaders = web.on && (await shadersForExport());
            say(`Exporting ${a.name}…`);
            const report = web.on ? await exportInPage(a.name) : await exportWithProgress(a.name);
            // (In the browser the export is a download: its zip, named in the report.)
            if (web.on) Object.assign(report, { download: await downloadExport(report), shaders });
            showReport(report, false, a);
            showMarkers(a, report);
            rememberKept(a, report);
            noteLast(a, report, s, started, receipt);
        } catch (err) {
            say('');
            showError(err.message, err.cancelled ? 'Export cancelled' : engine.up ? 'Export failed' : 'Export needs the engine');
        } finally {
            btn.disabled = false;
        }
    };

    // Check paths: the export's planning and route simulation, nothing built.
    $('btnCheck').onclick = async () => {
        if (ctx.readOnly()) return;
        if (!ctx.area()) return;
        // (A canvas: every piece and the routes across it, as Pieces mode's Check paths (all pieces).)
        if (ctx.area().canvas) return $('piecesCheckAll').click();
        const btn = $('btnCheck');
        btn.disabled = true;
        const a = ctx.area();
        say('Checking how NWN will path this area…');
        try {
            const report = await sendArea('check');
            rememberKept(a, report);
            showReport(report, true, a);
            showMarkers(a, report);
        } catch (err) {
            say('');
            showError(err.message, engine.up ? 'Path check failed' : 'Check paths needs the engine');
        } finally {
            btn.disabled = false;
        }
    };
}
