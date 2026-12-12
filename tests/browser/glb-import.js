// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// File > New area from a 3D model, as a builder runs it: the model chosen, read, its preview and colour groups shown, Create,
// and the area that opens with its references and the features drawn. Screenshots of each step and of the area.
//
//   node tests/browser/glb-import.js MODEL.glb [OUT] [--tiles N] [--name NAME] [--role N=ROLE]...   the engine's real route
//   node tests/browser/glb-import.js --mock [OUT]                                  a stand-in route (the import contract's answers)
//
// The engine is LANDSCAPER_BIN (one with the GLB import route) or `landscaper`. With --mock, a proxy in front of it answers the
// two import requests: a preview, three colour groups and tests/fixtures/glb-features.json on a hilly 8-tile area. Exit 1 on a
// failure, with failed.png.

import { strict as assert } from 'node:assert';
import { createServer, request as httpRequest } from 'node:http';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openEditor, startEngine, until } from './driver.js';
import { encodePng } from '../../mcp/png.js';

const here = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const flag = (name, d) => {
    const k = args.indexOf(name);
    return k >= 0 ? args.splice(k, 2)[1] : d;
};
// (--role N=ROLE, any number: the builder changes colour group N's role in the dialog, its rows counted from 0)
const roles = [];
for (let k = args.indexOf('--role'); k >= 0; k = args.indexOf('--role')) roles.push(args.splice(k, 2)[1].split('='));
const mock = args.includes('--mock');
if (mock) args.splice(args.indexOf('--mock'), 1);
const tiles = Number(flag('--tiles', mock ? 8 : 16));
const name = flag('--name', mock ? 'mockglb' : 'horse');
const model = mock ? null : resolve(args.shift() ?? '');
const out = resolve(args[0] ?? join(here, 'out', 'glb-import'));
mkdirSync(out, { recursive: true });

/** A proxy to the engine at `engine` that answers the import route as the contract says, the area made a copy of `template()`. */
async function mockRoute(engine, template) {
    const features = JSON.parse(readFileSync(join(here, '../fixtures/glb-features.json'), 'utf8'));
    const grad = (w, h, f) => {
        const px = new Uint8Array(w * h * 3);
        for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) px.set(f(i / w, j / h), (j * w + i) * 3);
        return `data:image/png;base64,${encodePng(w, h, px).toString('base64')}`;
    };
    const top = grad(128, 128, (x, y) =>
        Math.hypot(x - 0.25, y - 0.22) < 0.1
            ? [60, 90, 150]
            : Math.abs(y - 0.52 + x * 0.06) < 0.02
              ? [150, 120, 90]
              : [70 + 60 * x, 130, 60],
    );
    const height = grad(128, 128, (_x, y) => [180 * y, 180 * y, 180 * y]);
    const engineUrl = new URL(engine);
    const server = createServer((req, res) => {
        const send = (status, body) => {
            res.writeHead(status, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify(body));
        };
        const parts = [];
        req.on('data', c => parts.push(c));
        req.on('end', async () => {
            const body = Buffer.concat(parts);
            const u = new URL(req.url, 'http://x');
            if (u.pathname === '/api/import/glb' && req.method === 'POST')
                return send(200, {
                    job: 'mock1',
                    preview: { top_png: top, height_png: height, relief_m: 23, footprint_m: [80, 80] },
                    groups: [
                        { id: 0, srgb: [92, 140, 62], share: 0.62, steep: false, role: 'grass', suggested: 'grassMedium' },
                        { id: 1, srgb: [146, 120, 90], share: 0.12, steep: false, role: 'road', suggested: 'gravelPebbles' },
                        { id: 2, srgb: [118, 116, 110], share: 0.2, steep: true, role: 'rock', suggested: 'rockGrey' },
                        { id: 3, srgb: [60, 90, 150], share: 0.06, steep: false, role: 'water', suggested: 'gravelPebbles' },
                    ],
                });
            if (u.pathname === '/api/import/glb/confirm' && req.method === 'POST') {
                const want = JSON.parse(body.toString());
                const area = structuredClone(template());
                area.name = area.module = want.name;
                return send(200, {
                    area: want.name,
                    area_json: area,
                    features,
                    references: [{ name: 'Model from above', png: top, look: false }],
                });
            }
            if (u.pathname === '/api/me') {
                // biome-ignore lint/plugin: as above
                const r = await fetch(`${engine}/api/me`, { headers: { 'X-Landscaper': '1', cookie: req.headers.cookie ?? '' } });
                return send(r.status, { ...(await r.json()), import_glb: true });
            }
            const fwd = httpRequest(
                {
                    host: engineUrl.hostname,
                    port: engineUrl.port,
                    path: req.url,
                    method: req.method,
                    headers: { ...req.headers, host: engineUrl.host },
                },
                r => {
                    res.writeHead(r.statusCode, r.headers);
                    r.pipe(res);
                },
            );
            fwd.on('error', () => send(502, { error: 'engine' }));
            fwd.end(body);
        });
    });
    await new Promise(r => server.listen(0, '127.0.0.1', r));
    return { url: `http://127.0.0.1:${server.address().port}`, close: () => new Promise(r => server.close(r)) };
}

const engine = await startEngine();
let template = null;
const proxy = mock ? await mockRoute(engine.url, () => template) : null;
const ed = await openEditor({ engine: proxy?.url ?? engine.url });
const shot = (file, opts) => ed.screenshot(join(out, file), opts);
/** A picture of the dialog alone (its box on the page). */
const dialogShot = async file => {
    const clip = await ed.eval(() => {
        const r = document.getElementById('modelDialog').getBoundingClientRect();
        return { x: r.x, y: r.y, width: r.width, height: Math.min(r.height, innerHeight - r.y) };
    });
    return ed.capture(join(out, file), { clip });
};
const summary = { mock, tiles, name };
try {
    if (mock) {
        await ed.newArea('tmpl', { tiles: 8, start: 'hills' });
        template = await ed.area();
    }
    // The menu item shows for someone who may make areas, on an engine with the route.
    await ed.eval(() => document.querySelector('#menuFile .menu-btn').click());
    await ed.waitFor(() => !document.getElementById('btnNewModel').hidden, { what: 'File > New area from a 3D model', timeout: 10000 });
    await shot('0-file-menu.png');
    await ed.eval(() => document.getElementById('btnNewModel').click());
    await ed.page.setInputFiles(
        '#modelFile',
        mock ? { name: 'diorama.glb', mimeType: 'model/gltf-binary', buffer: Buffer.from('glTF') } : model,
    );
    await ed.setInput('#modelTiles', tiles);
    await dialogShot('1-dialog.png');
    const t0 = Date.now();
    await ed.eval(() => document.getElementById('modelRead').click());
    await ed.waitFor(
        () => !document.getElementById('modelStep2').hidden || /couldn't/.test(document.getElementById('modelStatus').textContent),
        {
            what: 'the preview',
            timeout: 15 * 60000,
        },
    );
    summary.read_s = (Date.now() - t0) / 1000;
    const status = await ed.eval(() => document.getElementById('modelStatus').textContent);
    assert.ok(!/couldn't/.test(status), status);
    await ed.waitFor(() => [...document.querySelectorAll('#modelDialog img')].every(i => i.complete), { what: 'the preview pictures' });
    summary.groups = await ed.eval(() =>
        [...document.querySelectorAll('.model-group')].map(g => ({
            share: g.querySelector('.model-share').textContent,
            role: g.querySelector('.model-role').value,
            texture: g.querySelector('.model-texture').value,
        })),
    );
    for (const [row, role] of roles)
        await ed.eval(
            ([row, role]) => {
                const select = document.querySelectorAll('.model-role')[row];
                select.value = role;
                select.dispatchEvent(new Event('change'));
            },
            [Number(row), role],
        );
    summary.roles = roles;
    await dialogShot('2-preview.png');
    await ed.eval(() => {
        const d = document.querySelector('#modelDialog form');
        d.scrollTop = d.scrollHeight;
        document.getElementById('modelDialog').scrollTop = 1e6;
    });
    await dialogShot('3-groups.png');
    await ed.setInput('#modelName', name);
    const t1 = Date.now();
    let said = '';
    await ed.eval(() => document.getElementById('modelGo').click());
    const got = await until(
        async () => {
            const q = await ed.question();
            if (q && /^Replace/.test(q.title)) {
                await ed.answer(true);
                return false;
            }
            if (q) return { q };
            const failed = await ed.eval(() => /wasn't made|couldn't/.test(document.getElementById('modelStatus').textContent));
            if (failed) throw new Error(await ed.eval(() => document.getElementById('modelStatus').textContent));
            const now = await ed.eval(() => document.getElementById('modelStatus').textContent);
            if (now !== said) {
                said = now;
                console.log(`${Math.round((Date.now() - t1) / 1000)} s: ${now}`);
            }
            return (await ed.eval(() => !document.getElementById('modelDialog').open)) && {};
        },
        { what: 'the area to be made and drawn', timeout: 20 * 60000, every: 500 },
    );
    summary.make_s = (Date.now() - t1) / 1000;
    if (got.q) {
        summary.question = got.q;
        await shot('4-report.png');
        await ed.answer(true);
    }
    await ed.settle();
    summary.status = await ed.status();
    const a = await ed.area();
    summary.area = { name: a.name, tiles: [a.tiles, a.tilesY] };
    summary.curves = {};
    for (const c of a.curves) {
        const k = c.shape ?? c.featureKind;
        summary.curves[k] = (summary.curves[k] ?? 0) + 1;
    }
    summary.pins = a.things.filter(t => t.kind === 'waypoint').length;
    summary.objects = a.objects.length;
    summary.references = (a.underlays ?? []).map(u => u.name);
    summary.errors = ed.errors;
    assert.equal(a.name, name);
    assert.ok(a.curves.length > 0, 'features were drawn');
    await ed.frameAll({ top: true });
    await shot('5-area-top.png', { view: true });
    await ed.frameAll();
    await shot('6-area.png', { view: true });
    // The map off, to see the ground's own paint (one edit, as the Underlay panel's eye makes it).
    for (const u of a.underlays ?? []) if (!u.look) await ed.apply({ type: 'picture', action: 'put', id: u.id, value: { shown: false } });
    await ed.frameAll({ top: true });
    await shot('7-area-top-paint.png', { view: true });
    writeFileSync(join(out, 'summary.json'), JSON.stringify(summary, null, 1));
    console.log(JSON.stringify(summary, null, 1));
} catch (err) {
    await ed.screenshot(join(out, 'failed.png')).catch(() => {});
    summary.failed = err.message;
    summary.errors = ed.errors;
    writeFileSync(join(out, 'summary.json'), JSON.stringify(summary, null, 1));
    console.error(err);
    process.exitCode = 1;
} finally {
    await ed.close();
    await proxy?.close();
    await engine.stop();
}
