// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Help > Report a problem…, and Report this in the report box: a draft for the handbook's report page, which files it as a public
// issue on plenarius/nwn-landscaper. The draft carries the last errors the page met, with home folders and the signed-in name
// taken out, and travels in the address's fragment (`#draft=`), which the browser never sends to a server. On a team server whose
// engine has a reports hub (`/api/me` `reports`), the report goes to the team through the engine instead (POST /api/report), the
// errors and versions kept apart from the words, for the team only.

import { api } from './api.js';
import { IN_APP } from './desktop.js';
import { web } from './web.js';

/** The handbook's report page. */
export const REPORT_PAGE = 'https://landscaper.layonara.com/report/';

/** How many errors the draft offers: the last ones. */
export const KEEP = 10;

/** The relay's limit on a report's text (characters). */
export const MAX_TEXT = 8000;

/** What a team server without a reports hub (or with an engine too old for one) says instead of opening the public page. */
export const TEAM_WORDS = 'On this server, report problems to your team (on Layonara: the Discord bug-reports forum).';

/**
 * What the draft knows of this page: set from /api/me (app.js: on a team server, whether it sends reports and the project's name,
 * and `areaName()`, the open area's) and the versions (version.js).
 */
export const context = { team: false, reports: false, project: null, names: [], engine: null, editor: null, areaName: () => null };

const recent = [];

const literal = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** `text` without home folders (`/home/x/`, `/Users/x/`, `C:\Users\x\`) and without the names in `names` (the signed-in user). */
export function scrub(text, names = context.names) {
    let out = String(text ?? '')
        .replace(/\/(home|Users)\/[^/\\\s'"`:]+/g, '/$1/<user>')
        .replace(/\b([A-Za-z]:(?:\\\\|\\|\/)Users(?:\\\\|\\|\/))[^/\\\s'"`:]+/gi, '$1<user>');
    // (the longest first: a full name before the user name inside it)
    for (const n of [...(names ?? [])].sort((a, b) => String(b).length - String(a).length)) {
        // (the stand-in names of a page without accounts are no one's)
        if (typeof n !== 'string' || n.length < 2 || n === 'local' || n === 'You') continue;
        out = out.replace(new RegExp(`(?<![\\w-])${literal(n)}(?![\\w-])`, 'gi'), '<user>');
    }
    return out;
}

/** Keeps `line` (one error, scrubbed later) among the last KEEP; a repeat of the last one is kept once. */
export function remember(line) {
    const text = String(line ?? '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 300);
    if (!text || recent.at(-1) === text) return;
    recent.push(text);
    if (recent.length > KEEP) recent.splice(0, recent.length - KEEP);
}

/** The errors kept, oldest first. */
export const recentErrors = () => [...recent];

/** Forgets the errors kept (tests). */
export const forgetErrors = () => {
    recent.length = 0;
};

/** The three questions a report answers. */
const QUESTIONS = 'What happened:\n\nWhat I expected:\n\nSteps:\n\n';

/** The draft's text: the three questions, then the errors (scrubbed), the oldest left out while it is over MAX_TEXT. */
export function draftText(errors = recentErrors(), names = context.names) {
    const head = QUESTIONS;
    const lines = errors.map(e => scrub(e, names));
    const text = () =>
        head + (lines.length ? `\nRecent errors (edit or remove anything you don't want public):\n${lines.join('\n')}\n` : '');
    while (lines.length && text().length > MAX_TEXT) lines.shift();
    return text();
}

/** The system a user agent string says. */
export function systemName(ua = '') {
    if (/Windows/.test(ua)) return 'Windows';
    if (/Mac OS X|Macintosh/.test(ua)) return 'macOS';
    if (/Android/.test(ua)) return 'Android';
    if (/Linux|X11/.test(ua)) return 'Linux';
    return null;
}

/** The browser a user agent string says. */
export function browserName(ua = '') {
    if (/Edg\//.test(ua)) return 'Edge';
    if (/OPR\//.test(ua)) return 'Opera';
    if (/Firefox\//.test(ua)) return 'Firefox';
    if (/Chrome\/|Chromium\//.test(ua)) return 'Chrome';
    if (/Safari\//.test(ua)) return 'Safari';
    return 'a browser';
}

/** Where the editor runs, in a few words: `Linux desktop app`, `browser demo, Firefox on Windows`, `program alone, Chrome on Linux`. */
export function platformName({ app = IN_APP, demo = web.on, ua = globalThis.navigator?.userAgent ?? '' } = {}) {
    const system = systemName(ua);
    if (app) return `${system ?? 'Desktop'} ${system ? 'desktop app' : 'app'}`;
    const browser = `${browserName(ua)}${system ? ` on ${system}` : ''}`;
    return `${demo ? 'browser demo' : 'program alone'}, ${browser}`;
}

/** The draft for the report page: `{ title, text, app?, engine?, platform }`, empty fields left out. */
export function makeDraft({ errors, editor = context.editor, engine = context.engine, platform = platformName() } = {}) {
    const draft = { title: '', text: draftText(errors) };
    if (editor) draft.app = editor;
    if (engine) draft.engine = engine;
    if (platform) draft.platform = platform;
    return draft;
}

/**
 * The draft for a team server: `{ title, text, context }`, the text only the three questions. The context (versions, where the
 * editor runs, the open area and the errors, scrubbed) goes to the team alone, beside the words.
 */
export function teamDraft({
    errors = recentErrors(),
    names = context.names,
    editor = context.editor,
    engine = context.engine,
    platform = platformName(),
    ua = globalThis.navigator?.userAgent ?? '',
    areaName = context.areaName(),
} = {}) {
    const ctx = { editor, engine, platform, browser: browserName(ua), area_name: areaName, errors: errors.map(e => scrub(e, names)) };
    for (const k of Object.keys(ctx)) if (ctx[k] == null || ctx[k] === '') delete ctx[k];
    return { title: '', text: QUESTIONS, context: ctx };
}

/** What the team dialog says when the engine has no report route (one older than the editor). */
export const OLD_ENGINE = "This server's engine is too old to send reports: tell your team in its usual place.";

/**
 * Sends a team report (`{ title, text, context }`) through the engine; the errors only when `withErrors`. Resolves to the
 * engine's `{ id, url }`, or throws an Error with its words. (`own`: an invitee reports as themselves, not in the owner's
 * workspace.)
 */
export async function sendTeamReport({ title, text, context: ctx }, withErrors = true) {
    const body = { title: String(title ?? '').trim(), text: String(text ?? ''), context: { ...ctx } };
    if (!withErrors) delete body.context.errors;
    if (!body.title) throw new Error('Give the report a title.');
    const res = await api('/api/report', {
        method: 'POST',
        own: true,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && Number.isInteger(data.id)) return { id: data.id, url: typeof data.url === 'string' ? data.url : null };
    if (res.status === 404 || res.status === 405) throw new Error(OLD_ENGINE);
    throw new Error(data.error || `The report wasn't sent (${res.status}).`);
}

/** `draft` as base64url of its JSON (UTF-8). */
export function encodeDraft(draft) {
    const bytes = new TextEncoder().encode(JSON.stringify(draft));
    let bin = '';
    for (const b of bytes) bin += String.fromCharCode(b);
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** What encodeDraft made, back (the report page does the same). */
export function decodeDraft(code) {
    const bin = atob(code.replace(/-/g, '+').replace(/_/g, '/'));
    return JSON.parse(new TextDecoder().decode(Uint8Array.from(bin, c => c.charCodeAt(0))));
}

/** The report page's address with `draft` in its fragment. */
export const draftUrl = (draft = makeDraft()) => `${REPORT_PAGE}#draft=${encodeDraft(draft)}`;

/**
 * Readies a report link (`a`, an `<a target="_blank">`, which the app opens in the system browser like the handbook's) as it
 * is clicked: points it at a fresh draft and returns true, or, on a team server, stops it and returns false (report.js then
 * opens the team's dialog, or says where to report).
 */
export function prepareLink(a, event) {
    if (context.team) {
        event?.preventDefault();
        return false;
    }
    a.href = draftUrl();
    return true;
}

/** `where` (a script's address) as its path on this page, the server left out. */
const shortPlace = where => {
    try {
        return new URL(where).pathname;
    } catch {
        return String(where ?? '');
    }
};

/** Keeps the page's uncaught errors and unhandled rejections (`win`: the window). */
export function watchErrors(win = globalThis) {
    win.addEventListener?.('error', e => {
        const at = e.filename ? ` (${shortPlace(e.filename)}:${e.lineno ?? 0})` : '';
        // (Chrome's message starts `Uncaught Error: `, Firefox's `Error: `)
        const msg = String(e.message ?? e.error?.message ?? 'unknown').replace(/^Uncaught /, '');
        remember(`${/^\w*Error\b/.test(msg) ? msg : `Error: ${msg}`}${at}`);
    });
    win.addEventListener?.('unhandledrejection', e => {
        const r = e.reason;
        remember(`Unhandled rejection: ${r?.message ?? String(r)}`);
    });
}
