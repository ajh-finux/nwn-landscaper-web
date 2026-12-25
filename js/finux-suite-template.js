// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

const templates = Object.freeze({
    worldview: '../procedural-viewer.html',
    assembly: '../assembly-draft.html',
    'native-look': '../look.html',
});

// Only bundled markup; never render content from a map, URL parameter, or plug-in.
// The iframe inherits the host's CSP. Normal HTML routes remain unframeable.
export async function suiteTemplate(name, params, signal) {
    if (!Object.hasOwn(templates, name)) throw new Error('Unknown suite template');
    const url = new URL(templates[name], import.meta.url);
    const response = await fetch(url, { signal, redirect: 'error', mode: 'same-origin' });
    if (!response.ok || !response.headers.get('content-type')?.startsWith('text/html'))
        throw new Error('Could not load the bundled ' + name + ' template');
    const page = new DOMParser().parseFromString(await response.text(), 'text/html');
    if (name === 'native-look') {
        page.documentElement.dataset.finuxNativeLook = 'read-only';
        // The trusted look markup shares the enclosing page's CSP and static import map.
        page.querySelector('meta[http-equiv="Content-Security-Policy"]')?.remove();
        const target = page.querySelector('script[type="importmap"]');
        const source = document.querySelector('script[type="importmap"]');
        if (!target || !source) throw Error('The shared renderer import map is missing.');
        target.textContent = source.textContent;
    }
    if (params) page.documentElement.dataset.finuxSuiteParams = params.toString();
    return '<!doctype html>' + page.documentElement.outerHTML;
}
