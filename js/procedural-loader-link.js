// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

const revisionPattern = /^[a-f0-9]{64}$/;

export function resolveLoaderArea(entry, catalog) {
    if (catalog?.schema !== 'landscaper-module-catalog/v1' || !catalog.workspace || !Array.isArray(catalog.areas))
        throw new Error('The Landscaper workspace catalogue is unavailable.');
    const matches = catalog.areas.filter(area => area.nativeSnapshot?.areaResref === entry.resref);
    if (matches.length !== 1)
        throw new Error(matches.length
            ? `More than one saved area matches ${entry.resref}. Use File Open to choose a copy.`
            : `No saved area in this workspace has native resref ${entry.resref}.`);
    return matches[0];
}

export function loaderAreaLink(area, workspace, base, overview) {
    const url = new URL('./', base);
    url.search = new URLSearchParams({ loadArea: area.name, workspace, revision: area.revision });
    if (overview?.region) {
        url.searchParams.set('returnRegion', overview.region);
        url.searchParams.set('focusArea', overview.areaId);
        if (overview.dockview) url.searchParams.set('returnDockview', '1');
    }
    parseLoaderArea(url.searchParams);
    return url.href;
}

export function parseLoaderArea(params) {
    if (!params.has('loadArea')) return null;
    const name = params.get('loadArea');
    const workspace = params.get('workspace');
    const revision = params.get('revision');
    if (!name || !workspace || !revisionPattern.test(revision ?? '') ||
        ['loadArea', 'workspace', 'revision'].some(key => params.getAll(key).length !== 1))
        throw new Error('Incomplete or invalid Landscaper loader link.');
    return { name, workspace, revision };
}

export function overviewPackagePath(value, base) {
    try {
        const origin = new URL(base).origin;
        const url = new URL(value, base);
        if (url.origin !== origin || !['http:', 'https:'].includes(url.protocol) ||
            url.username || url.password || url.hash || url.pathname.startsWith('//')) return null;
        return url.pathname + url.search;
    } catch {
        return null;
    }
}

export function overviewLaunchLink(region, base, areaId = null, app = false) {
    const path = region && overviewPackagePath(region, base);
    if (!path) return null;
    const url = new URL('procedural-viewer.html', base);
    url.searchParams.set('region', path);
    if (areaId) url.searchParams.set('focusArea', areaId);
    if (app) url.searchParams.set('app', '');
    return url.href;
}

export function overviewReturnLink(params, base) {
    const launch = overviewLaunchLink(params.get('returnRegion'), base, params.get('focusArea'), params.has('app'));
    if (!launch) return null;
    const url = new URL(launch);
    if (params.get('returnDockview') === '1') url.searchParams.set('dockview', '1');
    return url.href;
}
