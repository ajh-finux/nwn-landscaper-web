// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Draw > Bridge: a drag from one bank to the other lays a bridge (bridges.js), with the Draw panel's width, deck height, style
// and rails. A click on a bridge opens it: its fields show in the panel and change it as they change; dragging its middle moves
// it, dragging an end moves that end; Delete takes it away. Each change is one edit (commands.js `bridge`, `bridgeRemove`), so
// it is undone with Ctrl+Z and reaches the others in a live session like any edit.
//
// An open bridge has a placeable's handles and keys (transform.js): move and turn carry both ends, round its middle; size is
// its width; height its deck (a rope's has none, a kit sets its own width).

import { api } from './api.js';
import { $, el, say } from './dom.js';
import { edit } from './edits.js';
import { keymap } from './keys.js';
import { Transformer } from './transform.js';
import { bridgeLine } from './bridgeline.js';
import { saveSoon } from './save.js';
import {
    BRIDGE_WIDTH_DEFAULT,
    BRIDGE_WIDTH_MIN,
    BRIDGE_WIDTH_MAX,
    bridgeAt,
    hangs,
    bridgeStyle,
    bridgeLength,
    bridgeFrame,
    bankHeights,
    deckAlong,
    deckOutline,
    defaultDeck,
    checkBridge,
    BRIDGE_BENDS_MAX,
    BRIDGE_ARCHES_MAX,
    isKit,
    bridgeRecord,
    textureParts,
    TEXTURE_NAME,
    clearedBy,
} from './bridges.js';
import { models } from './place.js';
import { standInSize } from './models.js';
import { baseOf } from './footing.js';

/** Pixels from a bridge's end within which a press takes hold of that end. */
const GRAB_PX = 12;

/** What drawtool.js gives (initBridgeTool): `area()`, `view`, and `refresh()` (redraws the Draw tool). */
let ctx = null;
/** The bridge open: `{ id (null: being laid), from, to }` as it is now, or null. */
let open = null;
/** What a press holds: `{ kind: 'from' | 'to' | 'move', at (where the press was), was (the ends then), level (a press on the
 *  bridge's model: the height it was pressed at, which the move follows) }`, or null. */
let drag = null;

const metres = v => Math.round(v * 1000) / 1000;

/** The width the panel sets (m), within the limits. */
const width = () => Math.min(BRIDGE_WIDTH_MAX, Math.max(BRIDGE_WIDTH_MIN, +$('drawBridgeWidth').value || BRIDGE_WIDTH_DEFAULT));
/** The deck height the panel sets, or null (empty: level with the higher bank; a kit's slopes from bank to bank). */
const deckField = () => ($('drawBridgeDeck').value === '' ? null : +$('drawBridgeDeck').value);
const style = () => (bridgeStyle($('drawBridgeStyle').value) ? $('drawBridgeStyle').value : 'planks');
/** The panel's arches, a stone bridge's: a whole number, 1 to BRIDGE_ARCHES_MAX. */
const arches = () => Math.min(BRIDGE_ARCHES_MAX, Math.max(1, Math.round(Number($('drawBridgeArches')?.value) || 1)));
/** The server's bridge kits (`GET /api/bridge-kits`): `{ id: 'kit:<id>', name, width, surface }`. */
let kits = [];
/** The deck surfaces it offers (`surfaces` there): each style's (`styles`: planks, arch, rope) and the game's walkable
 *  surfacemat.2da rows (`rows`: `{ row, label }`). */
let surfaces = { styles: {}, rows: [] };
/** The kit of style `s`, if it is one this server has. */
const kitOf = s => kits.find(k => k.id === s);

/** The bridge the panel and `open` make: its deck the panel's height, else level with the higher bank (a kit's: none). */
function made(a) {
    const deck = deckField();
    // (the open bridge's textures for parts its style hasn't got stay, for when it has them again)
    const textures = { ...(a.bridges.find(b => b.id === open.id && open.id != null)?.textures ?? {}) };
    for (const [part] of textureParts(style())) {
        const v = String($(`drawBridgeTex-${part}`)?.value ?? '')
            .trim()
            .toLowerCase();
        if (v) textures[part] = v;
        else delete textures[part];
    }
    return {
        ...(open.id != null && { id: open.id }),
        from: open.from.map(metres),
        to: open.to.map(metres),
        via: open.via.map(q => q.map(metres)),
        // (A kit is walked as wide as its pieces: its own width.)
        width: kitOf(style())?.width ?? width(),
        deck: Number.isFinite(deck) && deck !== null ? deck : isKit(style()) ? null : defaultDeck(a, open.from, open.to),
        style: style(),
        rails: $('drawBridgeRails').checked,
        arches: arches(),
        ...(Object.keys(textures).length && { textures }),
        ...($('drawBridgeTurn')?.value === 'true' && !isKit(style()) && { turn: true }),
        ...($('drawBridgeSurface')?.value && { surface: Number($('drawBridgeSurface').value) }),
    };
}

/** The open state of bridge `b`: its id, ends and bend points, as a drag changes them. */
const opened = b => ({ id: b.id, from: [...b.from], to: [...b.to], via: (b.via ?? []).map(q => [...q]) });

/** Where bridge `b`'s points are: its ends and bend points, `{ from, to, via }`, copies. */
const where = b => ({ from: [...b.from], to: [...b.to], via: b.via.map(q => [...q]) });

/** Whether `a` and `b` (where's) differ. */
const differ = (a, b) => JSON.stringify(a) !== JSON.stringify(b);

/** The style the texture fields are for (they are made again when it changes). */
let partsFor = null;

/** The engine's texture `name` as a picture: `size` its longest side (a thumbnail), else as large as the editor takes. */
export const swatch = (name, size) => `/api/texture/${encodeURIComponent(name)}${size ? `?size=${size}` : ''}`;

/** The game's and haks' surface textures whose names hold any of `words`, each once: `[{ name, source }]`. */
async function findTextures(words) {
    const found = await Promise.all(
        words.map(async q => {
            try {
                const r = await api(`/api/game-textures?q=${encodeURIComponent(q)}&limit=200`);
                return r.ok ? ((await r.json()).textures ?? []) : [];
            } catch {
                return [];
            }
        }),
    );
    const seen = new Set();
    return found.flat().filter(t => !seen.has(t.name) && seen.add(t.name));
}

/** The picker open now: `{ part, close }`, or null. */
let picking = null;

/** Opens the picker of part `part` under its row: the style's own first, then thumbnails of the game's and haks' textures its
 *  words find (bridges.js TEXTURE_PARTS), and a search over them all. A click takes one; Escape or a click elsewhere closes it. */
export function openPicker(row, input, [part, label, own, words, ownNote = "style's"]) {
    const again = picking?.part === part;
    picking?.close();
    if (again) return;
    const search = el('input', {
        type: 'search',
        className: 'bridge-picker-search',
        placeholder: `Search: ${words.slice(0, 2).join(', ')}…`,
        title: "Part of a name: the game's and haks' textures that hold it",
        spellcheck: false,
        autocomplete: 'off',
    });
    const grid = el('div', { className: 'bridge-picker-grid' });
    const pop = el('div', { className: 'bridge-picker', role: 'dialog', ariaLabel: `${label} texture` }, search, grid);
    const tile = (name, note, value) => {
        const b = el(
            'button',
            { type: 'button', className: 'bridge-picker-tile', title: `${name} (${note})` },
            el('img', { loading: 'lazy', alt: '', src: swatch(name, 64) }),
            el('span', { textContent: value ? name : `${name} (${ownNote})` }),
        );
        b.dataset.texture = value;
        if (value === input.value) b.classList.add('chosen');
        b.onclick = () => {
            close();
            input.value = value;
            input.dispatchEvent(new Event('input'));
            input.dispatchEvent(new Event('change'));
        };
        return b;
    };
    // (Only the answer for what is typed now fills the grid: a slow answer for earlier text would replace it.)
    let asked = 0,
        timer = null;
    const fill = async () => {
        const mine = ++asked,
            q = search.value.trim().toLowerCase();
        const list = await findTextures(q ? [q] : words);
        if (mine !== asked) return;
        grid.replaceChildren(
            ...(q ? [] : [tile(own, `the ${ownNote.replace(/'s$/, '')}’s own`, '')]),
            ...list.filter(t => t.name !== own || q).map(t => tile(t.name, t.source === 'game' ? 'game' : `hak ${t.source}`, t.name)),
        );
        if (!grid.children.length)
            grid.append(el('p', { className: 'bridge-picker-none', textContent: `No texture's name holds "${q}".` }));
    };
    search.addEventListener('input', () => {
        clearTimeout(timer);
        timer = setTimeout(fill, 200);
    });
    // (Escape closes it wherever the focus is, before the Draw tool's own Escape sees it.)
    const escaped = e => {
        if (e.key !== 'Escape') return;
        e.stopPropagation();
        e.preventDefault();
        close();
    };
    const away = e => {
        if (!pop.contains(e.target) && !row.contains(e.target)) close();
    };
    function close() {
        clearTimeout(timer);
        pop.remove();
        row.classList.remove('picking');
        document.removeEventListener('pointerdown', away, true);
        document.removeEventListener('keydown', escaped, true);
        if (picking?.part === part) picking = null;
    }
    picking = { part, close };
    row.classList.add('picking');
    row.after(pop);
    document.addEventListener('pointerdown', away, true);
    document.addEventListener('keydown', escaped, true);
    search.focus();
    fill();
}

/** Turns the deck's Turn button `button` on or off (its value, which `made` reads, and how it shows). */
function setTurn(button, on) {
    if (!button) return;
    button.value = String(on);
    button.setAttribute?.('aria-pressed', String(on));
}

/** A row for each part of the style that takes a texture (bridges.js TEXTURE_PARTS): its swatch and name, a click on it opening
 *  a picker of the game's and haks' textures as thumbnails, and × back to the style's own. Each part's choice is kept in a hidden
 *  input (`drawBridgeTex-<part>`, empty for the style's own), which `made` reads. */
function textureFields() {
    const s = $('drawBridgeStyle').value,
        box = $('drawBridgeTextures');
    if (!box || partsFor === s) return;
    partsFor = s;
    picking?.close();
    const parts = textureParts(s);
    box.replaceChildren();
    box.hidden = !parts.length;
    if (!parts.length) return;
    box.append(el('div', { className: 'bridge-textures-head', textContent: 'Textures' }));
    for (const spec of parts) {
        const [part, label, own] = spec;
        const input = el('input', { id: `drawBridgeTex-${part}`, type: 'hidden', placeholder: own });
        const img = el('img', { className: 'bridge-swatch', alt: '', src: swatch(own, 64) });
        img.onerror = () => img.classList.add('missing');
        img.onload = () => img.classList.remove('missing');
        const name = el('span', { className: 'bridge-texture-name' });
        const pick = el(
            'button',
            {
                type: 'button',
                className: 'bridge-texture-pick',
                title: `The ${label.toLowerCase()}'s texture: click to pick one of the game's or a hak's`,
            },
            img,
            name,
        );
        const reset = el('button', {
            type: 'button',
            className: 'small bridge-texture-reset',
            textContent: '×',
            title: `Back to the style's own (${own})`,
        });
        // (the deck's: laid the other way, for a texture whose boards the engine reads wrong or a deck wanted with them along it)
        const turn =
            part === 'deck'
                ? el('button', {
                      type: 'button',
                      id: 'drawBridgeTurn',
                      className: 'small bridge-texture-turn',
                      textContent: '⟳',
                      title: `Lay the ${label.toLowerCase()}'s texture the other way round: its boards along the bridge instead of across it`,
                  })
                : el('span');
        if (part === 'deck') {
            // (kept through a change of style)
            const was = open?.id != null && ctx.area()?.bridges.find(x => x.id === open.id)?.turn === true;
            setTurn(turn, was);
            turn.onclick = () => {
                setTurn(turn, turn.value !== 'true');
                if (open?.id != null) applyBridge();
                ctx.refresh();
            };
        }
        const row = el('div', { className: 'bridge-texture' }, el('span', { textContent: label }), pick, reset, turn, input);
        const show = () => {
            const v = input.value;
            img.src = swatch(v || own, 64);
            name.textContent = v || `${own} (style's)`;
            name.classList.toggle('own', !v);
            reset.hidden = !v;
        };
        show();
        input.addEventListener('input', show);
        input.addEventListener('change', () => {
            const v = input.value.trim().toLowerCase();
            if (v && !TEXTURE_NAME.test(v)) {
                input.value = open?.id != null ? (ctx.area().bridges.find(x => x.id === open.id)?.textures?.[part] ?? '') : '';
                show();
                return;
            }
            show();
            if (open?.id != null) applyBridge();
            ctx.refresh();
        });
        pick.onclick = () => openPicker(row, input, spec);
        reset.onclick = () => {
            picking?.close();
            input.value = '';
            input.dispatchEvent(new Event('input'));
            input.dispatchEvent(new Event('change'));
        };
        box.append(row);
    }
}

/** The open bridge's handles (transform.js), and what they move: `{ id, x, y (its middle), z (its deck there), bearing (from
 *  its first end to its other), scale (its width), lift (its deck height), len, deck (its deck when taken), key }`, or null. */
let handles = null;
let held = null;

/** The ends and bend points of the bridge the handles hold as `o`: moved and turned with it as one. */
function endsOf(o) {
    const c = Math.cos(o.bearing),
        s = Math.sin(o.bearing),
        [from, to, ...via] = o.points.map(([u, v]) => [o.x + u * c - v * s, o.y + u * s + v * c]);
    return { from, to, via };
}

/** Bridge `id` as the handles hold it as `o`. A sloping kit's deck stays sloping until its height is changed. */
function heldBridge(o) {
    const b = ctx.area().bridges.find(x => x.id === o.id);
    const { from, to, via } = endsOf(o);
    const deck = hangs(b.style) || (o.deck === null && o.lift === o.lift0) ? b.deck : o.lift;
    return bridgeRecord({ ...b, from, to, via, width: kitOf(b.style)?.width ?? o.scale, deck });
}

/** What the handles hold for bridge `b`. */
function holding(a, b) {
    const len = bridgeLength(b),
        banks = bankHeights(a, b),
        mid = deckAlong(b, len / 2, banks);
    const lift = b.deck ?? mid;
    // (on its deck halfway along it, turned the way from one end to the other: its ends and bend points from there, along that
    // way and across it, so they move and turn with it as one)
    const [x, y] = bridgeLine(b).at(len / 2),
        bearing = Math.atan2(b.to[1] - b.from[1], b.to[0] - b.from[0]),
        c = Math.cos(bearing),
        s = Math.sin(bearing);
    const points = [b.from, b.to, ...(b.via ?? [])].map(([px, py]) => [(px - x) * c + (py - y) * s, -(px - x) * s + (py - y) * c]);
    return {
        id: b.id,
        x,
        y,
        z: mid,
        bearing,
        points,
        scale: b.width,
        lift,
        lift0: lift,
        deck: b.deck,
        len,
        key: `${b.id} ${b.style}`,
    };
}

/** Bridge `id`'s model moved and turned with its ends, from `was` to `now` (`{ from, to }`), and raised `dz` (its deck's
 *  middle), until it is built again. */
function pose(id, was, now, dz = 0) {
    const g = ctx.view.bridgeGroup?.children.find(c => c.userData.bridge === id);
    if (!g) return;
    const sy = ctx.area().sizeY,
        turn =
            (e => Math.atan2(e.to[1] - e.from[1], e.to[0] - e.from[0]))(now) - Math.atan2(was.to[1] - was.from[1], was.to[0] - was.from[0]);
    // (three's x and z are the area's x and sizeY - y: a turn about its up axis by `turn` is the area's anticlockwise)
    const mid = e => [(e.from[0] + e.to[0]) / 2, sy - (e.from[1] + e.to[1]) / 2],
        [x0, z0] = mid(was),
        [x1, z1] = mid(now),
        c = Math.cos(turn),
        s = Math.sin(turn);
    g.rotation.y = turn;
    g.position.set(x1 - (x0 * c + z0 * s), dz, z1 - (-x0 * s + z0 * c));
}

/** Wires the Bridge fields of the Draw panel. `c`: `{ area(), view, refresh() }`. */
export function initBridgeTool(c) {
    ctx = c;
    held = new Transformer({
        view: ctx.view,
        area: () => ctx.area(),
        selected: () => handles,
        flat: async () => null,
        settle: o => {
            const a = ctx.area(),
                b = heldBridge(o);
            return deckAlong(b, o.len / 2, bankHeights(a, b));
        },
        command: o => ({ type: 'set', changes: [{ path: ['bridges', { id: o.id }], value: heldBridge(o) }] }),
        moved: (h, o) => {
            const b = heldBridge(o);
            pose(o.id, endsOf(h), b, o.z - h.z);
            if (open?.id === o.id) {
                open.from = [...b.from];
                open.to = [...b.to];
                $('drawBridgeWidth').value = b.width;
                $('drawBridgeDeck').value = b.deck ?? '';
            }
            ctx.refresh();
        },
        say,
        changed: (_h, final) => {
            if (!final) return;
            handles = null;
            ctx.view.updateBridges();
            saveSoon();
            const b = ctx.area().bridges.find(x => x.id === open?.id);
            if (b) said(b);
            ctx.refresh();
        },
        // (a high deck seen at an angle is far from the ground under the pointer: moves and turns follow the pointer on the deck)
        ground: e => (e && handles ? ctx.view.pickLevel(e.clientX, e.clientY, handles.z) : null),
        scaleRange: [BRIDGE_WIDTH_MIN, BRIDGE_WIDTH_MAX],
        describe: (mode, o, now) =>
            mode === 'scale' ? `${o.scale.toFixed(2)} m wide` : mode === 'lift' ? `deck at ${o.lift.toFixed(2)} m` : now,
    });
    const changed = () => {
        if (open?.id != null) applyBridge();
        ctx.refresh();
    };
    for (const id of ['drawBridgeWidth', 'drawBridgeDeck', 'drawBridgeArches']) $(id).onchange = changed;
    $('drawBridgeRails').onchange = changed;
    if ($('drawBridgeSurface')) $('drawBridgeSurface').onchange = changed;
    $('drawBridgeStyle').onchange = () => {
        kitWidth();
        changed();
    };
    textureFields();
}

/** Adds the server's bridge kits to Style, after its own styles: each time Bridge is picked, so a kit added to the server
 *  shows without reloading the page. */
export async function loadBridgeKits() {
    try {
        const r = await api('/api/bridge-kits');
        if (!r.ok) return;
        const j = await r.json();
        kits = (j.kits ?? []).filter(k => bridgeStyle(k.id) && Number.isFinite(k.width));
        surfaces = {
            styles: j.surfaces?.styles ?? {},
            rows: (j.surfaces?.rows ?? []).filter(s => Number.isInteger(s.row) && typeof s.label === 'string'),
        };
    } catch {
        return;
    }
    surfaceField();
    const select = $('drawBridgeStyle');
    for (const k of kits) {
        if ([...select.options].some(o => o.value === k.id)) continue;
        const o = document.createElement('option');
        o.value = k.id;
        o.textContent = k.name;
        select.append(o);
    }
}

/** The game's walkable surfaces (surfacemat.2da rows, `{ row, label }`), as the server lists them for footsteps. */
export const walkSurfaces = () => surfaces.rows;
/** surfacemat.2da row `row`'s label, as the server gives it, else its number. */
const surfaceLabel = row => surfaces.rows.find(s => s.row === row)?.label ?? `row ${row}`;

/** Footsteps: the style's surface first (empty: none of its own in the record), then each of the game's walkable surfaces, and
 *  `keep` (an open bridge's) when the server didn't list it. */
function surfaceField(keep) {
    const select = $('drawBridgeSurface');
    if (!select) return;
    const v = keep !== undefined ? (keep == null ? '' : String(keep)) : select.value;
    const s = $('drawBridgeStyle').value;
    const own = kitOf(s)?.surface ?? surfaces.styles[isKit(s) ? 'planks' : s];
    const first = document.createElement('option');
    first.value = '';
    first.textContent = Number.isInteger(own) ? `Style's (${surfaceLabel(own)})` : "Style's";
    const rows = surfaces.rows.map(x => x.row);
    if (v !== '' && !rows.includes(Number(v))) rows.push(Number(v));
    select.replaceChildren(
        first,
        ...rows.map(r => {
            const o = document.createElement('option');
            o.value = String(r);
            o.textContent = surfaceLabel(r);
            return o;
        }),
    );
    select.value = v;
}

/** The deck field's hint, as index.html has it. */
let deckTitle = null;

/** A kit sets its own width (Width shows it, greyed out) and has no rails of ours; its Deck left empty slopes. A rope
 *  bridge hangs from its banks (Deck greyed out, saying so). */
function kitWidth() {
    textureFields();
    surfaceField();
    const kit = kitOf($('drawBridgeStyle').value),
        rope = hangs($('drawBridgeStyle').value),
        deck = $('drawBridgeDeck');
    $('drawBridgeWidth').disabled = !!kit;
    $('drawBridgeRails').disabled = !!kit;
    const archesRow = $('drawBridgeArchesRow');
    if (archesRow) archesRow.hidden = $('drawBridgeStyle').value !== 'arch';
    if (kit) $('drawBridgeWidth').value = kit.width;
    deck.disabled = rope;
    deck.placeholder = kit ? 'slopes' : 'higher bank';
    const label = deck.closest?.('label') ?? deck.parentElement;
    if (!label) return;
    deckTitle ??= label.title;
    label.title = rope
        ? 'A rope bridge hangs from one bank to the other: it has no deck height'
        : kit
          ? 'A number: the deck is level at that height. Empty: it slopes from bank to bank'
          : deckTitle;
}

/** The open bridge's handles, while Draw > Bridge has one open: the Place tool's, moving its two ends. */
export const bridgeHandles = () => held;

/** Each frame (`on`: Draw > Bridge is the tool): the handles stand at the open bridge's middle, on its deck, one size on screen;
 *  a rope's have no height, a kit's no size. */
export function bridgeFrame3d(on) {
    if (!held) return;
    if (!on) {
        if (!handles) return;
        held.cancel();
        handles = null;
        held.show(null);
        return;
    }
    if (held.active) {
        // (on the transform's copy: `handles` stays the bridge as it was, which its model is posed from)
        held.place(held.o);
        return;
    }
    const a = ctx.area(),
        b = open?.id != null && a && !ctx.readOnly?.() ? a.bridges.find(x => x.id === open.id) : null;
    // (the bridge as it stands, its ends where a drag has them: worked out again only when it changes)
    const at = b ? { ...b, ...where(open) } : null,
        seen = at && JSON.stringify(at);
    if (seen !== handles?.seen) {
        const now = at ? { ...holding(a, at), seen } : null;
        if (now?.key !== handles?.key) {
            held.sizes = !!now && !kitOf(b.style);
            held.lift = now && !hangs(b.style) ? (o, v) => (o.lift = v) : undefined;
            handles = now;
            held.show(handles);
        } else handles = now;
    }
    if (handles) held.place(handles);
}

/** Whether a bridge is open. */
export const bridgeOpen = () => !!open;

/** The bridge open (its id; null: none, or one being laid). */
export const openBridgeId = () => open?.id ?? null;

/** Closes the bridge open; nothing changes. */
export function closeBridge() {
    held?.cancel();
    open = null;
    drag = null;
}

/** The Draw overlay's draft for the bridge open, or null: its outline, its two ends and its bend points. */
export function bridgeOverlay(a) {
    if (!open) return null;
    const b = made(a),
        banks = bankHeights(a, b);
    const ends = [
        { x: open.from[0], y: open.from[1], z: deckAlong(b, 0, banks) },
        { x: open.to[0], y: open.to[1], z: deckAlong(b, Infinity, banks) },
        ...open.via.map(([x, y]) => ({ x, y, z: endHeight(a, b, { x, y }) })),
    ];
    return { path: deckOutline(b, banks), edges: [], anchors: ends, handles: [], chosen: null };
}

/** The height the overlay draws bridge `b`'s end `p` at: the deck's there, as the engine builds it. */
const endHeight = (a, b, p) => deckAlong(b, bridgeFrame(b, p.x, p.y).along, bankHeights(a, b));

/** The other bridges, faint in the overlay: each one's outline. */
export function bridgeOutlines(a) {
    return a.bridges.filter(b => b.id !== open?.id).map(b => deckOutline(b, bankHeights(a, b)));
}

/** Shows bridge `b`'s fields in the panel. */
/** The bridge whose fields the panel shows, as it was then (JSON). */
let shown = null;

function showFields(b) {
    shown = JSON.stringify(b);
    $('drawBridgeWidth').value = b.width;
    $('drawBridgeDeck').value = b.deck ?? '';
    $('drawBridgeStyle').value = b.style;
    // (A kit this server hasn't got: shown as planks, which is what it builds here.)
    if ($('drawBridgeStyle').value !== b.style) $('drawBridgeStyle').value = 'planks';
    $('drawBridgeRails').checked = b.rails;
    if ($('drawBridgeArches')) $('drawBridgeArches').value = b.arches ?? 1;
    kitWidth();
    for (const [part] of textureParts(b.style)) {
        const input = $(`drawBridgeTex-${part}`);
        if (!input) continue;
        input.value = b.textures?.[part] ?? '';
        // (its swatch shows it)
        input.dispatchEvent?.(new Event('input'));
    }
    setTurn($('drawBridgeTurn'), b.turn === true);
    surfaceField(b.surface ?? null);
}

/** Opens bridge `id` as a click on it does. False when the area has none. */
export function openBridge(id) {
    const b = ctx.area()?.bridges.find(x => x.id === id);
    if (!b) return false;
    open = opened(b);
    showFields(b);
    say(`Bridge ${b.id}: ${keysText(b)}.`);
    return true;
}

/** A press on the ground at `p` (event `e`) with Draw > Bridge. Whether the pointer should be kept until it comes up. A press
 *  on a bridge's model takes that bridge, its deck seen at an angle being far from the ground under the pointer; the ground under
 *  a deck takes it too (its model may not have come yet). */
export function bridgeDown(e, p) {
    const a = ctx.area();
    // (where the pointer meets a bridge's model, if it does)
    const m = ctx.view.pickBridge?.(e.clientX, e.clientY) ?? null;
    const hold = (kind, bend) => {
        drag = { kind, bend, at: m && kind === 'move' ? m : p, was: where(open) };
        if (m && kind === 'move') drag.level = m.z;
    };
    if (open?.id != null) {
        const b = made(a);
        // (its ends and bend points where the overlay draws them, at the deck's height, or where its model's ramps meet the ground)
        const near = ([x, y]) =>
            [endHeight(a, b, { x, y }), a.groundAt(x, y)].some(z => {
                const s = ctx.view.screenAt(x, y, z);
                return s && Math.hypot(s.x - e.clientX, s.y - e.clientY) <= GRAB_PX;
            });
        const bend = open.via.findIndex(near);
        // Shift on a bend point takes it away; Shift elsewhere on the deck adds one there, in its place along it, to drag.
        if (e.shiftKey && bend >= 0) {
            open.via.splice(bend, 1);
            applyBridge();
            return true;
        }
        const on = m ? m.id === open.id : bridgeAt([b], p);
        if (e.shiftKey && on && open.via.length < BRIDGE_BENDS_MAX) {
            const line = bridgeLine(b),
                s = line.frame(p.x, p.y).along,
                k = open.via.filter(q => line.frame(q[0], q[1]).along < s).length;
            const was = where(open);
            open.via.splice(k, 0, [p.x, p.y]);
            drag = { kind: 'via', bend: k, at: p, was };
            return true;
        }
        if (bend >= 0) {
            hold('via', bend);
            return true;
        }
        const end = near(open.from) ? 'from' : near(open.to) ? 'to' : null;
        if (end || on) {
            hold(end ?? 'move');
            return true;
        }
    }
    const hit = m ? a.bridges.find(b => b.id === m.id) : bridgeAt(a.bridges, p);
    if (hit) {
        openBridge(hit.id);
        hold('move');
        ctx.refresh();
        return true;
    }
    // A new one: from here to where the drag ends. (Its deck is level with the higher bank, a kit's sloping, unless the panel says otherwise.)
    if (open?.id != null) $('drawBridgeDeck').value = '';
    open = { id: null, from: [p.x, p.y], to: [p.x, p.y], via: [] };
    drag = { kind: 'to', at: p, was: null };
    say('Drag to the other bank and let go.');
    ctx.refresh();
    return true;
}

/** The pointer moved to ground point `p` (null: off the ground), with event `e`. A bridge taken by its model moves as the
 *  pointer does at the height it was taken at, so it stays under the pointer. */
export function bridgeMove(p, e) {
    if (!drag) return;
    if (drag.level != null && e) p = ctx.view.pickLevel(e.clientX, e.clientY, drag.level);
    if (!p) return;
    if (drag.kind === 'move') {
        const dx = p.x - drag.at.x,
            dy = p.y - drag.at.y;
        open.from = [drag.was.from[0] + dx, drag.was.from[1] + dy];
        open.to = [drag.was.to[0] + dx, drag.was.to[1] + dy];
        open.via = drag.was.via.map(q => [q[0] + dx, q[1] + dy]);
    } else if (drag.kind === 'via') open.via[drag.bend] = [p.x, p.y];
    else open[drag.kind] = [p.x, p.y];
    ctx.refresh();
}

/** The pointer came up: the bridge laid or moved is applied. Whether Draw > Bridge held it. */
export function bridgeUp() {
    if (!drag) return false;
    const was = drag;
    drag = null;
    const moved = !was.was || differ(was.was, where(open));
    if (moved) applyBridge();
    ctx.refresh();
    return true;
}

/** Applies the bridge open as one edit: a new one, or the open one changed. */
export function applyBridge() {
    if (!open) return;
    const a = ctx.area();
    const b = made(a);
    try {
        checkBridge(b);
    } catch (err) {
        say(`${err.message[0].toUpperCase()}${err.message.slice(1)}.`);
        if (open.id == null) open = null;
        else {
            // (back to the bridge as it is)
            const now = a.bridges.find(x => x.id === open.id);
            if (now) open = opened(now);
        }
        ctx.refresh();
        return;
    }
    let r;
    try {
        r = edit(a, { type: 'bridge', bridge: b, clear: clearedBy(a, b, sizeOf) });
    } catch (err) {
        say(`The bridge wasn't built: ${err.message}`);
        return;
    }
    open = opened(r.bridge);
    showFields(r.bridge);
    if (r.removed.length) ctx.view.removeObjects(new Set(r.removed));
    ctx.view.updateBridges();
    saveSoon();
    said(r.bridge, r.removed.length);
}

/** Object `o`'s size for clearedBy, from its model's outline once loaded (every object the view shows has it): its height, and
 *  how far its foot reaches from its origin. */
function sizeOf(o) {
    const f = models?.loadedFlat(o.model);
    if (!f) return null;
    const scale = o.scale ?? 1;
    if (f.standIn) {
        const [w, h] = standInSize(o.model);
        return { bottom: 0, top: h * scale, reach: (w / 2) * scale };
    }
    // (across, its foot alone: a tree whose crown hangs over a deck stands beside it)
    const base = baseOf(f),
        reach = base ? Math.max(...[...base.min, ...base.max].map(Math.abs)) : 0;
    return { bottom: f.min[2] * scale, top: f.max[2] * scale, reach: reach * scale };
}

/** What the status line says of bridge `b` once built: its length and deck, and the keys that change it. */
function said(b, cleared = 0) {
    const deck = hangs(b.style)
        ? 'hanging from bank to bank'
        : b.deck === null
          ? 'its deck sloping from bank to bank'
          : `its deck at ${b.deck} m`;
    const gone = cleared ? ` Took away ${cleared} object${cleared === 1 ? '' : 's'} in its way.` : '';
    say(`Bridge ${b.id}, ${Math.round(bridgeLength(b) * 10) / 10} m, ${deck}.${gone} ${keysText(b)} · Ctrl+Z undoes.`);
}

/** The ways to change bridge `b` open, as the Place tool says them for a placeable. */
function keysText(b) {
    const k = id => keymap.label(id);
    return [
        'drag it to move it, an end or bend to move that',
        'Shift+click its deck adds a bend, Shift+click a bend removes it',
        `${k('selected.move')} move`,
        `${k('selected.rotate')} turn`,
        ...(kitOf(b.style) ? [] : [`${k('selected.scale')} width`]),
        ...(hangs(b.style) ? [] : [`${k('selected.lift')} deck height`]),
        '(or the handles)',
        `${k('selected.left')}/${k('selected.right')} turn 15°`,
        `${k('selected.delete')} removes`,
        'Esc closes it',
    ].join(' · ');
}

/** Takes the bridge open away, as one edit. */
export function removeBridge() {
    if (open?.id == null) return;
    edit(ctx.area(), { type: 'bridgeRemove', id: open.id });
    say(`Bridge ${open.id} taken away (Ctrl+Z puts it back).`);
    open = null;
    ctx.view.updateBridges();
    saveSoon();
    ctx.refresh();
}

/** Enter, Delete and Escape with a bridge open. Whether `e` was one of them. */
export function bridgeKey(e) {
    // (moving with the handles' keys takes every key until it is kept or cancelled, as in the Place tool)
    if (held?.active) {
        held.key(e);
        return true;
    }
    if (!open || e.ctrlKey || e.metaKey || e.altKey) return false;
    const a = keymap.match(e, 'selected'),
        start = { 'selected.move': 'move', 'selected.rotate': 'rotate', 'selected.scale': 'scale', 'selected.lift': 'lift' }[a?.id],
        turn = { 'selected.left': Math.PI / 12, 'selected.right': -Math.PI / 12 }[a?.id];
    if (open.id != null && handles && start) held.begin(start);
    else if (open.id != null && handles && turn) turnBridge(turn);
    else if (e.key === 'Enter') applyBridge();
    else if (a?.id === 'selected.delete' || e.key === 'Delete') removeBridge();
    else if (e.key === 'Escape') {
        closeBridge();
        say('');
        ctx.refresh();
    } else return false;
    return true;
}

/** Turns the bridge open by `turn` (radians, anticlockwise) round its middle, as one edit. */
function turnBridge(turn) {
    const o = { ...handles, bearing: handles.bearing + turn };
    Object.assign(open, endsOf(o));
    applyBridge();
}

/** After undo, redo or another's edit: the bridge open closes if it was taken away, and follows it, its fields too, if it changed. */
export function followBridge(a) {
    if (open?.id == null) return;
    const now = a.bridges.find(x => x.id === open.id);
    if (!now) open = null;
    else if (!drag) {
        open = opened(now);
        // (its fields too, or the next change would put back what was undone; only when it changed, so typing isn't undone)
        if (!held?.active && JSON.stringify(now) !== shown) showFields(now);
    }
}
