// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Share live (share.js) against a fake engine that orders commands as the real one does (nwn-landscaper's
// src/serve/session.rs) and hands each editor its events when the test says: editors that edit at once, a command applied
// before someone's pending ones, echoes, undo's rules, a dropped connection, a save and a resync. Every editor must end with
// the same area, byte for byte, and the same as the log replayed onto the area as it began.

import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import './browser.js';

const { Area, toBase64 } = await import('../js/area.js');
const { applyCommand, startCommand, extendStroke, endCommand, counters } = await import('../js/commands.js');
const { Share, fingerprint, canonical } = await import('../js/share.js');
const { planPurge } = await import('../js/legacy-purge.js');
const { selectables, moveCommand, removeCommand } = await import('../js/selection.js');

mock.timers.enable({ apis: ['setTimeout', 'Date'] });
const tick = () => new Promise(r => setImmediate(r));
/** Lets every promise settle (several hops of awaits). */
async function settle() {
    for (let k = 0; k < 8; k++) await tick();
}

/** The engine's side, in memory: one session, its log, a save, and each editor's queue of events. */
class Engine {
    constructor(area) {
        this.saved = JSON.stringify(area.toJSON());
        this.start = this.saved;
        this.savedSeq = 0;
        this.version = 'v0';
        this.fingerprint = null;
        this.session = 's1';
        this.log = [];
        this.people = new Map();
        this.queues = new Map();
        this.upload = null;
        this.n = 0;
    }

    get head() {
        return this.log.length;
    }

    presence() {
        const list = [...this.people.values()].map(p => ({ pid: p.pid, by: p.by, base: p.base }));
        return { participants: list, floor: Math.max(0, ...list.map(p => p.base)) };
    }

    push(pid, name, data) {
        this.queues.get(pid)?.push([name, data]);
    }

    all(name, data) {
        for (const pid of this.queues.keys()) this.push(pid, name, data);
    }

    transport() {
        const e = this;
        const ok = body => Promise.resolve({ status: 200, body });
        return {
            join(_area, by) {
                const pid = `p${(++e.n).toString(16).padStart(16, '0')}`;
                e.people.set(pid, { pid, by, base: e.savedSeq });
                return ok({ pid, session: e.session, head: e.head, saved: e.savedSeq, presence: e.presence() });
            },
            leave(_area, pid) {
                e.people.delete(pid);
                e.queues.delete(pid);
                e.all('presence', e.presence());
                return ok({});
            },
            command(_area, pid, body) {
                if (!e.people.has(pid)) return Promise.resolve({ status: 409, body: { rejoin: true } });
                const dup = e.log.find(x => x.pid === pid && x.op === body.op);
                if (dup) return ok({ seq: dup.seq, duplicate: true });
                if (body.if_last !== undefined && body.if_last !== e.head) return Promise.resolve({ status: 409, body: { head: e.head } });
                // (As the engine keeps it: the command's JSON as sent.)
                const entry = { seq: e.head + 1, pid, by: e.people.get(pid).by, op: body.op, cmd: JSON.parse(JSON.stringify(body.cmd)) };
                e.log.push(entry);
                e.all('command', entry);
                return ok({ seq: entry.seq });
            },
            report(_area, pid, body) {
                if (body.seq === e.savedSeq && e.fingerprint && e.fingerprint !== body.fingerprint) return ok({ resync: true });
                const upload = body.seq === e.head && e.head > e.savedSeq && !e.upload;
                if (upload) e.upload = pid;
                return ok({ upload, resync: false, saved: e.savedSeq });
            },
            snapshot() {
                return Promise.resolve({ status: 200, area: JSON.parse(e.saved), seq: e.savedSeq, version: e.version, session: e.session });
            },
            upload(_area, _pid, seq, fp, text) {
                if (seq <= e.savedSeq || seq > e.head) return Promise.resolve({ status: 409, body: { stale: true } });
                e.saved = text;
                e.savedSeq = seq;
                e.fingerprint = fp;
                e.version = `v${seq}`;
                e.upload = null;
                e.all('saved', { seq, version: e.version, fingerprint: fp });
                return ok({ saved: seq, version: e.version });
            },
            events(_area, pid, query, on) {
                const q = new URLSearchParams(query);
                const after = Number(q.get('after'));
                const p = e.people.get(pid);
                if (p && q.has('fresh')) p.base = after;
                const queue = [];
                e.queues.set(pid, queue);
                queue.on = on;
                queue.push(['hello', { session: e.session, head: e.head, saved: e.savedSeq, presence: e.presence() }]);
                for (const x of e.log.filter(x => x.seq > after)) queue.push(['command', x]);
                e.all('presence', e.presence());
                return {
                    close() {
                        if (e.queues.get(pid) === queue) e.queues.delete(pid);
                    },
                };
            },
        };
    }

    /** Hands editor `c` its waiting events (`n` of them at most). */
    deliver(c, n = Infinity) {
        const q = this.queues.get(c.share.pid);
        if (!q) return;
        while (q.length && n-- > 0) {
            const [name, data] = q.shift();
            q.on(name, structuredClone(data));
        }
    }

    /** The log replayed onto the area as the session began. */
    replay() {
        const a = Area.fromJSON(JSON.parse(this.start));
        for (const x of this.log) applyCommand(a, x.cmd);
        return a;
    }
}

/** One editor: its area, its session, and what it said. */
function editor(engine, name) {
    const c = { name, area: null, live: false, said: [], log: [] };
    c.share = new Share({
        transport: engine.transport(),
        area: () => c.area,
        replace: a => {
            c.area = a;
        },
        editing: () => c.live,
        relog: cmds => {
            c.log = cmds;
        },
        refresh: () => {},
        say: t => c.said.push(t),
        changed: () => {},
        saved: () => {},
    });
    c.area = Area.fromJSON(JSON.parse(engine.saved));
    return c;
}

/** A whole command applied in editor `c`, as edit() does. */
function edit(c, cmd) {
    const was = counters(c.area);
    const run = startCommand(c.area, cmd);
    endCommand(c.area, run);
    c.share.done(c.area, run, was);
}

/** A drag in editor `c`: begun, its points added later (`more`), ended by the returned function, as editLive() does. */
function drag(c, cmd) {
    const was = counters(c.area);
    c.live = true;
    const run = startCommand(c.area, cmd);
    return {
        add: points => extendStroke(c.area, run, points),
        end() {
            endCommand(c.area, run);
            c.live = false;
            c.share.done(c.area, run, was);
        },
    };
}

const bytes = a => JSON.stringify(a.toJSON());
const stroke = (tool, x, y, more = {}) => ({
    type: 'stroke',
    tool,
    radius: 4,
    strength: 0.6,
    points: [0, 1, 2, 3].map(k => ({ x: x + k, y, dt: 0.1 })),
    ...more,
});

async function session(...names) {
    return sessionOf(Area.create('cc', 4, 'flat', 5), ...names);
}

async function sessionOf(start, ...names) {
    const engine = new Engine(start);
    const eds = names.map(n => editor(engine, n));
    for (const c of eds) await c.share.start(c.name);
    await settle();
    for (const c of eds) engine.deliver(c);
    return { engine, eds };
}

/** Delivers everything to everyone until nothing is left, then checks that all have the same area as the replayed log. */
async function converge(engine, eds) {
    for (let round = 0; round < 20; round++) {
        await settle();
        let left = false;
        for (const c of eds) {
            engine.deliver(c);
            left ||= !!engine.queues.get(c.share.pid)?.length;
        }
        if (!left && eds.every(c => !c.share.pending.length)) break;
    }
    await settle();
    const want = bytes(engine.replay());
    for (const c of eds) {
        assert.equal(c.share.pending.length, 0, `${c.name} has nothing pending`);
        assert.equal(c.share.seq, engine.head, `${c.name} applied the whole log`);
        assert.ok(bytes(c.area) === want, `${c.name}'s area is the log's, byte for byte`);
    }
    const fps = new Set(eds.map(c => fingerprint(c.area)));
    assert.equal(fps.size, 1, 'one fingerprint');
}

async function stopAll(eds) {
    for (const c of eds) await c.share.stop();
}

test("editors who edit at once each apply the other's first and end the same, byte for byte", async () => {
    const { engine, eds } = await session('Ann', 'Bob');
    const [ann, bob] = eds;
    // Both edit before seeing each other's: Ann's reaches the engine first, so Bob's pending one is taken back, Ann's applied,
    // and his applied again on top.
    edit(ann, stroke('raise', 8, 8));
    edit(bob, stroke('lower', 10, 9));
    edit(bob, stroke('paint', 9, 10, { texture: 'dirt', softness: 0 }));
    edit(ann, { type: 'add', list: 'things', values: [{ id: ann.area.nextThingId, kind: 'waypoint', x: 3, y: 3, bearing: 0, tag: 'A' }] });
    edit(bob, { type: 'add', list: 'things', values: [{ id: bob.area.nextThingId, kind: 'waypoint', x: 5, y: 5, bearing: 0, tag: 'B' }] });
    edit(ann, stroke('smooth', 9, 9));
    await settle();
    // Bob sees Ann's first command while three of his own wait.
    assert.ok(bob.share.pending.length >= 1);
    await converge(engine, eds);
    // The two waypoints added at once with the same id: the later one took the next.
    const ids = ann.area.things.map(t => t.id);
    assert.equal(new Set(ids).size, ids.length, `ids stay unique: ${ids}`);
    // The log (edits.js's, for ?debug's replay) is the session's order.
    assert.deepEqual(
        ann.log,
        engine.log.map(x => x.cmd),
    );
    assert.equal(canonical(bob.log), canonical(engine.log.map(x => x.cmd)));
    await stopAll(eds);
});

test('scatter and entrances, whose ids come from counters undo leaves alone, still match after a rebase', async () => {
    const { engine, eds } = await session('Ann', 'Bob');
    const [ann, bob] = eds;
    const models = [{ model: 'rock_a', appearance: 3, base: { min: [-0.5, -0.5], max: [0.5, 0.5] } }];
    const scatter = (x, seed) => stroke('scatter', x, 10, { radius: 6, seed, density: 4, min: 1, max: 1, models, solid: true });
    const entrance = (c, x) => ({
        type: 'entranceAdd',
        entrance: { x, y: 30, dir: 1, width: 4, depth: 4, floor: c.area.heightAt(x, 30), id: c.area.entranceNextId, rock: 'rock' },
    });
    edit(ann, scatter(10, 3));
    edit(ann, entrance(ann, 10));
    edit(bob, scatter(16, 9));
    edit(bob, entrance(bob, 25));
    edit(bob, stroke('raise', 20, 20));
    await converge(engine, eds);
    const ids = ann.area.objects.map(o => o.id);
    assert.ok(ids.length > 2, 'scattered');
    assert.equal(new Set(ids).size, ids.length);
    assert.deepEqual(
        ann.area.entrances.map(e => e.id),
        [1, 2],
        'the entrance added at once with the same id took the next',
    );
    await stopAll(eds);
});

test('creatures scattered by two editors at once get ids of their own and end the same; undo takes back only your own', async () => {
    const { engine, eds } = await session('Ann', 'Bob');
    const [ann, bob] = eds;
    const herd = (x, seed) =>
        stroke('scatter', x, 20, {
            kind: 'creature',
            radius: 6,
            seed,
            density: 1,
            cap: 20,
            creatures: [{ blueprint: 'nw_deer', label: 'Deer' }],
        });
    edit(ann, herd(4, 3));
    edit(bob, herd(30, 9));
    await converge(engine, eds);
    const ids = ann.area.things.map(t => t.id);
    assert.ok(ann.area.things.some(t => t.x < 18) && ann.area.things.some(t => t.x > 18), 'both scattered');
    assert.equal(new Set(ids).size, ids.length, `ids stay unique: ${ids}`);
    const bobs = bob.area.things.filter(t => t.x > 18).length;
    assert.equal(undo(ann).done, true);
    await converge(engine, eds);
    assert.equal(ann.area.things.length, bobs, "Bob's stay");
    assert.ok(ann.area.things.every(t => t.x > 18));
    await stopAll(eds);
});

test("simultaneous drags: someone else's commands wait for the drag's end, then go under it", async () => {
    const { engine, eds } = await session('Ann', 'Bob', 'Cy');
    const [ann, bob, cy] = eds;
    const a = drag(ann, stroke('raise', 6, 6));
    const b = drag(bob, stroke('lower', 7, 7));
    a.add([{ x: 11, y: 6, dt: 0.1 }]);
    edit(cy, stroke('flatten', 8, 8, { flattenTo: 4 }));
    await settle();
    engine.deliver(ann);
    engine.deliver(bob);
    assert.equal(ann.share.waiting.length, 1, "Cy's waits for Ann's drag");
    assert.equal(ann.share.seq, 0);
    b.add([{ x: 12, y: 7, dt: 0.1 }]);
    b.end();
    a.add([{ x: 13, y: 6, dt: 0.1 }]);
    a.end();
    await converge(engine, eds);
    assert.deepEqual(
        engine.log.map(x => x.by),
        ['Cy', 'Bob', 'Ann'],
    );
    await stopAll(eds);
});

test("an editor's own command comes back as an echo, confirmed in place", async () => {
    const { engine, eds } = await session('Ann');
    const [ann] = eds;
    edit(ann, stroke('raise', 8, 8));
    edit(ann, stroke('raise', 12, 8));
    await settle();
    assert.equal(ann.share.pending.length, 2);
    const before = bytes(ann.area);
    engine.deliver(ann, 1);
    assert.equal(ann.share.pending.length, 1, 'the first confirmed');
    assert.equal(ann.share.seq, 1);
    engine.deliver(ann);
    assert.equal(bytes(ann.area), before, 'echoes change nothing');
    await converge(engine, eds);
    await stopAll(eds);
});

/** Undo or redo in editor `c`, as edit() does while shared. */
const undo = c => c.share.undoRedo(c.area, { type: 'undo' });
const redo = c => c.share.undoRedo(c.area, { type: 'redo' });

/** Lets editor `c`'s settled area be saved by the engine (its report, then its upload), and hands everyone what followed. */
async function save(engine, eds) {
    mock.timers.tick(1500);
    await settle();
    for (const c of eds) engine.deliver(c);
}

/** A new editor who joins the session now, from the engine's save. */
async function join(engine, name) {
    const c = editor(engine, name);
    await c.share.start(name);
    await settle();
    engine.deliver(c);
    return c;
}

/** As converge, with editors that loaded the area from a save (which keeps objects' numbers rounded and their keys in another
 *  order): the same area as the replayed log, read as the fingerprint reads it. */
async function convergeSaved(engine, eds) {
    for (let round = 0; round < 20; round++) {
        await settle();
        let left = false;
        for (const c of eds) {
            engine.deliver(c);
            left ||= !!engine.queues.get(c.share.pid)?.length;
        }
        if (!left && eds.every(c => !c.share.pending.length)) break;
    }
    await settle();
    const fp = fingerprint(engine.replay());
    for (const c of eds) {
        assert.equal(c.share.pending.length, 0, `${c.name} has nothing pending`);
        assert.equal(c.share.seq, engine.head, `${c.name} applied the whole log`);
        assert.equal(fingerprint(c.area), fp, `${c.name}'s area is the log's`);
    }
}

test('undo takes back your own change after others edited since, keeping theirs where they overlap; redo makes it again', async () => {
    const { engine, eds } = await session('Ann', 'Bob');
    const [ann, bob] = eds;
    const h = () => ann.area.heights.slice();
    const s0 = h();
    edit(ann, stroke('raise', 8, 8));
    await converge(engine, eds);
    const s1 = h();
    // Bob paints over Ann's raise (another channel) and lowers across part of it.
    edit(bob, stroke('paint', 9, 8, { texture: 'dirt', softness: 0 }));
    edit(bob, stroke('lower', 11, 10));
    await converge(engine, eds);
    const s2 = h();
    edit(ann, stroke('raise', 30, 30));
    edit(bob, stroke('raise', 12, 30));
    await converge(engine, eds);
    const s3 = h(),
        paint = ann.area.materials.slice();
    // Saved, and Cy joins from the save: he has no history of Ann's changes.
    await save(engine, eds);
    assert.equal(engine.savedSeq, engine.head);
    const cy = await join(engine, 'Cy');
    const all = [ann, bob, cy];

    // Ann's latest is her second raise: undone, though Bob changed the area after it.
    assert.equal(undo(ann).done, true);
    assert.ok(!ann.share.blocked(), 'edits go on while it is on its way');
    // Bob edits away from it meanwhile: Ann's undo is applied again on top of his.
    edit(bob, stroke('smooth', 20, 4));
    await convergeSaved(engine, all);
    // Then her first: back to flat where Bob left it as she did, Bob's lowering kept where it crossed it.
    assert.equal(undo(ann).done, true);
    await convergeSaved(engine, all);
    assert.match(ann.said.at(-1), /Partly undone: \d+ parts others changed since stay as they left it/);
    let back = 0,
        kept = 0;
    for (let k = 0; k < s0.length; k++) {
        if (s0[k] === s1[k]) continue;
        if (s1[k] === s2[k]) {
            assert.equal(ann.area.heights[k], s0[k], `sample ${k}: Ann's raise undone`);
            back++;
        } else {
            assert.equal(ann.area.heights[k], s2[k], `sample ${k}: Bob's lowering stays`);
            kept++;
        }
    }
    assert.ok(back > 10 && kept > 10, `both kinds of sample: ${back} undone, ${kept} kept`);
    // (Ann's second raise is east of x = 22 m, Bob's west of it)
    for (let k = 0; k < s0.length; k++)
        if (s2[k] !== s3[k]) assert.equal(ann.area.heights[k], (k % ann.area.nx) * 0.625 > 22 ? s2[k] : s3[k], `sample ${k}`);
    assert.deepEqual(ann.area.materials, paint, "Bob's paint stays everywhere");

    // Bob's area is loaded again from the save (told it differs), then Ann redoes once: her first raise is back where the
    // ground is still as she left it.
    engine.push(bob.share.pid, 'resync', {});
    engine.deliver(bob);
    await settle();
    assert.equal(redo(ann).done, true);
    await convergeSaved(engine, all);
    for (let k = 0; k < s0.length; k++)
        if (s0[k] !== s1[k]) assert.equal(ann.area.heights[k], s1[k] === s2[k] ? s1[k] : s2[k], `sample ${k} after the redo`);
    assert.deepEqual(
        engine.log.filter(x => x.cmd.type === 'revert').map(x => x.by),
        ['Ann', 'Ann', 'Ann'],
    );
    // Her second raise is still hers to redo; Bob's undo takes back his own (the smooth), not Ann's.
    assert.equal(ann.share.redos.length, 1);
    assert.equal(undo(bob).done, true);
    await convergeSaved(engine, all);
    await stopAll(all);
});

test('a cliff, the ground on it smoothed, and the cliff redrawn: each undone in turn leaves the ground as it was and no cliff', async () => {
    const { engine, eds } = await session('Ann', 'Bob');
    const [ann, bob] = eds,
        s0 = ann.area.heights.slice(),
        cliff = more => ({
            type: 'curve',
            featureKind: 'cliff',
            anchors: [
                { x: 4, y: 20 },
                { x: 34, y: 20 },
            ],
            height: 12,
            width: 8,
            ...more,
        });
    for (const cmd of [cliff(), stroke('smooth', 16, 19), stroke('smooth', 24, 21), cliff({ id: 1, height: 11 })]) {
        edit(ann, cmd);
        await converge(engine, eds);
    }
    // (someone else's curve since: the curves are no longer the list her undo carries)
    edit(bob, {
        type: 'curve',
        featureKind: 'waterfall',
        anchors: [
            { x: 6, y: 6 },
            { x: 9, y: 6 },
        ],
        height: 3,
    });
    await converge(engine, eds);
    for (let n = 0; n < 4; n++) {
        assert.equal(undo(ann).done, true);
        await convergeSaved(engine, eds);
    }
    assert.deepEqual(
        ann.area.curves.map(c => c.featureKind),
        ['waterfall'],
    );
    let off = 0;
    for (let k = 0; k < s0.length; k++) off = Math.max(off, Math.abs(ann.area.heights[k] - s0[k]));
    assert.ok(off < 0.001, `${off} m from the ground she began with`);
    assert.equal(redo(ann).done, true);
    await convergeSaved(engine, eds);
    assert.ok(Math.max(...ann.area.heights) > Math.max(...s0) + 11, 'redone: the cliff is back');
    await stopAll(eds);
});

test('undo and redo wait while your last change is on its way, and a change of your own ends redo', async () => {
    const { engine, eds } = await session('Ann', 'Bob');
    const [ann] = eds;
    edit(ann, stroke('raise', 8, 8));
    assert.equal(undo(ann).done, false);
    assert.match(ann.said.at(-1), /Undo waits until your last change has reached the others/);
    await converge(engine, eds);
    assert.equal(undo(ann).done, true);
    // A second undo may follow the first at once: it has nothing of its own to take back.
    assert.equal(undo(ann).done, false, 'nothing more of hers');
    await converge(engine, eds);
    edit(ann, stroke('lower', 20, 20));
    await converge(engine, eds);
    assert.equal(redo(ann).done, false, 'a new change ended redo');
    await stopAll(eds);
});

/** The objects and things of area `a`, as saved. */
const records = a => canonical({ objects: a.toJSON().objects, things: a.things });

for (const touched of [false, true])
    test(`records: a move, a field, an add and a remove undone by id${touched ? ', with Bob changing the same records' : ''}`, async () => {
        const { engine, eds } = await session('Ann', 'Bob');
        const [ann, bob] = eds;
        const set = changes => ({ type: 'set', changes });
        edit(ann, { type: 'add', list: 'objects', values: [{ id: 1, model: 'rock_a', x: 5.12345, y: 6, z: 5, bearing: 0.5 }] });
        edit(ann, {
            type: 'add',
            list: 'things',
            values: [
                { id: 1, kind: 'waypoint', x: 3, y: 3, bearing: 0, tag: 'A', fields: { a: 1, b: 2 } },
                { id: 2, kind: 'waypoint', x: 4, y: 4, bearing: 0, tag: 'B' },
                { id: 3, kind: 'waypoint', x: 5, y: 5, bearing: 0, tag: 'C' },
            ],
        });
        await converge(engine, eds);
        const before = records(ann.area);
        // Ann moves the rock, edits a field, takes a waypoint out and adds a second rock.
        edit(
            ann,
            set([
                { path: ['objects', { id: 1 }, 'x'], value: 12.5 },
                { path: ['objects', { id: 1 }, 'y'], value: 14 },
            ]),
        );
        edit(ann, set([{ path: ['things', { id: 1 }, 'fields', 'a'], value: 5 }]));
        edit(ann, { type: 'remove', list: 'things', ids: [2] });
        edit(ann, { type: 'add', list: 'objects', values: [{ id: 2, model: 'rock_b', x: 20, y: 20, z: 5 }] });
        await converge(engine, eds);
        if (touched) {
            // Bob scales the rock Ann moved, edits another field of her waypoint, and turns the rock she added.
            edit(bob, set([{ path: ['objects', { id: 1 }, 'scale'], value: 2 }]));
            edit(bob, set([{ path: ['things', { id: 1 }, 'fields', 'b'], value: 9 }]));
            edit(bob, set([{ path: ['objects', { id: 2 }, 'bearing'], value: 1 }]));
            await converge(engine, eds);
        }
        await save(engine, eds);
        const cy = await join(engine, 'Cy');
        const all = [ann, bob, cy];
        for (let k = 0; k < 4; k++) assert.equal(undo(ann).done, true, `undo ${k + 1}`);
        await convergeSaved(engine, all);
        if (!touched) assert.equal(records(ann.area), before, 'as before her four changes');
        else {
            // (an object's point as a save keeps it, to the millimetre)
            const rocks = ann.area.objects.map(o => [o.id, o.x, o.y, o.scale ?? 1, o.bearing]);
            assert.deepEqual(
                rocks,
                [
                    [1, 5.123, 6, 2, 0.5],
                    [2, 20, 20, 1, 1],
                ],
                "the rock back where it was with Bob's scale; the one he turned stays",
            );
            assert.deepEqual(ann.area.things.find(t => t.id === 1).fields, { a: 1, b: 9 });
            assert.match(ann.said.join('\n'), /Nothing was undone: others have changed all of it since/, 'the rock Bob turned');
        }
        assert.deepEqual(
            ann.area.things.map(t => t.id),
            [1, 2, 3],
            'the waypoint taken out is back in its place',
        );
        // All four again.
        for (let k = 0; k < 4; k++) assert.equal(redo(ann).done, true, `redo ${k + 1}`);
        await convergeSaved(engine, all);
        assert.deepEqual(
            ann.area.things.map(t => t.id),
            [1, 3],
        );
        assert.equal(ann.area.things[0].fields.a, 5);
        assert.equal(ann.area.objects.find(o => o.id === 1).x, 12.5);
        await stopAll(all);
    });

test('undo reaches your last 40 changes', async () => {
    const { engine, eds } = await session('Ann', 'Bob');
    const [ann] = eds;
    for (let k = 1; k <= 45; k++) edit(ann, { type: 'set', changes: [{ path: ['shadow'], value: k / 100 }] });
    await converge(engine, eds);
    for (let k = 0; k < 40; k++) assert.equal(undo(ann).done, true, `undo ${k + 1}`);
    assert.equal(undo(ann).done, false, 'the 41st is out of reach');
    await converge(engine, eds);
    assert.equal(ann.area.shadow, 0.05, 'back to her fifth change');
    await stopAll(eds);
});

test('a change too big to carry is refused for undo with a reason, and undo goes on to the one before', async () => {
    const start = Area.create('big', 32, 'flat', 5);
    const engine = new Engine(start);
    const ann = editor(engine, 'Ann');
    await ann.share.start('Ann');
    await settle();
    engine.deliver(ann);
    edit(ann, stroke('raise', 8, 8));
    // A heightmap: every sample's height, 263,169 of them, before and after: 2.8 MB as a revert.
    const hm = new Float32Array(ann.area.heights.length).map((_, k) => 6 + (k % 7) / 10);
    edit(ann, { type: 'heights', heights: toBase64(new Uint8Array(hm.buffer)) });
    await converge(engine, [ann]);
    const head = engine.head;
    assert.equal(undo(ann).done, false);
    assert.match(ann.said.at(-1), /too big to undo while sharing \(2\.\d MB; 2 MB at most\)/);
    assert.equal(engine.head, head, 'nothing sent');
    assert.equal(undo(ann).done, true, 'the raise before it');
    await converge(engine, [ann]);
    assert.ok(
        ann.area.heights.every((v, k) => v === hm[k]),
        "the heightmap stays, the raise under it can't show",
    );
    await stopAll([ann]);
});

const bigCoast = {
    type: 'curve',
    featureKind: 'stream',
    shape: 'coast',
    anchors: [
        { x: 150, y: 2 },
        { x: 165, y: 160 },
        { x: 150, y: 318 },
    ],
    width: 100,
    bank: 20,
    depth: 6,
    sea: 'left',
    level: 4.5,
};
const k513 = (x, y) => Math.round(y / 0.625) * 513 + Math.round(x / 0.625);

test('a waterfall beside a coast is undone and redone while sharing, whatever curves others drew since', async () => {
    const { engine, eds } = await sessionOf(Area.create('sea', 32, 'flat', 5), 'Ann', 'Bob');
    const [ann, bob] = eds;
    const fall = x => ({
        type: 'curve',
        featureKind: 'waterfall',
        anchors: [
            { x, y: 100 },
            { x: x + 4, y: 100 },
        ],
        height: 3,
    }); // prettier-ignore
    edit(bob, bigCoast);
    await converge(engine, eds);
    edit(ann, fall(250));
    await converge(engine, eds);
    const id = ann.area.curves.at(-1).id;
    // (Bob draws one of his own, and a road, after hers)
    edit(bob, fall(270));
    edit(bob, {
        type: 'curve',
        featureKind: 'road',
        width: 3,
        texture: 'dirt',
        fade: 1,
        anchors: [
            { x: 230, y: 200 },
            { x: 290, y: 200 },
        ],
    }); // prettier-ignore
    await converge(engine, eds);
    const all = ann.area.curves.map(c => c.id),
        sent = engine.head;
    assert.equal(undo(ann).done, true, 'undone');
    await converge(engine, eds);
    assert.ok(JSON.stringify(engine.log.slice(sent)).length < 4096, 'by a short command, without the coast');
    for (const ed of eds)
        assert.deepEqual(
            ed.area.curves.map(c => c.id),
            all.filter(c => c !== id),
            "hers gone, Bob's stay",
        );
    assert.equal(redo(ann).done, true, 'redone');
    await converge(engine, eds);
    for (const ed of eds)
        assert.deepEqual(
            ed.area.curves.map(c => c.id),
            all,
            'back in its place',
        );
    await stopAll(eds);
});

test('paint over a road is undone and redone while sharing beside a big coast', async () => {
    const { engine, eds } = await sessionOf(Area.create('sea', 32, 'flat', 5), 'Ann', 'Bob');
    const [ann, bob] = eds;
    edit(bob, bigCoast);
    edit(bob, {
        type: 'curve',
        featureKind: 'road',
        width: 3,
        texture: 'dirt',
        fade: 1,
        anchors: [
            { x: 230, y: 200 },
            { x: 290, y: 200 },
        ],
    }); // prettier-ignore
    await converge(engine, eds);
    const road = () => eds.map(ed => ed.area.curves.at(-1).runs),
        [was] = road();
    edit(ann, {
        type: 'shapePaint',
        points: [
            { x: 250, y: 190 },
            { x: 270, y: 190 },
            { x: 270, y: 210 },
            { x: 250, y: 210 },
        ],
        texture: 'rockGrey',
        fade: 1,
    }); // prettier-ignore
    await converge(engine, eds);
    const [painted] = road(),
        sent = engine.head;
    assert.notDeepEqual(painted, was, 'the road gives up the paint laid over it');
    assert.equal(undo(ann).done, true, 'undone');
    await converge(engine, eds);
    assert.ok(JSON.stringify(engine.log.slice(sent)).length < 40000, 'without the coast');
    assert.deepEqual(road(), [was, was]);
    assert.equal(redo(ann).done, true, 'redone');
    await converge(engine, eds);
    assert.deepEqual(road(), [painted, painted]);
    await stopAll(eds);
});

test('a coast too big to carry is undone and redone while sharing, by a short command each editor lays over its own area', async () => {
    const { CARRY_MAX } = await import('../js/revert.js');
    const { engine, eds } = await sessionOf(Area.create('sea', 32, 'flat', 5), 'Ann', 'Bob');
    const [ann, bob] = eds;
    const k = k513;
    edit(ann, bigCoast);
    // (Bob raises the land on the other side meanwhile: his stays through Ann's undo and redo)
    edit(bob, stroke('raise', 280, 160));
    await converge(engine, eds);
    const entry = ann.share.undos.at(-1);
    assert.ok(entry.size > CARRY_MAX && !entry.change && entry.curve, `${entry.size} bytes, too big to carry`);
    const raised = bob.area.heights[k(281, 160)],
        drawn = Float32Array.from(ann.area.heights),
        sent = engine.head;
    assert.ok(raised > 5 && ann.area.heights[k(20, 160)] < 0, 'the sea cut to the west edge, and the raise');
    assert.equal(undo(ann).done, true, 'undone');
    await converge(engine, eds);
    assert.ok(JSON.stringify(engine.log.slice(sent)).length < 4096, 'by a short command');
    for (const ed of eds) {
        assert.deepEqual(ed.area.curves, []);
        assert.equal(ed.area.heights[k(20, 160)], 5, 'the sea gone');
        assert.equal(ed.area.heights[k(281, 160)], raised, "Bob's raise stays");
    }
    assert.equal(redo(ann).done, true, 'redone');
    await converge(engine, eds);
    for (const ed of eds) {
        assert.deepEqual(
            ed.area.curves.map(c => c.id),
            [1],
            'drawn again, as the same curve',
        );
        assert.ok(
            ed.area.heights.every((v, i) => v === drawn[i]),
            'to the same heights',
        );
    }
    assert.equal(undo(ann).done, true, 'undone again');
    await converge(engine, eds);
    for (const ed of eds) assert.deepEqual(ed.area.curves, []);
    await stopAll(eds);
});

test("undoing a big coast while sharing keeps another builder's change to it, and never sends the old one back over it", async () => {
    const { engine, eds } = await sessionOf(Area.create('sea', 32, 'flat', 5), 'Ann', 'Bob');
    const [ann, bob] = eds;
    // Ann draws the coast; Bob makes it narrower: Ann's undo can't take away a coast Bob has changed since.
    edit(ann, bigCoast);
    await converge(engine, eds);
    const id = ann.area.curves[0].id;
    edit(bob, { ...bigCoast, id, width: 60 });
    await converge(engine, eds);
    const bobs = Float32Array.from(bob.area.heights);
    const r = undo(ann);
    await converge(engine, eds);
    assert.match(ann.said.at(-1) ?? '', /others have changed/, `${r.done}: told why`);
    for (const ed of eds) {
        assert.equal(ed.area.curves.length, 1, 'the coast stays');
        assert.equal(ed.area.curves[0].width, 60, "with Bob's width");
        assert.ok(
            ed.area.heights.every((v, i) => v === bobs[i]),
            "and Bob's heights",
        );
    }
    // Ann changes the depth, Bob then the width again: Ann's undo puts back the depth only.
    edit(ann, { ...bigCoast, id, width: 60, depth: 9 });
    await converge(engine, eds);
    edit(bob, { ...bigCoast, id, width: 80, depth: 9 });
    await converge(engine, eds);
    assert.equal(undo(ann).done, true);
    await converge(engine, eds);
    for (const ed of eds) {
        const c = ed.area.curves[0];
        assert.deepEqual([c.id, c.width, c.depth], [id, 80, 6], "Ann's depth undone, Bob's width kept");
    }
    // The same edits as one fresh draw: the heights are what a full cut gives.
    const fresh = Area.create('sea', 32, 'flat', 5);
    applyCommand(fresh, { ...bigCoast, width: 80 });
    assert.ok(
        ann.area.heights.every((v, i) => v === fresh.heights[i]),
        'cut as drawn',
    );
    assert.ok(bob.area.heights.every((v, i) => v === fresh.heights[i]));
    await stopAll(eds);
});

test('undoing the removal of a big coast while sharing puts it back with its id, in its place, in its layer, with the mouths into it', async () => {
    const { CARRY_MAX } = await import('../js/revert.js');
    const { engine, eds } = await sessionOf(Area.create('sea', 32, 'flat', 5), 'Ann', 'Bob');
    const [ann, bob] = eds;
    edit(ann, { type: 'layer', action: 'create', id: 'water', name: 'Water' });
    edit(ann, { ...bigCoast, level: 3.5, layer: 'water' });
    edit(ann, {
        type: 'curve',
        featureKind: 'road',
        anchors: [
            { x: 200, y: 40 },
            { x: 200, y: 280 },
        ],
        width: 6,
        texture: 'dirt',
    });
    edit(ann, {
        type: 'curve',
        featureKind: 'stream',
        anchors: [
            { x: 300, y: 300 },
            { x: 140, y: 300 },
        ],
        width: 4,
        depth: 1,
        level: 4.5,
    });
    await converge(engine, eds);
    // (Bob renames the layer meanwhile: the coast goes back into it under his name)
    edit(bob, { type: 'layer', action: 'rename', id: 'water', name: 'Sea' });
    await converge(engine, eds);
    const drawn = a => a.curves.map(({ bed, water, runs, ...c }) => c),
        before = JSON.stringify(drawn(ann.area)),
        heights = Float32Array.from(ann.area.heights);
    assert.deepEqual(
        ann.area.curves.map(c => c.id),
        [1, 2, 3],
    );
    assert.ok(ann.area.curves[2].mouths?.length, 'the stream has a mouth into the sea');
    edit(ann, { type: 'curveRemove', id: 1 });
    await converge(engine, eds);
    const entry = ann.share.undos.at(-1);
    assert.ok(entry.size > CARRY_MAX && entry.curve, `${entry.size} bytes, too big to carry`);
    for (const ed of eds) {
        assert.deepEqual(
            ed.area.curves.map(c => c.id),
            [2, 3],
        );
        assert.ok(!ed.area.layers[0].items.includes('curve:1'));
    }
    assert.equal(undo(ann).done, true);
    await converge(engine, eds);
    for (const ed of eds) {
        // (as drawn, each with its mouths: their beds and water as the stack lays them again)
        assert.equal(JSON.stringify(drawn(ed.area)), before, 'the same curves, in the same order, with the same mouths');
        assert.ok(
            ed.area.heights.every((v, i) => v === heights[i]),
            'and heights',
        );
        assert.deepEqual([ed.area.layers[0].name, ed.area.layers[0].items.includes('curve:1')], ['Sea', true], 'in its layer');
    }
    await stopAll(eds);
});

test('a dropped connection blocks edits, and the stream resumes from the last command with the pending ones resent', async () => {
    const { engine, eds } = await session('Ann', 'Bob');
    const [ann, bob] = eds;
    edit(ann, stroke('raise', 8, 8));
    await converge(engine, eds);
    // Bob's connection drops; Ann edits meanwhile.
    engine.queues.get(bob.share.pid).on('closed', {});
    assert.equal(bob.share.status, 'offline');
    assert.ok(bob.share.blocked());
    edit(ann, stroke('raise', 14, 8));
    edit(ann, stroke('lower', 16, 10));
    // A change Bob made as it dropped (a drag that ended) waits, and goes when the stream is back.
    edit(bob, stroke('paint', 12, 12, { texture: 'sand', softness: 0 }));
    await settle();
    assert.equal(engine.head, 3, "Bob's waits");
    mock.timers.tick(1000);
    await settle();
    engine.deliver(bob);
    assert.equal(bob.share.status, 'live');
    await converge(engine, eds);
    assert.equal(engine.log.at(-1).by, 'Bob');
    await stopAll(eds);
});

test('a retry the engine took before the connection dropped is deduped, not applied twice', async () => {
    const { engine, eds } = await session('Ann', 'Bob');
    const [ann] = eds;
    const t = engine.transport();
    // The answer to Ann's command is lost: the engine took it, Ann never heard.
    const real = t.command;
    let lost = true;
    ann.share.h.transport.command = (...args) => {
        const r = real(...args);
        if (lost) {
            lost = false;
            return Promise.resolve({ status: 503, body: {} });
        }
        return r;
    };
    edit(ann, stroke('raise', 8, 8));
    await settle();
    assert.equal(engine.head, 1, 'taken');
    assert.equal(ann.share.status, 'offline');
    mock.timers.tick(1000);
    await converge(engine, eds);
    assert.equal(engine.head, 1, 'once');
    await stopAll(eds);
});

test('the settled editor uploads a snapshot; one whose area differs from the save is loaded again', async () => {
    const { engine, eds } = await session('Ann', 'Bob');
    const [ann, bob] = eds;
    edit(ann, stroke('raise', 8, 8));
    edit(bob, stroke('lower', 12, 12));
    await converge(engine, eds);
    mock.timers.tick(1500);
    await settle();
    assert.equal(engine.savedSeq, 2, 'saved at the head, by one of them');
    for (const c of eds) engine.deliver(c);
    // Bob's area goes wrong behind the session's back (a bug): his fingerprint at the save differs, and he loads it again.
    bob.area.heights[100] += 1;
    bob.share.reported = -1;
    await bob.share.report();
    await settle();
    assert.ok(
        bob.said.some(s => /differed/.test(s)),
        `Bob was told: ${bob.said}`,
    );
    await converge(engine, eds);
    assert.equal(bytes(bob.area), engine.saved, "Bob's area is the save's");
    await stopAll(eds);
});

test('leaving saves what the engine has not, and a command the engine refuses is taken back alone', async () => {
    const { engine, eds } = await session('Ann');
    const [ann] = eds;
    const t = ann.share.h.transport;
    const real = t.command;
    t.command = (area, pid, body) =>
        body.cmd.tool === 'lower' ? Promise.resolve({ status: 400, body: { error: 'not a command' } }) : real(area, pid, body);
    edit(ann, stroke('raise', 8, 8));
    const raised = bytes(ann.area);
    edit(ann, stroke('lower', 9, 9));
    await settle();
    assert.equal(bytes(ann.area), raised, 'the refused lower is taken back');
    assert.match(ann.said.at(-1), /wasn't shared/);
    await converge(engine, eds);
    await ann.share.stop();
    assert.equal(engine.savedSeq, 1, 'saved as it left');
    assert.equal(engine.saved, raised);
});

test('a join answered after the editor stopped, or started again, leaves the engine; only the latest join goes on', async () => {
    const start = Area.create('cc', 4, 'flat', 5);
    const engine = new Engine(start);
    const bob = editor(engine, 'Bob');
    const t = bob.share.h.transport;
    const real = t.join;
    // (the engine answers each join when the test says: a slow engine)
    const held = [];
    t.join = (area, by) => new Promise(done => held.push(() => done(real(area, by))));
    // Stopped while joining (another area opened): the place the engine gave it is left, and the session stays off.
    const first = bob.share.start('Bob');
    await bob.share.stop();
    held.shift()();
    assert.equal(await first, false);
    await settle();
    assert.equal(bob.share.status, 'off');
    assert.equal(engine.people.size, 0, 'nobody left behind in the session');
    // Started twice (the area opened again while its first join was on its way): one participant, live.
    const one = bob.share.start('Bob');
    const two = bob.share.start('Bob');
    held.shift()();
    held.shift()();
    assert.deepEqual(await Promise.all([one, two]), [false, true]);
    await settle();
    engine.deliver(bob);
    assert.equal(bob.share.status, 'live');
    assert.deepEqual([...engine.people.keys()], [bob.share.pid], 'only the latest join is in the session');
    await bob.share.stop();
});

test('started again once its first join is in, an editor is in the session once: the first place is left, its stream closed', async () => {
    // (Share pressed as the page joined by itself: the first place stayed in the list for as long as the page was open)
    for (const [until, name] of [
        ['syncing', 'James'],
        ['live', 'Jim'],
        ['live', 'James'],
    ]) {
        const engine = new Engine(Area.create('cc', 4, 'flat', 5));
        const c = editor(engine, 'James');
        const one = c.share.start('James');
        if (until === 'live') {
            await one;
            engine.deliver(c);
        } else while (c.share.status !== until) await Promise.resolve();
        assert.equal(c.share.status, until);
        await c.share.start(name);
        await one;
        await settle();
        engine.deliver(c);
        assert.equal(c.share.status, 'live');
        assert.deepEqual(
            [...engine.people.values()].map(p => [p.pid, p.by]),
            [[c.share.pid, name]],
            `${until}, then ${name}`,
        );
        assert.deepEqual([...engine.queues.keys()], [c.share.pid], 'one stream');
        await c.share.stop();
        assert.equal(engine.people.size, 0);
    }
});

test('a session restarted, or lost, leaves no second place behind for this editor', async () => {
    const { engine, eds } = await session('Ann');
    const [ann] = eds;
    engine.push(ann.share.pid, 'reload', { why: 'you were away too long' });
    engine.deliver(ann);
    await settle();
    engine.deliver(ann);
    assert.deepEqual([...engine.people.keys()], [ann.share.pid]);
    ann.share.h.transport.snapshot = () => Promise.resolve({ status: 500, body: { error: 'disk full' } });
    await ann.share.resync();
    await settle();
    assert.equal(ann.share.status, 'off');
    assert.equal(engine.people.size, 0);
});

test('a new area in this one’s place: what was not sent goes with the old one, and so does undo', async () => {
    const { engine, eds } = await session('Ann');
    const [ann] = eds;
    const raise = x => ({ type: 'stroke', tool: 'raise', radius: 4, points: [{ x, y: 20, dt: 0.5 }] });
    edit(ann, raise(20));
    await settle();
    engine.deliver(ann);
    assert.equal(ann.share.undos.length, 1);
    ann.share.status = 'offline';
    edit(ann, raise(10));
    assert.equal(ann.share.pending.length, 1);
    const flat = Area.create(ann.area.name, 5, 'flat', 7);
    Object.assign(engine, { saved: JSON.stringify(flat.toJSON()), log: [], savedSeq: 0, session: 'new' });
    ann.share.dropped({ status: 409, body: { rejoin: true, replaced: true, error: 'Bob put a new area in the place of this one' } });
    await settle();
    engine.deliver(ann);
    await settle();
    assert.deepEqual([ann.share.status, ann.area.tiles, ann.area.heightAt(10, 20)], ['live', 5, 7]);
    assert.deepEqual([engine.log.length, ann.share.pending.length, ann.share.undos.length], [0, 0, 0]);
    // The new log's numbers begin again: a change that has one reported before is reported, and saved, all the same.
    ann.share.reported = 1;
    await ann.share.resync();
    await settle();
    assert.equal(ann.share.reported, -1);
});

test('an editor tells the engine it is there while it is live, and stops when it leaves or the engine has no such route', async () => {
    const { eds } = await session('Ann', 'Bob');
    const beats = { Ann: 0, Bob: 0 };
    for (const c of eds) {
        await c.share.stop();
        c.share.h.transport.here = () => {
            beats[c.name]++;
            return Promise.resolve({ status: c.name === 'Bob' ? 405 : 200, body: {} });
        };
        await c.share.start(c.name);
        c.share.event('hello', {});
    }
    for (let k = 0; k < 30; k++) {
        mock.timers.tick(2000);
        for (const c of eds) c.share.event('ping', {});
        await settle();
    }
    assert.ok(beats.Ann >= 3, `${beats.Ann} in a minute`);
    assert.equal(beats.Bob, 1, 'an engine from before the route is asked once');
    await stopAll(eds);
    const was = beats.Ann;
    mock.timers.tick(60000);
    await settle();
    assert.equal(beats.Ann, was);
});

test('the event stream is asked for before the area is drawn again (the engine drops one who joined without a stream)', async () => {
    const engine = new Engine(Area.create('cc', 4, 'flat', 5));
    const bob = editor(engine, 'Bob');
    let streaming = null;
    bob.share.h.replace = a => {
        streaming = engine.queues.has(bob.share.pid);
        bob.area = a;
    };
    await bob.share.start('Bob');
    assert.equal(streaming, true);
    await settle();
    engine.deliver(bob);
    assert.equal(bob.share.status, 'live');
    await bob.share.stop();
});

test('fingerprints agree for the same area whatever order its keys were written in, and differ for another', () => {
    const a = Area.create('cc', 3, 'hills', 5);
    applyCommand(a, { type: 'add', list: 'objects', values: [{ id: 1, model: 'x', z: 1, y: 2, x: 3 }] });
    const b = Area.fromJSON(JSON.parse(JSON.stringify(a.toJSON())));
    assert.equal(fingerprint(a), fingerprint(b));
    assert.match(fingerprint(a), /^[0-9a-f]{16}$/);
    b.heights[3] += 0.001;
    assert.notEqual(fingerprint(a), fingerprint(b));
});

test('an invitee the engine lets go stops sharing at once, says why once, and sends nothing more', async () => {
    const { engine, eds } = await session('Ann', 'Bob');
    const [ann, bob] = eds;
    const ended = [];
    bob.share.h.ended = why => ended.push(why);
    const t = bob.share.h.transport;
    let sent = 0;
    const real = t.command;
    t.command = (...args) => {
        sent++;
        return real(...args);
    };
    // Revoked: the engine takes Bob out and says why on his stream.
    engine.push(bob.share.pid, 'removed', { why: "ann revoked your invite to edit ann's cc" });
    engine.deliver(bob);
    assert.equal(bob.share.status, 'off');
    assert.deepEqual(ended, ["ann revoked your invite to edit ann's cc"]);
    edit(bob, stroke('raise', 8, 8));
    await settle();
    assert.equal(sent, 0, 'nothing is sent after');
    assert.equal(ended.length, 1);
    await stopAll([ann]);
});

test('a command refused because the invite lapsed stops sharing, rather than taking one change back', async () => {
    const { eds } = await session('Bob');
    const [bob] = eds;
    const ended = [];
    bob.share.h.ended = why => ended.push(why);
    bob.share.h.transport.command = () =>
        Promise.resolve({ status: 403, body: { error: "your invite to edit ann's cc has ended", ended: true } });
    edit(bob, stroke('raise', 8, 8));
    await settle();
    assert.equal(bob.share.status, 'off');
    assert.deepEqual(ended, ["your invite to edit ann's cc has ended"]);
    assert.ok(!bob.said.some(s => /taken back/.test(s)), 'not "taken back": the session is over');
});

test('a join refused because the invite lapsed says so', async () => {
    const start = Area.create('cc', 4, 'flat', 5);
    const engine = new Engine(start);
    const bob = editor(engine, 'Bob');
    bob.share.h.transport.join = () => Promise.resolve({ status: 403, body: { error: 'ann revoked your invite', ended: true } });
    await assert.rejects(bob.share.start('Bob'), err => err.ended === true && /revoked/.test(err.message));
    assert.equal(bob.share.status, 'off');
});

test('chat: the hello brings what was said, each message once, and say() sends with who said it from the session', async () => {
    const start = Area.create('cc', 4, 'flat', 5);
    const engine = new Engine(start);
    const chat = [];
    let no = 100;
    const bob = editor(engine, 'Bob');
    const heard = [];
    bob.share.h.chat = list => heard.push(...list.map(m => `${m.by}: ${m.text}`));
    bob.share.h.kind = 'agent';
    const t = bob.share.h.transport;
    const join = t.join;
    let kind = null;
    t.join = (area, by, k) => {
        kind = k;
        return join(area, by, k);
    };
    t.chat = (_area, pid, body) => {
        const m = { no: ++no, at: 0, pid, by: engine.people.get(pid).by, kind: 'agent', text: body.text };
        chat.push(m);
        engine.all('chat', m);
        return Promise.resolve({ status: 200, body: { no: m.no } });
    };
    const events = t.events;
    t.events = (area, pid, query, on) => {
        assert.match(query, /&kind=agent/);
        const s = events(area, pid, query, on);
        // (the engine's hello carries the history)
        engine.queues.get(pid)[0][1].chat = [{ no: 7, at: 0, pid: 'pX', by: 'Ann', kind: 'human', text: 'hello?' }];
        return s;
    };
    await bob.share.start('Bob');
    await settle();
    engine.deliver(bob);
    assert.equal(kind, 'agent', 'the join says what kind of participant');
    assert.deepEqual(heard, ['Ann: hello?']);
    assert.deepEqual(await bob.share.say('on it'), { no: 101 });
    engine.deliver(bob);
    // A stream opened again sends the hello's history again: nothing is heard twice.
    engine.all('chat', { no: 7, at: 0, pid: 'pX', by: 'Ann', kind: 'human', text: 'hello?' });
    engine.deliver(bob);
    assert.deepEqual(heard, ['Ann: hello?', 'Bob: on it']);
    assert.equal(bob.share.chat.length, 2);
    await bob.share.stop();
    assert.deepEqual(await bob.share.say('late'), { error: 'not connected to the live session' });
});

test("someone else's command is applied in an editor that draws nothing (no refresh hook)", async () => {
    const { engine, eds } = await session('Ann', 'Bob');
    const [ann, bob] = eds;
    delete bob.share.h.refresh;
    edit(ann, stroke('raise', 8, 8));
    await converge(engine, eds);
    await stopAll([ann, bob]);
});

test("a legacy tile purge in a live session keeps someone else's paint made meanwhile, and its undo is its own", async () => {
    const start = Area.create('imp', 2, 'flat', 5);
    start.palette = ['@import:imp'];
    start.materials.fill(0);
    start.objects = ['0000', '0100'].map((key, n) => ({
        id: n + 1,
        model: `@import:imp:${key}`,
        x: 4 + n,
        y: 4,
        z: 5,
        bearing: 0,
        scale: 1,
        solid: true,
        baked: true,
    }));
    start.nextObjectId = 3;
    const { engine, eds } = await sessionOf(start, 'Ann', 'Bob');
    const [ann, bob] = eds;
    const plan = planPurge(
        ann.area,
        { name: 'imp', available: true, kind: 'surface', tiles: 2, tilesY: 2, keys: ['0000', '0100'] },
        {
            grass: 'grass1',
            scenery: true,
        },
    );
    // Bob paints before Ann's purge reaches the engine: his paint is applied first, and the purge leaves it.
    edit(bob, stroke('paint', 9, 10, { texture: 'dirt', softness: 0 }));
    edit(ann, plan.command);
    await converge(engine, eds);
    const dirt = ann.area.palette.indexOf('dirt'),
        grass = ann.area.palette.indexOf('grass1');
    assert.ok(ann.area.materials.includes(dirt) && ann.area.materials.includes(grass) && !ann.area.materials.includes(0));
    assert.equal(ann.area.objects.length, 0);
    // Ann's undo takes back her purge alone: the picture and the objects back, Bob's paint kept.
    assert.equal(undo(ann).done, true);
    await converge(engine, eds);
    assert.ok(ann.area.materials.includes(dirt) && ann.area.materials.includes(0) && !ann.area.materials.includes(grass));
    assert.equal(bob.area.objects.length, 2);
    await stopAll(eds);
});

test("the Select tool's move and Delete in a live session: at once from two editors, the same everywhere, and each undone alone", async () => {
    const start = Area.create('cc', 4, 'flat', 5);
    start.objects = [1, 2, 3, 4].map(id => ({ id, model: 'rock_a', x: 5 + id * 5, y: 10, z: 5, bearing: 0, scale: 1 }));
    start.nextObjectId = 5;
    start.things = [1, 2].map(id => ({ id, kind: 'waypoint', blueprint: 'nw_waypoint', x: 10 * id, y: 30, bearing: 0 }));
    start.nextThingId = 3;
    const { engine, eds } = await sessionOf(start, 'Ann', 'Bob');
    const [ann, bob] = eds;
    const pick = (c, ...ids) =>
        selectables(c.area, [{ key: 'door:1', kind: 'door', x: 35, y: 35, bearing: 0 }]).filter(s => ids.includes(s.identity));
    // Ann turns two rocks and a waypoint a quarter round; Bob deletes the other two rocks, the other waypoint and an original.
    edit(ann, moveCommand(ann.area, pick(ann, 'object:1', 'object:2', 'thing:1'), { dx: 1, dy: 2, angle: Math.PI / 2 }));
    edit(bob, removeCommand(pick(bob, 'object:3', 'object:4', 'thing:2', 'original:door:1')));
    await converge(engine, eds);
    assert.deepEqual(
        ann.area.objects.map(o => [o.id, o.x, o.y]),
        [
            [1, 23.5, 19.5],
            [2, 23.5, 24.5],
        ],
    );
    assert.deepEqual(ann.area.originals.removed, ['door:1']);
    assert.equal(ann.area.things.length, 1);
    // Each takes back their own, one step each, while the other's stays.
    assert.equal(undo(bob).done, true);
    await converge(engine, eds);
    assert.equal(ann.area.objects.length, 4);
    assert.deepEqual(ann.area.originals.removed, []);
    assert.deepEqual(ann.area.objects.find(o => o.id === 1).x, 23.5, "Ann's move stays");
    assert.equal(undo(ann).done, true);
    await converge(engine, eds);
    assert.equal(bytes(bob.area), bytes(start.constructor.fromJSON(JSON.parse(engine.start))), 'back to the start');
    await stopAll(eds);
});

test('a group move and a delete of one of its members at once: the delete ordered first, every editor ends the same', async () => {
    const start = Area.create('cc', 4, 'flat', 5);
    start.objects = [1, 2, 3, 4].map(id => ({ id, model: 'rock_a', x: 5 + id * 5, y: 10, z: 5, bearing: 0, scale: 1 }));
    start.nextObjectId = 5;
    start.things = [{ id: 1, kind: 'waypoint', blueprint: 'nw_waypoint', x: 30, y: 30, bearing: 0 }];
    start.nextThingId = 2;
    const { engine, eds } = await sessionOf(start, 'Ann', 'Bob');
    const [ann, bob] = eds;
    const ghosts = [{ key: 'door:1', kind: 'door', x: 35, y: 35, bearing: 0 }];
    const pick = (c, ...ids) => selectables(c.area, ghosts).filter(s => ids.includes(s.identity));
    // Bob's delete reaches the engine first; Ann's move of rocks 1-3, the waypoint and the original is applied after it.
    edit(bob, removeCommand(pick(bob, 'object:3', 'thing:1', 'original:door:1')));
    await settle();
    edit(
        ann,
        moveCommand(ann.area, pick(ann, 'object:1', 'object:2', 'object:3', 'thing:1', 'original:door:1'), {
            dx: 1,
            dy: 2,
            angle: Math.PI / 2,
        }),
    );
    await converge(engine, eds);
    assert.deepEqual(
        ann.area.objects.map(o => o.id),
        [1, 2, 4],
    );
    assert.ok(ann.area.objects.find(o => o.id === 1).x !== 10, 'the members still there moved');
    assert.deepEqual(ann.area.originals.removed, ['door:1']);
    assert.equal(ann.area.originals.moved['door:1'], undefined, 'a removed original is not moved back in');
    // Ann's undo takes back her move of what was left; Bob's undo puts his three back.
    assert.equal(undo(ann).done, true);
    await converge(engine, eds);
    assert.equal(ann.area.objects.find(o => o.id === 1).x, 10);
    assert.equal(undo(bob).done, true);
    await converge(engine, eds);
    assert.equal(bytes(ann.area), bytes(Area.fromJSON(JSON.parse(engine.start))), 'back to the start');
    await stopAll(eds);
});

test("a group move ordered first, then someone's delete of one of its members: the same everywhere, and each undone alone", async () => {
    const start = Area.create('cc', 4, 'flat', 5);
    start.objects = [1, 2, 3].map(id => ({ id, model: 'rock_a', x: 5 + id * 5, y: 10, z: 5, bearing: 0, scale: 1 }));
    start.nextObjectId = 4;
    const { engine, eds } = await sessionOf(start, 'Ann', 'Bob');
    const [ann, bob] = eds;
    // Both at once, before seeing each other's: Ann's move goes first, Bob's delete after it.
    edit(ann, moveCommand(ann.area, selectables(ann.area), { dx: 0, dy: 4 }));
    edit(bob, removeCommand(selectables(bob.area).filter(s => s.identity === 'object:2')));
    await converge(engine, eds);
    assert.deepEqual(
        ann.area.objects.map(o => [o.id, o.y]),
        [
            [1, 14],
            [3, 14],
        ],
    );
    // Ann's undo can't take back rock 2, gone by then; Bob's puts it back where he deleted it, moved.
    assert.equal(undo(ann).done, true);
    await converge(engine, eds);
    assert.equal(undo(bob).done, true);
    await converge(engine, eds);
    assert.deepEqual(
        bob.area.objects.map(o => [o.id, o.y]),
        [
            [1, 10],
            [2, 14],
            [3, 10],
        ],
    );
    await stopAll(eds);
});

test('a lake and a coast drawn at once in a live session end the same for both; undo takes back only your own', async () => {
    const { engine, eds } = await session('Ann', 'Bob');
    const [ann, bob] = eds;
    const flat = ann.area.heights.slice();
    edit(ann, {
        type: 'curve',
        featureKind: 'stream',
        shape: 'lake',
        anchors: [
            { x: 6, y: 6 },
            { x: 18, y: 6 },
            { x: 18, y: 18 },
            { x: 6, y: 18 },
        ],
        depth: 2,
        bank: 3,
        profile: 'steep',
        level: 5,
    });
    edit(bob, {
        type: 'curve',
        featureKind: 'stream',
        shape: 'coast',
        anchors: [
            { x: 28, y: 4 },
            { x: 28, y: 36 },
        ],
        width: 8,
        bank: 3,
        depth: 3,
        sea: 'right',
    });
    await converge(engine, eds);
    assert.deepEqual(
        ann.area.curves.map(c => c.shape),
        ['lake', 'coast'],
    );
    assert.equal(canonical(ann.area.toJSON()), canonical(bob.area.toJSON()));
    assert.ok(ann.area.water.length > 0, "the lake's water");
    // Bob takes his coast back; Ann's lake stays, for both.
    assert.equal(undo(bob).done, true);
    await converge(engine, eds);
    for (const ed of eds) {
        assert.deepEqual(
            ed.area.curves.map(c => c.shape),
            ['lake'],
        );
        const k = 16 * ed.area.nx + Math.round(32 / 0.625);
        assert.equal(ed.area.heights[k], flat[k], 'the coast gone');
    }
    await stopAll(eds);
});

test('saved groups in a live session: made at once by two editors from the same object, the same everywhere', async () => {
    const start = Area.create('cc', 4, 'flat', 5);
    start.objects = [1, 2, 3].map(id => ({ id, model: 'rock_a', x: 5 + id * 5, y: 10, z: 5, bearing: 0, scale: 1 }));
    start.nextObjectId = 4;
    start.things = [{ id: 1, kind: 'door', blueprint: 'door_a', x: 30, y: 30, bearing: 0 }];
    start.nextThingId = 2;
    const { engine, eds } = await sessionOf(start, 'Ann', 'Bob');
    const [ann, bob] = eds;
    // Both group rock 2 at once, with the same id by chance: whichever is ordered second gets what is left, or nothing.
    edit(ann, { type: 'group', action: 'create', id: 'g1', name: 'House', members: ['object:1', 'object:2', 'thing:1'] });
    edit(bob, { type: 'group', action: 'create', id: 'g1', name: 'Rocks', members: ['object:2', 'object:3'] });
    await converge(engine, eds);
    assert.deepEqual(ann.area.groups, bob.area.groups);
    assert.equal(bytes(ann.area), bytes(bob.area));
    assert.equal(ann.area.groups.length, 1, 'rock 3 alone is no group');
    // Bob renames it while Ann deletes its door: both stay, the door out of it.
    const { id, name: made } = ann.area.groups[0];
    edit(bob, { type: 'group', action: 'rename', id, name: 'Inn' });
    edit(ann, removeCommand(selectables(ann.area).filter(s => s.identity === 'thing:1')));
    await converge(engine, eds);
    assert.equal(bytes(ann.area), bytes(bob.area));
    assert.equal(bob.area.groups[0].name, 'Inn');
    assert.equal(bob.area.groups[0].members.includes('thing:1'), false);
    // Ann's undo puts the door back into its group in every editor; Bob's takes back only his rename.
    assert.equal(undo(ann).done, true);
    await converge(engine, eds);
    assert.ok(bob.area.groups[0].members.includes('thing:1'), 'the door is a member again');
    assert.equal(undo(bob).done, true);
    await converge(engine, eds);
    assert.equal(bytes(ann.area), bytes(bob.area));
    assert.equal(ann.area.groups[0].name, made, 'the name it was made with');
    await stopAll(eds);
});

test('a group moved by one editor while another ungroups it and deletes a member: the same everywhere', async () => {
    const start = Area.create('cc', 4, 'flat', 5);
    start.objects = [1, 2, 3].map(id => ({ id, model: 'rock_a', x: 5 + id * 5, y: 10, z: 5, bearing: 0, scale: 1 }));
    start.nextObjectId = 4;
    start.groups = [{ id: 'g', name: 'Rocks', members: ['object:2', 'object:1', 'object:3'] }];
    const { engine, eds } = await sessionOf(start, 'Ann', 'Bob');
    const [ann, bob] = eds;
    const list = selectables(ann.area).sort(
        (p, q) => start.groups[0].members.indexOf(p.identity) - start.groups[0].members.indexOf(q.identity),
    );
    edit(ann, moveCommand(ann.area, list, { dx: 0, dy: 2, angle: Math.PI / 2, pivot: { x: list[0].x, y: list[0].y } }));
    edit(bob, removeCommand(selectables(bob.area).filter(s => s.identity === 'object:3')));
    edit(bob, { type: 'group', action: 'ungroup', id: 'g' });
    await converge(engine, eds);
    assert.equal(bytes(ann.area), bytes(bob.area));
    assert.deepEqual(ann.area.groups, []);
    assert.deepEqual(
        ann.area.objects.map(o => [o.id, o.x, o.y]),
        [
            [1, 15, 7],
            [2, 15, 12],
        ],
        'turned round rock 2, its first member',
    );
    await stopAll(eds);
});

test("an undo doesn't put back a group whose member someone has grouped since: their group stays, and their undo works", async () => {
    const start = Area.create('cc', 4, 'flat', 5);
    start.objects = [1, 2].map(id => ({ id, model: 'rock_a', x: 5 + id * 5, y: 10, z: 5, bearing: 0, scale: 1 }));
    start.nextObjectId = 3;
    start.things = [{ id: 1, kind: 'door', blueprint: 'door_a', x: 30, y: 30, bearing: 0 }];
    start.nextThingId = 2;
    start.groups = [{ id: 'g', name: 'G', members: ['object:1', 'thing:1'] }];
    const { engine, eds } = await sessionOf(start, 'Ann', 'Bob');
    const [ann, bob] = eds;
    // Ann deletes rock 1: G is left with one, so ends. Bob then groups the door with rock 2.
    edit(ann, removeCommand(selectables(ann.area).filter(s => s.identity === 'object:1')));
    await converge(engine, eds);
    assert.deepEqual(bob.area.groups, []);
    edit(bob, { type: 'group', action: 'create', id: 'h', name: 'H', members: ['thing:1', 'object:2'] });
    await converge(engine, eds);
    // Ann's undo brings rock 1 back, but not G: the door is H's now.
    assert.equal(undo(ann).done, true);
    await converge(engine, eds);
    assert.equal(bytes(ann.area), bytes(bob.area));
    assert.equal(bob.area.objects.length, 2, 'rock 1 back');
    assert.deepEqual(bob.area.groups, [{ id: 'h', name: 'H', members: ['thing:1', 'object:2'] }]);
    // And the same after an ungroup and a regroup: Ann ungroups H, Bob groups the door with rock 1, Ann's undo leaves Bob's.
    edit(ann, { type: 'group', action: 'ungroup', id: 'h' });
    await converge(engine, eds);
    edit(bob, { type: 'group', action: 'create', id: 'k', name: 'K', members: ['thing:1', 'object:1'] });
    await converge(engine, eds);
    assert.equal(undo(ann).done, true);
    await converge(engine, eds);
    assert.equal(bytes(ann.area), bytes(bob.area));
    assert.deepEqual(
        bob.area.groups.map(g => g.id),
        ['k'],
    );
    assert.equal(undo(bob).done, true);
    await converge(engine, eds);
    assert.deepEqual(ann.area.groups, [], "Bob's undo takes his group away");
    await stopAll(eds);
});

test('a turned or mirrored texture painted by one editor reaches the other as its own texture', async () => {
    const { engine, eds } = await session('Ann', 'Bob');
    const [ann, bob] = eds;
    edit(ann, stroke('paint', 9, 10, { texture: 'rootyRoad~90m', softness: 0 }));
    edit(bob, stroke('paint', 9, 20, { texture: 'rootyRoad~270', softness: 0 }));
    await converge(engine, eds);
    for (const c of eds) {
        assert.equal(c.area.textureAt(10, 10), 'rootyRoad~90m', c.name);
        assert.equal(c.area.textureAt(10, 20), 'rootyRoad~270', c.name);
    }
    await stopAll(eds);
});

test('a size given to a thing reaches the other editors, and its undo too', async () => {
    const { engine, eds } = await session('Ann', 'Bob');
    const [ann, bob] = eds;
    edit(ann, {
        type: 'add',
        list: 'things',
        values: [{ id: ann.area.nextThingId, kind: 'creature', blueprint: 'nw_goblina', x: 3, y: 3, bearing: 0 }],
    });
    await converge(engine, eds);
    const id = ann.area.things[0].id;
    edit(ann, { type: 'set', changes: [{ path: ['things', { id }, 'scale'], value: 0.4 }] });
    await converge(engine, eds);
    assert.equal(bob.area.things[0].scale, 0.4);
    edit(bob, { type: 'set', changes: [{ path: ['things', { id }, 'scale'] }] });
    await converge(engine, eds);
    assert.ok(!('scale' in ann.area.things[0]));
    await stopAll(eds);
});

test('a size and tilt given to an original reach the other editors, and their undo too', async () => {
    const { engine, eds } = await session('Ann', 'Bob');
    const [ann, bob] = eds;
    const key = 'Placeable List:0:chest';
    edit(ann, { type: 'set', changes: [{ path: ['originals', 'edited', key], value: { scale: 2.5, pitch: 0.3 } }] });
    await converge(engine, eds);
    assert.deepEqual(bob.area.originals.edited[key], { scale: 2.5, pitch: 0.3 });
    assert.equal(undo(ann).done, true);
    await converge(engine, eds);
    assert.equal(bob.area.originals.edited[key], undefined);
    await stopAll(eds);
});

test('a raise given to a thing reaches the other editors, beside a move one of them makes at once', async () => {
    const { engine, eds } = await session('Ann', 'Bob');
    const [ann, bob] = eds;
    edit(ann, {
        type: 'add',
        list: 'things',
        values: [{ id: ann.area.nextThingId, kind: 'waypoint', blueprint: '', x: 3, y: 3, bearing: 0 }],
    });
    await converge(engine, eds);
    const id = ann.area.things[0].id;
    edit(ann, { type: 'set', changes: [{ path: ['things', { id }, 'raise'], value: 2.5 }] });
    edit(bob, { type: 'moveMany', things: [{ id, x: 5, y: 3 }] });
    await converge(engine, eds);
    for (const e of eds) assert.deepEqual([e.area.things[0].raise, e.area.things[0].x], [2.5, 5]);
    edit(bob, { type: 'set', changes: [{ path: ['things', { id }, 'raise'] }] });
    await converge(engine, eds);
    assert.ok(!('raise' in ann.area.things[0]));
    await stopAll(eds);
});
