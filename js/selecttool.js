// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The Select tool: a box, circle or lasso round placed and scattered objects, things and an imported area's own objects, then
// move, turn or delete them together, each as one edit (one undo step, sent to a live session as any edit is); or, with Lines, a
// Draw curve or a body of water to open or delete. ajh-finux's Select tool (Finux contributors), from his fork's
// select-objects.js, select-spines.js, selection-panel.js and select-feedback.js, on this editor's edit commands, keys and panels.
// `members` is a plain set of identities. His saved groups (groups.js) hook in at expand() (a hit on a member takes its whole
// group) and pivot() (a group turns round its first member), and are made, renamed and let go from the panel's Groups.

import { itemFree } from './layers.js';
import { $, el, say } from './dom.js';
import { keymap } from './keys.js';
import { SPACING } from './area.js';
import { curveLine } from './sides.js';
import { streamWater } from './streams.js';
import { curveNoun } from './roads.js';
import {
    SELECT_MAX,
    boundedDelta,
    combine,
    hitsOf,
    marquee,
    matching,
    moveCommand,
    destinations,
    pivotOf,
    precisionStep,
    removeCommand,
    selectables,
    unchanged,
} from './selection.js';
import { projectedOutlines, drawnIdentities, focusSelection, focusAt } from './selectview.js';
import { ageCommand, agePanel } from './aged.js';
import { initThingList } from './thinglist.js';
import { initGroundSelect } from './groundselect.js';
import { GROUP_NAME_MAX, groupName, groupOf, groupPivot, newGroupId, nextGroupName, partGroups, wholeGroup, withGroups } from './groups.js';

const SVG = 'http://www.w3.org/2000/svg';
const DEG = Math.PI / 180;
const PREFS = 'landscaper.select';
const YELLOW = '#ffe17c',
    CYAN = '#61e5ea',
    LINE = '#7da9a4',
    WATER = '#6598b5';
/** How near a curve's point (px) or line (px) a click takes it. */
const NEAR_POINT = 10,
    NEAR_LINE = 7;

/**
 * Sets the tool up. `ctx`: `area()`, `tool()`, `view`, `readOnly()`, `thingsTool`, `apply(cmd)` (an edit, everything redrawn after),
 * `selectTool(id)`, `store`, `footing(o)` (an object's height where it stands, place.js) and `openCurve(id)` (drawtool.js).
 */
export function initSelectTool(ctx) {
    const view = ctx.view,
        canvas = view.renderer.domElement;
    let on = false,
        area = null,
        members = new Set(),
        gesture = null,
        pending = false,
        chosen = null, // Lines: { kind: 'curve' | 'water', id }
        dismissed = false,
        listDismissed = false,
        svg = null,
        rmb = null;
    const shapeButtons = [...$('selectShape').children];
    const fields = {
        action: $('selectAction'),
        operation: $('selectOperation'),
        match: $('selectMatch'),
        dx: $('selectDx'),
        dy: $('selectDy'),
        turn: $('selectTurn'),
        nudge: $('selectNudge'),
        axis: $('selectAxis'),
        snap: $('selectSnap'),
        grid: $('selectGrid'),
        groupName: $('selectGroupName'),
        groupList: $('selectGroupList'),
        what: $('selectWhat'),
    };
    fields.groupName.maxLength = GROUP_NAME_MAX;
    // The choices are kept in this browser, as the brush settings are; the offsets aren't.
    let shape = 'box';
    {
        let p = null;
        try {
            p = JSON.parse(ctx.store.get(PREFS) ?? 'null');
        } catch {
            /* none kept */
        }
        if (['lines', 'box', 'circle', 'lasso'].includes(p?.shape)) shape = p.shape;
        for (const k of ['operation', 'match', 'axis', 'what'])
            if (p && [...fields[k].options].some(o => o.value === p[k])) fields[k].value = p[k];
        if (p?.snap !== undefined) fields.snap.checked = !!p.snap;
        for (const k of ['grid', 'nudge']) if (Number.isFinite(p?.[k])) fields[k].value = p[k];
        listDismissed = p?.list === false;
    }
    function remember() {
        ctx.store.set(
            PREFS,
            JSON.stringify({
                shape,
                operation: fields.operation.value,
                match: fields.match.value,
                axis: fields.axis.value,
                what: fields.what.value,
                snap: fields.snap.checked,
                grid: +fields.grid.value,
                nudge: +fields.nudge.value,
                list: !listDismissed,
            }),
        );
    }

    const editable = () => !ctx.readOnly();
    const lines = () => shape === 'lines';
    /** Whether the shapes pick the ground's heights (groundselect.js) rather than objects. */
    const ground = () => !lines() && fields.what.value === 'ground';
    const groundSel = initGroundSelect({
        view,
        area: () => ctx.area(),
        apply: cmd => ctx.apply(cmd),
        editable,
        on: () => on && ground(),
        changed: () => refresh(),
    });

    /** Everything there is to select, the selection kept to what is still there (undo, someone else's edit in a live session). */
    function state() {
        const a = ctx.area();
        if (a !== area) {
            area = a;
            members = new Set();
            chosen = null;
            gesture = null;
            resetDelta();
        }
        if (!a) return { all: [], chosen: [] };
        // (what Show hides can't be selected, even as a group's member)
        const all = [],
            hidden = new Set();
        for (const s of selectables(a, ctx.thingsTool.ghosts())) {
            if (hides(s)) hidden.add(s.identity);
            else all.push(s);
        }
        const by = new Map(all.map(s => [s.identity, s]));
        for (const id of members) if (!by.has(id)) members.delete(id);
        return { all, by, hidden, chosen: [...members].map(id => by.get(id)) };
    }
    /** Whether selectable `s` is hidden by Show (Trees, Imported tile objects). */
    const hides = s => (s.kind === 'object' ? !view.objectVisible(s.record) : ctx.thingsTool.hiddenTree(s.record));

    // --- Saved groups (groups.js) ----------------------------------------------------------------------------------------
    /** The identities a hit on `ids` takes: themselves, and every member of a group one of them is in. */
    const expand = ids => withGroups(ctx.area(), ids);
    /** What a selection turns round: a group's first member when it is one group, whole; else the middle of where they stand. */
    const pivot = chosenList => groupPivot(ctx.area(), chosenList) ?? pivotOf(chosenList);
    /** The group the selection is, whole, or null. */
    const selectedGroup = () => (members.size ? wholeGroup(ctx.area(), members) : null);
    /** A line saying why the selection can't move as it is (it holds part of a group), or null. */
    function partial(list) {
        const [p] = partGroups(
            ctx.area(),
            list.map(s => s.identity),
        );
        if (!p) return null;
        if (p.group.members.some(m => state().hidden.has(m)))
            return `Group ${p.group.name} holds trees Show hides: tick Show > Trees to move it whole.`;
        return `Only part of group ${p.group.name} is selected: click one of its members to take it whole, or ungroup it.`;
    }
    function makeGroup() {
        const { chosen: list } = state(),
            a = ctx.area();
        if (pending || list.length < 2 || !editable()) return;
        const inOne = list.map(s => groupOf(a, s.identity)).find(Boolean);
        if (inOne) return say(`Some of these are in group ${inOne.name} already: ungroup it first. An object is in one group at most.`);
        let name;
        try {
            name = groupName(fields.groupName.value || nextGroupName(a));
        } catch (err) {
            return say(err.message);
        }
        const out = ctx.apply({ type: 'group', action: 'create', id: newGroupId(), name, members: list.map(s => s.identity) });
        fields.groupName.value = '';
        say(
            out?.group
                ? `Group ${name} made of ${list.length}; it turns round ${describe(list[0])}. Click any of them to select it whole.`
                : 'Nothing was grouped: the selection changed meanwhile.',
        );
        refresh();
    }
    function renameGroup() {
        const g = selectedGroup();
        if (pending || !g || !editable()) return;
        let name;
        try {
            name = groupName(fields.groupName.value);
        } catch (err) {
            return say(err.message);
        }
        if (name === g.name) return;
        ctx.apply({ type: 'group', action: 'rename', id: g.id, name });
        fields.groupName.value = '';
        say(`Group ${g.name} is now ${name}.`);
        refresh();
    }
    function ungroup() {
        const g = selectedGroup();
        if (pending || !g || !editable()) return;
        ctx.apply({ type: 'group', action: 'ungroup', id: g.id });
        say(`Group ${g.name} let go: its ${g.members.length} stay where they are, still selected. Ctrl+Z groups them again.`);
        refresh();
    }
    function pickGroup(id) {
        const g = ctx.area()?.groups.find(x => x.id === id);
        if (!g || pending) return;
        members = new Set(g.members);
        resetDelta();
        state();
        say(`Group ${g.name}: ${members.size} selected.`);
        refresh();
    }
    /** How the panel names selectable `s`. */
    const describe = s =>
        s.kind === 'object' ? `${s.model || 'object'} ${s.record.id}` : `${s.record.name || s.record.tag || s.type || s.kind}`;

    // --- Age ------------------------------------------------------------------------------------------------------------
    /** The selection's baked objects, which can age. */
    const ageable = () =>
        state()
            .chosen.filter(s => s.kind === 'object' && s.record.baked !== false && !s.record.model.startsWith('@import:'))
            .map(s => s.record);
    const age = agePanel($('selectAge'), 'select', (set, sliding) => {
        if (sliding || pending || !editable()) return;
        const list = ageable(),
            cmd = ageCommand(list, set);
        if (!cmd) return;
        ctx.apply(cmd);
        say(`Aged ${list.length === 1 ? 'one object' : `${list.length} objects`}. Ctrl+Z takes it back.`);
        refresh();
    });
    // (its outline is drawn round what the view shows, and the aged model comes in later)
    view.onAged = () => on && refresh();

    // --- Move and turn ------------------------------------------------------------------------------------------------
    function resetDelta() {
        fields.dx.value = fields.dy.value = fields.turn.value = '0';
    }
    const raw = () => ({ dx: Number(fields.dx.value), dy: Number(fields.dy.value), angle: Number(fields.turn.value) * DEG });
    /** The move the panel asks for, bounded to where the selection may go: `{ dx, dy, angle, pivot }`, or `{ error }`. */
    function delta(list, r = raw()) {
        try {
            if (Math.abs(r.angle) > 2 * Math.PI + 1e-9) throw new Error('Enter a turn of -360 to 360 degrees.');
            const p = pivot(list);
            const d = boundedDelta(ctx.area(), list, {
                ...r,
                pivot: p,
                axis: fields.axis.value,
                snap: fields.snap.checked,
                spacing: fields.grid.value,
            });
            return { ...d, angle: r.angle, pivot: p };
        } catch (err) {
            return { error: err.message };
        }
    }
    const moves = d => !d.error && (d.dx !== 0 || d.dy !== 0 || d.angle !== 0);

    /** Moves (and turns) the selection by `d` (delta()) as one edit. */
    async function commit(d) {
        const { chosen: list } = state();
        if (pending || !list.length || !moves(d) || !editable()) return false;
        const part = partial(list);
        if (part) {
            say(part);
            return false;
        }
        pending = true;
        refresh();
        try {
            const a = ctx.area(),
                where = destinations(list, d);
            // Each object stands on the ground where it goes, as Place stands it (footing.js).
            const heights = new Map();
            await Promise.all(
                list
                    .filter(s => s.kind === 'object')
                    .map(async s => {
                        const w = where.get(s.identity);
                        try {
                            heights.set(s.identity, await ctx.footing({ ...s.record, x: w.x, y: w.y, bearing: w.bearing }));
                        } catch {
                            /* its model unread: it keeps its height */
                        }
                    }),
            );
            // (another area opened, or the selection changed under it, while the models were read)
            if (ctx.area() !== a) return false;
            const now = state().chosen;
            if (!unchanged(list, now)) {
                say('The selection changed while it was being moved: nothing moved. Try again.');
                return false;
            }
            ctx.apply(moveCommand(a, list, d, s => heights.get(s.identity)));
            say(`Moved ${list.length === 1 ? 'one object' : `${list.length} objects`}. Ctrl+Z takes it back.`);
            return true;
        } catch (err) {
            say(err.message);
            return false;
        } finally {
            pending = false;
            refresh();
        }
    }
    async function applyPanel() {
        const { chosen: list } = state(),
            d = delta(list);
        if (d.error) return say(d.error);
        if (await commit(d)) resetDelta();
        refresh();
    }
    function nudge(x, y) {
        try {
            const step = precisionStep(fields.nudge.value, 'Nudge');
            fields.dx.value = String(Number(fields.dx.value) + x * step);
            fields.dy.value = String(Number(fields.dy.value) + y * step);
            const d = delta(state().chosen);
            if (!d.error) {
                fields.dx.value = String(d.dx);
                fields.dy.value = String(d.dy);
            }
        } catch (err) {
            say(err.message);
        }
        refresh();
    }

    // --- Delete, match, focus -----------------------------------------------------------------------------------------
    function remove() {
        const { chosen: list } = state();
        if (pending || gesture || !list.length || !editable()) return;
        ctx.apply(removeCommand(list));
        members = new Set();
        resetDelta();
        say(`Removed ${list.length === 1 ? 'one object' : `${list.length} objects`}. Ctrl+Z puts them back.`);
        refresh();
    }
    function same(criterion) {
        const { all } = state();
        if (pending || !members.size) return;
        const hits = matching(all, members, drawnIdentities(view), criterion);
        if (!hits.length) return say(`Nothing shown has the same ${criterion} as the selection.`);
        const next = combine(members, expand(hits), fields.operation.value);
        if (!next) return say(`At most ${SELECT_MAX} at a time: narrow the selection first.`);
        members = next;
        resetDelta();
        say(`${hits.length} shown with the same ${criterion}, across the whole area.`);
        refresh();
    }
    function focus() {
        if (!members.size || gesture) return;
        const r = focusSelection(view, members);
        if (!r.count) say('None of the selection is shown.');
        else if (!r.moved) say('The selection is too big for the camera to show at once.');
        else
            say(
                `Showing ${r.count === 1 ? 'the selected object' : `the ${r.count} selected`}${r.count < members.size ? ` (${members.size - r.count} not shown)` : ''}.`,
            );
        refresh();
    }
    function clear() {
        if (pending) return;
        members = new Set();
        gesture = null;
        resetDelta();
        refresh();
    }

    // --- Lines: Draw curves and bodies of water -----------------------------------------------------------------------
    /** The curves and bodies of water to pick, each `{ kind, id, label, lines: [[{x, y}]], points: [{x, y}] }` in area metres. */
    function lineEntries() {
        const a = ctx.area();
        if (!a) return [];
        // (a hidden or locked layer's curves can't be picked: layers.js)
        const out = a.curves
            .filter(c => itemFree(a, `curve:${c.id}`))
            .map((c, k) => ({
                kind: 'curve',
                id: c.id,
                label: `${curveNoun(c)[0].toUpperCase()}${curveNoun(c).slice(1)} ${c.id}`,
                lines: [curveLine(c)],
                points: c.anchors.map(p => ({ x: p.x, y: p.y })),
                order: k,
            }));
        a.water.forEach((b, k) => {
            if (streamWater(a, b)) return; // (a stream's water is its curve's)
            out.push({
                kind: 'water',
                id: b.id,
                label: `Water ${k + 1}, level ${b.level.toFixed(2)} m`,
                lines: [],
                points: [{ x: b.i * SPACING, y: b.j * SPACING }],
            });
        });
        return out;
    }
    const screen = p => view.screenAt(p.x, p.y);
    function nearestLine(e) {
        const at = { x: e.clientX, y: e.clientY },
            entries = lineEntries();
        let hit = null,
            best = NEAR_POINT;
        for (const en of entries)
            for (const p of en.points) {
                const s = screen(p),
                    d = s ? Math.hypot(s.x - at.x, s.y - at.y) : Infinity;
                if (d < best) [best, hit] = [d, en];
            }
        if (hit) return hit;
        best = NEAR_LINE;
        for (const en of entries)
            for (const path of en.lines)
                for (let k = 1; k < path.length; k++) {
                    const s0 = screen(path[k - 1]),
                        s1 = screen(path[k]);
                    if (!s0 || !s1) continue;
                    const vx = s1.x - s0.x,
                        vy = s1.y - s0.y,
                        t = Math.max(0, Math.min(1, ((at.x - s0.x) * vx + (at.y - s0.y) * vy) / (vx * vx + vy * vy || 1)));
                    const d = Math.hypot(s0.x + vx * t - at.x, s0.y + vy * t - at.y);
                    if (d < best) [best, hit] = [d, en];
                }
        return hit;
    }
    const chosenEntry = () => (chosen ? lineEntries().find(en => en.kind === chosen.kind && en.id === chosen.id) : null);
    function openLine() {
        const en = chosenEntry();
        if (!en) return;
        if (en.kind === 'curve') {
            ctx.selectTool('draw');
            ctx.openCurve(en.id);
        } else {
            ctx.selectTool('water');
            say('Drag on the water to change its level; Shift-click it to drain it.');
        }
    }
    function deleteLine() {
        const en = chosenEntry(),
            a = ctx.area();
        if (!en || !editable()) return;
        if (en.kind === 'curve') {
            ctx.apply({ type: 'curveRemove', id: en.id });
            say(`${en.label} deleted. Ctrl+Z takes it back.`);
        } else {
            const body = a.water.findIndex(b => b.id === en.id);
            if (body < 0) return;
            ctx.apply({ type: 'waterDrain', body });
            say(`${en.label.split(',')[0]} drained. Ctrl+Z takes it back.`);
        }
        chosen = null;
        refresh();
    }

    // --- The list of what is in the area (thinglist.js) ----------------------------------------------------------------
    const list = initThingList({
        box: $('selectList'),
        search: $('selectListSearch'),
        count: $('selectListCount'),
        readOnly: () => !editable(),
        shown: kind => ctx.thingsTool.shown.has(kind),
        // (through the Show menu's own tick, so the menu and its button say the same)
        setShown(kind, on) {
            const box = document.querySelector(`#menuShow input[data-kind="${kind}"]`);
            if (!box || box.checked === on) return;
            box.checked = on;
            box.dispatchEvent(new Event('change'));
        },
        choose(ids, at) {
            if (pending || gesture) return;
            if (lines()) shape = 'box';
            members = new Set(expand(ids));
            resetDelta();
            listed.selection = members;
            refresh();
            look(at);
        },
        // (the menu a right-click on it in the view opens)
        menu(identity, x, y) {
            if (pending || gesture) return;
            const items = menuFor(identity);
            listed.selection = members;
            openMenu(x, y, items);
        },
        remove(identity) {
            const { by } = state();
            const s = by?.get(identity);
            if (pending || gesture || !s || !editable()) return;
            ctx.apply(removeCommand([s]));
            members.delete(identity);
            say(`Removed ${describe(s)}. Ctrl+Z puts it back.`);
            refresh();
        },
    });
    /** What the list was last given: the area's selectables are listed again when the area changed (`listed.dirty`), and the
     *  selection lit again when it changed; a selection the list didn't make is scrolled into sight. */
    const listed = { area: null, dirty: true, count: -1, selection: null, shown: '' };
    function refreshList(all) {
        const a = ctx.area();
        if (listed.dirty || listed.area !== a || listed.count !== all.length) {
            listed.dirty = false;
            listed.area = a;
            listed.count = all.length;
            list.setEntries(all);
        }
        const shown = [...ctx.thingsTool.shown].sort().join();
        if (shown !== listed.shown) {
            listed.shown = shown;
            list.redraw();
        }
        list.setSelection(members, listed.selection !== members);
        listed.selection = members;
    }
    /** Brings the camera round entry `e` (thinglist.js) of the list: what is drawn of it, else the ground where it stands (a kind
     *  the Show menu hides). */
    function look(e) {
        const r = focusSelection(view, new Set([e.identity]));
        if (r.moved) return say(`${e.name}: selected.`);
        if (r.count) return say(`${e.name}: selected; too big for the camera to show at once.`);
        const a = ctx.area(),
            s = state().by?.get(e.identity),
            z = (Number.isFinite(s?.record.z) ? s.record.z : a.floorAt(e.x, e.y)) + (s?.record.raise ?? 0);
        focusAt(view, e.x, e.y, z);
        say(`${e.name}: selected. Its kind is hidden on the map: tick it in the list or the Show menu to see it.`);
    }

    // --- Drawing ------------------------------------------------------------------------------------------------------
    function polygon(points, colour, { fill = 'none', dashed = false, closed = true, width = 2 } = {}) {
        const r = canvas.getBoundingClientRect(),
            p = document.createElementNS(SVG, closed ? 'polygon' : 'polyline');
        p.setAttribute('points', points.map(q => `${q.x - r.left},${q.y - r.top}`).join(' '));
        p.setAttribute('stroke', colour);
        p.setAttribute('stroke-width', String(width));
        p.setAttribute('fill', fill);
        if (dashed) p.setAttribute('stroke-dasharray', '6 4');
        svg.append(p);
    }
    function dot(q, colour, radius = 4) {
        const r = canvas.getBoundingClientRect(),
            c = document.createElementNS(SVG, 'circle');
        c.setAttribute('cx', String(q.x - r.left));
        c.setAttribute('cy', String(q.y - r.top));
        c.setAttribute('r', String(radius));
        c.setAttribute('fill', colour);
        svg.append(c);
    }
    function drawLines() {
        for (const en of lineEntries()) {
            const sel = chosen && en.kind === chosen.kind && en.id === chosen.id,
                colour = sel ? YELLOW : en.kind === 'water' ? WATER : LINE;
            for (const path of en.lines) {
                // (split where the line goes behind the camera)
                let run = [];
                for (const p of path) {
                    const s = screen(p);
                    if (s) run.push(s);
                    else if (run.length) {
                        if (run.length > 1) polygon(run, colour, { closed: false, width: sel ? 3 : 2 });
                        run = [];
                    }
                }
                if (run.length > 1) polygon(run, colour, { closed: false, width: sel ? 3 : 2 });
            }
            for (const p of en.points) {
                const s = screen(p);
                if (s) dot(s, colour, en.kind === 'water' ? 6 : 4);
            }
        }
    }

    /** Draws the outlines and sets the panel's buttons and lines. */
    function refresh() {
        const { all, chosen: list } = state();
        $('selectObjects').hidden = lines() || ground();
        $('selectLines').hidden = !lines();
        $('selectWhatRow').hidden = lines();
        $('selectGround').hidden = !ground();
        if (on && ground()) groundSel.refresh();
        else groundSel.hide();
        for (const b of shapeButtons) {
            b.classList.toggle('active', b.dataset.shape === shape);
            b.setAttribute('aria-pressed', String(b.dataset.shape === shape));
        }
        $('selectPanel').hidden = !on || dismissed;
        $('selectReopen').hidden = !on || !dismissed;
        $('selectListPanel').hidden = !on || listDismissed;
        $('selectListReopen').hidden = !on || !listDismissed;
        svg?.replaceChildren();
        if (!on || !ctx.area()) return;
        if (!listDismissed) refreshList(all);
        if (ground()) return;
        if (!svg) {
            svg = document.createElementNS(SVG, 'svg');
            svg.classList.add('select-overlay');
            svg.setAttribute('aria-hidden', 'true');
            document.body.append(svg);
        }
        const r = canvas.getBoundingClientRect();
        Object.assign(svg.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px` });
        svg.setAttribute('viewBox', `0 0 ${r.width} ${r.height}`);
        canvas.style.cursor = gesture?.move ? 'grabbing' : fields.action.value === 'move' && !lines() && members.size ? 'grab' : 'default';
        if (lines()) {
            const en = chosenEntry();
            if (chosen && !en) chosen = null;
            $('selectLineInfo').textContent = en ? en.label : 'Nothing chosen.';
            $('selectLineOpen').disabled = !en;
            $('selectLineOpen').textContent = en?.kind === 'water' ? 'Open in Water' : 'Open in Draw';
            $('selectLineDelete').disabled = !en || !editable();
            $('selectLineDelete').textContent = en?.kind === 'water' ? 'Drain' : 'Delete';
            drawLines();
            return;
        }
        const d = delta(list),
            some = list.length > 0;
        const g = selectedGroup();
        $('selectCount').textContent = some ? `${list.length} selected${g ? `: group ${g.name}` : ''}.` : 'Nothing selected.';
        $('selectClear').disabled = pending || !some;
        $('selectFocus').disabled = pending || !some;
        $('selectDelete').disabled = pending || !some || !editable();
        $('selectSameModel').disabled = $('selectSameType').disabled = pending || !some;
        const off = pending || !some || !editable();
        for (const id of ['selectWest', 'selectEast']) $(id).disabled = off || fields.axis.value === 'north-south';
        for (const id of ['selectSouth', 'selectNorth']) $(id).disabled = off || fields.axis.value === 'east-west';
        $('selectApply').disabled = off || !moves(d);
        $('selectCancel').disabled = pending || (!gesture && !moves(d) && raw().dx === 0 && raw().dy === 0 && raw().angle === 0);
        $('selectPreview').textContent = !some
            ? ''
            : d.error
              ? d.error
              : moves(d)
                ? `${d.dx.toFixed(2)} m east, ${d.dy.toFixed(2)} m north${d.angle ? `, turned ${(d.angle / DEG).toFixed(1)}°` : ''}. Enter or Apply moves them.`
                : '';
        refreshGroups(list);
        const old = ageable();
        $('selectAge').hidden = !old.length;
        // (what they show is the first one's: they may differ)
        if (old.length) age.show(old[0].age);
        age.enable(!pending && editable(), '');
        const outlines = projectedOutlines(view, members);
        for (const ps of outlines.values()) polygon(ps, YELLOW);
        if (some && moves(d)) for (const ps of projectedOutlines(view, members, d).values()) polygon(ps, CYAN, { dashed: true });
        if (gesture?.points) polygon(marquee(shape, gesture.points), CYAN, { fill: '#61e5ea22', dashed: true });
    }

    /** The panel's Groups: the area's list, and what the buttons do with the selection. */
    function refreshGroups(list) {
        const a = ctx.area(),
            groups = a?.groups ?? [],
            g = selectedGroup();
        const want = groups.map(x => `${x.id}\u0000${x.name}\u0000${x.members.length}`).join('\u0001');
        if (fields.groupList.dataset.list !== want) {
            fields.groupList.dataset.list = want;
            fields.groupList.replaceChildren(
                el('option', { value: '', textContent: groups.length ? `Select a group (${groups.length})` : 'No groups yet' }),
                ...groups.map(x => el('option', { value: x.id, textContent: `${x.name} (${x.members.length})` })),
            );
        }
        fields.groupList.value = g?.id ?? '';
        fields.groupList.disabled = pending || !groups.length;
        const grouped = list.some(s => groupOf(a, s.identity));
        $('selectGroupMake').disabled = pending || list.length < 2 || grouped || !editable();
        $('selectGroupRename').disabled = pending || !g || !editable();
        $('selectGroupUngroup').disabled = pending || !g || !editable();
        const part = partial(list);
        $('selectGroupInfo').textContent = g
            ? `Group ${g.name}: turns round ${(() => {
                  const first = list.find(s => s.identity === g.members.find(m => members.has(m)));
                  return first ? describe(first) : 'its first member';
              })()}.`
            : (part ?? (grouped ? 'Holds whole groups and more: it moves round its middle.' : ''));
    }

    // --- The pointer ---------------------------------------------------------------------------------------------------
    function down(e) {
        if (!on || e.button !== 0 || !ctx.area()) return;
        e.preventDefault();
        e.stopImmediatePropagation();
        if (pending) return;
        if (ground()) {
            groundSel.down(e, shape);
            try {
                canvas.setPointerCapture(e.pointerId);
            } catch {
                /* a pointer already up */
            }
            return;
        }
        if (lines()) {
            const hit = nearestLine(e);
            chosen = hit ? { kind: hit.kind, id: hit.id } : null;
            refresh();
            return;
        }
        if (fields.action.value === 'move') {
            const start = view.pick(e.clientX, e.clientY);
            if (!start || !members.size || !editable()) return;
            gesture = { move: true, start, dx: Number(fields.dx.value) || 0, dy: Number(fields.dy.value) || 0 };
        } else
            gesture = {
                points: [{ x: e.clientX, y: e.clientY }],
                operation: e.altKey ? 'subtract' : e.shiftKey ? 'add' : fields.operation.value,
            };
        try {
            canvas.setPointerCapture(e.pointerId);
        } catch {
            /* a pointer already up */
        }
        refresh();
    }
    function drag(e) {
        if (!gesture) return;
        if (gesture.move) {
            const p = view.pick(e.clientX, e.clientY);
            if (!p) return;
            fields.dx.value = String(gesture.dx + p.x - gesture.start.x);
            fields.dy.value = String(gesture.dy + p.y - gesture.start.y);
            const d = delta(state().chosen);
            if (!d.error) {
                fields.dx.value = String(Math.round(d.dx * 1000) / 1000);
                fields.dy.value = String(Math.round(d.dy * 1000) / 1000);
            }
        } else {
            const p = { x: e.clientX, y: e.clientY };
            if (shape === 'lasso') {
                if (Math.hypot(p.x - gesture.points.at(-1).x, p.y - gesture.points.at(-1).y) >= 2) gesture.points.push(p);
            } else gesture.points = [gesture.points[0], p];
        }
        refresh();
    }
    function up(e) {
        if (!gesture) return;
        drag(e);
        const g = gesture;
        gesture = null;
        if (g.points) {
            const outlines = projectedOutlines(view, new Set(state().all.map(s => s.identity)));
            const hits = hitsOf(outlines, shape, g.points, fields.match.value);
            const next = combine(members, expand(hits), g.operation);
            if (!next) say(`At most ${SELECT_MAX} at a time: use a smaller shape.`);
            else {
                members = next;
                resetDelta();
            }
        }
        refresh();
    }
    canvas.addEventListener('pointerdown', down, true);
    window.addEventListener('pointermove', e => {
        if (gesture) drag(e);
    });
    window.addEventListener('pointerup', e => {
        if (gesture && e.button === 0) up(e);
    });
    canvas.addEventListener('pointercancel', () => {
        groundSel.cancel();
        if (!gesture) return;
        if (gesture.move) {
            fields.dx.value = String(gesture.dx);
            fields.dy.value = String(gesture.dy);
        }
        gesture = null;
        refresh();
    });
    // A right-click that doesn't move (a drag turns the view): the selection's menu, in place of a marker's.
    canvas.addEventListener('pointerdown', e => {
        if (on && e.button === 2) rmb = { x: e.clientX, y: e.clientY, t: performance.now() };
    });
    canvas.addEventListener(
        'pointerup',
        e => {
            if (!on || e.button !== 2 || !rmb) return;
            const still = Math.hypot(e.clientX - rmb.x, e.clientY - rmb.y) <= 4 && performance.now() - rmb.t < 600;
            rmb = null;
            if (!still) return;
            if (ground()) return;
            const items = menuAt(e);
            if (items === null) return;
            e.stopImmediatePropagation();
            openMenu(e.clientX, e.clientY, items);
        },
        true,
    );

    /** The right-click menu's items at the pointer: null to leave it to the marker's menu. */
    function menuAt(e) {
        if (lines()) {
            const hit = nearestLine(e);
            if (!hit) return [];
            chosen = { kind: hit.kind, id: hit.id };
            refresh();
            return [
                { label: hit.kind === 'water' ? 'Open in Water' : 'Open in Draw', run: openLine },
                { label: hit.kind === 'water' ? 'Drain' : 'Delete', run: deleteLine, disabled: !editable() },
            ];
        }
        const { all } = state();
        const outlines = projectedOutlines(view, new Set(all.map(s => s.identity)));
        const [hit] = hitsOf(outlines, shape, [{ x: e.clientX, y: e.clientY }]);
        return hit ? menuFor(hit) : [];
    }
    /** The menu of `hit` (an identity), right-clicked in the view or in the list. */
    function menuFor(hit) {
        // (a right-click on one outside the selection selects it alone, as a file manager does)
        // (a group's member alone: its menu's Delete takes only it out of the area and the group)
        if (!members.has(hit)) {
            members = new Set([hit]);
            resetDelta();
            refresh();
        }
        const g = groupOf(ctx.area(), hit),
            whole = selectedGroup();
        const n = members.size,
            items = [
                { label: n > 1 ? `Delete the ${n} selected` : 'Delete', run: remove, disabled: !editable() },
                { label: 'Focus', run: focus },
                { label: 'Select the same model', run: () => same('model') },
                { label: 'Select the same type', run: () => same('type') },
            ];
        if (g && whole?.id !== g.id) items.push({ label: `Select group ${g.name}`, run: () => pickGroup(g.id) });
        if (whole) items.push({ label: `Ungroup ${whole.name}`, run: ungroup, disabled: !editable() });
        // A thing's properties are the Things tool's.
        if (n === 1 && !hit.startsWith('object:') && editable()) {
            const id = hit.startsWith('thing:') ? Number(hit.slice(6)) : hit.slice(9);
            items.unshift({
                label: 'Properties',
                run: () => {
                    ctx.selectTool('things');
                    ctx.thingsTool.pick(id);
                },
            });
        }
        return items;
    }
    function openMenu(x, y, items) {
        const m = $('ctxMenu');
        m.textContent = '';
        if (!items.length) {
            m.hidden = true;
            return;
        }
        for (const it of items) {
            const b = el('button', { type: 'button', className: 'menu-item', textContent: it.label, disabled: !!it.disabled });
            b.onclick = () => {
                m.hidden = true;
                it.run();
            };
            m.appendChild(b);
        }
        m.style.left = `${Math.min(x, window.innerWidth - 190)}px`;
        m.style.top = `${Math.min(y, window.innerHeight - items.length * 44 - 12)}px`;
        m.hidden = false;
    }

    // --- The panel ----------------------------------------------------------------------------------------------------
    for (const b of shapeButtons)
        b.onclick = () => {
            if (pending) return;
            shape = b.dataset.shape;
            gesture = null;
            remember();
            refresh();
        };
    $('selectClose').onclick = () => {
        dismissed = true;
        refresh();
        $('selectReopen').focus();
    };
    $('selectReopen').onclick = () => {
        dismissed = false;
        refresh();
        $('selectClose').focus();
    };
    $('selectListClose').onclick = () => {
        listDismissed = true;
        remember();
        refresh();
        $('selectListReopen').focus();
    };
    $('selectListReopen').onclick = () => {
        listDismissed = false;
        listed.dirty = true;
        remember();
        refresh();
        $('selectListClose').focus();
    };
    $('selectClear').onclick = clear;
    $('selectFocus').onclick = focus;
    $('selectDelete').onclick = remove;
    $('selectSameModel').onclick = () => same('model');
    $('selectSameType').onclick = () => same('type');
    $('selectApply').onclick = applyPanel;
    $('selectCancel').onclick = () => {
        gesture = null;
        resetDelta();
        refresh();
    };
    $('selectGroupMake').onclick = makeGroup;
    $('selectGroupRename').onclick = renameGroup;
    $('selectGroupUngroup').onclick = ungroup;
    fields.groupList.onchange = () => {
        if (fields.groupList.value) pickGroup(fields.groupList.value);
    };
    $('selectLineOpen').onclick = openLine;
    $('selectLineDelete').onclick = deleteLine;
    $('selectWest').onclick = () => nudge(-1, 0);
    $('selectEast').onclick = () => nudge(1, 0);
    $('selectSouth').onclick = () => nudge(0, -1);
    $('selectNorth').onclick = () => nudge(0, 1);
    for (const f of [fields.dx, fields.dy, fields.turn]) f.oninput = refresh;
    for (const f of [fields.action, fields.operation, fields.match, fields.axis, fields.snap, fields.grid, fields.nudge, fields.what])
        f.onchange = () => {
            remember();
            refresh();
        };
    // Enter and Escape in the panel's own boxes apply and cancel, as the editor's keys pass over a box being typed in.
    $('selectPanel').addEventListener('keydown', e => {
        if (!e.target.matches('input') || (e.key !== 'Enter' && e.key !== 'Escape')) return;
        e.preventDefault();
        if (e.target === fields.groupName) {
            if (e.key === 'Enter') (selectedGroup() ? renameGroup : makeGroup)();
            else fields.groupName.value = '';
            return;
        }
        if (e.key === 'Enter') applyPanel();
        else {
            resetDelta();
            refresh();
        }
    });
    view.controls?.addEventListener('change', () => {
        if (on) refresh();
    });
    window.addEventListener('resize', () => {
        if (on) refresh();
    });

    return {
        get active() {
            return on;
        },
        /** The tool is chosen. */
        show() {
            if (on) return;
            on = true;
            listed.dirty = true;
            refresh();
        },
        /** Another tool is chosen: the selection is let go. */
        hide() {
            if (!on) return;
            on = false;
            members = new Set();
            chosen = null;
            gesture = null;
            resetDelta();
            canvas.style.cursor = '';
            refresh();
        },
        /** Redraws the outlines (the area changed: undo, someone else's edit, models arriving). */
        refresh() {
            listed.dirty = true;
            if (on) refresh();
        },
        /** Ground's picked patch, copy and paste (for the browser check). */
        get ground() {
            return groundSel.state;
        },
        /** The selection's identities (for tests and the browser check). */
        get selection() {
            return [...members];
        },
        /** The list's rows (for the browser check). */
        get listRows() {
            return list.rows;
        },
        /** Selects `ids` (identities), as a drag would with Replace. */
        select(ids) {
            members = new Set(expand(ids));
            resetDelta();
            refresh();
        },
        /** Keys: true when used. */
        key(e) {
            if (!on) return false;
            if (ground()) return groundSel.key(e);
            if (gesture) {
                if (e.key === 'Escape') {
                    gesture = null;
                    refresh();
                    return true;
                }
                return false;
            }
            const a = keymap.match(e, 'selected')?.id;
            if (lines()) {
                if (chosen && a === 'selected.delete') {
                    if (!e.repeat) deleteLine();
                    return true;
                }
                if (chosen && e.key === 'Enter') {
                    openLine();
                    return true;
                }
                if (chosen && e.key === 'Escape') {
                    chosen = null;
                    refresh();
                    return true;
                }
                return false;
            }
            if (!members.size) return false;
            if (a === 'selected.delete') {
                if (!e.repeat) remove();
                return true;
            }
            if (a === 'selected.focus') {
                focus();
                return true;
            }
            const turn = { 'selected.left': 15, 'selected.right': -15 }[a];
            if (turn && editable()) {
                const d = delta(state().chosen, { dx: 0, dy: 0, angle: turn * DEG });
                if (d.error) say(d.error);
                else commit(d);
                return true;
            }
            if (e.key === 'Enter') {
                applyPanel();
                return true;
            }
            if (e.key === 'Escape') {
                const r = raw();
                if (r.dx || r.dy || r.angle) resetDelta();
                else members = new Set();
                refresh();
                return true;
            }
            return false;
        },
    };
}
