// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Draw > Bridge: a drag from one bank to the other lays a bridge (bridges.js), with the Draw panel's width, deck height, style
// and rails. A click on a bridge opens it: its fields show in the panel and change it as they change; dragging its middle moves
// it, dragging an end moves that end; Delete takes it away. Each change is one edit (commands.js `bridge`, `bridgeRemove`), so
// it is undone with Ctrl+Z and reaches the others in a live session like any edit.

import { api } from './api.js';
import { $, say } from './dom.js';
import { edit } from './edits.js';
import { saveSoon } from './save.js';
import {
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
    isKit,
} from './bridges.js';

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
const width = () => Math.min(BRIDGE_WIDTH_MAX, Math.max(BRIDGE_WIDTH_MIN, +$('drawBridgeWidth').value || BRIDGE_WIDTH_MIN));
/** The deck height the panel sets, or null (empty: level with the higher bank; a kit's slopes from bank to bank). */
const deckField = () => ($('drawBridgeDeck').value === '' ? null : +$('drawBridgeDeck').value);
const style = () => (bridgeStyle($('drawBridgeStyle').value) ? $('drawBridgeStyle').value : 'planks');
/** The server's bridge kits (`GET /api/bridge-kits`): `{ id: 'kit:<id>', name, width }`. */
let kits = [];
/** The kit of style `s`, if it is one this server has. */
const kitOf = s => kits.find(k => k.id === s);

/** The bridge the panel and `open` make: its deck the panel's height, else level with the higher bank (a kit's: none). */
function made(a) {
    const deck = deckField();
    return {
        ...(open.id != null && { id: open.id }),
        from: open.from.map(metres),
        to: open.to.map(metres),
        // (A kit is walked as wide as its pieces: its own width.)
        width: kitOf(style())?.width ?? width(),
        deck: Number.isFinite(deck) && deck !== null ? deck : isKit(style()) ? null : defaultDeck(a, open.from, open.to),
        style: style(),
        rails: $('drawBridgeRails').checked,
    };
}

/** Wires the Bridge fields of the Draw panel. `c`: `{ area(), view, refresh() }`. */
export function initBridgeTool(c) {
    ctx = c;
    const changed = () => {
        if (open?.id != null) applyBridge();
        ctx.refresh();
    };
    for (const id of ['drawBridgeWidth', 'drawBridgeDeck']) $(id).onchange = changed;
    $('drawBridgeRails').onchange = changed;
    $('drawBridgeStyle').onchange = () => {
        kitWidth();
        changed();
    };
}

/** Adds the server's bridge kits to Style, after its own styles: each time Bridge is picked, so a kit added to the server
 *  shows without reloading the page. */
export async function loadBridgeKits() {
    try {
        const r = await api('/api/bridge-kits');
        if (!r.ok) return;
        kits = ((await r.json()).kits ?? []).filter(k => bridgeStyle(k.id) && Number.isFinite(k.width));
    } catch {
        return;
    }
    const select = $('drawBridgeStyle');
    for (const k of kits) {
        if ([...select.options].some(o => o.value === k.id)) continue;
        const o = document.createElement('option');
        o.value = k.id;
        o.textContent = k.name;
        select.append(o);
    }
}

/** The deck field's hint, as index.html has it. */
let deckTitle = null;

/** A kit sets its own width (Width shows it, greyed out) and has no rails of ours; its Deck left empty slopes. A rope
 *  bridge hangs from its banks (Deck greyed out, saying so). */
function kitWidth() {
    const kit = kitOf($('drawBridgeStyle').value),
        rope = hangs($('drawBridgeStyle').value),
        deck = $('drawBridgeDeck');
    $('drawBridgeWidth').disabled = !!kit;
    $('drawBridgeRails').disabled = !!kit;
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

/** Whether a bridge is open. */
export const bridgeOpen = () => !!open;

/** The bridge open (its id; null: none, or one being laid). */
export const openBridgeId = () => open?.id ?? null;

/** Closes the bridge open; nothing changes. */
export function closeBridge() {
    open = null;
    drag = null;
}

/** The Draw overlay's draft for the bridge open, or null: its outline and its two ends. */
export function bridgeOverlay(a) {
    if (!open) return null;
    const b = { ...made(a), from: open.from, to: open.to },
        banks = bankHeights(a, b);
    const ends = [
        { x: open.from[0], y: open.from[1], z: deckAlong(b, 0, banks) },
        { x: open.to[0], y: open.to[1], z: deckAlong(b, Infinity, banks) },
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
function showFields(b) {
    $('drawBridgeWidth').value = b.width;
    $('drawBridgeDeck').value = b.deck ?? '';
    $('drawBridgeStyle').value = b.style;
    // (A kit this server hasn't got: shown as planks, which is what it builds here.)
    if ($('drawBridgeStyle').value !== b.style) $('drawBridgeStyle').value = 'planks';
    $('drawBridgeRails').checked = b.rails;
    kitWidth();
}

/** Opens bridge `id` as a click on it does. False when the area has none. */
export function openBridge(id) {
    const b = ctx.area()?.bridges.find(x => x.id === id);
    if (!b) return false;
    open = { id: b.id, from: [...b.from], to: [...b.to] };
    showFields(b);
    say(`Bridge ${b.id} is open: drag its middle to move it, an end to move that end; its fields change it. Delete takes it away.`);
    return true;
}

/** A press on the ground at `p` (event `e`) with Draw > Bridge. Whether the pointer should be kept until it comes up. A press
 *  on a bridge's model takes that bridge, its deck seen at an angle being far from the ground under the pointer; the ground under
 *  a deck takes it too (its model may not have come yet). */
export function bridgeDown(e, p) {
    const a = ctx.area();
    // (where the pointer meets a bridge's model, if it does)
    const m = ctx.view.pickBridge?.(e.clientX, e.clientY) ?? null;
    const hold = kind => {
        drag = { kind, at: m && kind === 'move' ? m : p, was: { from: [...open.from], to: [...open.to] } };
        if (m && kind === 'move') drag.level = m.z;
    };
    if (open?.id != null) {
        const b = made(a);
        // (its ends where the overlay draws them, at the deck's height, or where its model's ramps meet the ground)
        const near = ([x, y]) =>
            [endHeight(a, b, { x, y }), a.groundAt(x, y)].some(z => {
                const s = ctx.view.screenAt(x, y, z);
                return s && Math.hypot(s.x - e.clientX, s.y - e.clientY) <= GRAB_PX;
            });
        const end = near(open.from) ? 'from' : near(open.to) ? 'to' : null;
        const on = m ? m.id === open.id : bridgeAt([{ ...b, from: open.from, to: open.to }], p);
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
    open = { id: null, from: [p.x, p.y], to: [p.x, p.y] };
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
    } else open[drag.kind] = [p.x, p.y];
    ctx.refresh();
}

/** The pointer came up: the bridge laid or moved is applied. Whether Draw > Bridge held it. */
export function bridgeUp() {
    if (!drag) return false;
    const was = drag;
    drag = null;
    const moved = !was.was || was.was.from.some((v, k) => v !== open.from[k]) || was.was.to.some((v, k) => v !== open.to[k]);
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
            if (now) open = { id: now.id, from: [...now.from], to: [...now.to] };
        }
        ctx.refresh();
        return;
    }
    let r;
    try {
        r = edit(a, { type: 'bridge', bridge: b });
    } catch (err) {
        say(`The bridge wasn't built: ${err.message}`);
        return;
    }
    open = { id: r.bridge.id, from: [...r.bridge.from], to: [...r.bridge.to] };
    showFields(r.bridge);
    ctx.view.updateBridges();
    saveSoon();
    const deck = hangs(r.bridge.style)
        ? 'hanging from bank to bank'
        : r.bridge.deck === null
          ? 'its deck sloping from bank to bank'
          : `its deck at ${r.bridge.deck} m`;
    say(
        `Bridge ${r.bridge.id}, ${Math.round(bridgeLength(r.bridge) * 10) / 10} m, ${deck}. Drag it to move it, an end to move that end; Delete takes it away; Ctrl+Z undoes.`,
    );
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
    if (!open || e.ctrlKey || e.metaKey || e.altKey) return false;
    if (e.key === 'Enter') applyBridge();
    else if (e.key === 'Delete') removeBridge();
    else if (e.key === 'Escape') {
        closeBridge();
        say('');
        ctx.refresh();
    } else return false;
    return true;
}

/** After undo, redo or another's edit: the bridge open closes if it was taken away, and follows it if it moved. */
export function followBridge(a) {
    if (open?.id == null) return;
    const now = a.bridges.find(x => x.id === open.id);
    if (!now) open = null;
    else if (!drag) open = { id: now.id, from: [...now.from], to: [...now.to] };
}
