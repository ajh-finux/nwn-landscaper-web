// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict';
import test from 'node:test';
import './browser.js';

const { Area } = await import('../js/area.js');
const { CanvasDocument } = await import('../js/canvas-document.js');
const { ParticipantHistory } = await import('../js/participant-history.js');

const terrain = (x, y) => ({ type: 'terrain', tool: 'raise', radius: 1, strength: 1, points: [{ x, y, dt: 0.1 }] });
const fixture = () => {
    const a = Area.create('history', 3, 'flat', 0);
    return { a, doc: new CanvasDocument(a), history: new ParticipantHistory() };
};
const undo = { type: 'undo' },
    redo = { type: 'redo' };

test('authenticated participants undo and redo only their own disjoint terrain', () => {
    const { a, doc, history } = fixture();
    history.run(doc, 'alice', terrain(5, 5));
    const alice = a.heightAt(5, 5);
    history.run(doc, 'bob', terrain(20, 20));
    const bob = a.heightAt(20, 20);
    assert.ok(alice > 0 && bob > 0);
    assert.throws(() => history.run(doc, 'stranger', undo), /of your own/);
    const result = history.run(doc, 'alice', undo);
    assert.ok(result.changed && result.patch);
    assert.equal(a.heightAt(5, 5), 0);
    assert.equal(a.heightAt(20, 20), bob);
    history.run(doc, 'alice', redo);
    assert.equal(a.heightAt(5, 5), alice);
    assert.equal(a.heightAt(20, 20), bob);
});

test('overlapping terrain undo is refused atomically and cannot consume the receipt', () => {
    const { a, doc, history } = fixture();
    history.run(doc, 'alice', terrain(5, 5));
    history.run(doc, 'bob', terrain(5, 5));
    const before = structuredClone(a.toJSON({ exactObjects: true }));
    a.settle(a.undoStack.at(-1));
    const undoStack = structuredClone(a.undoStack);
    assert.throws(() => history.run(doc, 'alice', undo), /overlap/);
    assert.deepEqual(a.toJSON({ exactObjects: true }), before);
    assert.deepEqual(a.undoStack, undoStack);
    history.run(doc, 'bob', undo);
    history.run(doc, 'alice', undo);
    assert.equal(a.heightAt(5, 5), 0);
});

test('coupled metadata changes are atomic, preserve exact object identity and reject stale undo', () => {
    const { a, doc, history } = fixture();
    a.objects = [{ id: 7, model: 'house', x: 5.123456789, y: 5, z: 0, bearing: 0, scale: 1 }];
    a.nextObjectId = 8;
    const original = structuredClone(a.objects);
    history.run(doc, 'alice', { type: 'move', identity: 'object:7', x: 10, y: 10 });
    history.run(doc, 'bob', terrain(20, 20));
    const before = structuredClone(a.toJSON({ exactObjects: true }));
    assert.throws(() => history.run(doc, 'alice', undo), /atomic/);
    assert.deepEqual(a.toJSON({ exactObjects: true }), before);
    history.run(doc, 'bob', undo);
    history.run(doc, 'alice', undo);
    assert.deepEqual(a.objects, original);
    assert.equal(a.nextObjectId, 8);
    history.run(doc, 'alice', redo);
    assert.equal(a.objects[0].x, 10);
});

test('new own edits discard only own redo; oversized edit is a barrier', () => {
    const { a, doc, history } = fixture();
    history.run(doc, 'alice', terrain(5, 5));
    history.run(doc, 'bob', terrain(20, 20));
    history.run(doc, 'alice', undo);
    history.run(doc, 'bob', undo);
    history.run(doc, 'alice', terrain(10, 10));
    assert.throws(() => history.run(doc, 'alice', redo), /of your own/);
    history.run(doc, 'bob', redo);
    assert.ok(a.heightAt(20, 20) > 0);
    const small = new ParticipantHistory({ budget: 1 });
    assert.match(small.run(doc, 'alice', terrain(5, 5)).historyWarning, /budget/);
    assert.throws(() => small.run(doc, 'alice', undo), /of your own/);
});
