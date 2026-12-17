// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Samples of an area, and a number for each, read as a Map or a Set reads (get, has, size, and in the order added: keys,
// entries, values), over arrays the area's size: a lake's or a coast's bed may be most of a canvas, millions of samples, which
// a Map or a Set takes seconds to build. Added to, never taken from.

/** Samples `0` to `n - 1`, each with a number (not NaN), as a Map. */
export class SampleMap {
    constructor(n) {
        this.v = new Float64Array(n).fill(Number.NaN);
        this.list = [];
    }

    set(k, d) {
        if (Number.isNaN(this.v[k])) this.list.push(k);
        this.v[k] = d;
        return this;
    }

    get(k) {
        const d = this.v[k];
        return Number.isNaN(d) ? undefined : d;
    }

    has(k) {
        const d = this.v[k];
        return d !== undefined && !Number.isNaN(d);
    }

    get size() {
        return this.list.length;
    }

    keys() {
        return this.list[Symbol.iterator]();
    }

    *values() {
        for (const k of this.list) yield this.v[k];
    }

    *entries() {
        for (const k of this.list) yield [k, this.v[k]];
    }

    [Symbol.iterator]() {
        return this.entries();
    }

    forEach(fn) {
        for (const k of this.list) fn(this.v[k], k, this);
    }
}

/** Samples `0` to `n - 1`, as a Set. `ascending`: them as a list, when they were added in order (else null). */
export class SampleSet {
    constructor(n) {
        this.mask = new Uint8Array(n);
        this.list = [];
        this.inOrder = true;
    }

    add(k) {
        if (this.mask[k]) return this;
        if (this.list.length && k < this.list.at(-1)) this.inOrder = false;
        this.mask[k] = 1;
        this.list.push(k);
        return this;
    }

    has(k) {
        return this.mask[k] === 1;
    }

    get size() {
        return this.list.length;
    }

    get ascending() {
        return this.inOrder ? this.list : null;
    }

    keys() {
        return this.list[Symbol.iterator]();
    }

    values() {
        return this.list[Symbol.iterator]();
    }

    [Symbol.iterator]() {
        return this.list[Symbol.iterator]();
    }

    forEach(fn) {
        for (const k of this.list) fn(k, k, this);
    }
}
