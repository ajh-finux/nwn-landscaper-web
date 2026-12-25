// SPDX-License-Identifier: MIT
const HEX = /^[0-9a-f]{64}$/;
const isHash = v => typeof v === 'string' && HEX.test(v);
const ID = /^[a-z\d][a-z\d-]{0,47}$/;
const fail = (ok, why) => { if (!ok) throw new Error(why); };
const label = v => typeof v === 'string' && v.trim().length > 0 && v.length <= 160;
const literalPath = v => typeof v === 'string' && /^\/[A-Za-z0-9_./-]+\.json$/.test(v) && !v.includes('//') && !v.split('/').some(x => x === '.' || x === '..');
const isLoopback = origin => /^http:\/\/127\.0\.0\.1:\d{2,5}$/.test(origin) && new URL(origin).origin === origin;

export function readProfiles(manifest) {
    fail(manifest?.schema === 'landscaper-review-profiles/v1' && Array.isArray(manifest.profiles)
        && manifest.profiles.length >= 2 && manifest.profiles.length <= 16, 'Invalid review profile manifest.');
    const ids = new Set(), origins = new Set();
    for (const p of manifest.profiles) {
        fail(p && typeof p.id === 'string' && ID.test(p.id) && label(p.label) && isLoopback(p.origin) && isHash(p.moduleSha256)
            && Array.isArray(p.hakSha256) && p.hakSha256.length <= 128 && p.hakSha256.every(isHash)
            && literalPath(p.region?.path) && label(p.region.id) && isHash(p.region.sha256)
            && label(p.editor?.workspace) && label(p.editor.area) && label(p.editor.areaId) && isHash(p.editor.revision)
            && label(p.editor.module) && label(p.editor.resref) && isHash(p.editor.hakListSha256),
        'Incomplete or unsafe review profile.');
        fail(!ids.has(p.id) && !origins.has(p.origin), 'Each review profile must have its own origin and ID.');
        ids.add(p.id); origins.add(p.origin);
    }
    return manifest.profiles;
}

export function findProfileArea(profile, catalog) {
    fail(catalog?.schema === 'landscaper-module-catalog/v1' && catalog.workspace === profile.editor.workspace
        && Array.isArray(catalog.areas), 'Review workspace does not match its manifest.');
    const { area, areaId, module, revision, resref, hakListSha256 } = profile.editor;
    const rows = catalog.areas.filter(a => a.id === areaId && a.name === area && a.module === module
        && a.revision === revision && a.nativeSnapshot?.areaResref === resref
        && a.nativeSnapshot?.haksSha256 === hakListSha256);
    fail(rows.length === 1, 'The exact pinned area and HAK list are not present in the review workspace.');
    return rows[0];
}

export function profileURL(profile, surface, current) {
    const url = new URL(surface === 'procedural' ? '/procedural-viewer.html' : '/', profile.origin);
    url.searchParams.set('reviewProfile', profile.id);
    if (surface === 'procedural') {
        url.searchParams.set('region', profile.region.path);
        if (current?.has('dockview')) url.searchParams.set('dockview', '1');
    } else {
        for (const [key, value] of Object.entries({ loadArea: profile.editor.area,
            workspace: profile.editor.workspace, revision: profile.editor.revision }))
            url.searchParams.set(key, value);
    }
    return url;
}

const tabName = (p, surface) =>
    (surface === 'procedural' ? 'landscaper-overview-review-' : 'landscaper-editor-review-') + p.id + '-' +
        new URL(p.origin).port + '-' + p.moduleSha256.slice(0, 16);

export async function prepareReviewProfile(surface, engineApi) {
    const query = new URLSearchParams(location.search);
    if (!query.has('reviewProfile')) return null;
    const block = document.getElementById('reviewProfilePicker');
    const select = document.getElementById('reviewProfileSelect');
    const active = document.getElementById('reviewProfileActive');
    const open = document.getElementById('reviewProfileOpen');
    block.hidden = false;
    active.textContent = 'Checking review profile…';
    try {
        fail(isLoopback(location.origin), 'Test profiles require a dedicated 127.0.0.1 origin.');
        fail(query.getAll('reviewProfile').length === 1, 'Ambiguous review profile.');
        const response = await fetch('/review-profiles.json', { cache: 'no-store', redirect: 'error', credentials: 'same-origin' });
        fail(response.ok, 'Review profile manifest unavailable.');
        const profiles = readProfiles(await response.json());
        const profile = profiles.find(p => p.origin === location.origin && p.id === query.get('reviewProfile'));
        fail(profile, 'No verified review profile for this origin.');
        const canonical = profileURL(profile, surface, query);
        fail([...query.keys()].every(k => canonical.searchParams.has(k)), 'Unexpected review-profile query option.');
        for (const k of ['region', 'loadArea', 'workspace', 'revision'])
            fail(query.getAll(k).length === Number(canonical.searchParams.has(k))
                && query.get(k) === canonical.searchParams.get(k), 'Launch URL does not match the pinned review profile.');
        if (surface === 'editor') {
            const catalog = await engineApi('/api/module-catalog', { cache: 'no-store', redirect: 'error' });
            fail(catalog.ok, 'Review workspace catalogue unavailable.');
            findProfileArea(profile, await catalog.json());
        }
        window.name = tabName(profile, surface);
        for (const p of profiles) select.add(new Option(p.label, p.id));
        select.value = profile.id;
        open.disabled = true;
        select.disabled = false;
        select.onchange = () => { open.disabled = select.value === profile.id; };
        open.onclick = () => {
            const targetProfile = profiles.find(p => p.id === select.value);
            if (!targetProfile || targetProfile === profile) return;
            const target = window.open('', tabName(targetProfile, surface));
            if (!target) { active.textContent = profile.label + ' · new tab blocked'; return; }
            try {
                // Never navigate an existing editor tab, including a cross-origin one.
                if (target.location.href === 'about:blank') target.location.replace(profileURL(targetProfile, surface, query));
            } catch { /* A populated cross-origin review tab is left untouched. */ }
            target.focus();
            select.value = profile.id;
            open.disabled = true;
        };
        return { profile, canonical, ready: () => { active.textContent = 'Active module: ' + profile.label; },
            error: message => { active.textContent = 'Review profile unavailable: ' + message; } };
    } catch (error) {
        active.textContent = 'Review profile unavailable: ' + error.message;
        return { error: message => { active.textContent = 'Review profile unavailable: ' + message; } };
    }
}
