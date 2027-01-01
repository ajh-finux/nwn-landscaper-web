// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The editor's side of the edit commands (commands.js): the tools change the open area only through edit() and editLive(), and
// each command applied is kept, in order, in a log of the area's edits since it was opened. With ?debug, replayEdits() applies
// the log to the area as it was opened and says whether that makes the area as it is.

import * as dm from './dmath.js';
import { Area } from './area.js';
import {
    applyCommand,
    startCommand,
    extendStroke,
    updateCommand,
    endCommand,
    cancelCommand,
    changeOf,
    counters,
    curveSteps,
    movesGround,
    editBox,
    takesStep,
} from './commands.js';

/** The area the log is of, its commands, the area as it was opened (JSON text; only when asked to keep it), and the live edit
 *  under way. */
let area = null;
const log = [];
let start = null;
let open = null;
/** The live session (share.js) the edits go to while the area is shared, or null: `has(a)`, `done(a, run, was)` (a command
 *  applied here, with the id counters from before it), `cancelled(a)`, and `undoRedo(a, cmd)`, which takes undo and redo over. */
let share = null;

/** Sends the edits of a shared area to live session `s` (null: none). */
export function shareEdits(s) {
    share = s;
}

/** The area's history (history.js), which notes each edit made here, or null: `has(a)`, `done(a, cmd, run, change, curve, note)`, which
 *  returns the step's id, and `mark(kind, ids)` for an undo or a redo. A live session notes its own (share.js). */
let history = null;

/** Notes the edits in history `h` (null: none). */
export function historyOf(h) {
    history = h;
}

/** Notes the edit `run` ended on `a`, and which step of its undo it is. */
function noted(a, run, note) {
    if (!history?.has(a)) return;
    const change = changeOf(a, run);
    const id = history.done(a, run.cmd, run, change, curveSteps({ cmd: run.cmd, run, change }) ?? note.curve ?? null, note);
    const top = a.undoStack.at(-1);
    if (!id || !top) return;
    // (a set made part of the step before goes back with it)
    if (takesStep(run.cmd)) top.history = [id];
    else top.history = [...(top.history ?? []), id];
}

/** Where the bases of an area's wide objects come from (footing.js widesOf, from the models the view has in), or null. */
let wides = null;

/** Gives the edits that move the ground the bases of area `a`'s wide objects from `f(a, box, skip)` (footing.js widesOf's: those
 *  within `box`, leaving out the models in `skip`), so they follow all the ground under them (footing.js followFrom). */
export function widesFrom(f) {
    wides = f;
}

/** What shows the ground and the objects an edit's pads (pads.js) changed, or null. */
let padView = null;

/** Gives the edits `f(a, result)`, called after each that laid or lifted a pad on area `a` (its `result` has `pads`), with the
 *  samples changed in `rect`, the water in `wet` and the objects stood up or moved in `objects`: an edit of an object's record
 *  that levelled the ground is no stroke, and its tool redraws only the object. */
export function padsShownBy(f) {
    padView = f;
}

/** `r`, after showing what its pads changed (padsShownBy). */
function shown(a, r) {
    if (r?.pads && padView) padView(a, r);
    return r;
}

/** `cmd`, with the bases of `a`'s wide objects when it may move the ground under them. */
function withBases(a, cmd) {
    if (!wides || cmd.bases || !a.objects.length || !movesGround(cmd)) return cmd;
    const bases = wides(a, editBox(cmd), null);
    return bases ? { ...cmd, bases } : cmd;
}

/** The bases of the wide objects `points`, added to stroke `run`, reach that it doesn't have yet, or null. A model none of whose
 *  objects the stroke's points so far reached: their ground is still as it began, so the stroke applied whole (as the others in
 *  a live session and a replay apply it) moves them the same. */
function moreBases(a, run, points) {
    const cmd = run.cmd;
    if (!wides || cmd.type !== 'stroke' || !movesGround(cmd) || !a.objects.length) return null;
    const more = wides(a, editBox({ ...cmd, points }), cmd.bases ?? null);
    if (!more || !cmd.points.length) return more;
    const before = editBox(cmd);
    for (const o of a.objects) {
        const outline = more[o.model];
        if (!outline) continue;
        const r = Math.max(0, ...outline.map(([x, y]) => dm.hypot(x, y))) * (o.scale ?? 1) + 1;
        if (o.x + r >= before.x0 && o.x - r <= before.x1 && o.y + r >= before.y0 && o.y - r <= before.y1) delete more[o.model];
    }
    return Object.keys(more).length ? more : null;
}

/** Makes `cmds` the log (a live session's commands in the order it applied them, its own unconfirmed last). */
export function relog(cmds) {
    log.length = 0;
    log.push(...cmds);
}

/** Starts the log of area `a`'s edits (it was opened, or made): empty, and with `keepStart`, the area as it is now, to replay. */
export function editsFor(a, { keepStart = false } = {}) {
    finishEdit();
    area = a;
    log.length = 0;
    start = keepStart ? JSON.stringify(a.toJSON()) : null;
}

/** Another area's edit begins its own log. */
function track(a) {
    if (a !== area) editsFor(a);
}

/** Applies `cmd` to area `a` as one undo step and logs it, ending the live edit under way first. Returns what changed
 *  (applyCommand). `note`: what its step in the area's history says besides (history.js done). */
export function edit(a, cmd, note = {}) {
    finishEdit();
    track(a);
    // (In a live session undo and redo take back your own last change: see share.js.)
    if ((cmd.type === 'undo' || cmd.type === 'redo') && share?.has(a)) return share.undoRedo(a, cmd);
    const was = counters(a);
    const back = cmd.type === 'undo' ? a.undoStack.at(-1) : cmd.type === 'redo' ? a.redoStack.at(-1) : null;
    const run = startCommand(a, withBases(a, cmd));
    const out = { ...run.result, ...endCommand(a, run) };
    log.push(run.cmd);
    if (share?.has(a)) share.done(a, run, was, note);
    else if (cmd.type === 'undo' || cmd.type === 'redo') {
        if (out.done && history?.has(a)) history.mark(cmd.type, back?.history);
    } else noted(a, run, note);
    return shown(a, out);
}

/**
 * Starts `cmd` on area `a` as an edit that a drag builds: `add(points)` adds a stroke's points, `update(cmd)` makes `cmd` the
 * edit instead (a level, a move), `end()` ends it and logs what it came to, `cancel()` (a `defer`red set: see startCommand)
 * takes it back unlogged. The edit ends by itself when another begins. `result` is what it changed when it began.
 */
export function editLive(a, cmd, opts) {
    finishEdit();
    track(a);
    const was = counters(a);
    const run = startCommand(a, withBases(a, cmd), {}, opts);
    shown(a, run.result);
    const live = {
        result: run.result,
        get open() {
            return open === live;
        },
        add: points => (live.open ? shown(a, extendStroke(a, run, points, moreBases(a, run, points))) : null),
        update: next => (live.open ? shown(a, updateCommand(a, run, withBases(a, next))) : null),
        end: () => (live.open ? finishEdit() : null),
        cancel() {
            if (!live.open) return;
            open = null;
            shown(a, cancelCommand(a, run));
            if (share?.has(a)) share.cancelled(a);
        },
        run,
        area: a,
        was,
    };
    open = live;
    return live;
}

/** Ends the live edit under way, if any, and logs it. Returns what its end changed. */
export function finishEdit() {
    if (!open) return null;
    const { run, area: a, was } = open;
    open = null;
    const out = endCommand(a, run);
    if (a === area) log.push(run.cmd);
    if (share?.has(a)) share.done(a, run, was);
    else noted(a, run, {});
    return out;
}

/**
 * Undo (or redo, `again`) of a step the area holds no undo step for, one from before it was opened: `cmd` (history.js
 * backCommand) is applied, and the undo step it makes goes where the undo of any step leaves it, so the next undo and redo go on
 * from there. Not in a live session, which has its own way (share.js). Returns what changed.
 */
export function editBack(a, cmd, id, again) {
    finishEdit();
    track(a);
    const redos = a.redoStack;
    const run = startCommand(a, cmd);
    const out = { ...run.result, ...endCommand(a, run) };
    log.push(run.cmd);
    const top = a.undoStack.at(-1);
    top.history = [id];
    if (again) a.redoStack = redos;
    else {
        a.settle(top);
        a.undoStack.pop();
        a.redoStack = [...redos, top];
    }
    history?.mark(again ? 'redo' : 'undo', [id]);
    return shown(a, out);
}

/** Whether a live edit (a drag) is under way. */
export const editing = () => !!open;

/** The open area's logged commands (the live one under way isn't one yet). */
export const editLog = () => log;

/**
 * Applies the log to a copy of the area as it was opened, and compares it with the area as it is: `{ same, commands, differ }`
 * (`differ`: the fields of the area's JSON that came out otherwise). Only when the log kept its start (editsFor's keepStart).
 */
export function replayEdits() {
    if (!area || start === null) return { error: 'the log kept no start: open the area with ?debug' };
    const copy = Area.fromJSON(JSON.parse(start));
    for (const cmd of log) applyCommand(copy, cmd);
    const a = copy.toJSON(),
        b = area.toJSON();
    const differ = Object.keys({ ...a, ...b }).filter(k => JSON.stringify(a[k]) !== JSON.stringify(b[k]));
    return { same: !differ.length, commands: log.length, differ, open: !!open };
}
