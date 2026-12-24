// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Pictures from any camera, in seconds: the editor's own 3D view (look.html, js/look.js) in a headless browser, started once
// and kept. The page and its scripts come from this server's own copy of the editor (so they always match it); everything it
// asks of the engine goes to the engine, read-only. The browser is Playwright's (playwright-core, an optional dependency) driving
// LANDSCAPER_BROWSER, else an installed Chrome, else Playwright's own Chromium.

import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { globSync } from 'node:fs';

/** The editor's files: the folder this server is in. */
const WEB = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SERVED = ['/look.html', '/js/', '/vendor/', '/css/'];
const TYPES = {
    '.html': 'text/html',
    '.js': 'text/javascript',
    '.css': 'text/css',
    '.json': 'application/json',
    '.wasm': 'application/wasm',
};

/** Where a browser may be: LANDSCAPER_BROWSER, then Playwright's own Chromiums (newest first). */
function browsers() {
    const own = globSync(join(homedir(), '.cache/ms-playwright/chromium*/chrome*/{chrome,chrome-headless-shell}')).sort().reverse();
    return [process.env.LANDSCAPER_BROWSER, ...own].filter(Boolean);
}

/** Why there is no browser to look with, said so an AI can pass it on. */
const NO_BROWSER =
    'no browser to draw with: install Google Chrome, or set LANDSCAPER_BROWSER to a Chrome or Chromium, for look_around; ' +
    'look_in_game still works';

const BASE_ARGS = ['--disable-gpu-watchdog', '--disable-domain-blocking-for-3d-apis'];
/** The ways to draw, best first: the GPU through EGL or Vulkan, then software. */
const GL = [
    ['gpu', ['--use-angle=gl-egl', '--ignore-gpu-blocklist', '--enable-gpu']],
    ['gpu', ['--use-angle=vulkan', '--enable-features=Vulkan', '--ignore-gpu-blocklist', '--enable-gpu']],
    ['software', ['--use-angle=swiftshader', '--enable-unsafe-swiftshader']],
];

/** The WebGL 2 renderer a browser draws with, or null for none. */
async function rendererOf(browser) {
    const page = await browser.newPage();
    try {
        return await page.evaluate(() => {
            const gl = document.createElement('canvas').getContext('webgl2');
            if (!gl) return null;
            const d = gl.getExtension('WEBGL_debug_renderer_info');
            return d ? gl.getParameter(d.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
        });
    } catch {
        return null;
    } finally {
        await page.close();
    }
}

export class Looker {
    constructor(base) {
        this.base = base;
        this.started = null; // Promise of { browser, page }
        this.queue = Promise.resolve();
    }

    async start() {
        let chromium;
        try {
            ({ chromium } = await import('playwright-core'));
        } catch {
            throw new Error(`${NO_BROWSER} (playwright-core is not installed beside the server)`);
        }
        let browser = null;
        this.gl = null;
        for (const how of [...browsers().map(executablePath => ({ executablePath })), { channel: 'chrome' }, { channel: 'chromium' }]) {
            // (the GPU when the browser can reach it, which draws a picture in a fraction of a second; else software GL, seconds)
            for (const [gl, flags] of GL) {
                const b = await chromium.launch({ headless: true, args: [...BASE_ARGS, ...flags], ...how }).catch(() => null);
                if (!b) break;
                const renderer = await rendererOf(b);
                if (renderer && (gl === 'software' || !/swiftshader|llvmpipe/i.test(renderer))) {
                    browser = b;
                    this.gl = { kind: gl, renderer };
                    break;
                }
                await b.close();
            }
            if (browser) break;
        }
        if (!browser) throw new Error(NO_BROWSER);
        const context = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
        const origin = new URL(this.base).origin;
        await context.route('**/*', route => {
            const url = new URL(route.request().url());
            if (url.origin !== origin) return route.abort();
            if (!SERVED.some(p => url.pathname === p || (p.endsWith('/') && url.pathname.startsWith(p)))) return route.continue();
            const file = resolve(WEB, `.${decodeURIComponent(url.pathname)}`);
            if (!file.startsWith(WEB + sep)) return route.abort();
            try {
                return route.fulfill({ body: readFileSync(file), contentType: TYPES[extname(file)] ?? 'application/octet-stream' });
            } catch {
                return route.fulfill({ status: 404, body: '' });
            }
        });
        const page = await context.newPage();
        const errors = [];
        page.on('pageerror', e => errors.push(e.message));
        await page.goto(`${origin}/look.html`);
        try {
            await page.waitForFunction(() => window.landscaperLook, null, { timeout: 30000 });
            await page.evaluate(() => window.landscaperLook.ready());
        } catch (err) {
            await browser.close();
            throw new Error(`the look page didn't start: ${errors[0] ?? err.message}`);
        }
        page.on('crash', () => {
            this.started = null;
        });
        browser.on('disconnected', () => {
            this.started = null;
        });
        return { browser, page };
    }

    /** `shots` of area `a` (its `key` changes when it does), each picture `width` by `height`: JPEG buffers, whether
     *  every texture and model had arrived, and the things left out (`undrawn`). One look at a time. */
    shots(a, key, shots, { width = 1024, height = 640 } = {}) {
        const run = async () => {
            this.started ??= this.start().catch(err => {
                this.started = null;
                throw err;
            });
            const { page } = await this.started;
            await page.setViewportSize({ width, height });
            await page.evaluate(([k, text]) => window.landscaperLook.show(k, text), [key, JSON.stringify(a.toJSON())]);
            const r = await page.evaluate(s => window.landscaperLook.pictures(s), shots);
            const jpeg = u => Buffer.from(u.slice(u.indexOf(',') + 1), 'base64');
            return { complete: r.complete, undrawn: r.undrawn ?? [], pictures: r.pictures.map(jpeg) };
        };
        const next = this.queue.then(run, run);
        this.queue = next.catch(() => {});
        return next;
    }

    async close() {
        const s = await this.started?.catch(() => null);
        this.started = null;
        await s?.browser.close().catch(() => {});
    }
}
