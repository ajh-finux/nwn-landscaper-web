// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

import * as THREE from 'three';
import { bindLandscaperDeltaFrame, snapshotLandscaperDeltaArea, snapshotRegionalDeltaArea,
    previewLandscaperDelta, projectLandscaperDelta } from './delta-landscaper.js';

const HASH = /^[0-9a-f]{64}$/;
const fail = (ok, why) => {
    if (!ok) throw new Error(why);
};
const noProfile = 'Open a linked regional delta to preview all of its branches here.';
const colours = [0x60d5fa, 0x76dfef, 0x7df8b6, 0xe1f2a5];
const volume = v => Number.isFinite(v) ? Number(v.toFixed(2)).toString() + ' m³' : 'unmeasured';

async function readPacket(api, pin) {
    const res = await api('/landscaper-delta-preview.json', { cache: 'no-store', redirect: 'error' });
    fail(res.ok, 'The linked regional delta packet is unavailable here.');
    const bytes = await res.arrayBuffer();
    fail(bytes.byteLength <= 20_000_000, 'Linked delta terrain is too large for this preview.');
    const checksum = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), x => x.toString(16).padStart(2, '0')).join('');
    fail(checksum === pin, 'The linked regional delta packet changed. Open its matching revision again.');
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
}

async function verifiedPreview({ api, query, area }) {
    const pin = query.get('deltaPreview');
    const packet = await readPacket(api, pin);
    const { context, editor, source, details, footprint, routes, deltaId, parameters } = packet;
    fail(packet.schema === 'landscaper-delta-preview/v1' && context?.workspace === query.get('workspace') &&
        editor?.revision === query.get('revision') && editor?.name === query.get('loadArea') && area.name === editor.name &&
        area.module === editor.module && Array.isArray(details) && details.length > 0 && Array.isArray(routes),
    'The active area does not match the linked regional delta workspace and revision.');
    const res = await api('/api/module-catalog', { cache: 'no-store', redirect: 'error' });
    fail(res.ok, 'The linked area catalogue is unavailable.');
    const catalogue = await res.json();
    const matches = catalogue?.schema === 'landscaper-module-catalog/v1' && catalogue.workspace === context.workspace &&
        Array.isArray(catalogue.areas) && catalogue.areas.filter(row => row.id === editor.id && row.name === editor.name &&
        row.revision === editor.revision && row.workingVersion === editor.workingVersion && row.module === editor.module &&
        row.nativeSnapshot?.areaResref === editor.resref && row.nativeSnapshot?.haksSha256 === editor.haksSha256);
    fail(matches?.length === 1, 'The exact linked area revision or its native dependencies changed.');
    const active = source?.region?.areaIndex?.find(e => e.areaId === editor.areaId && e.resref === editor.resref);
    fail(active, 'The active area has no exact identity in this delta.');
    const snapshots = details.map(detail => {
        const entry = source.region.areaIndex.find(e => e.areaId === detail.id);
        fail(entry?.sha256 && entry.sha256 === detail.sourceSha256, 'A linked delta detail does not match its regional source.');
        const identity = { ...context, areaId: entry.areaId, areaResref: entry.resref };
        const measured = snapshotRegionalDeltaArea(detail, identity);
        if (entry !== active) return measured;
        const displayed = snapshotLandscaperDeltaArea(area, identity);
        fail(measured.spacing === displayed.spacing && measured.nx === displayed.nx && measured.ny === displayed.ny &&
            displayed.heights.every((v, i) => v === measured.heights[i]), 'The visible terrain no longer matches this delta revision.');
        return displayed;
    });
    const owners = routes.filter(r => r.properties?.deltaJunction?.id === deltaId);
    const binding = owners[0]?.properties.deltaJunction;
    fail(owners.length === 1 && binding.main?.routeId === owners[0].id && Array.isArray(binding.branches),
        'The linked delta is missing its authoritative main route.');
    const members = new Set([binding.main.routeId, ...binding.branches.map(leg => leg.routeId)]);
    fail(members.size === binding.branches.length + 1 &&
        routes.filter(r => r.properties?.deltaLink === deltaId).every(r => members.delete(r.id)) && !members.size,
        'Load linked delta areas: the packet is missing or duplicates a linked distributary.');
    const frame = bindLandscaperDeltaFrame({ source, footprint, expected: context, actual: context, snapshots });
    const { makeDeltaTerrainOperation, applyDeltaTerrain, describeDeltaIssues } = await import('../delta-shared/js/procedural-delta-terrain.js')
        .catch(() => { throw new Error('This build does not include the matching regional delta solver.'); });
    const preview = previewLandscaperDelta({ frame, binding, routes, parameters,
        makeOperation: makeDeltaTerrainOperation, evaluateOperation: applyDeltaTerrain });
    return { projected: projectLandscaperDelta(preview, active.areaId), result: preview.result,
        issues: preview.result.ok ? '' : describeDeltaIssues(preview.result) };
}

const position = ([x, y, z]) => new THREE.Vector3(x, y + .16, z);
function deltaOverlay(scene, data) {
    const overlay = new THREE.Group();
    overlay.name = 'River delta (regional preview, not native water)';
    for (const [i, leg] of data.channel.entries()) {
        for (const path of leg.paths) {
            const geometry = new THREE.BufferGeometry().setFromPoints(path.map(position));
            const material = new THREE.LineBasicMaterial({ color: colours[i % colours.length], depthTest: false, depthWrite: false, toneMapped: false });
            overlay.add(new THREE.Line(geometry, material));
        }
    }
    if (data.deposition.length) {
        const geometry = new THREE.BufferGeometry().setFromPoints(data.deposition.map(c => position(c.position)));
        const material = new THREE.PointsMaterial({ color: 0xf7c06f, size: 3, sizeAttenuation: false,
            depthTest: false, depthWrite: false, toneMapped: false, opacity: .65, transparent: true });
        overlay.add(new THREE.Points(geometry, material));
    }
    if (data.junction) {
        const geometry = new THREE.BufferGeometry().setFromPoints([position(data.junction)]);
        const material = new THREE.PointsMaterial({ color: 0xfff8e1, size: 8, sizeAttenuation: false,
            depthTest: false, depthWrite: false, toneMapped: false });
        overlay.add(new THREE.Points(geometry, material));
    }
    for (const object of overlay.children) object.renderOrder = 4;
    scene.add(overlay);
    return () => {
        scene.remove(overlay);
        for (const object of overlay.children) {
            object.geometry.dispose();
            object.material.dispose();
        }
        overlay.clear();
    };
}

/** Read-only paired preview. It is never written to the Area, edit log, auto-save or native export. */
export function mountLandscaperDeltaPreview({ panel, button, status, view, area, enabled, query, api }) {
    const hasLink = query.getAll('deltaPreview').length === 1 && HASH.test(query.get('deltaPreview') ?? '');
    let pending = null, cleanup = null, visible = false, tick = 0;
    function retire(message) {
        cleanup?.();
        cleanup = pending = null;
        delete status.dataset.segments;
        delete status.dataset.sedimentSamples;
        delete status.dataset.junction;
        button.textContent = 'Preview river delta';
        button.disabled = !hasLink;
        status.textContent = message;
    }
    function sync() {
        const show = enabled() && !!area();
        if (show !== visible) {
            visible = show;
            panel.hidden = !show;
            if (!show) {
                tick++;
                retire(hasLink ? 'Preview only. No terrain or game files will change.' : noProfile);
            }
        }
        if (pending && (pending.area !== area() || pending.ground !== view.groundVersion)) {
            tick++;
            retire('The area or terrain changed. Reopen the matching linked regional delta.');
        }
    }
    status.textContent = hasLink ? 'Preview only. No terrain or game files will change.' : noProfile;
    button.disabled = !hasLink;
    button.onclick = async () => {
        if (cleanup) return retire('Preview hidden. The linked delta is unchanged.');
        if (!hasLink || !visible || pending) return;
        const here = { area: area(), ground: view.groundVersion }, request = ++tick;
        pending = here;
        status.textContent = 'Checking all linked delta areas and their revisions…';
        button.disabled = true;
        try {
            const data = await verifiedPreview({ api, query, area: here.area });
            if (request !== tick || pending !== here) return;
            if (!enabled() || here.area !== area() || here.ground !== view.groundVersion)
                return retire('The area or terrain changed. Reopen the matching linked regional delta.');
            cleanup = deltaOverlay(view.scene, data.projected);
            const n = data.projected.channel.reduce((count, l) => count + l.paths.reduce((c, path) => c + path.length - 1, 0), 0);
            status.dataset.segments = String(n);
            status.dataset.sedimentSamples = String(data.projected.deposition.length);
            status.dataset.junction = String(!!data.projected.junction);
            status.textContent = data.result.ok
                ? 'Linked inlet and '+ (data.projected.channel.length - 1) + ' outlets. Regional sediment: ' + volume(data.result.placedM3) + ' placed, ' +
                    volume(data.result.unplacedM3) + ' unplaced. Preview only; apply and save in the Procedural Editor.'
                : data.issues + ' Junction and outlets shown for inspection. No sediment was placed.';
            button.textContent = 'Hide delta preview';
            button.disabled = false;
        } catch (error) {
            if (request === tick) retire(error.message);
        }
    };
    return { sync };
}
