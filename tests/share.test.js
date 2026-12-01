// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Share live (share.js) against a fake engine that orders commands as the real one does (nwn-landscaper's
// src/serve/session.rs) and hands each editor its events when the test says: editors that edit at once, a command applied
// before someone's pending ones, echoes, undo's rules, a dropped connection, a save and a resync. Every editor must end with
// the same area, byte for byte, and the same as the log replayed onto the area as it began.

import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import './browser.js';

const { Area } = await import('../js/area.js');
const { applyCommand, startCommand, extendStroke, endCommand, counters } = await import('../js/commands.js');
const { Share, fingerprint, canonical } = await import('../js/share.js');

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
    const start = Area.create('cc', 4, 'flat', 5);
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

test('undo while shared takes back only your own latest change, in the log, and only what everyone has', async () => {
    const { engine, eds } = await session('Ann', 'Bob');
    const [ann, bob] = eds;
    edit(ann, stroke('raise', 8, 8));
    await converge(engine, eds);
    edit(bob, stroke('lower', 12, 12));
    await converge(engine, eds);
    // The latest is Bob's: Ann's undo is refused, with a reason.
    assert.equal(ann.share.undoRedo(ann.area, { type: 'undo' }).done, false);
    assert.match(ann.said.at(-1), /only your own latest change: the latest is Bob's/);
    assert.equal(engine.head, 2, 'nothing sent');
    // Bob's is: sent as a command, applied by everyone when it comes back.
    const lowered = bytes(bob.area);
    bob.share.undoRedo(bob.area, { type: 'undo' });
    assert.ok(bob.share.blocked(), 'edits wait for it');
    assert.equal(bytes(bob.area), lowered, 'not applied before it comes back');
    await converge(engine, eds);
    assert.equal(engine.log.at(-1).cmd.type, 'undo');
    assert.ok(!bob.share.blocked());
    // Now Ann's raise is the latest step: hers to undo; then Bob's redo is refused (the redo would be hers).
    ann.share.undoRedo(ann.area, { type: 'undo' });
    await converge(engine, eds);
    bob.share.undoRedo(bob.area, { type: 'redo' });
    assert.match(bob.said.at(-1), /latest is Ann's/);
    ann.share.undoRedo(ann.area, { type: 'redo' });
    await converge(engine, eds);
    assert.deepEqual(
        engine.log.map(x => x.cmd.type),
        ['stroke', 'stroke', 'undo', 'undo', 'redo'],
    );
    // An undo that someone else's command beat to the engine is refused there, and nothing changes.
    edit(ann, stroke('raise', 20, 20));
    await converge(engine, eds);
    edit(bob, stroke('lower', 5, 5));
    ann.share.undoRedo(ann.area, { type: 'undo' });
    await settle();
    assert.match(ann.said.at(-1), /someone changed the area just before/);
    assert.ok(!ann.share.undoing && !ann.share.blocked());
    await converge(engine, eds);
    await stopAll(eds);
});

test('a command from before an editor joined is out of undo reach for everyone', async () => {
    const { engine, eds } = await session('Ann');
    const [ann] = eds;
    edit(ann, stroke('raise', 8, 8));
    await converge(engine, eds);
    // Ann's snapshot saves the area at 1; Bob joins from it, so his undo history starts at 1.
    mock.timers.tick(1500);
    await settle();
    assert.equal(engine.savedSeq, 1, 'Ann uploaded a snapshot');
    const bob = editor(engine, 'Bob');
    await bob.share.start('Bob');
    await settle();
    engine.deliver(bob);
    engine.deliver(ann);
    assert.equal(ann.share.floor, 1);
    ann.share.undoRedo(ann.area, { type: 'undo' });
    assert.match(ann.said.at(-1), /someone joined the session after it/);
    await stopAll([ann, bob]);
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
