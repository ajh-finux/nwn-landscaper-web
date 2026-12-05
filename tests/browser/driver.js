// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Drives the editor in a real Chromium against a real engine, for checks by hand or by an agent (README.md here). Not part of
// the page and not shipped: the release packs index.html, css/, js/ and vendor/ only.
//
// What it works round, so each script needn't: the page's CSP refuses Playwright's waitForFunction (waitFor() polls with
// evaluate instead); whole-page and element screenshots wait for frames that never settle over the 3D view (screenshot() asks
// Chrome directly); a fresh engine data folder and browser profile per run, so one run's autosaved areas can't meet the next's;
// and every click on the ground is checked to land on the view at that ground point, not on a panel or off screen; and a
// command applied from here is redrawn as the tools redraw theirs (apply()).

import { spawn } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

// tests/browser.js stands in for a browser in `node --test`, and its fetch() is a fake engine: loaded with this driver, the
// driver's "is the engine up?" never reaches the real engine and the editor seems never to start. Either order fails at once.
const FAKE_PAGE =
    "tests/browser.js is loaded, and its fetch() is the node tests' fake engine: the driver can't reach a real one. A browser " +
    "run imports tests/browser/driver.js only; read the page's modules in the page itself, with ed.eval().";
const fakePage = () => {
    if (globalThis.landscaperFakePage) throw new Error(FAKE_PAGE);
};
fakePage();
globalThis.landscaperDriver = true;

/** An area's name: 1 to 9 of a-z, 0-9 and _. */
const AREA_NAME = /^[a-z0-9_]{1,9}$/;

/** This repository: the editor's files the engine serves. */
export const WEB = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

/** playwright-core: PLAYWRIGHT_CORE (its folder), else the agent machines' copy in ~/.local/lib/node_modules, else Node's own
 *  lookup. The repository has no package.json, so it is never installed here. */
function playwright() {
    const require = createRequire(import.meta.url);
    const tries = [process.env.PLAYWRIGHT_CORE, join(homedir(), '.local/lib/node_modules/playwright-core'), 'playwright-core'];
    for (const t of tries.filter(Boolean)) {
        try {
            return require(t);
        } catch {
            /* next */
        }
    }
    throw new Error('playwright-core not found: set PLAYWRIGHT_CORE to its folder, or `npm i -g playwright-core@1.49.1`');
}

/** A free TCP port on 127.0.0.1. */
export function freePort() {
    return new Promise((ok, fail) => {
        const s = createServer();
        s.once('error', fail);
        s.listen(0, '127.0.0.1', () => {
            const { port } = s.address();
            s.close(() => ok(port));
        });
    });
}

/** Polls `test` (async, truthy when done) every `every` ms for `timeout` ms; throws naming `what` with the last value. */
export async function until(test, { timeout = 30000, every = 100, what = 'a condition' } = {}) {
    const end = Date.now() + timeout;
    let last;
    for (;;) {
        last = await test();
        if (last) return last;
        if (Date.now() > end) throw new Error(`Timed out after ${timeout} ms waiting for ${what} (last: ${JSON.stringify(last)})`);
        await sleep(every);
    }
}

/**
 * Starts `landscaper serve` on a free port with a throwaway data folder (XDG_DATA_HOME), serving this repository. Options:
 * `bin` (default LANDSCAPER_BIN, then `landscaper` on PATH), `root` (the game: LAYO_GAME, then NWN_ROOT), `user` (the game's user
 * folder; default an empty one in the data folder), `textures` (a texture library folder to link in: LANDSCAPER_TEXTURES, else
 * none, so painting uses the engine's built-in fallback), `env` (more environment), `keep` (leave the data folder).
 * Resolves to { url, data, log, stop() }.
 */
export async function startEngine(opts = {}) {
    fakePage();
    const base = mkdtempSync(join(opts.tmp ?? tmpdir(), 'ls-browser-'));
    const data = join(base, 'xdg');
    mkdirSync(join(data, 'landscaper'), { recursive: true });
    const textures = opts.textures ?? process.env.LANDSCAPER_TEXTURES;
    if (textures) symlinkSync(resolve(textures), join(data, 'landscaper', 'textures'));
    const user = opts.user ?? join(base, 'user');
    mkdirSync(user, { recursive: true });
    const port = opts.port ?? (await freePort());
    // (LAYO_GAME first: on the agent machines NWN_ROOT is a copy whose models are empty files)
    const root = opts.root ?? process.env.LAYO_GAME ?? process.env.NWN_ROOT;
    const args = ['serve', '--port', String(port), '--web', WEB, '--user', user];
    if (root) args.push('--root', root);
    const log = join(base, 'engine.log');
    writeFileSync(log, '');
    const out = openSync(log, 'a');
    const env = { ...process.env, XDG_DATA_HOME: data, NWN_HOME: user, ...opts.env };
    // (a team server's or a builder's own settings must not leak in)
    for (const k of Object.keys(env)) if (k.startsWith('LANDSCAPER_') && !(k in (opts.env ?? {}))) delete env[k];
    const child = spawn(opts.bin ?? process.env.LANDSCAPER_BIN ?? 'landscaper', args, { env, stdio: ['ignore', out, out] });
    let exited = null;
    child.on('exit', code => {
        exited = code;
    });
    const url = `http://127.0.0.1:${port}`;
    const stop = async () => {
        if (exited === null) {
            child.kill('SIGTERM');
            await until(() => exited !== null, { timeout: 5000, what: 'the engine to stop' }).catch(() => child.kill('SIGKILL'));
        }
        if (!opts.keep) rmSync(base, { recursive: true, force: true });
    };
    try {
        await until(
            async () => {
                if (exited !== null) throw new Error(`landscaper serve exited (${exited}); its log: ${log}`);
                try {
                    // biome-ignore lint/plugin: Node asking whether the engine is up, not the page; it sends the header itself
                    const r = await fetch(`${url}/api/me`, { headers: { 'X-Landscaper': '1' } });
                    return r.ok;
                } catch {
                    return false;
                }
            },
            { timeout: opts.timeout ?? 60000, every: 250, what: `the engine on ${url} (log: ${log})` },
        );
    } catch (err) {
        if (opts.keep === undefined) opts.keep = true; // (keep the log to read)
        await stop();
        throw err;
    }
    return { url, data: join(data, 'landscaper'), base, log, pid: child.pid, stop };
}

/** Whether process `pid` is running (one of another user's counts: signalling it is refused, not missing). */
function running(pid) {
    try {
        process.kill(pid, 0);
        return true;
    } catch (err) {
        return err.code === 'EPERM';
    }
}

/** An X display nobody uses, for Xvfb. A lock whose server is gone (killed with the run that started it) is cleared and its
 *  display taken: left, such locks filled every display on a shared machine and the runs fell back to slow software GL. */
export function freeDisplay(dir = '/tmp') {
    for (let n = 90; n < 200; n++) {
        const lock = `${dir}/.X${n}-lock`,
            socket = `${dir}/.X11-unix/X${n}`;
        if (existsSync(lock)) {
            const pid = Number.parseInt(readFileSync(lock, 'utf8').trim(), 10);
            if (!(pid > 0) || running(pid)) continue;
            try {
                rmSync(lock, { force: true });
                rmSync(socket, { force: true });
            } catch {
                continue; // (another user's, in a sticky /tmp)
            }
        } else if (existsSync(socket)) continue;
        if (!existsSync(lock) && !existsSync(socket)) return n;
    }
    throw new Error('no free X display between :90 and :199');
}

/** Starts Xvfb on a free display; resolves to { display, stop() }. */
export async function startXvfb({ width = 1920, height = 1080 } = {}) {
    const n = freeDisplay();
    const child = spawn('Xvfb', [`:${n}`, '-screen', '0', `${width}x${height}x24`, '-nolisten', 'tcp'], { stdio: 'ignore' });
    let exited = null;
    child.on('exit', code => {
        exited = code;
    });
    await until(() => exited !== null || existsSync(`/tmp/.X11-unix/X${n}`), { timeout: 10000, what: `Xvfb on :${n}` });
    if (exited !== null) throw new Error(`Xvfb :${n} exited (${exited})`);
    return {
        display: `:${n}`,
        pid: child.pid,
        stop: async () => {
            if (exited === null) child.kill('SIGTERM');
            await until(() => exited !== null, { timeout: 5000, what: 'Xvfb to stop' }).catch(() => child.kill('SIGKILL'));
        },
    };
}

/**
 * Opens the editor. Options: `engine` (an engine's address to use as it is, else one is started with startEngine(`engineOpts`)),
 * `gl`: 'xvfb' (default when Xvfb is installed: Chromium on its own Xvfb display with Mesa's OpenGL, WebGL2 about 3× faster) or
 * 'swiftshader' (headless, no display), `width`/`height` of the window (default 1600×1000), `query` (more of the page's query
 * string; `debug` is always on, for window.landscaper), `headed` (show the window on DISPLAY, to watch).
 * Resolves to an Editor; call close() when done, also on failure (try/finally).
 */
export async function openEditor(opts = {}) {
    fakePage();
    const stops = [];
    const close = async () => {
        for (const s of stops.reverse()) await s().catch(() => {});
    };
    try {
        let url = opts.engine;
        let engine = null;
        if (!url) {
            engine = await startEngine(opts.engineOpts);
            stops.push(engine.stop);
            url = engine.url;
        }
        const width = opts.width ?? 1600,
            height = opts.height ?? 1000;
        const gl = opts.headed ? 'headed' : (opts.gl ?? (existsSync('/usr/bin/Xvfb') ? 'xvfb' : 'swiftshader'));
        const launch = { headless: gl === 'swiftshader', args: [`--window-size=${width},${height}`] };
        if (gl === 'swiftshader') launch.args.push('--use-angle=swiftshader', '--enable-unsafe-swiftshader');
        else launch.args.push('--use-gl=angle', '--use-angle=gl', '--ignore-gpu-blocklist');
        if (gl === 'xvfb') {
            const x = await startXvfb({ width: width + 64, height: height + 64 });
            stops.push(x.stop);
            launch.env = { ...process.env, DISPLAY: x.display };
        }
        const { chromium } = playwright();
        const browser = await chromium.launch(launch);
        stops.push(() => browser.close());
        // A fresh profile: no copies kept in this browser, no last area, no brush settings from another run.
        const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1 });
        const page = await context.newPage();
        const ed = new Editor(page, url, engine, close);
        await ed.load(opts.query);
        return ed;
    } catch (err) {
        await close();
        throw err;
    }
}

/** The editor open in a page. Area points are NWN metres: x east from the west edge, y north from the south edge. */
export class Editor {
    constructor(page, url, engine, close) {
        this.page = page;
        this.url = url;
        /** The engine this driver started (its `log`, `data` folder), or null when it was given one. */
        this.engine = engine;
        this.close = close;
        /** The page's errors and console errors since it opened, as text. */
        this.errors = [];
        page.on('pageerror', e => this.errors.push(`pageerror: ${e.message}`));
        page.on('console', m => {
            // (Chrome's "Failed to load resource" names no address: the response below does)
            if (m.type() === 'error' && !m.text().startsWith('Failed to load resource')) this.errors.push(`console: ${m.text()}`);
        });
        page.on('response', r => {
            // (try/site.json is the web demo's; `landscaper serve` has none, and the page expects that)
            if (r.status() >= 400 && !r.url().endsWith('/try/site.json')) this.errors.push(`http ${r.status()}: ${r.url()}`);
        });
    }

    /** Loads the page (`?debug`, and `query`) and waits until it has shown an area. */
    async load(query = '') {
        await this.page.goto(`${this.url}/?debug${query ? `&${query}` : ''}`, { waitUntil: 'load' });
        // (not #areaInfo: piecesui.js's setOpenChrome empties it for an area that isn't a canvas)
        await this.waitFor(() => document.readyState === 'complete' && !!window.landscaper?.area?.()?.name, {
            what: 'the editor to show an area',
            timeout: 60000,
        });
        await this.settle();
    }

    /** Reloads the page, as a builder pressing F5: it opens the area last open. Waits for the open area's save first, so the
     *  reload can't drop it. */
    async reload() {
        if (await this.eval(() => window.landscaper.area().name !== 'untitled')) await this.saved();
        await this.load(new URL(this.page.url()).search.replace(/^\?debug&?/, ''));
    }

    /** Runs `f` (a function, with `arg`) in the page; window.landscaper is there (see js/strokes.js, "?debug"). */
    eval(f, arg) {
        return this.page.evaluate(f, arg);
    }

    /** Waits until `f(arg)` in the page is truthy, polling with evaluate (the page's CSP refuses waitForFunction). Returns it. */
    async waitFor(f, { arg, timeout = 30000, every = 100, what = 'a condition in the page' } = {}) {
        try {
            return await until(() => this.page.evaluate(f, arg), { timeout, every, what });
        } catch (err) {
            await this.explain(err);
            throw err;
        }
    }

    /** Adds to `err` what the page shows that may say why: an open question, the status line, the page's errors. */
    async explain(err) {
        const q = await this.question().catch(() => null);
        if (q) err.message += `; the page asks "${q.title}": ${q.text}`;
        const st = await this.status().catch(() => '');
        if (st) err.message += `; status line: ${st}`;
        if (this.errors.length) err.message += `; the page's errors: ${this.errors.join(' | ')}`;
        return err;
    }

    /** The open area as JSON (area.toJSON()). For a part of it, eval() a function of window.landscaper.area(): the page's CSP
     *  refuses `new Function`, so a function can't be passed in to run on it. */
    area() {
        return this.eval(() => window.landscaper.area().toJSON());
    }

    /** The status line's text. */
    status() {
        return this.eval(() => document.getElementById('statusMsg')?.textContent ?? '');
    }

    /** The question dialog's title and text when it is open, else null. */
    question() {
        return this.eval(() => {
            const d = document.getElementById('askDialog');
            return d?.open
                ? { title: document.getElementById('askTitle').textContent, text: document.getElementById('askText').textContent }
                : null;
        });
    }

    /** Answers the open question dialog: true its OK button, false its Cancel. */
    async answer(ok) {
        await this.eval(yes => document.getElementById(yes ? 'askOk' : 'askCancel').click(), ok);
    }

    /**
     * Makes a new area `name` (1 to 9 of a-z, 0-9, _) through New area and waits until it is open. `tiles` across (default 8),
     * `tilesY` up (default `tiles`), `start` (the dialog's Start from: 'flat' by default, 'hills', 'rough', 'cave'...), `base`
     * (start height, metres), `replace` (answer Replace when the name is taken; otherwise that is an error).
     */
    async newArea(name, { tiles = 8, tilesY = tiles, start = 'flat', base, replace = false } = {}) {
        // (Create stays disabled while a Create before is still finishing, and a click on it then does nothing)
        await this.waitFor(() => !document.getElementById('newCreate').disabled, { what: 'New area to be free' });
        await this.eval(
            ({ tiles, tilesY, start, base }) => {
                document.getElementById('btnNew').click();
                document.getElementById('newName').value = '';
                document.getElementById('newW').value = tiles;
                document.getElementById('newH').value = tilesY;
                const radio = document.querySelector(`input[name=start][value="${start}"]`);
                if (!radio) throw new Error(`no Start from "${start}" in New area`);
                radio.checked = true;
                radio.dispatchEvent(new Event('change'));
                // (a starter sets its own size: ours wins)
                document.getElementById('newW').value = tiles;
                document.getElementById('newH').value = tilesY;
                if (base != null) document.getElementById('newBase').value = base;
            },
            { tiles, tilesY, start, base },
        );
        // (the area open before is kept to tell the new one from it: it may have the same name, when replaced)
        await this.eval(n => {
            window.landscaperDriverBefore = window.landscaper.area();
            document.getElementById('newName').value = n;
            document.getElementById('newCreate').click();
        }, name);
        const opened = n => {
            const a = window.landscaper.area();
            return a !== window.landscaperDriverBefore && a.name === n && !document.getElementById('newDialog').open;
        };
        const got = await until(
            async () => {
                const q = await this.question();
                if (q) return { q };
                return (await this.eval(opened, name)) && {};
            },
            { what: `area ${name} to open`, timeout: 60000 },
        );
        if (got.q) {
            if (!replace) {
                // (Cancel, and close New area, so the page is as it was: the area open before stays open)
                await this.answer(false);
                await this.waitFor(() => !document.getElementById('newCreate').disabled, { what: 'New area to take the answer' });
                await this.eval(() => document.getElementById('newDialog').open && document.getElementById('newDialog').close());
                throw new Error(`New area ${name} asked "${got.q.title}": ${got.q.text} (pass replace: true to replace it)`);
            }
            await this.answer(true);
            await this.waitFor(opened, {
                arg: name,
                what: `area ${name} to open`,
                timeout: 60000,
            });
        }
        await this.settle();
    }

    /**
     * Opens area `area` through Open (from the engine's list) and waits until it is open. `area` is an area's name, or the path
     * of a saved area file (an area's JSON, as the engine keeps it, such as tests/fixtures/*.json): that is put into the
     * engine's data folder first (putArea(), with `as` and `replace`).
     */
    async openArea(area, { as, replace } = {}) {
        const name = AREA_NAME.test(area) ? area : this.putArea(area, { as, replace });
        await this.eval(() => document.getElementById('btnOpen').click());
        await this.waitFor(
            n =>
                [...document.querySelectorAll('#openList .open-row > button:first-child')].some(
                    b => b.querySelector('b')?.textContent === n,
                ),
            { arg: name, what: `${name} in Open's list` },
        );
        await this.eval(n => {
            const b = [...document.querySelectorAll('#openList .open-row > button:first-child')].find(
                x => x.querySelector('b')?.textContent === n,
            );
            b.click();
        }, name);
        await this.waitFor(n => window.landscaper.area().name === n, { arg: name, what: `area ${name} to open`, timeout: 60000 });
        await this.settle();
    }

    /**
     * Puts saved area file `path` into the engine's data folder (areas/<name>.json, where the engine keeps the areas it saves),
     * as area `as` (default the name in the file). A name the engine already has fails unless `replace`. Only into an engine
     * this driver started. Returns the name; openArea(path) puts it and opens it.
     */
    putArea(path, { as, replace = false } = {}) {
        if (!this.engine)
            throw new Error(`putArea(${path}): the engine was given (openEditor's \`engine\`), so its data folder isn't the driver's`);
        const text = readFileSync(path, 'utf8');
        let json;
        try {
            json = JSON.parse(text);
        } catch (err) {
            throw new Error(`putArea(${path}): not an area's JSON: ${err.message}`);
        }
        const name = as ?? json.name;
        if (!AREA_NAME.test(name ?? ''))
            throw new Error(`putArea(${path}): "${name}" isn't an area name (1 to 9 of a-z, 0-9, _): pass { as }`);
        const dest = join(this.engine.data, 'areas', `${name}.json`);
        if (existsSync(dest) && !replace) throw new Error(`putArea(${path}): the engine has an area ${name} already (pass replace: true)`);
        mkdirSync(dirname(dest), { recursive: true });
        if (name === json.name) copyFileSync(path, dest);
        else writeFileSync(dest, JSON.stringify({ ...json, name }));
        return name;
    }

    /**
     * Applies edit command `cmd` (js/commands.js: `{ type: 'curve', featureKind: 'road', anchors: [{ x, y }, ...], width,
     * texture }`...) to the open area as one undo step, the way the editor's tools do, redraws all it may have changed (the
     * ground, the palette's textures, the water, the objects: app.js applyAll) and waits until the view draws it. Returns what
     * the command changed (`rect`, `curve`...). `window.landscaper.edit()` applies a command too, but leaves the view as it was.
     */
    async apply(cmd) {
        let r;
        try {
            r = await this.eval(c => {
                if (window.landscaper.area().name === 'untitled')
                    throw new Error('the open area is the blank "untitled" one the page starts with: newArea(name) or openArea() first');
                const out = window.landscaper.apply(c);
                try {
                    return JSON.parse(JSON.stringify(out ?? null, (_, v) => (v instanceof Set ? [...v] : v)));
                } catch {
                    return { keys: Object.keys(out) };
                }
            }, cmd);
        } catch (err) {
            throw await this.explain(new Error(`apply(${JSON.stringify(cmd).slice(0, 200)}) failed: ${err.message}`));
        }
        await this.drawn();
        return r;
    }

    /** apply(): a command drawn as the Draw tool draws its curves. */
    draw(cmd) {
        return this.apply(cmd);
    }

    /** Waits until the view draws the area as it is: the palette's textures built and in use (a texture new to the area draws
     *  black until then), and the ground marked changed redrawn. */
    async drawn({ timeout = 30000 } = {}) {
        await this.waitFor(
            () => {
                const v = window.landscaper.view;
                return (!v.library || v.paletteShown === window.landscaper.area().palette.join(',')) && !v.dirty;
            },
            { timeout, what: "the view to draw the area's palette and changes" },
        );
        await this.settle(2);
    }

    /** Waits for the view to draw a few more frames (after an area opens or the camera moves). */
    async settle(frames = 3) {
        await this.eval(
            n =>
                new Promise(ok => {
                    const step = k => (k ? requestAnimationFrame(() => step(k - 1)) : ok());
                    step(n);
                }),
            frames,
        );
    }

    /** Picks tool `id` (js/tools.js's: 'raise', 'paint', 'draw', 'things'...) with its button. */
    async tool(id) {
        await this.eval(t => {
            const b = document.querySelector(`#toolButtons button[data-tool="${t}"]`);
            if (!b) throw new Error(`no tool ${t}`);
            b.click();
        }, id);
    }

    /** Picks the texture whose name starts with `name` (case aside: 'Cobble', 'Dirt') in the texture list under the Paint and
     *  Draw tools; throws listing the names when none does. */
    async texture(name) {
        const r = await this.eval(n => {
            const all = [...document.querySelectorAll('#paletteBody button.swatch')];
            const b = all.find(e => e.title.toLowerCase().startsWith(n.toLowerCase()));
            if (!b) return { names: all.map(e => e.title.replace(/ \(.*\)$/, '')) };
            b.click();
            return { picked: b.title };
        }, name);
        if (!r.picked) throw new Error(`no texture "${name}" in the list: ${r.names.join(', ') || 'none (is the Paint or Draw tool on?)'}`);
        return r.picked;
    }

    /** Clicks the element `selector` with the DOM's click() (no pointer, nothing in the way to miss). */
    async clickElement(selector) {
        await this.eval(s => {
            const e = document.querySelector(s);
            if (!e) throw new Error(`no element ${s}`);
            e.click();
        }, selector);
    }

    /** Sets input `selector`'s value (a number box, a text box, a checkbox's `checked` for a boolean) and fires input and change. */
    async setInput(selector, value) {
        await this.eval(
            ([s, v]) => {
                const e = document.querySelector(s);
                if (!e) throw new Error(`no element ${s}`);
                if (typeof v === 'boolean') e.checked = v;
                else e.value = v;
                e.dispatchEvent(new Event('input', { bubbles: true }));
                e.dispatchEvent(new Event('change', { bubbles: true }));
            },
            [selector, value],
        );
    }

    // --- The camera -------------------------------------------------------------------------------------------------------

    /** Frames area point (x, y) with `size` metres of ground in view (view.frameOn), straight down with `top`. */
    async frameOn(x, y, size = 40, { top = false } = {}) {
        await this.eval(
            ([x, y, size, top]) => {
                const v = window.landscaper.view;
                v.frameOn(x, y, size);
                if (top) v.topDown();
            },
            [x, y, size, top],
        );
        await this.settle();
    }

    /** The whole area in view (the F key's view.frame()), straight down with `top`. */
    async frameAll({ top = false } = {}) {
        await this.eval(t => {
            window.landscaper.view.frame();
            if (t) window.landscaper.view.topDown();
        }, top);
        await this.settle();
    }

    /** The view's canvas's box on the page { x, y, width, height }, CSS pixels. */
    viewBox() {
        return this.eval(() => {
            const r = window.landscaper.view.renderer.domElement.getBoundingClientRect();
            return { x: r.left, y: r.top, width: r.width, height: r.height };
        });
    }

    /**
     * Where area point (x, y) on the ground is on the page, as a pointer event gives it. Checked: it is inside the view, the view
     * is the element there (no panel, dialog or menu over it), and the view's own pick there comes back within `tolerance` metres
     * of (x, y) (no hill in front of it). Throws saying which, and to frame the camera, when not.
     */
    async screenPoint(x, y, { tolerance = 0.75 } = {}) {
        const r = await this.eval(
            ([x, y]) => {
                const v = window.landscaper.view,
                    c = v.renderer.domElement,
                    a = window.landscaper.area();
                const out = { size: [a.sizeX, a.sizeY] };
                if (a.name === 'untitled') return { ...out, why: 'the open area is the blank "untitled" one the page starts with' };
                const s = v.screenAt(x, y);
                if (!s) return { ...out, why: 'behind the camera' };
                out.at = s;
                const b = c.getBoundingClientRect();
                if (s.x < b.left + 2 || s.x > b.right - 2 || s.y < b.top + 2 || s.y > b.bottom - 2) return { ...out, why: 'off the view' };
                const top = document.elementFromPoint(s.x, s.y);
                if (top !== c) {
                    const e = top?.closest('[id]');
                    return { ...out, why: `under ${top?.tagName.toLowerCase()}${e ? `#${e.id}` : ''}` };
                }
                const p = v.pick(s.x, s.y);
                out.picked = p && [p.x, p.y];
                return out;
            },
            [x, y],
        );
        const fail = why =>
            new Error(
                `Area point (${x}, ${y}) can't be clicked: ${why}${r.at ? ` (page ${Math.round(r.at.x)}, ${Math.round(r.at.y)})` : ''}. ` +
                    `The area is ${r.size[0]}×${r.size[1]} m. Frame the camera on it first: frameOn(${x}, ${y}, 40).`,
            );
        if (r.why?.includes('untitled'))
            throw new Error(
                `Area point (${x}, ${y}) can't be clicked: ${r.why}. A change to it is saved as "untitled", which the next run's or ` +
                    'reload\'s blank area clashes with ("Another untitled"): make or open a named area first, newArea(name).',
            );
        if (r.why) throw fail(r.why);
        if (!r.picked) throw fail('the view picks no ground there');
        const d = Math.hypot(r.picked[0] - x, r.picked[1] - y);
        if (d > tolerance) throw fail(`the view picks (${r.picked.map(n => n.toFixed(1))}) there, ${d.toFixed(1)} m away`);
        return r.at;
    }

    /** Clicks the ground at area point (x, y) (screenPoint() checks it). `button` 'left' (default) or 'right', `modifiers` held
     *  ('Shift', 'Control', 'Alt'). */
    async clickGround(x, y, { button = 'left', modifiers = [] } = {}) {
        const s = await this.screenPoint(x, y);
        const m = this.page.mouse;
        for (const k of modifiers) await this.page.keyboard.down(k);
        await m.move(s.x, s.y);
        await m.down({ button });
        await m.up({ button });
        for (const k of modifiers.toReversed()) await this.page.keyboard.up(k);
        await this.settle(2);
    }

    /** Drags over the ground through area points `points` ([[x, y], ...]), `steps` pointer moves between each two. Every point
     *  is checked before the button goes down. */
    async dragGround(points, { button = 'left', steps = 8, modifiers = [] } = {}) {
        const at = [];
        for (const [x, y] of points) at.push(await this.screenPoint(x, y));
        const m = this.page.mouse;
        for (const k of modifiers) await this.page.keyboard.down(k);
        await m.move(at[0].x, at[0].y);
        await m.down({ button });
        for (const s of at.slice(1)) await m.move(s.x, s.y, { steps });
        await m.up({ button });
        for (const k of modifiers.toReversed()) await this.page.keyboard.up(k);
        await this.settle(2);
    }

    /** Presses `key` (Playwright's names: 'Enter', 'Escape', 'Control+z', 'n') as the editor's shortcuts see it: a field that
     *  has the focus is left first, as the editor passes over keys typed into one. */
    async press(key) {
        await this.eval(() => {
            const e = document.activeElement;
            if (e && e !== document.body && e.matches('input, select, textarea, button, [contenteditable]')) e.blur();
        });
        await this.page.keyboard.press(key);
        await this.settle(2);
    }

    /** Waits until the engine has the open area's last change (the autosave sends it 800 ms after a change); throws when the
     *  page kept it in the browser instead (the engine refused it, or a question about it is open). */
    async saved({ timeout = 15000 } = {}) {
        const name = await this.eval(() => window.landscaper.area().name);
        await this.waitFor(() => !window.landscaper.unsaved() || !!document.getElementById('askDialog')?.open, {
            timeout,
            what: `${name}'s save`,
        });
        const failed = await this.eval(() => document.getElementById('statusMsg')?.dataset.saveFailed === '1');
        const q = await this.question();
        if (failed || q) throw await this.explain(new Error(`${name} wasn't saved to the engine`));
    }

    /**
     * A PNG of the page (`clip` { x, y, width, height } in CSS pixels, or `view: true` for the 3D view alone) written to `path`.
     * Through Chrome's own Page.captureScreenshot: Playwright's screenshot waits for steady frames, which the view never gives.
     */
    async screenshot(path, { view = false, clip } = {}) {
        await this.settle(2);
        // (the page's own size: on Xvfb, Chrome's window is a few pixels larger than the viewport)
        const box = clip ?? (view ? await this.viewBox() : await this.eval(() => ({ x: 0, y: 0, width: innerWidth, height: innerHeight })));
        this.cdp ??= await this.page.context().newCDPSession(this.page);
        const { data } = await this.cdp.send('Page.captureScreenshot', { format: 'png', clip: { ...box, scale: 1 } });
        mkdirSync(dirname(resolve(path)), { recursive: true });
        writeFileSync(path, Buffer.from(data, 'base64'));
        return path;
    }
}
