// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT
import { api, failure } from './api.js';
import { loaderAreaLink, resolveLoaderArea } from './procedural-loader-link.js';
import { openPackage } from './region-loader.js';

const form = document.getElementById('package');
const source = document.getElementById('source');
const file = document.getElementById('file');
const area = document.getElementById('area');
const status = document.getElementById('status');
const open = document.getElementById('open');

let entries = [];
let packageRequest = 0;
let areaRequest = 0;

async function load(read) {
    const request = ++packageRequest;
    ++areaRequest;
    area.replaceChildren();
    area.disabled = true;
    open.hidden = true;
    status.textContent = 'Loading region…';
    try {
        const document = await read();
        if (request !== packageRequest) return;
        if (document?.format !== 'finux-procedural-map' || !Array.isArray(document.region?.areaIndex))
            throw new Error('Choose a Finux procedural region or package overview.');
        entries = document.region.areaIndex.filter(entry => typeof entry?.resref === 'string' && entry.resref);
        entries.sort((a, b) => String(a.name || a.resref).localeCompare(String(b.name || b.resref)));
        area.add(new Option('Choose an area', ''));
        for (const [index, entry] of entries.entries())
            area.add(new Option(`${entry.name || entry.resref} · ${entry.resref}`, String(index)));
        area.disabled = !entries.length;
        status.textContent = `${entries.length} areas in this region.`;
    } catch (error) {
        if (request === packageRequest) status.textContent = error.message;
    }
}

form.addEventListener('submit', event => {
    event.preventDefault();
    const value = source.value;
    load(async () => (await openPackage(value, { origin: location.origin, relativeTo: location.href })).document);
});
file.addEventListener('change', () => {
    const selected = file.files[0];
    if (selected) load(async () => {
        if (selected.size > 64 * 1024 * 1024) throw new Error('Region files are limited to 64 MiB.');
        return JSON.parse(await selected.text());
    });
});
area.addEventListener('change', async () => {
    const request = ++areaRequest;
    open.hidden = true;
    status.textContent = '';
    const entry = entries[area.value];
    if (!entry) return;
    status.textContent = 'Finding the saved area…';
    try {
        const response = await api('/api/module-catalog', { cache: 'no-store' });
        if (!response.ok) throw new Error(await failure(response));
        const catalog = await response.json();
        if (request !== areaRequest) return;
        const match = resolveLoaderArea(entry, catalog);
        open.href = loaderAreaLink(match, catalog.workspace, location.href);
        open.hidden = false;
        status.textContent = `Saved area: ${match.name} · Workspace: ${catalog.workspace}`;
    } catch (error) {
        if (request === areaRequest) status.textContent = error.message;
    }
});

source.value = new URLSearchParams(location.search).get('region') ?? '';
if (source.value) form.requestSubmit();
