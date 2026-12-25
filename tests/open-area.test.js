// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { engine } from './browser.js';

const { Area } = await import('../js/area.js');
const { editsFor, edit, editLog, replayEdits } = await import('../js/edits.js');
const save = await import('../js/save.js');
const { openAreaSnapshot: read, isCurrentAreaSnapshot: current } = save;
let area = null, draft = false, live = false, locked = false;
const me = { team: true, user: 'builder' };
save.initSave({
    area: () => area, me: () => me, draft: () => draft, live: () => live, readOnly: () => locked,
    session: () => Object.freeze({ status: 'live', version: 'shared', seq: 3, saved: 2, pending: 1, waiting: 0 }),
    editHead: a => a === area ? editLog().at(-1) : undefined,
});
await save.loadCopies();

test('only the host’s exact open instance can revalidate its frozen observation', async () => {
    assert.equal(read(), null);
    area = Area.create('wide-west', 2, 'flat');
    editsFor(area);
    assert.equal(read().revision, null);
    assert.equal(read().dirty, null);
    assert(!current(read()));
    assert(await save.saveNew(area, false));
    const calls = engine.log.length;
    const snapshot = read();
    assert.deepEqual(snapshot, {
        name: area.name, created: area.created, revision: engine.version(area.name), stale: false,
        draft: false, dirty: false, live: false, session: null, locallyVerified: true,
    });
    assert(Object.isFrozen(snapshot));
    assert(current(snapshot));
    assert(!current({ ...snapshot }));
    for (const change of [() => draft = true, () => live = true, () => locked = true, () => me.user = 'other']) {
        change();
        if (live) {
            assert.equal(read().session.version, 'shared');
            assert(Object.isFrozen(read().session));
            assert(read().dirty);
        }
        assert(!current(snapshot));
        assert(!current(read()));
        draft = live = locked = false;
        me.user = 'builder';
    }
    assert.equal(engine.log.length, calls);
    area = Area.fromJSON(area.toJSON());
    assert.equal(read().revision, null);
    assert(!current(snapshot));
    area = await save.loadArea(area.name);
    assert(!current(snapshot));
    assert(current(read()));
    const loaded = read();
    const actualVersion = engine.version;
    try {
        engine.version = () => '';
        area = await save.loadArea(area.name);
        assert.equal(read().revision, null, 'a missing header must not reuse the name cache');
        assert(!current(read()));
    } finally {
        engine.version = actualVersion;
    }
    area = await save.loadArea(area.name);
    assert(!current(loaded));
    assert(current(read()));
    save.noteVersion(area.name, 'newer');
    assert(read().stale);
    assert(!current(loaded));
    assert(!current(read()));
    area.canvas = {};
    assert.equal(read(), null);
});

test('pending saves, drafts, undo and redo never borrow the previous acknowledgement', async () => {
    area = Area.create('look', 2, 'flat');
    editsFor(area, { keepStart: true });
    assert(await save.saveNew(area, false));
    const first = read();
    draft = true;
    assert.equal(read().draft, true);
    assert(!current(first));
    draft = false;
    const key = 'Creature List:0:gob';
    edit(area, { type: 'set', changes: [{ path: ['originals', 'edited', key], value: { scale: 0.4 } }] });
    assert(read().dirty);
    assert(!current(first));
    save.holdSaves(area.name);
    save.saveSoon();
    assert(read().dirty);
    save.releaseSaves(false);
    assert.equal(read().revision, first.revision);
    assert(read().dirty);
    const saving = save.flushSave();
    assert(read().dirty);
    await saving;
    const next = read();
    assert(current(next));
    assert(!current(first));
    assert.notEqual(next.revision, first.revision);
    assert.equal(next.revision, engine.version(area.name));
    assert(edit(area, { type: 'undo' }).done);
    assert(!current(next));
    assert(edit(area, { type: 'redo' }).done);
    assert(read().dirty);
    assert.deepEqual(replayEdits(), { same: true, commands: 3, differ: [], open: false });
    engine.failSaves = true;
    save.saveSoon();
    await save.flushSave();
    assert(read().dirty);
    assert(!current(read()));
    area = save.openCopy(area.name);
    assert.equal(read().revision, null);
    assert(read().dirty);
    engine.failSaves = false;
});

test('an engine version alone cannot establish an imported area’s missing identity', async () => {
    const legacy = Area.create('legacy', 2, 'flat');
    legacy.created = null;
    engine.areas.set(legacy.name, JSON.stringify(legacy));
    area = await save.loadArea(legacy.name);
    editsFor(area);
    assert.equal(read().created, null);
    assert.equal(read().revision, engine.version(area.name));
    assert(!current(read()));
});
