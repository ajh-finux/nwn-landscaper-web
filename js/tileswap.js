// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Swap tiles (Area > Swap tiles): on an area imported from a tileset, pick a tile square and step through its tileset's tiles
// that fit there (the same terrain and height at each corner, the same crossers on each edge) with Back and Next, or [ and ].
// The engine imports the tile again as the new tile (`POST /api/import-tile`), rewriting its picture and pieces, and answers
// its heights, pieces and water, which one `tileSwap` command applies (one undo step). The engine's files can't be undone
// with the area, so undo and redo of a swap ask the engine for the tile they go back to first. After each, once the area is
// saved, `POST /api/import-tile-keep` lets the export keep the tile and its neighbours as the game's own tiles.
// Tiles of a piece of several tiles can't be swapped. In a live session the others see the new ground picture after a reload.

import { api, json } from './api.js';
import { $, say } from './dom.js';
import { keymap } from './keys.js';
import { importName, stepFrom, tileKey } from './tilefits.js';

/**
 * Sets the panel up. `ctx`: `area()`, `view`, `readOnly()`, `apply(cmd)` (an edit, everything redrawn after), `flushSave()`,
 * `models` (the model library, to forget a swapped tile's pieces).
 */
export function initTileSwap(ctx) {
    const panel = $('tilePanel'),
        info = $('tileInfo'),
        count = $('tileCount');
    let open = false,
        picked = null, // { tx, ty, tile, fits, why }
        busy = false;
    const canvas = ctx.view.renderer.domElement;

    function show() {
        panel.hidden = !open;
        $('tileBack').disabled = $('tileNext').disabled = busy || !picked || picked.fits.length < 2 || ctx.readOnly();
        ctx.view.setTileMark?.(open && picked ? picked : null);
        if (!picked) {
            info.textContent = 'Click a tile on the map.';
            count.textContent = '';
            return;
        }
        const t = picked.tile;
        info.textContent = `Tile ${picked.tx}, ${picked.ty}: ${t.model}${t.orientation ? `, turned ${t.orientation * 90}°` : ''}`;
        const at = picked.fits.findIndex(f => f.id === t.id && f.orientation === t.orientation && f.height === t.height);
        count.textContent =
            picked.why ||
            (picked.fits.length < 2 ? 'No other tile of the tileset fits here.' : `${at + 1} of ${picked.fits.length} that fit here`);
    }

    async function load(tx, ty) {
        const name = importName(ctx.area());
        const r = await api(`/api/import-tiles?name=${encodeURIComponent(name)}&x=${tx}&y=${ty}`);
        const v = await json(r);
        if (!r.ok) throw new Error(v.error ?? `the engine answered ${r.status}`);
        return { tx, ty, tile: v.tile, fits: v.fits, why: v.why };
    }

    async function pick(tx, ty) {
        try {
            picked = await load(tx, ty);
        } catch (e) {
            picked = null;
            say(`Can't swap that tile: ${e.message}`);
        }
        show();
    }

    /** Asks the engine to make tile `s` (`{ import, tx, ty }`) into `to`; its answer. */
    async function engineSwap(s, to) {
        const a = ctx.area();
        const q = `name=${encodeURIComponent(s.import)}&area=${encodeURIComponent(a.name)}&x=${s.tx}&y=${s.ty}&id=${to.id}&orientation=${to.orientation}&height=${to.height}`;
        const r = await api(`/api/import-tile?${q}`, { method: 'POST' });
        const v = await json(r);
        if (!r.ok) throw new Error(v.error ?? `the engine answered ${r.status}`);
        return v;
    }

    /** The ground picture loaded again after a tile changed (its pieces were forgotten before the step drew them). */
    function reload() {
        ctx.view.reloadImportPicture?.();
    }

    /** Once the area is saved, the engine brings the export's record of the tile and its neighbours up to date. */
    async function keep(s) {
        await ctx.flushSave();
        const r = await api(`/api/import-tile-keep?name=${encodeURIComponent(s.import)}&area=${encodeURIComponent(ctx.area().name)}`, {
            method: 'POST',
        });
        if (!r.ok) say(`The tile was swapped, but the export will build it and its neighbours again: ${(await json(r)).error ?? r.status}`);
    }

    async function step(by) {
        const a = ctx.area();
        if (busy || !picked || picked.fits.length < 2 || ctx.readOnly() || !a) return;
        const to = stepFrom(picked.fits, picked.tile, by);
        const s = { import: importName(a), tx: picked.tx, ty: picked.ty };
        busy = true;
        show();
        try {
            await ctx.flushSave();
            const v = await engineSwap(s, to);
            const from = { id: picked.tile.id, orientation: picked.tile.orientation, height: picked.tile.height };
            ctx.models()?.forgetPieces?.(s.import, tileKey(s.tx, s.ty));
            ctx.apply({ type: 'tileSwap', ...s, from, to, rect: v.rect, heights: v.heights, objects: v.objects, water: v.water });
            // (undo and redo of this step ask the engine for the tile first: see beforeStep)
            const top = a.undoStack.at(-1);
            if (top) top.tileSwap = { ...s, from, to };
            picked = { ...picked, tile: v.tile };
            reload();
            await keep(s);
            say(`Tile ${s.tx}, ${s.ty} is now ${v.tile.model}. Ctrl+Z takes it back.`);
        } catch (e) {
            say(`The tile couldn't be swapped: ${e.message}`);
        } finally {
            busy = false;
            show();
        }
    }

    // A click on the map picks the tile under it while the panel is open (a drag still turns the view).
    let down = null;
    canvas.addEventListener(
        'pointerdown',
        e => {
            if (!open || e.button !== 0 || e.shiftKey || e.altKey || e.ctrlKey || e.metaKey) return;
            down = { x: e.clientX, y: e.clientY };
            e.stopImmediatePropagation();
        },
        true,
    );
    canvas.addEventListener(
        'pointerup',
        e => {
            if (!open || !down || e.button !== 0) return;
            const near = Math.hypot(e.clientX - down.x, e.clientY - down.y) < 6;
            down = null;
            e.stopImmediatePropagation();
            const p = near ? ctx.view.pick(e.clientX, e.clientY) : null;
            const a = ctx.area();
            if (!p || !a) return;
            const tx = Math.floor(p.x / 10),
                ty = Math.floor(p.y / 10);
            if (tx >= 0 && ty >= 0 && tx < a.tiles && ty < a.tilesY) pick(tx, ty);
        },
        true,
    );
    $('tileBack').onclick = () => step(-1);
    $('tileNext').onclick = () => step(1);
    $('tileClose').onclick = () => setOpen(false);

    function setOpen(on) {
        open = on && !!importName(ctx.area());
        if (!open) picked = null;
        show();
    }

    return {
        get open() {
            return open;
        },
        setOpen,
        /** The area changed (another opened): the panel closes. */
        areaChanged: () => setOpen(false),
        /** Keys while the panel is open: [ and ] (rebindable) step, Escape closes. Whether it took `e`. */
        key(e) {
            if (!open) return false;
            if (e.key === 'Escape') {
                setOpen(false);
                return true;
            }
            const a = keymap.match(e, 'selected');
            if (a?.id === 'selected.tileBack') step(-1);
            else if (a?.id === 'selected.tileNext') step(1);
            else return false;
            return true;
        },
        /**
         * Before undo (`kind` 'undo') or redo: when the step it takes back or does again is a tile swap, the engine makes the tile
         * the one it goes back to. Returns that swap (for afterStep), null for any other step; throws when the engine can't.
         */
        async beforeStep(kind) {
            const a = ctx.area();
            const s = (kind === 'undo' ? a?.undoStack : a?.redoStack)?.at(-1)?.tileSwap;
            if (!s) return null;
            busy = true;
            show();
            try {
                await ctx.flushSave();
                await engineSwap(s, kind === 'undo' ? s.from : s.to);
            } catch (e) {
                busy = false;
                show();
                throw e;
            }
            // (before the step redraws the tile's pieces)
            ctx.models()?.forgetPieces?.(s.import, tileKey(s.tx, s.ty));
            return { ...s, now: kind === 'undo' ? s.from : s.to };
        },
        /** After undo or redo of swap `s` (beforeStep's): the view loads the tile again, and the export's record follows. */
        async afterStep(s) {
            if (!s) return;
            try {
                reload();
                if (picked && picked.tx === s.tx && picked.ty === s.ty) picked = { ...picked, ...(await load(s.tx, s.ty)) };
                await keep(s);
            } finally {
                busy = false;
                show();
            }
        },
    };
}
