// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The texture library `landscaper serve` publishes under /textures/
// (built by landscaper's scripts/build_texture_library.py), and the GPU
// texture array the view paints with: one 512 px layer per palette entry.

import * as THREE from 'three';
import { api } from './api.js';
import { turnNormals, turnOf, turnPixels } from './turn.js';

const LAYER = 512;

/** Squares a side of the missing look's checker: 1 m squares, as a layer repeats every 4 m (triplanar.js). */
const CHECKER = 4;
let missingPixels = null;

/** The layer of a texture the library hasn't got: a magenta and black checker, as nothing on the ground looks like it. */
export function missingLayer() {
    if (missingPixels) return missingPixels;
    missingPixels = new Uint8Array(LAYER * LAYER * 4);
    const square = LAYER / CHECKER;
    for (let y = 0; y < LAYER; y++)
        for (let x = 0; x < LAYER; x++) {
            const on = (Math.floor(x / square) + Math.floor(y / square)) % 2 === 0;
            missingPixels.set(on ? [255, 0, 255, 255] : [20, 0, 20, 255], (y * LAYER + x) * 4);
        }
    return missingPixels;
}

/** A flat normal map's pixel: straight up. */
const FLAT = [128, 128, 255, 255];

/** The file of a catalog entry's normal map, under textures/, or null when it has none. */
export const normalOf = entry => (typeof entry?.normal === 'string' && entry.normal ? entry.normal : null);

/** The mean up part of a normal map's directions (RGBA pixels, x and y in red and green; z made from them, as the shader
 *  decodes them): how much its relief turns the ground from the light on average. */
export function meanFacing(px) {
    let sum = 0;
    for (let p = 0; p < px.length; p += 4) {
        const x = px[p] / 127.5 - 1,
            y = px[p + 1] / 127.5 - 1;
        sum += Math.sqrt(Math.max(0, 1 - x * x - y * y));
    }
    return sum / (px.length / 4);
}

/** The catalog's entries by id, where a turned id (turn.js) finds its texture's entry. */
class TurnedMap extends Map {
    get(id) {
        return super.has(id) ? super.get(id) : super.get(turnOf(id).id);
    }

    has(id) {
        return super.has(id) || super.has(turnOf(id).id);
    }
}

/** The texture library: its catalog from the engine, and each texture's pixels at the layer size, loaded once and kept. */
export class TextureLibrary {
    constructor() {
        this.catalog = []; // [{ id, name, category, render, swatch, ... }]
        this.byId = new TurnedMap();
        this.pixels = new Map(); // id -> Promise<Uint8ClampedArray> (LAYER² RGBA)
        this.normals = new Map(); // id -> Promise<Uint8ClampedArray | null> (LAYER² RGBA; null: the texture has none)
    }

    /** Loads the catalog; false when the page isn't served by landscaper. */
    async load() {
        try {
            const res = await api('textures/catalog.json');
            if (!res.ok) return false;
            this.catalog = (await res.json()).textures;
        } catch {
            return false;
        }
        // (Loaded again after a texture pack came or went: a texture that left, or a pack's that may have changed, is read anew.)
        const was = this.byId;
        this.byId = new TurnedMap();
        for (const t of this.catalog) this.byId.set(t.id, t);
        for (const id of [...this.pixels.keys()]) {
            const t = this.byId.get(id);
            if (!t || turnOf(id).degrees || turnOf(id).mirror || t.pack || JSON.stringify(t) !== JSON.stringify(was.get(id)))
                this.pixels.delete(id);
        }
        for (const id of [...this.normals.keys()]) {
            const t = this.byId.get(id);
            if (!t || turnOf(id).degrees || turnOf(id).mirror || t.pack || JSON.stringify(t) !== JSON.stringify(was.get(id)))
                this.normals.delete(id);
        }
        return this.catalog.length > 0;
    }

    swatchUrl(id) {
        return `textures/${this.byId.get(id).swatch}`;
    }

    /** RGBA pixels of a texture at the layer size. */
    layerPixels(id) {
        const turn = turnOf(id);
        if (!this.pixels.has(id) && turn.id !== id && this.byId.has(id)) {
            // (A turned texture: its texture's pixels, turned as the export turns its copy.)
            this.pixels.set(
                id,
                this.layerPixels(turn.id).then(px => turnPixels(px, LAYER, turn.degrees, turn.mirror)),
            );
        }
        if (!this.pixels.has(id)) {
            const t = this.byId.get(id);
            const p = new Promise((resolve, reject) => {
                if (!t) {
                    reject(new Error(`no texture '${id}' in the library`));
                    return;
                }
                const img = new Image();
                img.onload = () => {
                    const c = document.createElement('canvas');
                    c.width = c.height = LAYER;
                    const ctx = c.getContext('2d');
                    ctx.drawImage(img, 0, 0, LAYER, LAYER);
                    resolve(ctx.getImageData(0, 0, LAYER, LAYER).data);
                };
                img.onerror = () => reject(new Error(`could not load texture '${id}'`));
                img.src = `textures/${t.render}`;
            });
            this.pixels.set(id, p);
        }
        return this.pixels.get(id);
    }

    /** RGBA pixels of a texture's normal map at the layer size (red east, green north, OpenGL's way), or null when it has none.
     *  Read without colour management: the pixels are directions, not colours. */
    normalPixels(id) {
        const turn = turnOf(id);
        if (!this.normals.has(id) && turn.id !== id && this.byId.has(id)) {
            // (A turned texture: its normal map turned as its picture is, and each direction with it.)
            this.normals.set(
                id,
                this.normalPixels(turn.id).then(
                    px => px && turnNormals(turnPixels(px, LAYER, turn.degrees, turn.mirror), turn.degrees, turn.mirror),
                ),
            );
        }
        if (!this.normals.has(id)) {
            const file = normalOf(this.byId.get(id));
            this.normals.set(
                id,
                !file
                    ? Promise.resolve(null)
                    : api(`textures/${file}`)
                          .then(res => {
                              if (!res.ok) throw new Error(`${res.status}`);
                              return res.blob();
                          })
                          .then(blob => createImageBitmap(blob, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' }))
                          .then(img => {
                              const c = document.createElement('canvas');
                              c.width = c.height = LAYER;
                              const ctx = c.getContext('2d');
                              ctx.drawImage(img, 0, 0, LAYER, LAYER);
                              img.close?.();
                              return ctx.getImageData(0, 0, LAYER, LAYER).data;
                          })
                          .catch(err => {
                              console.warn(`could not load the normal map of '${id}': ${err.message}`);
                              return null;
                          }),
            );
        }
        return this.normals.get(id);
    }

    /** The normal maps' texture array beside buildArray's: layer k palette[k]'s normal map, a flat one where it has none. Its
     *  `userData.facing` is each layer's mean up part (0 where flat): the shader divides by it, so relief doesn't darken the
     *  ground on average. */
    async buildNormalArray(palette) {
        const size = LAYER * LAYER * 4;
        const data = new Uint8Array(size * palette.length);
        const facing = new Float32Array(palette.length);
        await Promise.all(
            palette.map(async (id, k) => {
                const px = id.startsWith('@import:') ? null : await this.normalPixels(id);
                if (!px) {
                    for (let p = k * size; p < (k + 1) * size; p += 4) data.set(FLAT, p);
                    return;
                }
                data.set(px, k * size);
                facing[k] = meanFacing(px);
            }),
        );
        const tex = new THREE.DataArrayTexture(data, LAYER, LAYER, palette.length);
        tex.format = THREE.RGBAFormat;
        tex.type = THREE.UnsignedByteType;
        tex.colorSpace = THREE.NoColorSpace;
        tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
        tex.minFilter = THREE.LinearMipmapLinearFilter;
        tex.magFilter = THREE.LinearFilter;
        tex.generateMipmaps = true;
        tex.anisotropy = 4;
        tex.needsUpdate = true;
        tex.userData.facing = facing;
        return tex;
    }

    /** A texture array with layer k = palette[k]. An id the library hasn't got is a magenta checker (missing.js says which):
     *  grey passed for ground. An imported area's own ground stays grey here, as the view draws it from the import's picture. */
    async buildArray(palette) {
        const data = new Uint8Array(LAYER * LAYER * 4 * palette.length);
        // Each layer's mean brightness (display values), as the bake's soft paint reads it (softpaint.js).
        const luma = new Float32Array(palette.length).fill(0.5);
        await Promise.all(
            palette.map(async (id, k) => {
                let px;
                try {
                    px = id.startsWith('@import:') ? null : await this.layerPixels(id);
                } catch (err) {
                    console.warn(err.message);
                    px = null;
                }
                if (px) {
                    data.set(px, k * LAYER * LAYER * 4);
                    let sum = 0;
                    for (let p = 0; p < px.length; p += 4) sum += 0.3 * px[p] + 0.59 * px[p + 1] + 0.11 * px[p + 2];
                    luma[k] = sum / (LAYER * LAYER * 255);
                } else if (id.startsWith('@import:')) data.fill(128, k * LAYER * LAYER * 4, (k + 1) * LAYER * LAYER * 4);
                else data.set(missingLayer(), k * LAYER * LAYER * 4);
            }),
        );
        const tex = new THREE.DataArrayTexture(data, LAYER, LAYER, palette.length);
        tex.format = THREE.RGBAFormat;
        tex.type = THREE.UnsignedByteType;
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
        tex.minFilter = THREE.LinearMipmapLinearFilter;
        tex.magFilter = THREE.LinearFilter;
        tex.generateMipmaps = true;
        tex.anisotropy = 4;
        tex.needsUpdate = true;
        tex.userData.luma = luma;
        return tex;
    }
}
