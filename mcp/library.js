// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// What the engine offers to build with, as the editor reads it: the texture library (and each texture's colour, from its
// swatch, for the map), the placeables and their models' bases, and the blueprints of things. Read once and kept.

import { kindsOf } from '../js/ambience.js';
import { baseOf } from '../js/footing.js';
import { padShape } from '../js/pads.js';
import { decodePng } from './png.js';

/** Models asked of the engine at once, for their sizes. */
const SIZES_AT_ONCE = 12;

export class Library {
    /** `engine`: engineAt()'s. */
    constructor(engine) {
        this.engine = engine;
        this.catalog = null;
        this.colours = new Map();
        this.placeables = null;
        this.thingKinds = null;
        this.bases = new Map();
        this.models = new Map();
        this.sizes = new Map();
        this.blueprints = new Map();
        this.states = new Map();
    }

    /** Model `model` as the engine gives it (`/api/model`: its triangles, texture groups, `min`, `max`, `fixed`), or null when
     *  it has none. Asked once a model. */
    async model(model) {
        if (!this.models.has(model))
            this.models.set(
                model,
                this.engine.get(`/api/model/${encodeURIComponent(model)}`).then(r => (r.status === 200 ? r.body : null)),
            );
        return this.models.get(model);
    }

    /** The sizes of `models` as they are made: a Map of each one's `[east, north, up]` metres, at bearing 0 and scale 1; null for one
     *  the engine can't give. Asked once a model, a few at a time. */
    async sizesOf(models) {
        const want = [...new Set(models)].filter(m => m && !this.sizes.has(m));
        const next = async () => {
            for (let m = want.pop(); m; m = want.pop()) {
                const r = await this.engine.get(`/api/model/${encodeURIComponent(m)}`);
                const { min, max } = r.status === 200 ? r.body : {};
                // (one refused for good is kept as none; one the engine failed on is asked for again)
                if (r.status < 500) this.sizes.set(m, min && max ? max.map((v, k) => Math.round((v - min[k]) * 10) / 10) : null);
            }
        };
        await Promise.all(Array.from({ length: SIZES_AT_ONCE }, next));
        return new Map(models.map(m => [m, this.sizes.get(m) ?? null]));
    }

    /** The model a placeable's or door's blueprint is drawn as, or null. Asked once a blueprint. */
    async blueprintModel(kind, resref) {
        const key = `${kind}:${resref}`;
        if (!this.blueprints.has(key))
            this.blueprints.set(
                key,
                this.engine.get(`/api/blueprint-model?kind=${kind}&resref=${encodeURIComponent(resref)}`).then(r => {
                    if (r.status !== 200) return null;
                    this.states.set(key, r.body);
                    return r.body.model || null;
                }),
            );
        return this.blueprints.get(key);
    }

    /** What the engine says of a placeable's or door's blueprint besides its model: `{ state, static }` (emitters.js's stateOf). */
    async blueprintState(kind, resref) {
        await this.blueprintModel(kind, resref);
        return this.states.get(`${kind}:${resref}`);
    }

    /** The texture library's catalog: [{ id, name, category, swatch, ... }]. */
    async textures() {
        if (!this.catalog) {
            const r = await this.engine.get('/textures/catalog.json');
            this.catalog = r.status === 200 ? (r.body.textures ?? []) : [];
        }
        return this.catalog;
    }

    /** The particle pack's kinds (ambience.js kindsOf); [] when the engine has no pack. Asked until it answers with some. */
    async particles() {
        if (!this.kinds?.length) {
            const r = await this.engine.get('/api/particles');
            this.kinds = r.status === 200 ? kindsOf(r.body) : [];
        }
        return this.kinds;
    }

    /** The mean colour (RGB) of every texture in `ids`, read from their swatches. */
    async coloursOf(ids) {
        const byId = new Map((await this.textures()).map(t => [t.id, t]));
        await Promise.all(
            ids
                .filter(id => !this.colours.has(id))
                .map(async id => {
                    this.colours.set(id, guess(id));
                    const t = byId.get(id);
                    if (!t?.swatch) return;
                    try {
                        const res = await this.engine.raw(`/textures/${encodeURIComponent(t.swatch)}`);
                        if (res.ok) this.colours.set(id, mean(decodePng(new Uint8Array(await res.arrayBuffer()))));
                    } catch {
                        /* a swatch that isn't a PNG it reads: the guess stays */
                    }
                }),
        );
        return id => this.colours.get(id) ?? guess(id);
    }

    /** The mean colour (sRGB) of game texture `name` (a model's), or null when the engine can't give it. `size`: read from a copy
     *  that small (its longest side), for many at once. */
    async textureColour(name, size) {
        try {
            const res = await this.engine.raw(`/api/texture/${encodeURIComponent(name)}${size ? `?size=${size}` : ''}`);
            return res.ok ? mean(decodePng(new Uint8Array(await res.arrayBuffer()))).map(Math.round) : null;
        } catch {
            return null;
        }
    }

    /** The game's and haks' surface textures whose names hold `q`: [{ name, source }], at most `limit`; `cut`: only cut-out ones. */
    async gameTextures(q, limit, cut) {
        const r = await this.engine.get(`/api/game-textures?q=${encodeURIComponent(q)}&limit=${limit}${cut ? '&cut=1' : ''}`);
        return r.status === 200 ? (r.body.textures ?? []) : [];
    }

    /** placeables.2da's rows with a model: [{ row, label, name, model, source }]. */
    async placeableList() {
        if (!this.placeables) {
            const r = await this.engine.get('/api/placeables');
            this.placeables = (r.status === 200 ? (r.body.placeables ?? []) : []).filter(p => p.source !== null);
        }
        return this.placeables;
    }

    /** The placeable row whose model is `model`, or undefined. */
    async placeable(model) {
        return (await this.placeableList()).find(p => p.model === model);
    }

    /** The names of the fields a thing of `kind` takes over its blueprint's, as the export allows them; null when the engine
     *  doesn't say. */
    async thingFields(kind) {
        if (!this.thingKinds) {
            const r = await this.engine.get('/api/things-meta');
            this.thingKinds = (r.status === 200 && r.body.kinds) || null;
        }
        return this.thingKinds?.find(k => k.kind === kind)?.fields?.map(f => f.label) ?? null;
    }

    /** Model `model`'s pad (pads.js padShape): `{ outline, door }`, what the ground under it is levelled under and to, or null
     *  when it has no base. Throws when the engine has no such model. */
    async pad(model) {
        this.pads ??= new Map();
        if (!this.pads.has(model))
            this.pads.set(
                model,
                (async () => {
                    const r = await this.engine.get(`/api/model/${encodeURIComponent(model)}`);
                    if (r.status !== 200) throw new Error(`no model ${model}: list_placeables names the ones there are`);
                    return padShape(r.body);
                })(),
            );
        try {
            return await this.pads.get(model);
        } catch (err) {
            this.pads.delete(model);
            throw err;
        }
    }

    /** Model `model`'s base (footing.js baseOf): what it stands on. Throws when the engine has no such model. */
    async base(model) {
        if (!this.bases.has(model)) {
            this.bases.set(
                model,
                (async () => {
                    const r = await this.engine.get(`/api/model/${encodeURIComponent(model)}`);
                    if (r.status !== 200) throw new Error(`no model ${model}: list_placeables names the ones there are`);
                    return baseOf(r.body);
                })(),
            );
        }
        try {
            return await this.bases.get(model);
        } catch (err) {
            this.bases.delete(model);
            throw err;
        }
    }
}

/** A picture's mean colour, its transparent pixels left out. */
function mean({ rgba }) {
    const sum = [0, 0, 0];
    let n = 0;
    for (let k = 0; k < rgba.length; k += 4) {
        if (rgba[k + 3] < 128) continue;
        sum[0] += rgba[k];
        sum[1] += rgba[k + 1];
        sum[2] += rgba[k + 2];
        n++;
    }
    return n ? sum.map(v => v / n) : [128, 128, 128];
}

/** A colour for a texture whose swatch can't be read: from words in its id, else grey. */
function guess(id) {
    const s = id.toLowerCase();
    for (const [word, c] of [
        ['grass', [86, 110, 52]],
        ['snow', [225, 228, 235]],
        ['sand', [196, 176, 130]],
        ['dirt', [110, 86, 60]],
        ['mud', [80, 66, 50]],
        ['rock', [110, 106, 100]],
        ['stone', [120, 118, 112]],
        ['water', [50, 90, 130]],
    ])
        if (s.includes(word)) return c;
    return [128, 128, 128];
}
