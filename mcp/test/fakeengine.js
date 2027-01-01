// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// An engine for the MCP server's tests, over real HTTP on this machine: one area's live session as nwn-landscaper's
// src/serve/session.rs keeps it (an ordered log, its events pushed to every participant, the chat, snapshots), the texture
// library's catalog and a swatch, two placeables and their models, and a look in game that it pretends to draw.

import { createServer } from 'node:http';
import { encodePng } from '../png.js';

/** Starts the engine with area `area` (an Area) saved. Resolves to `{ url, close(), log, chat, saved(), looks }`. */
export async function fakeEngine(area) {
    const e = {
        text: JSON.stringify(area.toJSON()),
        name: area.name,
        session: 's1',
        savedSeq: 0,
        version: 'v0',
        log: [],
        chat: [],
        people: new Map(),
        streams: new Map(),
        n: 0,
        chatNo: 1000,
        looks: [],
        lookCache: new Map(),
        noGame: false,
        uploads: [],
        pictures: [],
        confirmed: null,
        features: null,
        history: [],
    };
    const presence = () => ({ participants: [...e.people.values()].map(p => ({ pid: p.pid, by: p.by, kind: p.kind, base: 0 })), floor: 0 });
    const event = (res, name, data, id) => res.write(`${id ? `id: ${id}\n` : ''}event: ${name}\ndata: ${JSON.stringify(data)}\n\n`);
    const all = (name, data, id) => {
        for (const res of e.streams.values()) event(res, name, data, id);
    };
    const swatch = encodePng(
        2,
        2,
        new Uint8Array(12).fill(0).map((_, k) => [40, 160, 60][k % 3]),
    );
    const server = createServer(async (req, res) => {
        const u = new URL(req.url, 'http://x');
        const send = (status, body) => {
            res.writeHead(status, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify(body));
        };
        if (u.pathname.startsWith('/api/') && req.headers['x-landscaper'] !== '1') return send(403, { error: 'no X-Landscaper header' });
        const body = await new Promise(r => {
            const parts = [];
            req.on('data', c => parts.push(c));
            req.on('end', () => r(Buffer.concat(parts).toString()));
        });
        const pid = u.searchParams.get('pid');
        const p = route => req.method === route.split(' ')[0] && u.pathname === route.split(' ')[1];
        if (p('GET /textures/catalog.json'))
            return send(200, {
                textures: [
                    { id: 'grassMedium', name: 'Medium grass', category: 'Grass', swatch: 'grassMedium_128.png' },
                    { id: 'dirt', name: 'Dirt', category: 'Dirt', swatch: 'dirt_128.png' },
                    { id: 'sand', name: 'Sand', category: 'Sand', swatch: 'sand_128.png' },
                    { id: 'rock', name: 'Rock', category: 'Rock', swatch: 'rock_128.png' },
                ],
            });
        if (u.pathname.startsWith('/textures/')) {
            res.writeHead(200, { 'Content-Type': 'image/png' });
            return res.end(swatch);
        }
        // (the game's textures, for a bridge's own: each drawn as the swatch)
        if (p('GET /api/game-textures')) {
            const q = u.searchParams.get('q') ?? '';
            const names = ['tcm02_wood01', 'tin01_plank', 'ttr01_wood02'].filter(n => n.includes(q));
            return send(200, { textures: names.map(name => ({ name, source: 'game' })) });
        }
        if (u.pathname.startsWith('/api/texture/')) {
            res.writeHead(200, { 'Content-Type': 'image/png' });
            return res.end(swatch);
        }
        // (an import's own objects: a transition to another area's waypoint, and a well)
        if (p('GET /api/originals'))
            return send(200, {
                originals: [
                    {
                        key: 'TriggerList:0:town_to_bay',
                        list: 'TriggerList',
                        kind: 'trigger',
                        tag: 'town_to_bay',
                        name: 'To the bay',
                        x: 2,
                        y: 2,
                        bearing: 0,
                        outline: [
                            [0.5, 0.5],
                            [4, 0.5],
                            [4, 4],
                            [0.5, 4],
                        ],
                        fields: { LinkedTo: 'bay_from_town', LinkedToFlags: 2 },
                    },
                    {
                        key: 'Placeable List:0:well',
                        list: 'Placeable List',
                        kind: 'placeable',
                        tag: 'well',
                        name: 'Well',
                        x: 15,
                        y: 15,
                        bearing: 0,
                        fields: {},
                        model: 'plc_n04',
                    },
                ],
            });
        // (an area from a 3D model: the engine's import contract, answered from tests/fixtures/glb-features.json)
        if (p('POST /api/import/glb')) {
            e.uploads.push({ query: u.search, bytes: body.length });
            const pic = `data:image/png;base64,${encodePng(2, 2, new Uint8Array(12)).toString('base64')}`;
            return send(200, {
                job: 'j1',
                preview: { top_png: pic, height_png: pic, relief_m: 23.4, footprint_m: [80, 80] },
                groups: [
                    { id: 0, srgb: [80, 140, 60], share: 0.6, steep: false, role: 'grass', suggested: 'grassMedium' },
                    { id: 1, srgb: [150, 120, 90], share: 0.1, steep: false, role: 'road', suggested: 'dirt' },
                    { id: 2, srgb: [60, 90, 140], share: 0.05, steep: false, role: 'water', suggested: 'dirt' },
                ],
            });
        }
        if (p('POST /api/import/glb/confirm')) {
            if (u.searchParams.get('job') !== 'j1') return send(404, { error: 'no such import: read the model again' });
            e.confirmed = JSON.parse(body);
            const pic = `data:image/png;base64,${encodePng(2, 2, new Uint8Array(12)).toString('base64')}`;
            return send(200, {
                area: e.name,
                features: e.features,
                references: [
                    { name: 'Model from above', png: pic, look: false },
                    { name: 'Model from the south', png: pic, look: true },
                ],
            });
        }
        if (p('PUT /api/underlay')) {
            e.pictures.push(u.searchParams.get('picture'));
            return send(200, {});
        }
        // (the area's edit history, as src/serve/history.rs takes its steps)
        if (p('POST /api/history')) {
            e.history.push(...JSON.parse(body).steps);
            return send(200, { steps: [], from: 0, bytes: 0 });
        }
        if (p('GET /api/links'))
            return send(200, { links: e.links ?? [{ tag: 'bay_from_town', area: 'bay', kind: 'waypoint', module: 'm', created: null }] });
        if (p('GET /api/placeables'))
            return send(200, {
                placeables: [
                    { row: 3, label: 'Tree', name: 'Oak', model: 'plc_oak', source: 'game' },
                    { row: 4, label: 'Rock', name: 'Rock', model: 'plc_rock', source: 'game' },
                    { row: null, label: 'Building', name: 'Inn, City', model: '@building:cityinn', source: 'buildings' },
                ],
            });
        // (a model name the engine refuses, and one it fails on)
        if (u.pathname.endsWith('/api/model/plc_bad')) return send(400, { error: 'not a model name' });
        if (u.pathname.endsWith('/api/model/plc_flaky')) return send(502, { error: 'busy' });
        // (a rock formation 6 m across: a wide one, which follows the ground under its whole base)
        if (u.pathname.endsWith('/api/model/plc_crag'))
            return send(200, {
                footprint: [
                    [
                        [-3, -3],
                        [3, -3],
                        [3, 3],
                    ],
                    [
                        [-3, -3],
                        [3, 3],
                        [-3, 3],
                    ],
                ],
                positions: [],
                min: [0, 0, 0],
            });
        if (u.pathname.startsWith('/api/model/'))
            return /(plc_oak|plc_rock|cityinn)$/.test(u.pathname)
                ? send(200, {
                      footprint: [
                          [
                              [-0.5, -0.5],
                              [0.5, -0.5],
                              [0, 0.5],
                          ],
                      ],
                      positions: [],
                      min: [0, 0, 0],
                      // (a building's door, at its ground on its south side)
                      ...(/cityinn$/.test(u.pathname) && { doors: [[0, -0.5, 0, 0]] }),
                  })
                : send(404, { error: 'no such model' });
        if (p('POST /api/session/join')) {
            const b = JSON.parse(body || '{}');
            const id = `p${(++e.n).toString(16).padStart(16, '0')}`;
            e.people.set(id, { pid: id, by: b.name || 'Builder', kind: b.kind === 'agent' ? 'agent' : 'human' });
            all('presence', presence());
            return send(200, {
                pid: id,
                session: e.session,
                head: e.log.length,
                saved: e.savedSeq,
                presence: presence(),
                chat: e.chat.slice(-50),
            });
        }
        if (p('POST /api/session/leave')) {
            e.people.delete(pid);
            e.streams.get(pid)?.end();
            e.streams.delete(pid);
            all('presence', presence());
            return send(200, { left: true });
        }
        if (p('GET /api/session/snapshot')) {
            res.writeHead(200, {
                'Content-Type': 'application/json',
                'X-Landscaper-Seq': String(e.savedSeq),
                'X-Landscaper-Version': e.version,
                'X-Landscaper-Session': e.session,
            });
            return res.end(e.text);
        }
        if (p('GET /api/session/events')) {
            res.writeHead(200, { 'Content-Type': 'text/event-stream' });
            e.streams.set(pid, res);
            const after = Number(u.searchParams.get('after') ?? 0);
            event(res, 'hello', {
                session: e.session,
                head: e.log.length,
                saved: e.savedSeq,
                version: e.version,
                presence: presence(),
                chat: e.chat.slice(-50),
            });
            for (const x of e.log.filter(x => x.seq > after)) event(res, 'command', x, x.seq);
            res.on('close', () => e.streams.get(pid) === res && e.streams.delete(pid));
            return;
        }
        if (p('GET /api/session/look')) return send(200, e.job);
        if (!e.people.has(pid) && u.pathname.startsWith('/api/session/')) return send(409, { error: 'join first', rejoin: true });
        if (p('POST /api/session/command')) {
            const b = JSON.parse(body);
            const dup = e.log.find(x => x.pid === pid && x.op === b.op);
            if (dup) return send(200, { seq: dup.seq, duplicate: true });
            const x = { seq: e.log.length + 1, pid, by: e.people.get(pid).by, op: b.op, cmd: b.cmd };
            e.log.push(x);
            send(200, { seq: x.seq, duplicate: false });
            all('command', x, x.seq);
            return;
        }
        if (p('POST /api/session/report')) {
            const b = JSON.parse(body);
            return send(200, { upload: b.seq === e.log.length && b.seq > e.savedSeq, resync: false, saved: e.savedSeq });
        }
        if (p('PUT /api/session/snapshot')) {
            e.text = body;
            e.savedSeq = Number(u.searchParams.get('seq'));
            e.version = `v${e.savedSeq}`;
            all('saved', { seq: e.savedSeq, version: e.version, fingerprint: u.searchParams.get('fingerprint') });
            return send(200, { saved: e.savedSeq, version: e.version, unsaved: e.log.length - e.savedSeq });
        }
        if (p('POST /api/session/chat')) {
            const text = String(JSON.parse(body).text ?? '').trim();
            if (!text || text.length > 2000) return send(400, { error: 'a chat message is 1 to 2000 characters' });
            const who = e.people.get(pid);
            const m = { no: ++e.chatNo, at: Date.now(), pid, by: who.by, kind: who.kind, text };
            e.chat.push(m);
            all('chat', m);
            return send(200, { no: m.no });
        }
        if (p('POST /api/session/replace')) {
            if (e.log.length > e.savedSeq) return send(409, { error: 'changes not saved yet', unsaved: true });
            e.replacing?.(e.text);
            const why = `${e.people.get(pid).by} put a new area in the place of this one`;
            Object.assign(e, { text: body, session: `s${++e.n}`, savedSeq: 0, version: 'v0', log: [] });
            const streams = [...e.streams.values()];
            e.people.clear();
            e.streams.clear();
            for (const res of streams) {
                event(res, 'reload', { why, replaced: true });
                res.end();
            }
            return send(200, { replaced: e.name, version: e.version });
        }
        if (p('POST /api/session/look')) {
            if (e.noGame) return send(503, { error: 'no game install was found', no_game: true });
            const key = `${u.searchParams.get('view')}:${body.length}:${body.slice(0, 64)}`;
            e.looks.push(u.searchParams.get('view'));
            if (e.lookCache.has(key)) return send(200, { ...e.lookCache.get(key), cached: true });
            const result = {
                view: u.searchParams.get('view'),
                png: encodePng(4, 3, new Uint8Array(36)).toString('base64'),
                manifest: { width: 4, height: 3 },
                took_s: 0.1,
            };
            e.lookCache.set(key, result);
            e.job = { job: 1, running: false, step: 'done', result: { ...result, cached: false } };
            return send(202, { job: 1, running: true, step: 'exporting the area', eta_s: 30 });
        }
        // (a test's own routes: { status?, body } or nothing)
        const extra = await e.routes?.(req.method, u, body);
        if (extra) return send(extra.status ?? 200, extra.body);
        send(404, { error: `no ${u.pathname} in the fake engine` });
    });
    await new Promise(r => server.listen(0, '127.0.0.1', r));
    const url = `http://127.0.0.1:${server.address().port}`;
    return {
        url,
        e,
        close: () =>
            new Promise(r => {
                for (const s of e.streams.values()) s.end();
                server.closeAllConnections();
                server.close(r);
            }),
    };
}
