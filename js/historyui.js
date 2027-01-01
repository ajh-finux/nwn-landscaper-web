// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The History panel (Area, History…) over history.js: the area's steps, newest first, each with who made it and when. A click on
// one outlines where it was and says what taking it back would leave, with the later steps that changed the same lit in the
// list; Take it back is a step of its own, as is going back to right after a step. Also undo and redo past the steps the area
// holds in memory.

import { $, el, say, store } from './dom.js';
import { ask } from './ask.js';
import { sender } from './chatui.js';
import { editBack, editing, historyOf } from './edits.js';
import { CARRY_MAX, carrySize, overlaps } from './revert.js';
import { backAll, backCommand, flipCurve, History, historyTransport, isStep, redoNext, stepStates, tryBack, undoNext } from './history.js';
import { curveSteps } from './commands.js';
import { redrawOf } from './share.js';

/** The rows shown at first, and added by Show older. */
const PAGE = 200;
/** The later steps whose records are read to see whether they changed the same; past these, where they were says. */
const LOOK_AT = 80;
const AT_ONCE = 6;

/** What app.js gives (initHistory): `area()`, `view`, `me()`, `readOnly()`, `share` (share.js), `apply(cmd, note)` (an edit, all
 *  redrawn), `refresh()` (redraws from `area.lastChange`) and `look(place)` (the camera there). */
let ctx = null;
/** The open area's history (null: none is kept, a canvas). */
let book = null;
let open = false;
let shown = PAGE;
/** The step picked: `{ id, rec, cmd, done, kept, lit, why, busy }`. */
let picked = null;
/** Counts the picks, so an answer for one before is dropped. */
let picks = 0;
/** Undos that can't go through in a live session (too big to send), passed over: step ids. */
const passed = new Set();

const live = () => !!ctx?.share?.has(ctx.area());
const who = () => (live() ? ctx.share.name : (store.get('landscaper.shareName') ?? ''));
/** Whether step `s` is this person's: in a live session undo takes back one's own. */
const mine = s => s.head.kind !== 'agent' && (ctx.me().team ? s.user === undefined || s.user === ctx.me().user : s.by === who() || !s.by);

/** What the live session (share.js) tells the history. */
export const historyHooks = {
    noted: (a, p) => (book?.has(a) ? book.done(a, p.cmd, p.run, p.change, curveSteps(p) ?? p.note?.curve ?? null, p.note) : null),
    back: (kind, id) => book?.mark(kind, [id]),
    grew: () => (open ? book?.load() : null),
};

/** Area `a` was opened. The same area loaded again by its live session goes on with its history. */
export function historyArea(a) {
    const old = book;
    if (old && a && old.name === a.name && old.created === (a.created ?? null) && !a.canvas) old.area = a;
    else {
        old?.flush();
        passed.clear();
        book = a && !a.canvas ? new History(a, { transport: historyTransport(), who, changed: draw, say }) : null;
        shown = PAGE;
        if (open) book?.load();
    }
    historyOf(book);
    pick(null);
}

/** After a live session the undo steps in memory are everyone's, in the order they came: undo goes by the history instead. */
export function undoFromHistory(a) {
    if (!a || !book?.has(a)) return;
    a.undoStack = [];
    a.redoStack = [];
}

/** Undo or redo (`kind`) of a step the area holds no undo step for: one from before it was opened, or further back than it
 *  keeps. Whether it did. */
export async function undoFurther(kind) {
    const a = ctx.area(),
        b = book;
    if (!b?.has(a) || !(await b.load())) return false;
    const shared = live(),
        again = kind === 'redo';
    const own = s => !passed.has(s.id) && (!shared || mine(s));
    const s = again ? redoNext(b.steps, shared ? mine : undefined) : undoNext(b.steps, own);
    if (!s || (shared && again)) return false;
    const name = s.head.name;
    if (s.head.fixed) {
        say(`"${name}" can only be undone in the sitting that made it. Area, History takes back the steps before it.`);
        return false;
    }
    const rec = s.kept ? await b.record(s.id) : null;
    if (!rec) {
        say(
            s.kept
                ? `"${name}" couldn't be read from the history: try again.`
                : 'The history before this was folded: undo goes no further.',
        );
        return false;
    }
    if (ctx.area() !== a || editing() || live() !== shared) return false;
    if (shared) {
        const size = rec.change ? carrySize(rec.change) : 0;
        if (size > CARRY_MAX && !rec.curve) {
            passed.add(s.id);
            say(`"${name}" is too big to undo while sharing, so it stays. Undo goes on to the one before.`);
            return false;
        }
        ctx.share.undos.push({ seq: 0, id: s.id, change: size > CARRY_MAX ? null : rec.change, size, curve: rec.curve ?? null });
        const r = ctx.share.undoRedo(a, { type: 'undo' });
        if (r.done) ctx.refresh();
        return r.done;
    }
    const cmd = backCommand(a, rec, again);
    let out;
    try {
        out = editBack(a, cmd, s.id, again);
    } catch (e) {
        passed.add(s.id);
        say(`"${name}" couldn't be ${again ? 'redone' : 'undone'}: ${e.message}.`);
        return false;
    }
    a.lastChange = redrawOf(a, null, out, cmd);
    ctx.refresh();
    say(
        out.done
            ? `${again ? 'Redone' : 'Undone'}: ${name}.${out.kept ? ' Part of it was changed since and stays.' : ''}`
            : `Nothing of "${name}" was left to ${kind}.`,
    );
    return true;
}

// --- The panel --------------------------------------------------------------------------------------------------------------

const time = at => new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
const day = at => new Date(at).toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
const size = bytes => (bytes < 1 << 20 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / (1 << 20)).toFixed(1)} MB`);
const plural = (n, one, many) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

/** Shows the panel or hides it. */
function setOpen(on) {
    open = on;
    $('historyPanel').hidden = !on;
    document.body.classList.toggle('history-open', on);
    $('btnHistory').setAttribute('aria-pressed', String(on));
    if (!on) pick(null);
    else {
        if (!book) say("A canvas's steps aren't kept: only an area's are.");
        book?.load();
        draw();
    }
}

let frame = 0;
/** Draws the panel again at the next frame. */
function draw() {
    if (!open || frame) return;
    frame = requestAnimationFrame(() => {
        frame = 0;
        if (open) rows();
    });
}

function rows() {
    const list = $('historyList'),
        all = book?.steps ?? [],
        states = stepStates(all),
        steps = all.filter(isStep).reverse();
    $('historyInfo').textContent = !book
        ? 'The steps of a canvas are not kept.'
        : book.off
          ? 'This engine keeps no history of the area.'
          : !steps.length
            ? 'Every edit from now on is listed here, and can be taken back whenever you like.'
            : `${plural(steps.length, 'step', 'steps')}, ${size(book.bytes)}. Click one to see where it was.`;
    const out = [];
    let last = null;
    for (const s of steps.slice(0, shown)) {
        const d = day(s.at);
        if (d !== last) out.push(el('h4', { textContent: d }));
        last = d;
        out.push(row(s, states));
        if (picked?.id === s.id) out.push(details(s, all, states));
    }
    if (steps.length > shown)
        out.push(
            el('button', {
                type: 'button',
                className: 'history-more',
                textContent: `Show older (${(steps.length - shown).toLocaleString()} more)`,
                onclick() {
                    shown += PAGE;
                    draw();
                },
            }),
        );
    const top = list.scrollTop;
    list.replaceChildren(...out);
    list.scrollTop = top;
}

function row(s, states) {
    const st = states.get(s.id),
        by = s.by ? sender({ by: s.by, kind: s.head.kind }) : '';
    const state = !st.on ? (st.how === 'undone' ? 'undone' : 'taken back') : !s.kept ? 'folded' : '';
    return el(
        'button',
        {
            type: 'button',
            className: `history-step${st.on ? '' : ' off'}${picked?.id === s.id ? ' active' : ''}${picked?.lit?.has(s.id) ? ' lit' : ''}`,
            title: s.head.name,
            onclick: () => pick(picked?.id === s.id ? null : s.id),
        },
        el('span', { className: 'name', textContent: s.head.name }),
        el('span', { className: 'by', textContent: [by, time(s.at), state].filter(Boolean).join(' · ') }),
    );
}

/** What is said under the step picked, and what can be done with it. */
function details(s, all, states) {
    const st = states.get(s.id),
        locked = ctx.readOnly(),
        kids = [];
    const note = text => kids.push(el('p', { className: 'note', textContent: text }));
    const buttons = [];
    const button = (text, title, onclick) =>
        buttons.push(el('button', { type: 'button', textContent: text, title, onclick, disabled: !!picked.busy }));
    if (!st.on) {
        if (st.how === 'undone') note('Undone: nothing of it is in the area.');
        else {
            const by = all.find(x => x.id === st.by);
            note(`Taken back by "${by?.head.name ?? 'a later step'}".`);
            if (!locked && by?.kept)
                button(by.head.backTo === undefined ? 'Put it back' : 'Put them all back', 'Takes that step back in turn', () =>
                    takeBack(by.id),
                );
        }
    } else if (s.head.fixed)
        note('A tile swap changes the import itself, so it goes back only by swapping the tile again (Area, Swap tiles…).');
    else if (!s.kept) note('Folded: the step is listed, but what it changed is no longer kept, so it can’t be taken back.');
    else if (picked.why) note(picked.why);
    else if (!picked.cmd) note('Reading it…');
    else {
        if (!picked.done) note('Nothing of it is left: later steps changed all of it.');
        else if (picked.lit.size)
            note(
                `${plural(picked.lit.size, 'later step', 'later steps')} changed some of the same (marked in the list). What they did stays; the rest goes back.`,
            );
        else if (picked.kept) note('Some of it was changed since and stays; the rest goes back.');
        else note('Nothing done since touches it: all of it goes back.');
        if (!locked && picked.done)
            button('Take it back', 'Undoes this step alone, leaving what was done since (a step of its own)', () => takeBack(s.id));
    }
    const at = all.indexOf(s);
    if (!locked && all.slice(at + 1).some(x => isStep(x) && states.get(x.id).on))
        button('Go back to here', 'Takes back every step after this one, as one step you can undo', () => backTo(s.id));
    if (!locked && all.slice(0, at).some(x => isStep(x) && x.kept))
        button(
            'Fold what’s before…',
            'Drops what the steps before this one changed, to save room: they stay listed, but can’t be taken back',
            () => fold(s),
        );
    if (buttons.length) kids.push(el('div', { className: 'history-buttons' }, ...buttons));
    return el('div', { className: 'history-details' }, ...kids);
}

/** Picks step `id` (null: none): outlines where it was, and works out what taking it back would do. */
async function pick(id) {
    const turn = ++picks,
        b = book,
        a = ctx?.area();
    picked = id ? { id, lit: new Set() } : null;
    const s = b?.steps.find(x => x.id === id);
    ctx?.view.setHistoryBox(s?.head.box ?? null);
    draw();
    if (!s) return;
    const { box } = s.head;
    if (box) ctx.look({ x: (box.x0 + box.x1) / 2, y: (box.y0 + box.y1) / 2, size: Math.max(box.x1 - box.x0, box.y1 - box.y0) });
    if (s.head.fixed || !s.kept || !stepStates(b.steps).get(id)?.on) return;
    const rec = await b.record(id);
    if (turn !== picks || ctx.area() !== a) return;
    const now = { id, lit: new Set(), rec };
    if (!rec) now.why = 'It couldn’t be read from the history: try again.';
    else
        try {
            now.cmd = backCommand(a, rec);
            Object.assign(now, tryBack(a, now.cmd));
        } catch (e) {
            now.why = `It can’t be taken back: ${e.message}.`;
        }
    picked = now;
    draw();
    if (now.kept) {
        const lit = await laterOn(b, s, rec);
        if (turn !== picks) return;
        picked = { ...now, lit };
        draw();
    }
}

/** The steps after `s` still there that changed some of what it did (its record `rec`), by id. */
async function laterOn(b, s, rec) {
    const states = stepStates(b.steps),
        at = b.steps.indexOf(s),
        lit = new Set();
    const near = (p, q) => !p || !q || (p.x0 <= q.x1 && q.x0 <= p.x1 && p.y0 <= q.y1 && q.y0 <= p.y1);
    const later = b.steps.slice(at + 1).filter(x => isStep(x) && states.get(x.id).on && near(s.head.box, x.head.box));
    for (let k = 0; k < later.length; k += AT_ONCE)
        await Promise.all(
            later.slice(k, k + AT_ONCE).map(async (x, n) => {
                const other = k + n < LOOK_AT && x.kept ? await b.record(x.id) : null;
                if (other?.change && rec.change ? overlaps(rec.change, other.change) : x.head.box && s.head.box) lit.add(x.id);
            }),
        );
    return lit;
}

/** Whether an edit from the panel may go now; says why not. */
function ready(cmd) {
    if (ctx.readOnly() || editing()) return false;
    if (!live()) return true;
    if (ctx.share.blocked()) {
        say('The live session is reconnecting: try again in a moment.');
        return false;
    }
    if (cmd.type === 'revert' && carrySize(cmd) > CARRY_MAX) {
        say('That is too big to take back while sharing (2 MB at most): stop sharing first.');
        return false;
    }
    return true;
}

/** Applies `cmd`, which takes steps back, as a step that says so (`note`). */
function go(cmd, note, said) {
    if (!ready(cmd)) return;
    let out;
    try {
        out = ctx.apply(cmd, note);
    } catch (e) {
        say(`It can’t be taken back: ${e.message}.`);
        return;
    }
    say(`${said}${out?.kept ? ' What later steps changed stays as they left it.' : ''} Ctrl+Z takes this back.`);
    pick(null);
}

/** Takes step `id` back, leaving what was done since. */
async function takeBack(id) {
    const a = ctx.area(),
        b = book,
        s = b.steps.find(x => x.id === id);
    const rec = await b.record(id);
    if (ctx.area() !== a || !s) return;
    if (!rec) {
        say('That step couldn’t be read from the history: try again.');
        return;
    }
    const cmd = backCommand(a, rec),
        [, was, what] = /^(Took back|Put back): (.*)$/.exec(s.head.name) ?? [null, '', s.head.name],
        again = was === 'Took back' || s.head.backTo !== undefined;
    go(
        cmd,
        {
            removes: [id],
            name: was === 'Took back' ? `Put back: ${what}` : `Took back: ${what}`,
            curve: rec.curve ? flipCurve(rec.curve) : null,
        },
        again ? 'Put back.' : `Took back "${what}".`,
    );
}

/** Takes back every step after step `id`, as one. */
async function backTo(id) {
    const a = ctx.area(),
        b = book;
    picked = { ...picked, busy: true };
    draw();
    await b.flush();
    const all = b.steps,
        states = stepStates(all),
        s = all.find(x => x.id === id),
        after = all.slice(all.indexOf(s) + 1).filter(x => isStep(x) && states.get(x.id).on && !x.head.fixed);
    const recs = [];
    for (let k = 0; k < after.length; k += AT_ONCE) recs.push(...(await Promise.all(after.slice(k, k + AT_ONCE).map(x => b.record(x.id)))));
    if (ctx.area() !== a || picked?.id !== id) return;
    picked = { ...picked, busy: false };
    draw();
    if (recs.includes(null)) {
        say('Some of the steps since couldn’t be read from the history: nothing was changed.');
        return;
    }
    let r;
    try {
        r = backAll(a, recs.reverse());
    } catch (e) {
        say(`The area can’t go back there: ${e.message}.`);
        return;
    }
    if (!r) {
        say('Nothing of the steps since is left.');
        return;
    }
    go(
        r.cmd,
        { backTo: id, name: `Went back to: ${s.head.name}` },
        `The area is as it was after "${s.head.name}": ${plural(after.length, 'step', 'steps')} taken back.`,
    );
}

/** Folds the history before step `s`, once the builder agrees. */
async function fold(s) {
    const ok = await ask({
        title: 'Fold the history',
        text: `What the steps before "${s.head.name}" (${day(s.at)}, ${time(s.at)}) changed is dropped, to save room. The area stays as it is and the steps stay in the list, but they can't be taken back any more, and undo stops there.\n\nThis can't be undone.`,
        ok: 'Fold them',
        danger: true,
    });
    if (!ok) return;
    const was = book.bytes,
        why = await book.fold(s.id);
    say(why ? `The history wasn't folded: ${why}` : `Folded: the history was ${size(was)} and is now ${size(book.bytes)}.`);
    pick(null);
}

/** Wires the panel. */
export function initHistory(c) {
    ctx = c;
    $('btnHistory').onclick = () => setOpen(!open);
    $('historyClose').onclick = () => setOpen(false);
    $('historyPanel').addEventListener('keydown', e => {
        if (e.key !== 'Escape') return;
        e.stopPropagation();
        setOpen(false);
    });
    addEventListener('pagehide', () => book?.flush(true));
    if (new URLSearchParams(location.search).has('debug') && window.landscaper) window.landscaper.history = () => book;
}
