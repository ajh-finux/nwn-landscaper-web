// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Autosave (each change, a moment later, to the engine's disk, or this browser when that fails), areas left in this browser
// moved to disk at start or when opened, opening an area in turn with the saves, Save a version (into the team's history),
// Delete area, and forgetting an area handed over to another builder.

import { Area } from './area.js';
import { api, engine, failure, json } from './api.js';
import { ask } from './ask.js';
import { $, store, say } from './dom.js';
import { checkSoon } from './live.js';
import { web } from './web.js';
import { copyKeys, copyOf, dropCopyOf, keepCopy } from './copies.js';
import { keepCanvas, saveCanvas } from './canvassave.js';

export { loadCopies } from './copies.js';

/** What app.js gives this file (initSave): `area()`, `me()`, `readOnly()`, `open(name)`, which opens area `name` from the
 *  engine as Open does, `blank()`, which shows a new blank area (the one the page starts with when none was open), and
 *  `live(a)`, whether area `a` is shared live (its session saves it: no autosave). */
let ctx = null;

let saveTimer = null;
// The area whose autosave is waiting for its timer (null when none is).
let pending = null;
// Saves go to the engine one at a time, in order (`saving` is the last one's promise): two at once could finish in either
// order, and the engine writes both through the same temporary file. `queued` maps each area with a save waiting its turn
// or under way to that save's promise; a save asked for while one is waiting is the same save, and sends the area as it is
// when its turn comes.
let saving = Promise.resolve();
const queued = new Map();
// The area whose save is on its way to the engine (null when none is).
let sending = null;
// When the engine last saved each area, as it says (Unix seconds): its answer to a save, and its list of areas. A copy kept in
// this browser records the one it was based on, so the next start can tell whether the engine's has changed since.
const engineSaved = new Map();
// The version of each area's working copy this page last read or saved, as the engine says (its `X-Landscaper-Version` on
// open, its answer to a save). Each save sends it as `base`, and the engine refuses one (409, `moved`) when the area was saved
// from another tab or computer since: two tabs on one area no longer save over each other. A copy kept in this browser keeps
// the version it was based on too (`landscaper.version.<name>`).
const engineVersion = new Map();
// A name's save base can belong to a different instance. Bind observations to the exact object read or sent.
const observed = new WeakMap();
function workspace() {
    const me = ctx?.me?.();
    return me?.team === false ? null : me?.user || undefined;
}

function observe(a, name, created, version, owner, head) {
    if (a.name === name && a.created === created && typeof version === 'string' && version.trim() && version !== 'none')
        observed.set(a, { name, created, version, head, owner });
    else observed.delete(a);
}

// The area (the object) each copy kept in this browser holds a state of, by name: kept by its failed save, or opened from the
// copy. Only a later save of that area replaces the copy; another area of the same name (the engine's, opened since) never
// drops it.
const keptFrom = new Map();
// Areas whose saves the engine refuses because another area of their name was made since (another tab or computer), and the
// builder kept the other: they are kept in this browser only, without asking at each change.
const refused = new WeakSet();

/** Autosave: the area to landscaper (areas/<name>.json on disk) a moment after each change. If that fails, into this browser
 *  until it works again, and the status line says so. The area is the one open now: when another area's save is still
 *  waiting (an area opened or made within the moment), that one is written first. */
export function saveSoon() {
    // Looking at someone else's workspace: nothing is saved (not into yours either).
    if (ctx.readOnly()) return;
    const a = ctx.area();
    // Shared live: the session saves it (share.js).
    if (ctx.live?.(a)) {
        checkSoon();
        return;
    }
    if (held !== null && a.name === held) {
        heldChanged = true;
        return;
    }
    if (pending && pending !== a) flushSave();
    clearTimeout(saveTimer);
    pending = a;
    saveTimer = setTimeout(flushSave, 800);
    checkSoon();
}

/**
 * The first save of a new area `a`: true once saved (on disk, or in this browser without an engine), false when the engine
 * refuses because an area of that name exists. `replace`: the builder agreed to replace it (sends `replace=1`).
 */
export async function saveNew(a, replace) {
    if (ctx.readOnly()) return true;
    try {
        await inTurn(() => writeArea(a, `&new=1${replace ? '&replace=1' : ''}`));
        return true;
    } catch (err) {
        if (err.status === 409) return false;
        throw err;
    }
}

/**
 * Area `name` from the engine, to open it. First its copy in this browser, if there is one, goes to the engine (or the builder
 * picks which to keep, see settleCopy), and the request waits for every save before it: its answer is never older than a save
 * this page has made (an area reopened while its last change is on its way). `settle` false leaves the copy as it is (the
 * builder chose to keep it and open the engine's, or re-imported the area).
 */
export async function loadArea(name, settle = true) {
    await flushSave();
    if (settle && browserCopy(name) && !ctx.readOnly()) await settleCopy(name, { saved: engineSaved.get(name) ?? 0 });
    const owner = workspace();
    const res = await inTurn(() => api(`/api/area?name=${encodeURIComponent(name)}`));
    if (!res.ok) throw new Error(await failure(res));
    const version = res.headers.get('X-Landscaper-Version');
    if (version) engineVersion.set(name, version);
    const a = Area.fromJSON(await res.json());
    observe(a, name, a.created, version, owner);
    return a;
}

/**
 * The area the page opens at its start, `name` (the one last open, or a reviewer's): the engine's copy, with its version as
 * loadArea notes it, else this user's copy in this browser when `local`, else null. A copy still in this browser is one the
 * builder didn't decide on (moveBrowserAreas asks again at the next start), so it stays as it is.
 */
export async function openAtStart(name, local) {
    try {
        return await loadArea(name, false);
    } catch {
        // (not served: the copy in this browser, when there is one)
    }
    try {
        return local ? openCopy(name) : null;
    } catch {
        return null;
    }
}

/** Area `name` from this user's copy in this browser (an area only there); a save of it then replaces the copy. */
export function openCopy(name) {
    const copy = copyOf(key(name));
    if (!copy?.json) throw new Error('this browser no longer has it');
    const a = Area.fromJSON(JSON.parse(copy.json));
    keptFrom.set(name, a);
    // (its saves start from the engine's copy this one was based on, when the browser knows it)
    if (copy.version) engineVersion.set(name, copy.version);
    return a;
}

/** Notes that area `name` is open, so the next start opens it (not while looking at someone else's workspace). */
export function noteOpen(name) {
    if (!ctx.readOnly()) store.set(currentKey(), name);
}

/** Notes area `name` of one's own workspace as the one to open at the next start, from a page that can't save (one that
 *  edits someone's area by invite, about to go back to one's own). */
export function rememberOpen(name) {
    store.set(currentKey(), name);
}

/** The area this user last had open in this browser (its name), or null. */
export const lastOpen = () => store.get(currentKey());

/** Whether area `a` has a change not yet answered by the engine: its save waiting for its moment, its turn, or the answer. */
export const unsaved = a => pending === a || sending === a || queued.has(a);

// Metadata only. A version is the last engine observation, never a promise of remote freshness.
// Recheck the exact issued object after async work. No Area, synthetic lookup, write or export capability.
const issued = new WeakMap();
export function openAreaSnapshot() {
    const a = ctx?.area();
    if (!a || a.canvas || typeof a.name !== 'string' || (a.created != null && typeof a.created !== 'string')) return null;
    const record = observed.get(a);
    const bound = record && record.name === a.name && record.created === a.created;
    const revision = bound ? record.version : null;
    const stale = !!bound && (record.owner !== workspace() || revision !== engineVersion.get(a.name));
    const live = !!ctx.live?.(a);
    const session = live ? ctx.session?.() ?? null : null;
    const draft = ctx.draft?.() ?? null;
    const dirty =
        unsaved(a) || (held === a.name && heldChanged) || refused.has(a) || keptFrom.get(a.name) === a ||
        (session && (session.pending > 0 || session.seq > session.saved)) ||
        (!live && bound && ctx.editHead?.(a) !== record.head);
    const uncertain =
        !bound || record.owner === undefined || stale || live || ctx.readOnly() || held === a.name || !ctx.editHead ||
        !!browserCopy(a.name) || !!$('statusMsg').dataset.saveFailed;
    const snapshot = Object.freeze({
        name: a.name, created: a.created, revision, stale, draft, live, session,
        dirty: dirty ? true : uncertain ? null : false,
        locallyVerified: !!a.created?.trim() && !!a.name.trim() && !uncertain && !dirty && draft === false,
    });
    if (snapshot.locallyVerified) issued.set(snapshot, record);
    return snapshot;
}

export function isCurrentAreaSnapshot(snapshot) {
    const record = issued.get(snapshot);
    return !!record && observed.get(ctx.area()) === record && openAreaSnapshot()?.locallyVerified === true;
}

// The area whose autosaves wait while an import runs (its name; null when none do), and whether one was asked for meanwhile.
let held = null;
let heldChanged = false;

/** Holds the autosaves of area `name` while an import runs: the engine may merge the toolset's changes into that area, and a
 *  save sent meanwhile would be refused as older. */
export function holdSaves(name) {
    held = name;
    heldChanged = false;
}

/** Ends holdSaves. `merged`: the engine wrote the held area (this page opens it again); else a change held back is saved now. */
export function releaseSaves(merged) {
    const changed = heldChanged;
    held = null;
    heldChanged = false;
    if (changed && !merged) saveSoon();
}

/** Writes the waiting autosave now instead of after its moment: before another area opens, and before the page reloads.
 *  Resolves when it is saved (or kept in this browser), after any save before it. */
export function flushSave() {
    clearTimeout(saveTimer);
    const a = pending;
    pending = null;
    if (a) saveArea(a);
    return saving;
}

/** Runs `f` (it returns a promise) after the saves before it; resolves or rejects as `f` does. */
function inTurn(f) {
    const p = saving.then(f);
    saving = p.catch(() => {});
    return p;
}

/** The page is going away (tab closed, reloaded by the browser, navigated) or hidden, which on a phone may be the last
 *  chance: an area whose save is waiting or not yet answered is kept in this browser at once (its IndexedDB write is sent
 *  before the page goes), and the next start moves it to the engine (moveBrowserAreas). A request can't carry it: the
 *  browser lets a request outlive the page only up to 64 KB, and an 8×8 area is about 110 KB. While the page stays (a hidden
 *  tab), the save also goes now. */
function leaving(e) {
    if (e.type === 'visibilitychange' && document.visibilityState !== 'hidden') return;
    for (const a of new Set([pending, sending, ...queued.keys()]))
        if (a?.canvas) keepCanvas(a, ctx.me());
        else if (a) keepInBrowser(a, JSON.stringify(a.toJSON()));
    if (e.type === 'visibilitychange') flushSave();
}

// An area's copy in this browser (copies.js): its JSON, when the engine had saved the copy it started from (Unix seconds; 0
// when not known) and that copy's version (see engineVersion; null when not known), kept under the area's name. On a team
// server the name is `<user>:<name>`, so one builder's copy never goes into another's workspace on a shared browser.
const key = name => `${ctx.me().team ? `${ctx.me().user}:` : ''}${name}`;

// The area last open: `landscaper.current`, on a team server `landscaper.current.<user>`.
const currentKey = () => (ctx.me().team ? `landscaper.current.${ctx.me().user}` : 'landscaper.current');

/** This user's copy of area `name` kept in this browser (its JSON), or null. */
export const browserCopy = name => copyOf(key(name))?.json ?? null;

/** The names of the areas this user has a copy of in this browser. */
export function browserCopies() {
    const prefix = key('');
    return copyKeys()
        .filter(k => k.startsWith(prefix) && !k.slice(prefix.length).includes(':'))
        .map(k => k.slice(prefix.length));
}

/** Notes when the engine saved the areas of its list (`/api/areas`'s `areas`). */
export function noteSaved(areas) {
    for (const a of areas) if (a.saved) engineSaved.set(a.name, a.saved);
}

/** Keeps area `a` (its JSON) in this browser: browserCopy() has it at once. Resolves false when it doesn't fit (or storage
 *  is off). */
function keepInBrowser(a, json) {
    store.set(currentKey(), a.name);
    keptFrom.set(a.name, a);
    const was = copyOf(key(a.name));
    const base = engineSaved.get(a.name) ?? was?.base ?? 0;
    const version = engineVersion.get(a.name) ?? was?.version ?? null;
    return keepCopy(key(a.name), { json, base, version });
}

/** Drops the copy of area `name` kept in this browser (and the time stamp older pages kept with it). */
function dropCopy(name) {
    keptFrom.delete(name);
    dropCopyOf(key(name));
    store.remove(`landscaper.saved.${name}`);
}

/** Saves area `a` in its turn (see `queued`). Never rejects: a failed save keeps it in this browser. */
function saveArea(a) {
    if (queued.has(a)) return queued.get(a);
    const p = inTurn(() => {
        // Taken from here on: a change made while it is on its way asks for another save.
        if (queued.get(a) === p) queued.delete(a);
        return writeArea(a);
    });
    queued.set(a, p);
    return p;
}

// `also`: more of the query (`&new=1` on a new area's first save). The engine's 409 on a new area's first save (an area of that
// name exists) is thrown: the area is not kept in this browser either, so it can't replace the other one later. On an
// autosave it means another area of that name was made since this one was opened (see replaced).
async function writeArea(a, also = '') {
    if (a.canvas) return writeCanvas(a);
    sending = a;
    const json = JSON.stringify(a.toJSON());
    const copy = browserCopy(a.name);
    try {
        if (refused.has(a)) throw Object.assign(new Error('another area of that name was made since'), { status: 409 });
        await putArea(a.name, json, also, undefined, a);
        store.set(currentKey(), a.name);
        // The copy kept here goes when this save holds it: it was kept from this area (unless the page kept a newer copy here
        // while this one was on its way), or it is the same. A copy of another area of that name stays (see settleCopy).
        if (browserCopy(a.name) === json || (keptFrom.get(a.name) === a && browserCopy(a.name) === copy)) dropCopy(a.name);
        if ($('statusMsg').dataset.saveFailed) {
            say('Saved.');
            delete $('statusMsg').dataset.saveFailed;
        }
    } catch (err) {
        if (err.status === 409 && also) throw err;
        // (Someone shares it live: the session saves it. This tab's change stays in this browser.)
        if (err.status === 409 && err.live) {
            await keepInBrowser(a, json);
            say(`${a.name} is being edited live: Share live to join, or open it again.`);
            return;
        }
        if (err.status === 409) return replaced(a, json, err.moved);
        if (await keepInBrowser(a, json))
            say(
                engine.up
                    ? `Couldn't save ${a.name} ${web.on ? "in this browser's storage" : 'to disk'} (${err.message}): kept in this browser for now.`
                    : `Saved ${a.name} in this browser (no engine to save it to disk).`,
            );
        else say(`Couldn't save ${a.name} anywhere (${err.message}): export it, or your latest changes may be lost.`);
        $('statusMsg').dataset.saveFailed = '1';
    } finally {
        sending = null;
    }
}

/** Saves canvas `a`'s changed blocks (canvassave.js); a failed save keeps them in this browser, and says so. */
async function writeCanvas(a) {
    sending = a;
    try {
        const r = await saveCanvas(a, ctx.me());
        if (r.ok) {
            if ($('statusMsg').dataset.saveFailed) {
                say('Saved.');
                delete $('statusMsg').dataset.saveFailed;
            }
            return;
        }
        $('statusMsg').dataset.saveFailed = '1';
        say(
            r.moved
                ? `Canvas ${a.name} was saved from another tab or computer since you opened it (${Object.keys(r.moved).join(', ')}): your changes are kept in this browser. Open it again to carry on from that one.`
                : `Couldn't save canvas ${a.name} (${r.error}): kept in this browser for now.`,
        );
    } finally {
        sending = null;
    }
}

/**
 * The engine refused an autosave of `a` (409). Either its `created` differs from the saved copy's (another tab or computer made a
 * new area of that name since this one was opened), or `moved` (the engine's `{ moved, saved }`): the same area was saved from
 * another tab or computer since this tab opened or last saved it. `a` is kept in this browser, and the builder picks: replace
 * the engine's copy with this one, or open that one (this one stays in this browser, and the next start asks again). Closing
 * the question keeps `a` here without asking again at each change.
 */
async function replaced(a, json, moved) {
    const kept = await keepInBrowser(a, json);
    if (refused.has(a)) return;
    const when = moved?.saved ? ` at ${new Date(moved.saved * 1000).toLocaleTimeString()}` : '';
    const keptNote = kept ? ' Your changes are kept in this browser for now.' : '';
    const then = kept ? ' (this one stays in this browser, and the next start asks again)' : ' (your changes here are then lost)';
    const answer = await ask(
        moved
            ? {
                  title: `${a.name} was saved elsewhere`,
                  text: `Another tab or computer saved ${a.name}${when}, after this tab opened it, so this tab no longer saves over it.${keptNote}\n\nKeep this tab's (it replaces that copy, which the engine keeps as ${a.name}.json.replaced-<time>), or open that one${then}.`,
                  ok: "Keep this tab's",
                  cancel: 'Open that one',
              }
            : {
                  title: `Another ${a.name}`,
                  text: `Another tab or computer made a new area called ${a.name} since you opened this one, so this one no longer saves over it.${keptNote}\n\nReplace that area with this one, or open that one${then}.`,
                  ok: 'Replace it with this one',
                  cancel: 'Open that one',
              },
    );
    if (answer === true) {
        try {
            await putArea(a.name, JSON.stringify(a.toJSON()), '&replace=1', undefined, a);
            if (keptFrom.get(a.name) === a) dropCopy(a.name);
            say(`Saved ${a.name} over the other one (the engine keeps that as ${a.name}.json.replaced-<time>).`);
            return;
        } catch (err) {
            say(`Couldn't save ${a.name}: ${err.message}`);
        }
    }
    refused.add(a);
    $('statusMsg').dataset.saveFailed = '1';
    const why = moved ? 'it was saved from another tab or computer since' : 'another area of that name was made since';
    say(
        kept
            ? `${a.name} is kept in this browser only: ${why}.`
            : `Couldn't keep ${a.name} anywhere: ${why}. Export it, or your changes may be lost.`,
    );
    // (not awaited: opening waits for the saves before it, this one among them)
    if (answer === false) ctx.open(a.name);
}

/**
 * Sends area `name` (its JSON `text`) to the engine; throws when it isn't saved, with the answer's `status` and, for a 409
 * because the area was saved elsewhere since, `moved` (`{ saved }`, when, in Unix seconds). `also`: more of the query. `base`:
 * the version the area started from (engineVersion's, by default); not sent with a new area's first save, which the engine
 * checks by name.
 */
async function putArea(name, text, also = '', base = engineVersion.get(name), source = null) {
    const created = source?.created;
    const head = source && ctx.editHead?.(source);
    const owner = workspace();
    const since = base && !also.includes('new=1') ? `&base=${encodeURIComponent(base)}` : '';
    const res = await api(`/api/save?name=${encodeURIComponent(name)}${also}${since}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: text,
    });
    if (!res.ok) {
        const body = await json(res.clone());
        throw Object.assign(new Error(await failure(res)), {
            status: res.status,
            moved: body.moved ? { saved: body.saved } : undefined,
            live: !!body.live,
        });
    }
    const answer = await json(res);
    if (answer.saved) engineSaved.set(name, answer.saved);
    if (answer.version) engineVersion.set(name, answer.version);
    if (source) observe(source, name, created, answer.version, owner, head);
}

/** The engine saved area `name` as `version` some other way (a live session's save, share.js): the next save starts from it. */
export function noteVersion(name, version) {
    if (version) engineVersion.set(name, version);
}

/** Areas kept in this browser (before landscaper saved to disk, or when a save failed) go to landscaper, then leave the
 *  browser. A copy goes without asking when the engine's is the one it started from (or there is none); when the engine's
 *  has been saved since (another tab, another computer), or the copy doesn't say what it started from, the builder picks.
 *  The engine's own times are compared, never this browser's clock. */
export async function moveBrowserAreas() {
    let list = [];
    try {
        const res = await api('/api/areas');
        if (!res.ok) return; // (no engine: they stay in the browser until there is one)
        list = (await res.json()).areas ?? [];
    } catch {
        return;
    }
    noteSaved(list);
    let moved = 0;
    for (const name of browserCopies())
        if (
            await settleCopy(
                name,
                list.find(a => a.name === name),
            )
        )
            moved++;
    if (moved) say(`Moved ${moved} area${moved > 1 ? 's' : ''} from this browser to landscaper's folder.`);
}

/**
 * This browser's copy of area `name` goes to the engine, or the builder picks; true when it went. `there`: the engine's entry
 * for the area (its `saved`), undefined when the engine has none. The copy goes without asking when the engine's is the one it
 * started from (or there is none); the same as the engine's, it is dropped; otherwise (the engine's saved since, from another
 * tab or computer, or another area of that name made since) the builder picks, and closing the question leaves it here for
 * the next start.
 */
async function settleCopy(name, there) {
    const base = copyOf(key(name))?.base ?? 0;
    if (!there || (base > 0 && (there.saved ?? 0) <= base)) {
        try {
            // (With the version the copy started from, when it knows it: a save since from elsewhere is then asked about,
            // even within the same second.)
            await inTurn(() => putArea(name, browserCopy(name), '', copyOf(key(name))?.version ?? engineVersion.get(name)));
            dropCopy(name);
            return true;
        } catch (err) {
            // (Shared live meanwhile, maybe from another tab of this browser: the session saves it, so the copy waits for the
            // next start, unasked.)
            if (err.live) return false;
            // (refused as another area of that name: asked below)
            if (err.status !== 409) {
                console.warn(`couldn't move ${name} to disk`, err);
                return false;
            }
        }
    }
    // The same area as the engine's (its save got there, but the page closed before hearing so): nothing to move or ask.
    if (await sameAsEngine(name)) {
        dropCopy(name);
        return false;
    }
    // (Shared live, maybe from another tab of this browser: neither copy can be saved over the session's meanwhile.)
    if (await liveNow(name)) {
        say(`${name} is being edited live: this browser's copy of it waits for the next start.`);
        return false;
    }
    const answer = await ask({
        title: `Two copies of ${name}`,
        text: `This browser kept a copy of ${name} that never reached the engine. The engine's copy was saved after it started (from another tab or computer), or this browser can't tell.\n\nUse this browser's copy (it replaces the engine's), or keep the engine's and drop this one. Close this to decide at the next start.`,
        ok: "Use this browser's",
        cancel: "Keep the engine's",
    });
    if (answer === null) return false;
    try {
        // (the builder agreed to replace it, whichever area it is)
        if (answer) await inTurn(() => putArea(name, browserCopy(name), '&replace=1'));
        dropCopy(name);
        return answer;
    } catch (err) {
        console.warn(`couldn't move ${name} to disk`, err);
        return false;
    }
}

/** Whether others edit area `name` live (its live session saves it). */
async function liveNow(name) {
    try {
        const res = await api(`/api/session?area=${encodeURIComponent(name)}`);
        return res.ok && !!(await json(res)).active;
    } catch {
        return false;
    }
}

/** Whether this browser's copy of area `name` holds the same as the engine's (compared as data: key order aside). */
async function sameAsEngine(name) {
    try {
        const res = await api(`/api/area?name=${encodeURIComponent(name)}`);
        return res.ok && canonical(await res.json()) === canonical(JSON.parse(browserCopy(name)));
    } catch {
        return false;
    }
}

/** `v` as JSON with every object's keys sorted, so two copies compare equal whatever order their keys were written in. */
function canonical(v) {
    return JSON.stringify(v, (_, x) =>
        x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x,
    );
}

/**
 * Deletes area `a` on the engine, in turn after the saves before it; a change of `a` still waiting for its moment is dropped, not
 * sent. The engine sets its working copy and import aside (an admin can bring them back) and removes its export. With it go its
 * copy in this browser and what this page knew of it. Throws, deleting nothing, when the engine refuses: the error has the
 * answer's `status`, and for a 409 `moved` (the area was saved from another tab or computer since this one opened or saved it)
 * or `usedBy` (the areas that use its import). An area the engine hasn't got (404) was only in this browser: its copy goes.
 */
export async function deleteArea(a) {
    if (ctx.readOnly()) throw new Error('this workspace is read-only here');
    if (pending === a) {
        clearTimeout(saveTimer);
        pending = null;
    }
    // (The version is read when its turn comes: a save of it before then changes it.)
    const res = await inTurn(() =>
        api(`/api/area?name=${encodeURIComponent(a.name)}&base=${encodeURIComponent(engineVersion.get(a.name) ?? 'none')}`, {
            method: 'DELETE',
        }),
    );
    if (!res.ok && !(res.status === 404 && engine.up)) {
        const body = await json(res.clone());
        throw Object.assign(new Error(await failure(res)), { status: res.status, moved: !!body.moved, usedBy: body.used_by });
    }
    dropCopy(a.name);
    engineVersion.delete(a.name);
    engineSaved.delete(a.name);
    if (lastOpen() === a.name) store.remove(currentKey());
}

/** Asks whether to delete area `name`, as Delete area and Open's Delete both do: true when the builder agrees. */
async function askDelete(name) {
    // (In the browser page the data folder is the browser's own storage, out of reach: nothing there brings it back.)
    const text = web.on
        ? `${name} leaves this browser's storage, and its name is free again. Nothing on this page can bring it back: to keep it, cancel and use File, Download area first.`
        : `${name} leaves your areas, with its export, and its name is free again. ${
              ctx.me().team
                  ? 'The server keeps its last copy, which an admin can bring back.'
                  : "Its last copy is kept in the Landscaper's data folder (deleted/), from where you can bring it back."
          }\n\nThe module it was exported into, and its hak, stay as they are.`;
    return (await ask({ title: `Delete ${name}?`, text, ok: `Delete ${name}`, danger: true })) === true;
}

/** The status line for a delete of area `name` the engine refused with `err` (deleteArea). */
const notDeleted = (name, err) =>
    err.moved
        ? `${name} wasn't deleted: another tab or computer saved it after this tab opened it. Open it again to see that copy first.`
        : `Couldn't delete ${name}: ${err.message}`;

/** Delete area: asks, naming the area open, deletes it (deleteArea), then opens the newest other area, or a blank one when
 *  there is none. Resolves true once deleted. */
async function deleteOpenArea() {
    const a = ctx.area();
    if (ctx.readOnly() || !a) return false;
    if (!(await askDelete(a.name))) return false;
    say(`Deleting ${a.name}…`);
    try {
        await deleteArea(a);
    } catch (err) {
        say(notDeleted(a.name, err));
        return false;
    }
    // (another area opened meanwhile stays open)
    if (ctx.area() !== a) {
        say(`Deleted ${a.name}.`);
        return true;
    }
    const next = await openAnother(a);
    say(`Deleted ${a.name}${next ? `; opened ${next} in its place` : ''}.`);
    return true;
}

/** Opens the newest area other than `a` in its place, or a blank one when there is none: the name opened, or null. */
async function openAnother(a) {
    let next = null;
    try {
        const res = await api('/api/areas');
        if (res.ok) next = ((await json(res)).areas ?? []).find(x => x.name !== a.name) ?? null;
    } catch {
        /* none */
    }
    if (next) await ctx.open(next.name);
    else ctx.blank();
    return next?.name ?? null;
}

/** Area `a` left this workspace (handed over to another builder, handover.js): a change still waiting for its moment is
 *  dropped, as are its copy in this browser and what this page knew of it, and when it is open another opens in its place. */
export async function gone(a) {
    if (pending === a) {
        clearTimeout(saveTimer);
        pending = null;
    }
    dropCopy(a.name);
    engineVersion.delete(a.name);
    engineSaved.delete(a.name);
    if (lastOpen() === a.name) store.remove(currentKey());
    if (ctx.area() === a) await openAnother(a);
}

/**
 * Open's Delete on the row of area `row` (an entry of Open's list: its `name`, and `local` when it lives only in this browser).
 * The area open goes as Delete area does it. Another one is asked about the same way and deleted with the version the engine
 * has now (read as opening it does), and the area open stays; one only in this browser loses its copy here, and the engine
 * isn't asked. Resolves true once deleted.
 */
export async function deleteListed(row) {
    if (ctx.readOnly()) return false;
    const { name } = row;
    if (ctx.area()?.name === name) return deleteOpenArea();
    if (!(await askDelete(name))) return false;
    say(`Deleting ${name}…`);
    try {
        if (row.local) {
            dropCopy(name);
            engineVersion.delete(name);
            if (lastOpen() === name) store.remove(currentKey());
        } else {
            // (after the saves before it: its version is the one the delete must name)
            await flushSave();
            const res = await inTurn(() => api(`/api/area?name=${encodeURIComponent(name)}`));
            if (!res.ok && res.status !== 404) throw new Error(await failure(res));
            const version = res.ok && res.headers.get('X-Landscaper-Version');
            if (version) engineVersion.set(name, version);
            await deleteArea({ name });
        }
    } catch (err) {
        say(notDeleted(name, err));
        return false;
    }
    say(`Deleted ${name}.`);
    return true;
}

/** Sets up the Save a version and Delete area buttons, and keeping a waiting autosave when the page goes away. */
export function initSave(c) {
    ctx = c;
    addEventListener('pagehide', leaving);
    document.addEventListener('visibilitychange', leaving);
    $('btnDelete').onclick = deleteOpenArea;
    // Keeps this version of the area in the team's history (a commit in the team server's history repository).
    $('btnVersion').onclick = async () => {
        if (ctx.readOnly() || !ctx.area()) return;
        const note = await ask({
            title: `Save a version of ${ctx.area().name}`,
            text: "Keeps this copy in the team's history. Autosave never does.",
            ok: 'Save version',
            input: { label: 'A short note (optional)', placeholder: 'what changed' },
        });
        if (note === null) return;
        const btn = $('btnVersion');
        btn.disabled = true;
        say(`Saving a version of ${ctx.area().name}…`);
        try {
            clearTimeout(saveTimer);
            pending = null;
            const a = ctx.area();
            await inTurn(() => putArea(a.name, JSON.stringify(a.toJSON()), '', undefined, a));
            const res = await api(`/api/version?name=${encodeURIComponent(ctx.area().name)}&note=${encodeURIComponent(note)}`, {
                method: 'POST',
            });
            if (!res.ok) throw new Error(await failure(res));
            const body = await json(res);
            say(`Saved a version of ${ctx.area().name} (${String(body.commit).slice(0, 7)}).`);
        } catch (err) {
            say(`Couldn't save a version: ${err.message}`);
        } finally {
            btn.disabled = ctx.readOnly();
        }
    };
}
