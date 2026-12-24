// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The MCP server's one way to the engine: request() sends every request, with the `X-Landscaper: 1` header the engine's gate
// asks of an API request (as api() does in the page). The live session's transport (share.js's shape) is built on it, and the
// event stream is share.js's own reader over it.

import { readEvents } from '../js/share.js';

/** The engine the server talks to: LANDSCAPER_URL, else the one `landscaper serve` starts on this machine. */
export const ENGINE_URL = process.env.LANDSCAPER_URL || 'http://127.0.0.1:8765';

/**
 * A request to the engine at `base`: `path` (with its query), `opts` as fetch() takes them. Resolves to the Response; when the
 * engine can't be reached, to a 503 whose JSON says so, as api() does, so callers handle it like any refusal.
 */
export async function request(base, path, opts = {}) {
    const url = new URL(path, base);
    if (url.origin !== new URL(base).origin) throw new Error(`${path} is not on the engine`);
    const headers = { 'X-Landscaper': '1', ...(opts.headers ?? {}) };
    try {
        // biome-ignore lint/plugin: the MCP server is not the page: this is its one helper, and it sends the header api() does
        return await fetch(url, { ...opts, headers });
    } catch (err) {
        if (opts.signal?.aborted) throw err;
        const body = JSON.stringify({ error: `the Landscaper engine at ${base} did not answer: is \`landscaper serve\` running?` });
        return new Response(body, { status: 503, headers: { 'Content-Type': 'application/json' } });
    }
}

/** A JSON answer's body, or `{}` when it has none. */
export const json = res => res.json().catch(() => ({}));

/** The engine at `base`: the requests the MCP server makes, and the live session's transport (share.js shareTransport's). */
export function engineAt(base = ENGINE_URL) {
    const q = (area, pid) => `area=${encodeURIComponent(area)}${pid ? `&pid=${encodeURIComponent(pid)}` : ''}`;
    const send = (path, opts) => request(base, path, opts);
    const post = async (path, body) => {
        const res = await send(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
        return { status: res.status, body: await json(res) };
    };
    const get = async path => {
        const res = await send(path);
        return { status: res.status, body: await json(res) };
    };
    return {
        base,
        get,
        post,
        /** Sends `bytes` (the area as a save holds it) to be looked at in game. */
        async look(area, pid, view, text) {
            const res = await send(`/api/session/look?${q(area, pid)}&view=${encodeURIComponent(view)}`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: text,
            });
            return { status: res.status, body: await json(res) };
        },
        lookJob: (area, job) => get(`/api/session/look?${q(area)}&job=${job}`),
        /** The engine's path check of an area as requestOf (js/arearequest.js) makes it: `{ status, body }`, body its report. */
        async check(query, body) {
            const res = await send(`/api/check?${query}`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/octet-stream' },
                body,
            });
            return { status: res.status, body: await json(res) };
        },
        /** Puts `text`, a new area as a save holds it, in the place of the live session's `area`, which everyone in it then loads. */
        async replaceLive(area, pid, text) {
            const res = await send(`/api/session/replace?${q(area, pid)}`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: text,
            });
            return { status: res.status, body: await json(res) };
        },
        /** Starts an area's export (requestOf's) as a job: `{ status, body }`, body the job as exportJob() answers it. */
        async startExport(query, body) {
            const res = await send(`/api/export/job?${query}`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/octet-stream' },
                body,
            });
            return { status: res.status, body: await json(res) };
        },
        /** The export job under way or last ended: `{ running, progress, result, error, cancelled, area }`. */
        exportJob: () => get('/api/export/job'),
        /** What the game will make of an area before it is exported (its sky, where its links lead): `{ findings, skipped }`. */
        gameCheck: (area, body) => post(`/api/game-check?name=${encodeURIComponent(area)}`, body),
        /** Keeps `bytes` as picture `path` (references.js picturePath) of an area: `{ status, body }`. */
        async putPicture(path, bytes) {
            const res = await send(path, { method: 'PUT', body: bytes });
            return { status: res.status, body: await json(res) };
        },
        /** A file the engine serves (a texture's swatch), as a Response. */
        raw: (path, opts) => send(path, opts),
        transport: {
            status: async area => (await get(`/api/session?${q(area)}`)).body,
            join: (area, name, kind) => post(`/api/session/join?${q(area)}`, kind ? { name, kind } : { name }),
            // (sent on a connection the engine was closing, it is lost, and this participant would stay in the list: once more)
            async leave(area, pid) {
                const go = () => post(`/api/session/leave?${q(area, pid)}`, {});
                const r = await go();
                return r.status === 503 ? go() : r;
            },
            here: (area, pid) => post(`/api/session/here?${q(area, pid)}`, {}),
            command: (area, pid, body) => post(`/api/session/command?${q(area, pid)}`, body),
            report: (area, pid, body) => post(`/api/session/report?${q(area, pid)}`, body),
            chat: (area, pid, body) => post(`/api/session/chat?${q(area, pid)}`, body),
            async snapshot(area) {
                const res = await send(`/api/session/snapshot?${q(area)}`);
                if (!res.ok) return { status: res.status, body: await json(res) };
                return {
                    status: 200,
                    area: await res.json(),
                    seq: Number(res.headers.get('X-Landscaper-Seq') ?? 0),
                    version: res.headers.get('X-Landscaper-Version'),
                    session: res.headers.get('X-Landscaper-Session') ?? '',
                };
            },
            async upload(area, pid, seq, fp, text) {
                const res = await send(`/api/session/snapshot?${q(area, pid)}&seq=${seq}&fingerprint=${fp}`, {
                    method: 'PUT',
                    headers: { 'Content-Type': 'application/json' },
                    body: text,
                });
                return { status: res.status, body: await json(res) };
            },
            events(area, pid, query, on) {
                const ctl = new AbortController();
                readEvents(`/api/session/events?${q(area, pid)}&${query}`, ctl.signal, on, (path, opts) => send(path, opts));
                return { close: () => ctl.abort() };
            },
        },
    };
}
