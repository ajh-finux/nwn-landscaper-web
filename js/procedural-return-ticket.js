// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

import { overviewPackagePath } from './procedural-loader-link.js';

export const returnMessageType = 'landscaper-procedural-return/v1';
const hash = x => /^[0-9a-f]{64}$/.test(x ?? '');
const version = x => /^[0-9a-f]{16}$/.test(x ?? '');
const uuid = x => /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(x ?? '');
const token = x => typeof x === 'string' && x.length > 0 && x.length <= 200 && !/[\u0000-\u001f]/.test(x);
const launchKeys = {
    ticket: 'returnTicket', moduleId: 'returnModuleId', areaResref: 'returnAreaResref',
    baseWorkingVersion: 'returnWorkingVersion', areaId: 'focusArea', name: 'loadArea',
    baseRevision: 'revision', workspace: 'workspace',
};

export function parseProceduralReturnTicket(query) {
    if (!query.has('returnTicket')) return null;
    if ([...Object.values(launchKeys), 'returnRegion'].some(k => query.getAll(k).length !== 1))
        throw new Error('Incomplete or ambiguous Return ticket.');
    const binding = Object.fromEntries(Object.entries(launchKeys).map(([field, key]) => [field, query.get(key)]));
    if (!Object.values(binding).every(token) || !uuid(binding.ticket) || !hash(binding.baseRevision) ||
        !(version(binding.baseWorkingVersion) || binding.baseWorkingVersion === 'none') ||
        !/^[a-z0-9_]{1,16}$/.test(binding.areaResref))
        throw new Error('Invalid Return ticket identity.');
    return Object.freeze(binding);
}

export function trustedReturnSource(source, here, viewerPath, region) {
    try {
        if (!source || source.closed || !source.name.startsWith('landscaper-overview-')) return false;
        const opener = new URL(source.location.href), target = new URL(here);
        const expected = overviewPackagePath(region, here);
        return expected !== null && opener.origin === target.origin && opener.pathname === viewerPath &&
            opener.searchParams.getAll('region').length === 1 &&
            overviewPackagePath(opener.searchParams.get('region'), here) === expected;
    } catch {
        return false;
    }
}

async function returnCatalogueRows(binding, api) {
    const response = await api('/api/module-catalog', { cache: 'no-store', redirect: 'error' });
    if (!response.ok) throw new Error('Cannot verify the area catalogue for Return.');
    const catalogue = await response.json();
    return catalogue?.schema === 'landscaper-module-catalog/v1' &&
        catalogue.workspace === binding.workspace && Array.isArray(catalogue.areas)
        ? catalogue.areas.filter(a => a.name === binding.name && a.nativeSnapshot?.areaResref === binding.areaResref) : [];
}

export async function verifyProceduralReturnBase(binding, api) {
    const rows = await returnCatalogueRows(binding, api);
    if (rows.length !== 1 || rows[0].workingVersion !== binding.baseWorkingVersion || rows[0].revision !== binding.baseRevision)
        throw new Error('The opening area no longer matches the Return ticket.');
}

/** A successfully flushed local save is not itself proof of the current catalogue row. */
export async function savedProceduralReturnReference(binding, acknowledged, api) {
    if (!version(acknowledged) || acknowledged === binding.baseWorkingVersion)
        throw new Error('No new working copy was acknowledged for Return.');
    const rows = await returnCatalogueRows(binding, api);
    const [row] = rows;
    if (rows.length !== 1 || row.sourceKind !== 'saved-project' || row.workingVersion !== acknowledged ||
        !hash(row.revision) || row.revision === binding.baseRevision)
        throw new Error('Saved catalogue identity or revision changed before Return.');
    const query = new URLSearchParams({ name: binding.name, workspace: binding.workspace, revision: row.revision });
    const readback = await api('/api/catalog-area?' + query, { cache: 'no-store', redirect: 'error' });
    // Server pins this exact row/bytes and puts the working-copy version on the same response.
    const matches = readback.ok && readback.headers.get('X-Landscaper-Version') === acknowledged;
    await readback.body?.cancel();
    if (!matches) throw new Error('Saved area readback no longer matches the acknowledged version.');
    return { type: returnMessageType, ...binding, savedRevision: row.revision, savedWorkingVersion: acknowledged };
}
