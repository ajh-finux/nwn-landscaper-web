// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The Things tool: creatures, waypoints, triggers (area transitions too), sounds, encounters, stores, items
// on the ground, doors and real placeables, placed on the ground and given the settings a builder needs
// (tag, name, scripts, variables). The area keeps them in `area.things`; landscaper writes them into the
// area's GIT on export. Blueprints (what a creature, door or sound is) are searched on the server.

import { THING_COLOURS, css } from './thingcolours.js';
import { stateOf } from './emitters.js';
import { blueprintModel, blueprintState, creatureName, creaturePreview, itemPreview, modelPreview } from './preview.js';
import { api, failure, json } from './api.js';
import { store } from './dom.js';
import { Transformer } from './transform.js';
import { edit, editLive } from './edits.js';
import { keymap } from './keys.js';
import { importName } from './tilefits.js';
import { doorwayAt, doorwayOf, doorwayUnder, frame, free, roomWallAt } from './doorways.js';

const KINDS = [
    { id: 'creature', kind: 'creature', label: 'Creature', blueprint: true, bearing: true },
    { id: 'waypoint', kind: 'waypoint', label: 'Waypoint', bearing: true },
    {
        id: 'transition',
        kind: 'trigger',
        label: 'Transition',
        shape: true,
        preset: { fields: { Type: 1 } },
        note: 'Draw the area a character steps into to be taken to another area: click its corners, then Enter. Fill in its destination (a waypoint or door tag) below.',
    },
    {
        id: 'trigger',
        kind: 'trigger',
        label: 'Trigger',
        shape: true,
        note: 'Draw its outline: click the corners, then Enter (or click the first corner). Scripts go below.',
    },
    { id: 'sound', kind: 'sound', label: 'Sound', blueprint: true },
    {
        id: 'encounter',
        kind: 'encounter',
        label: 'Encounter',
        blueprint: true,
        shape: true,
        note: 'Pick an encounter, then draw where it spawns: click the corners, then Enter.',
    },
    { id: 'store', kind: 'store', label: 'Store', blueprint: true, bearing: true },
    { id: 'item', kind: 'item', label: 'Item', blueprint: true },
    { id: 'door', kind: 'door', label: 'Door', blueprint: true, bearing: true },
    {
        id: 'placeable',
        kind: 'placeable',
        label: 'Placeable',
        blueprint: true,
        bearing: true,
        note: 'Pick a blueprint below (its settings come with it), then click the ground to place it. For scenery from a model, the Place tool is quicker.',
    },
];
/** Which kinds of thing show on the map out of the Things tool (the Show menu), kept in this browser. In the tool, all do. */
const SHOW_KEY = 'landscaper.showThings';
const SHOW_DEFAULT = ['creature', 'waypoint', 'trigger', 'sound', 'encounter', 'store', 'item', 'door'];
/** Kinds drawn as their model (the view), moved and turned with the Place tool's handles and keys. Not sized: the game has no
 *  size for them. */
const MODEL_KINDS = new Set(['door', 'placeable']);

/**
 * The Things tool: its panel, its markers on the map, and the forms of the thing selected.
 *
 * Two files add methods to this class when app.js imports them, so that neither this file nor they grow too long:
 * - thingprops.js, the properties panel: `linkTargets`, `renderOriginals`, `blueprintFields`, `loadLists`, `propsForm`,
 *   `renderProps`, `contentsSection`, `equipmentSection` and `destinationPicker`;
 * - newbp.js, the builder's own blueprints (many methods, and only that feature uses them): `bpFinder`, `bpCreateForm`, `bpEdit`,
 *   `bpConversationRow`, `bpProperties`, `bpGear`, `bpAppearance` and `bpDoorLook`.
 * Every other method is here.
 */
/** What tells search results apart: a blueprint's resref, a creature look's row (every look shares its stock base's resref). */
const bpKey = b => (b.source === 'look' ? `look:${b.look}` : b.resref);

export class ThingsTool {
    /** `ctx`: { $, area(), view, readOnly(), saveSoon(), say(text) }. */
    constructor(ctx) {
        this.ctx = ctx;
        this.armed = KINDS[0];
        this.blueprint = null;
        this.selectedId = null;
        this.draft = null;
        this.drag = null;
        this.meta = null;
        this.originals = [];
        this.toolset = [];
        this.selectedKey = null;
        this.results = [];
        this.seq = 0;
        // An imported area's doorways, and the area and import they are of (doorways.js).
        this.doorways = [];
        this.doorwaysOf = null;
        // The selected door's or placeable's handles: what they move (`handle`, see syncHandle) and the Place tool's code for them.
        this.handle = null;
        this.handleFor = null;
        this.modelNames = new Map();
        ctx.view.thingModel = t => this.modelOf(t);
        ctx.view.thingState = t => stateOf(t, blueprintState(t.kind, t.blueprint || t.resref), this.area().originals?.edited?.[t.key]);
        ctx.view.thingLamp = t => t.lamp ?? blueprintState(t.kind, t.blueprint || t.resref)?.lamp;
        ctx.view.thingSeat = t => this.seatOf(t);
        ctx.view.doorSill = t => this.sill(t);
        this.transformer = new Transformer({
            view: ctx.view,
            area: () => this.area(),
            selected: () => this.handle,
            flat: async () => null,
            settle: o => (this.sill(o) ?? this.area().floorAt(o.x, o.y)) + (o.raise ?? 0),
            command: o => this.handleCommand(o),
            moved: (h, o) => {
                Object.assign(h, { x: o.x, y: o.y, z: o.z, bearing: o.bearing });
                this.refreshSoon();
            },
            say: text => ctx.say(text),
            changed: (_o, final) => final && this.changed(),
            sizes: false,
        });
        try {
            this.shown = new Set(JSON.parse(store.get(SHOW_KEY)) ?? SHOW_DEFAULT);
        } catch {
            this.shown = new Set(SHOW_DEFAULT);
        }
        const { $ } = ctx;
        const chips = $('thingKinds');
        for (const k of KINDS) {
            const b = document.createElement('button');
            b.type = 'button';
            b.dataset.kind = k.id;
            b.textContent = k.label;
            b.style.setProperty('--kind', css(THING_COLOURS[k.kind] ?? 0xffffff));
            b.onclick = () => this.arm(k);
            chips.appendChild(b);
        }
        let timer = null;
        $('thingSearch').oninput = () => {
            clearTimeout(timer);
            timer = setTimeout(() => this.search(), 250);
        };
        $('thingDelete').onclick = () => this.remove(this.selected());
        $('thingFinish').onclick = () => this.finishDraft();
        $('inspectorClose').onclick = () => this.deselect();
        this.arm(KINDS[0], false);
    }

    area() {
        return this.ctx.area();
    }
    selected() {
        return this.area()?.things.find(t => t.id === this.selectedId) ?? null;
    }
    kindOf(t) {
        return (
            KINDS.find(k => k.kind === t.kind && (!k.preset || Object.entries(k.preset.fields).every(([f, v]) => t.fields?.[f] === v))) ??
            KINDS.find(k => k.kind === t.kind)
        );
    }

    async loadMeta() {
        if (this.meta) return this.meta;
        // (one question at a time: a second caller waits for the answer already coming)
        this.metaAsk ??= (async () => {
            try {
                const r = await api('/api/things-meta');
                if (r.ok) this.meta = await r.json();
            } catch {
                /* try again next time */
            }
        })().finally(() => {
            this.metaAsk = null;
        });
        await this.metaAsk;
        return this.meta ?? { kinds: [], template: {} };
    }

    /** The waypoints and doors of the builder's areas (`allLinks`, for Go to linked area: arealinks.js), and of those in this
     *  area's module (`moduleLinks`, what its doors and transitions are offered to lead to). */
    async loadLinks() {
        const a = this.area();
        this.moduleLinks = [];
        this.allLinks = [];
        if (!a) return;
        let list = [];
        try {
            const r = await api('/api/links?all=1');
            if (r.ok) list = (await r.json()).links ?? [];
        } catch {
            /* none */
        }
        if (this.area() !== a) return;
        this.allLinks = list;
        this.moduleLinks = list.filter(l => l.module === (a.module || a.name));
        if (this.active) this.renderProps();
    }

    /** An imported area's own objects (the server reads them from the kept original). */
    async loadOriginals() {
        this.loadDoorways();
        const a = this.area();
        this.originals = [];
        this.toolset = [];
        this.selectedKey = null;
        // (another area: nothing of the last one's is being worked on, so no change can carry it into this one)
        this.workOrig = null;
        this.draft = null;
        this.redrawing = null;
        this.drag = null;
        if (!a) return;
        // (this area's links, not the last one's: what its doors lead to is offered and gone to from them)
        if (this.active) this.loadLinks();
        const name = a.name;
        const read = async (path, field) => {
            try {
                const r = await api(`${path}?name=${encodeURIComponent(name)}`);
                if (r.ok) return (await r.json())[field] ?? [];
            } catch {
                /* none */
            }
            return [];
        };
        const [list, toolset] = await Promise.all([read('/api/originals', 'originals'), read('/api/toolset-objects', 'objects')]);
        if (this.area() !== a) return; // another area was opened meanwhile
        this.originals = list;
        this.toolset = toolset;
        this.refresh();
        // (the Select tool's list, open meanwhile, takes them in at once)
        this.ctx.originalsLoaded?.();
    }

    /** The originals still in the area, where the editor now has them. */
    ghosts() {
        const o = this.area()?.originals;
        if (!o) return [];
        return this.originals
            .filter(g => !o.removed.includes(g.key))
            .map(g => {
                g = withLook(g, o.edited?.[g.key]);
                const m = o.moved[g.key];
                if (!m) return g;
                const dx = m.x - g.x,
                    dy = m.y - g.y;
                return {
                    ...g,
                    x: m.x,
                    y: m.y,
                    // (moved, it stands on the ground there, as the export puts it)
                    z: undefined,
                    bearing: m.bearing ?? g.bearing,
                    outline: m.outline ?? g.outline?.map(([x, y]) => [x + dx, y + dy]),
                };
            });
    }

    /** What is drawn besides the editor's own things: the originals, and the objects placed in the toolset since the last export
     * (shown so they aren't missed; the next export keeps them, and only the toolset edits them). */
    markers() {
        return this.toolset.length ? this.ghosts().concat(this.toolset) : this.ghosts();
    }

    /** Says what toolset object `hit` is, if it is one: it can't be picked or moved here. */
    toolsetHit(hit) {
        const t = typeof hit === 'string' && hit.startsWith('toolset:') && this.toolset.find(x => x.key === hit);
        if (!t) return false;
        this.ctx.say(`${t.name || t.tag || t.resref} (${t.kind} placed in the toolset): edit it in the toolset; the next export keeps it`);
        return true;
    }

    /** Whether placeable `t` is a tree the Show menu's Trees hides. */
    hiddenTree(t) {
        const view = this.ctx.view;
        return view.showTrees === false && t.kind === 'placeable' && !!view.models?.isTree(this.modelOf(t));
    }

    /** The seat placeable `t` is (seats.js): null when nobody sits on it, a static one's too, undefined until the engine has said. */
    seatOf(t) {
        if (t.kind !== 'placeable') return null;
        const model = this.modelOf(t),
            // (an original has every field its own)
            blueprint = t.key ? null : blueprintState(t.kind, t.blueprint || t.resref),
            edited = t.key ? this.area().originals?.edited?.[t.key] : null,
            look = t.key ? edited : t;
        if (!model) return model;
        // (the export writes one given a size or a tilt not static)
        const drawn = (look?.scale ?? 1) !== 1 || look?.pitch || look?.roll;
        if (Number(edited?.fields?.Static ?? (drawn ? 0 : (t.fields?.Static ?? blueprint?.static)))) return null;
        return this.ctx.view.seatBook?.of(model, edited?.fields?.OnUsed ?? (t.fields?.OnUsed || blueprint?.used || ''));
    }

    /** The model thing `t` (a door or placeable) is drawn as: an original's own (the engine reads it from the area's file), else
     *  its blueprint's, asked for once a blueprint. Undefined while it is asked for (the view draws it once it is in), null when
     *  it has none (its marker is drawn). */
    modelOf(t) {
        // (a creature: its blueprint, in the look it was given, as the server bakes it: creatureModel)
        if (t.kind === 'creature') return creatureName(t);
        if (!MODEL_KINDS.has(t.kind)) return null;
        if (t.model !== undefined) return t.model || null;
        const resref = t.blueprint || t.resref;
        if (!resref) return null;
        const key = `${t.kind}:${resref}`;
        if (!this.modelNames.has(key)) {
            this.modelNames.set(key, undefined);
            blueprintModel(t.kind, resref).then(m => {
                // (the engine not there: asked again on the next redraw)
                if (m === undefined) this.modelNames.delete(key);
                else this.modelNames.set(key, m);
                // (a tree is known only now: Show's Trees may hide it)
                if (m && !this.active && this.ctx.view.showTrees === false) this.refresh();
                else if (m) this.ctx.view.redrawThings?.();
            });
        }
        return this.modelNames.get(key);
    }

    /** The selected door or placeable as the handles move it (`{ x, y, z, bearing, scale, id, key }`: the thing's id, or the
     *  original's key), made again when another is selected; null when none is, or out of the tool. */
    syncHandle() {
        if (this.transformer.active) return;
        const a = this.area();
        const t = a && this.active && !this.draft && !this.ctx.readOnly?.() ? (this.selected() ?? this.selectedGhost()) : null;
        const on = t && MODEL_KINDS.has(t.kind) && !(t.outline?.length >= 3) ? t : null;
        const who = on ? (on.key ?? `#${on.id}`) : null;
        const raise = on?.raise ?? 0;
        const where = on && {
            kind: on.kind,
            x: on.x,
            y: on.y,
            z: (this.sill(on) ?? a.floorAt(on.x, on.y)) + raise,
            raise,
            bearing: on.bearing ?? 0,
        };
        if (who !== this.handleFor) {
            this.handleFor = who;
            this.handle = on ? { ...where, scale: 1, id: on.key ? null : on.id, key: on.key ?? null } : null;
            this.transformer.show(this.handle);
        } else if (this.handle) {
            Object.assign(this.handle, where);
            this.transformer.place(this.handle);
        }
    }

    /** Each frame: the handles follow the selected one (dragged, turned with Q/E) and stay one size on screen. */
    frame() {
        if (!this.handle) return;
        if (this.transformer.active) this.transformer.place(this.handle);
        else this.syncHandle();
    }

    /** The edit that writes where the handles put the selected one (`o`, the transform's copy) back to it: the thing, or the
     *  original's move. */
    handleCommand(o) {
        const at = { x: round(o.x), y: round(o.y), bearing: round(o.bearing, 3) };
        if (o.key)
            return {
                type: 'set',
                changes: [{ path: ['originals', 'moved', o.key], value: { ...this.area().originals.moved[o.key], ...at } }],
            };
        return { type: 'set', changes: Object.entries(at).map(([f, value]) => ({ path: ['things', { id: o.id }, f], value })) };
    }

    selectedGhost() {
        return this.selectedKey ? (this.ghosts().find(x => x.key === this.selectedKey) ?? null) : null;
    }

    /** Ticks or unticks a kind of thing in the Show menu. */
    setShown(kind, on) {
        this.shown[on ? 'add' : 'delete'](kind);
        store.set(SHOW_KEY, JSON.stringify([...this.shown]));
        this.refresh();
    }

    show() {
        this.active = true;
        this.ctx.onActive?.();
        this.loadMeta();
        this.loadLinks();
        this.loadDoorways();
        this.refresh();
        this.search();
    }

    /** The properties panel on the right is there while something is selected in the tool. */
    syncInspector() {
        const el = this.ctx.$('inspector');
        if (el) el.hidden = !this.active || this.ctx.$('thingProps').hidden;
    }

    /** Closes the inspector: nothing selected. */
    deselect() {
        this.selectedId = null;
        this.selectedKey = null;
        this.workOrig = null;
        this.refresh();
    }

    hide() {
        this.transformer.cancel();
        this.active = false;
        this.ctx.onActive?.();
        this.workOrig = null;
        this.draft = null;
        this.redrawing = null;
        this.drag = null;
        this.selectedId = null;
        this.selectedKey = null;
        this.refresh();
        this.ctx.$('thingProps').hidden = true;
        this.ctx.$('thingOrigs').hidden = true;
        this.syncInspector();
    }

    arm(k, now = true) {
        this.armed = k;
        this.draft = null;
        this.redrawing = null;
        this.blueprint = null;
        const { $ } = this.ctx;
        for (const b of $('thingKinds').children) b.classList.toggle('active', b.dataset.kind === k.id);
        $('thingPick').hidden = !k.blueprint;
        $('thingSearch').value = '';
        $('thingHint').textContent =
            k.note ??
            (k.blueprint
                ? 'Pick one below, then click the ground to place it (drag to turn it).'
                : 'Click the ground to place it (drag to turn it).');
        if (now) {
            this.search();
            this.refresh();
        }
    }

    async search() {
        const k = this.armed;
        if (!k.blueprint) {
            this.ctx.$('thingResults').textContent = '';
            return;
        }
        const mine = ++this.seq,
            q = this.ctx.$('thingSearch').value.trim();
        const res = await api(`/api/blueprints?kind=${k.kind}&q=${encodeURIComponent(q)}&limit=60`);
        const list = res.ok ? ((await json(res)).blueprints ?? []) : [];
        const why = res.ok ? '' : await failure(res);
        if (mine !== this.seq) return;
        const box = this.ctx.$('thingResults');
        // The entries going now are watched no more (the observer holds on to each until it scrolls into view).
        this._previews?.clear();
        box.textContent = '';
        for (const b of list) {
            const e = document.createElement('button');
            e.type = 'button';
            e.className = `bp${this.blueprint && bpKey(this.blueprint) === bpKey(b) ? ' active' : ''}`;
            e.innerHTML = `<span class="thumb"></span><span class="txt"><b></b><small></small></span>`;
            e.querySelector('b').textContent = b.name;
            e.querySelector('small').textContent =
                b.source === 'look'
                    ? `look · on a stock ${b.resref}`
                    : `${b.resref}${b.source === 'game' ? ' · stock' : b.source === 'mine' ? ' · mine' : ''}`;
            // What a creature looks like, drawn when its entry scrolls into view.
            // The module's creatures and items come from the review service; a placeable's or door's model from the game's data.
            if ((['creature', 'item'].includes(k.kind) && b.source === 'module') || ['placeable', 'door'].includes(k.kind)) {
                e.classList.add('has-thumb');
                this.previews().observe(e.querySelector('.thumb'), k.kind, b.resref);
            }
            e.onclick = () => {
                this.blueprint = b;
                for (const x of box.children) x.classList.remove('active');
                e.classList.add('active');
                this.ctx.say(`${k.label}: ${b.name}. Click the ground to place it.`);
                this.bpFinder();
            };
            box.appendChild(e);
        }
        if (!list.length) box.textContent = why || (q ? 'Nothing matches.' : 'Nothing found.');
        this.bpFinder();
    }

    /** Watches the thumbnail boxes and fills each in once, as it comes into view. */
    previews() {
        if (this._previews) return this._previews;
        const what = new WeakMap();
        const make = (kind, resref) =>
            kind === 'creature'
                ? creaturePreview(resref)
                : kind === 'item'
                  ? itemPreview(resref)
                  : modelPreview(this.ctx.view.models, kind, resref);
        const io = new IntersectionObserver(
            entries => {
                for (const en of entries) {
                    if (!en.isIntersecting) continue;
                    io.unobserve(en.target);
                    const [kind, resref] = what.get(en.target);
                    make(kind, resref).then(url => {
                        if (!url || !en.target.isConnected) return;
                        en.target.style.backgroundImage = `url(${url})`;
                        en.target.classList.add('ready');
                    });
                }
            },
            { root: this.ctx.$('thingResults'), rootMargin: '40px' },
        );
        this._previews = {
            observe: (el, kind, resref) => {
                what.set(el, [kind, resref]);
                io.observe(el);
            },
            clear: () => io.disconnect(),
        };
        return this._previews;
    }

    // --- Doorways ----------------------------------------------------------------------------------------------------------

    /** Reads the doorways of the area's import, once each time the tool opens on it (a tile may have been swapped since). */
    async loadDoorways() {
        const a = this.area(),
            name = importName(a);
        if (this.doorwaysOf !== a) this.doorways = [];
        this.doorwaysOf = a;
        if (!name) return;
        try {
            const r = await api(`/api/import-doors?name=${encodeURIComponent(name)}`);
            if (!r.ok || this.area() !== a) return;
            this.doorways = (await r.json()).doors ?? [];
            // (doors in them go to their height)
            if (this.doorways.length) this.refresh();
        } catch {
            /* a door goes where it is clicked */
        }
    }

    /** The height of the doorway door `t` stands in, or null. */
    sill(t) {
        return t.kind === 'door' && this.doorwaysOf === this.area() ? (doorwayOf(this.doorways, t)?.z ?? null) : null;
    }

    /** The doorways with no door in them but `but` (a thing's id or an original's key). */
    freeDoorways(but = null) {
        if (this.doorwaysOf !== this.area() || !this.doorways.length) return [];
        const doors = [...this.area().things, ...this.markers()].filter(t => t.kind === 'door' && (t.key ?? t.id) !== but);
        return free(this.doorways, doors);
    }

    /** Where a door pointed at with event `e`, over ground point `p`, hangs: the doorway under the pointer or beside `p`, else the
     *  room's wall there; null for the open ground. */
    hangs(p, e) {
        const list = this.freeDoorways(),
            view = this.ctx.view;
        return (
            (list.length && doorwayUnder(list, e.clientX, e.clientY, (x, y, z) => view.screenAt(x, y, z))) ||
            (p && (doorwayAt(list, p) ?? roomWallAt(this.area(), p)))
        );
    }

    /** The pointer's look over `p` (null: off the ground; event `e`), nothing held. With a door to place, lights the doorways and
     *  the one it would hang in. */
    cursor(p, e) {
        const view = this.ctx.view,
            hit = view.pickThing(e.clientX, e.clientY) != null,
            door = !hit && !this.draft && this.armed.kind === 'door' && this.blueprint;
        const at = door && this.hangs(p, e);
        view.setSpots(
            door
                ? {
                      others: this.freeDoorways()
                          .filter(d => d !== at)
                          .map(frame),
                      at: at ? frame(at) : null,
                  }
                : null,
        );
        if (hit || at) return 'pointer';
        return p && (this.draft || !this.armed.blueprint || this.blueprint) ? 'crosshair' : '';
    }

    /** `at` (`{ x, y, bearing? }`), where a drag has door `t`, moved into the doorway or onto the room's wall beside it. */
    hung(t, at) {
        const to = doorwayAt(this.freeDoorways(t.key ?? t.id), at) ?? roomWallAt(this.area(), at, t.bearing ?? 0);
        this.ctx.view.setSpots(to ? { at: frame(to) } : null);
        return to ? { ...at, x: round(to.x), y: round(to.y), bearing: round(to.bearing, 3) } : at;
    }

    // --- The mouse ---------------------------------------------------------------------------------------------------

    /** A press on the terrain at `p` ({x, y}); true if it started something that follows the mouse. */
    down(e, p) {
        const area = this.area();
        // The corners of the selected outline: drag one, Shift+click takes it out; Alt+click on an edge adds one.
        if (!this.draft) {
            const c = this.outlineOf();
            if (c) {
                const corner = this.ctx.view.pickCorner(e.clientX, e.clientY);
                if (corner && String(corner.id) === String(c.id)) {
                    if (e.shiftKey) {
                        this.removeCorner(c, corner.index);
                        return false;
                    }
                    this.drag = { corner: corner.index, c, from: p };
                    return true;
                }
                if (e.altKey && this.addCorner(c, p)) return false;
            }
        }
        const hit = this.ctx.view.pickThing(e.clientX, e.clientY);
        if (!this.draft && this.toolsetHit(hit)) return false;
        if (!this.draft && typeof hit === 'string') {
            // One of an imported area's own objects.
            const g = this.ghosts().find(x => x.key === hit);
            if (!g) return false;
            this.selectedId = null;
            this.selectedKey = hit;
            // (with its reshaped outline, if it has one, to move along with it)
            const outline = area.originals.moved[hit]?.outline?.map(q => [...q]);
            this.drag = { orig: hit, from: p, x: g.x, y: g.y, bearing: g.bearing, outline };
            this.refresh();
            this.ctx.say(
                `${g.name || g.tag || g.resref} (original ${g.kind}): drag to move · ${turnKeys(g)} · ${keymap.label('selected.delete')} takes it out${g.outline?.length ? ' · drag a corner, Alt+click an edge to add one, Shift+click a corner to remove it' : ''} · Esc to deselect`,
            );
            return true;
        }
        if (!this.draft && hit != null) {
            const t = area.things.find(x => x.id === hit);
            this.select(hit);
            this.drag = { t, from: p, x: t.x, y: t.y, bearing: t.bearing ?? 0, outline: t.outline?.map(q => [...q]) };
            return true;
        }
        const k = this.armed;
        if (this.draft) {
            // Closing: back on the first corner.
            const [fx, fy] = this.draft[0] ?? [Infinity, Infinity];
            if (this.draft.length >= 3 && Math.hypot(p.x - fx, p.y - fy) < 1.5) {
                this.finishDraft();
                return false;
            }
            this.draft.push([round(p.x), round(p.y)]);
            this.refresh();
            return false;
        }
        if (k.shape) {
            if (k.blueprint && !this.blueprint) {
                this.ctx.say(`Pick a ${k.label.toLowerCase()} blueprint first.`);
                return false;
            }
            this.draft = [[round(p.x), round(p.y)]];
            this.ctx.say('Click the other corners, then press Enter (or click the first corner).');
            this.refresh();
            return false;
        }
        if (k.blueprint && !this.blueprint) {
            this.ctx.say(`Pick a ${k.label.toLowerCase()} below first.`);
            return false;
        }
        const to = k.kind === 'door' ? this.hangs(p, e) : null;
        if (to) {
            // (in a doorway it already faces the right way: no drag to turn it)
            const t = { ...this.make(k, { x: round(to.x), y: round(to.y) }), bearing: round(to.bearing, 3) };
            this.select(edit(area, { type: 'add', list: 'things', values: [t] }).added[0].id);
            this.ctx.view.setSpots(null);
            this.changed();
            return false;
        }
        // (its drag turns it, in the same edit)
        const live = editLive(area, { type: 'add', list: 'things', values: [this.make(k, { x: round(p.x), y: round(p.y) })] }),
            t = live.result.added[0];
        this.select(t.id);
        this.drag = { t, from: p, turn: true, began: true, live };
        this.changed();
        return true;
    }

    move(p) {
        const d = this.drag;
        if (!d) return;
        // One edit (and undo step) for a drag, taken when it first moves something (a click that only selects makes none).
        if (!d.began && Math.hypot(p.x - d.from.x, p.y - d.from.y) > 0.05) d.began = true;
        if (!d.began) return;
        const cmd = this.dragCommand(d, p);
        if (cmd && d.live?.open) d.live.update(cmd);
        else if (cmd) d.live = editLive(this.area(), cmd);
        // (the original's next move reads its new shape)
        if (d.c?.ghost) d.c.ghost = this.ghosts().find(x => x.key === d.c.ghost.key) ?? d.c.ghost;
        this.refreshSoon();
    }

    /** The edit drag `d` makes with the pointer at `p`: a corner moved, an original or a thing moved, or a new thing turned; null
     *  when it changes nothing yet. Each is the whole drag's, from where it began. */
    dragCommand(d, p) {
        const a = this.area(),
            clamp = (v, hi) => Math.min(hi, Math.max(0, v)),
            dx = p.x - d.from.x,
            dy = p.y - d.from.y;
        if (d.corner !== undefined) {
            d.outline ??= (d.c.thing ?? d.c.ghost).outline.map(q => [...q]);
            const outline = d.outline.map(q => [...q]);
            outline[d.corner] = [round(clamp(p.x, a.sizeX)), round(clamp(p.y, a.sizeY))];
            return this.outlineCommand(d.c, outline);
        }
        const shifted = () => d.outline?.map(([x, y]) => [round(clamp(x + dx, a.sizeX)), round(clamp(y + dy, a.sizeY))]);
        if (d.orig) {
            const g = this.ghosts().find(x => x.key === d.orig),
                to = { x: round(clamp(d.x + dx, a.sizeX)), y: round(clamp(d.y + dy, a.sizeY)), bearing: d.bearing },
                at = g?.kind === 'door' ? this.hung({ key: d.orig, bearing: d.bearing }, to) : to;
            // A reshaped outline moves with it (without one, ghosts() shifts the imported shape).
            if (d.outline) at.outline = shifted();
            return { type: 'set', changes: [{ path: ['originals', 'moved', d.orig], value: at }] };
        }
        if (d.turn) {
            if (Math.hypot(p.x - d.t.x, p.y - d.t.y) <= 0.5) return null;
            return { type: 'add', list: 'things', values: [{ ...d.t, bearing: round(Math.atan2(p.y - d.t.y, p.x - d.t.x), 3) }] };
        }
        const to = {
                x: round(clamp(d.x + dx, a.sizeX)),
                y: round(clamp(d.y + dy, a.sizeY)),
                ...(d.t.kind === 'door' && { bearing: d.bearing }),
            },
            at = d.t.kind === 'door' ? this.hung({ id: d.t.id, bearing: d.bearing }, to) : to;
        if (d.outline) at.outline = shifted();
        return { type: 'set', changes: Object.entries(at).map(([f, value]) => ({ path: ['things', { id: d.t.id }, f], value })) };
    }

    /** The outline being edited: the selected thing's (`{ id, thing }`), or the selected original's (`{ id: key, ghost }`). */
    outlineOf() {
        const t = this.selected();
        if (t?.outline?.length >= 3) return { id: t.id, thing: t };
        const g = this.selectedKey && this.ghosts().find(x => x.key === this.selectedKey);
        return g?.outline?.length >= 3 ? { id: g.key, ghost: g } : null;
    }

    /** The edit that writes `outline` back: onto the thing (its first corner is where it stands), or as the original's new shape. */
    outlineCommand(c, outline) {
        if (c.thing) {
            const at = { outline, x: outline[0][0], y: outline[0][1] };
            return { type: 'set', changes: Object.entries(at).map(([f, value]) => ({ path: ['things', { id: c.thing.id }, f], value })) };
        }
        const m = this.area().originals.moved[c.ghost.key],
            g = c.ghost;
        return {
            type: 'set',
            changes: [
                {
                    path: ['originals', 'moved', g.key],
                    value: { x: m?.x ?? g.x, y: m?.y ?? g.y, bearing: m?.bearing ?? g.bearing, outline },
                },
            ],
        };
    }

    removeCorner(c, index) {
        const outline = (c.thing ?? c.ghost).outline;
        if (outline.length <= 3) {
            this.ctx.say('An outline needs at least three corners.');
            return;
        }
        edit(
            this.area(),
            this.outlineCommand(
                c,
                outline.filter((_, i) => i !== index).map(q => [...q]),
            ),
        );
        this.changed();
    }

    /** Alt+click: a new corner on the edge nearest to `p` (within 2 m); false if no edge is near. */
    addCorner(c, p) {
        const o = (c.thing ?? c.ghost).outline;
        let best = null;
        for (let i = 0; i < o.length; i++) {
            const [ax, ay] = o[i],
                [bx, by] = o[(i + 1) % o.length];
            const len2 = (bx - ax) ** 2 + (by - ay) ** 2 || 1;
            const t = Math.min(1, Math.max(0, ((p.x - ax) * (bx - ax) + (p.y - ay) * (by - ay)) / len2));
            const q = [ax + (bx - ax) * t, ay + (by - ay) * t],
                d = Math.hypot(p.x - q[0], p.y - q[1]);
            if (d < 2 && (!best || d < best.d)) best = { i, q, d };
        }
        if (!best) return false;
        const next = o.map(q => [...q]);
        next.splice(best.i + 1, 0, [round(best.q[0]), round(best.q[1])]);
        edit(this.area(), this.outlineCommand(c, next));
        this.changed();
        return true;
    }

    /** The markers redrawn once a frame, however many mouse events came (the panels wait for the end of the drag). */
    refreshSoon() {
        if (this.pending) return;
        this.pending = requestAnimationFrame(() => {
            this.pending = 0;
            const a = this.area();
            if (a && this.active) this.ctx.view.setThings(a.things, this.selectedId, this.draft, this.markers(), this.selectedKey);
        });
    }

    up() {
        const d = this.drag;
        if (!d) return;
        this.drag = null;
        this.ctx.view.setSpots(null);
        if (d.began) {
            d.live?.end();
            this.changed();
        } else this.refresh();
    }

    // --- Things ------------------------------------------------------------------------------------------------------

    /** Selects what `hit` names (a thing's id, or an original's key) for editing: its properties open in the panel. */
    pick(hit) {
        if (this.toolsetHit(hit)) return;
        if (typeof hit === 'string') {
            this.selectedId = null;
            this.selectedKey = hit;
            this.workOrig = null;
            this.refresh();
            const g = this.ghosts().find(x => x.key === hit);
            if (g) this.ctx.say(`${g.name || g.tag || g.resref} (original ${g.kind}): edit its properties on the left`);
        } else {
            this.select(hit);
        }
    }

    /** What a right-click on `hit` can do: [{ label, run }]. */
    menuFor(hit) {
        if (this.toolsetHit(hit)) return [];
        if (typeof hit === 'string') {
            const g = this.ghosts().find(x => x.key === hit);
            if (!g) return [];
            return [
                { label: 'Edit properties', run: () => this.pick(hit) },
                { label: 'Take it out', run: () => this.takeOut(hit) },
            ];
        }
        const t = this.area()?.things.find(x => x.id === hit);
        if (!t) return [];
        return [
            { label: 'Edit properties', run: () => this.pick(hit) },
            { label: 'Delete', run: () => this.remove(t) },
        ];
    }

    make(k, at) {
        const a = this.area(),
            id = a.nextThingId;
        const t = {
            id,
            kind: k.kind,
            blueprint: this.blueprint?.resref ?? '',
            x: at.x,
            y: at.y,
            bearing: 0,
            ...(at.outline ? { outline: at.outline } : {}),
        };
        if (k.preset) t.fields = { ...k.preset.fields };
        // A creature look: the stock creature it stands on, wearing it and named after it.
        if (k.blueprint && this.blueprint?.thing) {
            t.fields = { ...t.fields, ...this.blueprint.thing.fields };
            if (this.blueprint.thing.name) t.name = this.blueprint.thing.name;
        }
        if (!k.blueprint) {
            // A plain one has no blueprint to name it: a tag from the area and its number.
            const prefix = { waypoint: 'WP', trigger: 'TRG', transition: 'TRG' }[k.id] ?? 'T';
            t.tag = `${prefix}_${a.name}_${id}`.slice(0, 32);
        }
        if (this.blueprint?.name && k.blueprint) t.label = this.blueprint.name;
        return t;
    }

    finishDraft() {
        const a = this.area(),
            pts = this.draft;
        this.draft = null;
        if (!pts || pts.length < 3) {
            this.redrawing = null;
            this.ctx.say('An outline needs at least three corners.');
            this.refresh();
            return;
        }
        if (this.redrawing) {
            edit(a, this.outlineCommand({ thing: this.redrawing }, pts));
            this.redrawing = null;
        } else {
            const t = this.make(this.armed, { x: pts[0][0], y: pts[0][1], outline: pts });
            edit(a, { type: 'add', list: 'things', values: [t] });
            this.select(t.id);
        }
        this.changed();
    }

    cancelDraft() {
        if (!this.draft) return false;
        this.draft = null;
        this.redrawing = null;
        this.ctx.say('');
        this.refresh();
        return true;
    }

    remove(t) {
        if (!t) return;
        edit(this.area(), { type: 'remove', list: 'things', ids: [t.id] });
        this.selectedId = null;
        this.changed();
    }

    select(id) {
        this.selectedId = id;
        this.selectedKey = null;
        this.workOrig = null;
        this.refresh();
        const t = this.selected();
        if (t)
            this.ctx.say(
                `${t.name || t.label || t.blueprint || t.tag || t.kind}: drag to move · ${turnKeys(t)} · ${keymap.label('selected.delete')} to remove${t.outline?.length ? ' · drag a corner, Alt+click an edge to add one, Shift+click a corner to remove it' : ''} · Esc to deselect`,
            );
    }

    /** Keys: true when handled. */
    key(e) {
        // Moving or turning with the handles' keys takes every key until it is kept or cancelled, as in the Place tool.
        if (this.transformer.active) {
            this.transformer.key(e);
            return true;
        }
        const a = keymap.match(e, 'selected');
        const mode = { 'selected.move': 'move', 'selected.rotate': 'rotate' }[a?.id];
        const turn = { 'selected.left': Math.PI / 12, 'selected.right': -Math.PI / 12 }[a?.id];
        if (mode && this.handle) {
            this.transformer.begin(mode);
            return true;
        }
        const t = this.selected();
        if (this.selectedKey && !this.draft) {
            const g = this.ghosts().find(x => x.key === this.selectedKey);
            if (e.key === 'Escape') {
                this.selectedKey = null;
                this.refresh();
                return true;
            }
            if (g && a?.id === 'selected.delete') {
                this.takeOut(g.key);
                return true;
            }
            if (g && turn) {
                const a = this.area();
                // (keeping a reshaped outline)
                const value = { ...a.originals.moved[g.key], x: g.x, y: g.y, bearing: round(g.bearing + turn, 3) };
                edit(a, { type: 'set', changes: [{ path: ['originals', 'moved', g.key], value }] });
                this.changed();
                return true;
            }
        }
        if (e.key === 'Enter' && this.draft) {
            this.finishDraft();
            return true;
        }
        if (e.key === 'Escape') {
            if (this.cancelDraft()) return true;
            if (t) {
                this.selectedId = null;
                this.refresh();
                return true;
            }
            return false;
        }
        if (!t) return false;
        if (a?.id === 'selected.delete') {
            this.remove(t);
            return true;
        }
        if (turn) {
            edit(this.area(), {
                type: 'set',
                changes: [{ path: ['things', { id: t.id }, 'bearing'], value: round((t.bearing ?? 0) + turn, 3) }],
            });
            this.changed();
            return true;
        }
        return false;
    }

    takeOut(key) {
        const a = this.area();
        edit(a, {
            type: 'set',
            changes: [
                {
                    path: ['originals', 'removed'],
                    value: a.originals.removed.includes(key) ? a.originals.removed : [...a.originals.removed, key],
                },
                { path: ['originals', 'moved', key] },
            ],
        });
        this.selectedKey = null;
        this.changed();
    }

    putBack(key) {
        const a = this.area();
        edit(a, { type: 'set', changes: [{ path: ['originals', 'removed'], value: a.originals.removed.filter(k => k !== key) }] });
        this.changed();
    }

    changed() {
        this.refresh();
        this.ctx.saveSoon();
    }

    /** An original's properties as the form edits them: what it has, with the editor's changes on top. */
    workingCopy(g) {
        const e = this.area().originals.edited?.[g.key];
        const t = {
            id: g.key,
            kind: g.kind,
            blueprint: g.resref,
            tag: e?.tag ?? g.tag,
            name: e?.name ?? g.name,
            fields: { ...(g.fields ?? {}) },
            vars: structuredClone(e?.vars ?? g.vars ?? []),
            contents: g.contents,
            inventory: structuredClone(e?.inventory),
            creatures: structuredClone(e?.creatures),
            equipment: structuredClone(e?.equipment),
            ...lookOf(withLook(g, e)),
        };
        for (const [label, v] of Object.entries(e?.fields ?? {})) {
            if (v === null) delete t.fields[label];
            else t.fields[label] = v;
        }
        return t;
    }

    /** The edit that keeps, for the original being edited, only what differs from what it had. */
    originalCommand() {
        const { g, t } = this.workOrig;
        const e = {};
        if ((t.tag ?? '') !== (g.tag ?? '')) e.tag = t.tag ?? '';
        if ((t.name ?? '') !== (g.name ?? '')) e.name = t.name ?? '';
        const before = g.fields ?? {},
            f = {};
        for (const label of new Set([...Object.keys(before), ...Object.keys(t.fields ?? {})])) {
            if (JSON.stringify(before[label]) !== JSON.stringify(t.fields?.[label])) f[label] = t.fields?.[label] ?? null;
        }
        if (Object.keys(f).length) e.fields = f;
        if (JSON.stringify(g.vars ?? []) !== JSON.stringify(t.vars ?? [])) e.vars = t.vars ?? [];
        // Its size, tilt and raise, where they differ from its own (at 1 or upright too, when its own isn't).
        for (const [k, own] of Object.entries(LOOK)) if ((t[k] ?? own) !== (g[k] ?? own)) e[k] = t[k] ?? own;
        // What it holds: the list as edited, when it differs from the original's (item, whether it never runs out).
        const same = (x, y) =>
            JSON.stringify((x ?? []).map(i => [i.resref, !!i.infinite])) === JSON.stringify((y ?? []).map(i => [i.resref, !!i.infinite]));
        if (t.inventory !== undefined && !same(t.inventory, g.contents?.items)) e.inventory = t.inventory;
        if (t.creatures !== undefined && !same(t.creatures, g.contents?.creatures)) e.creatures = t.creatures;
        const worn = x => JSON.stringify((x ?? []).map(i => [i.slot, i.resref]).sort());
        if (t.equipment !== undefined && worn(t.equipment) !== worn(g.contents?.equipment)) e.equipment = t.equipment;
        const path = ['originals', 'edited', g.key];
        return { type: 'set', changes: [Object.keys(e).length ? { path, value: e } : { path }] };
    }

    /** After undo, redo or opening an area. */
    refreshAll() {
        if (this.selectedId != null && !this.selected()) this.selectedId = null;
        this.refresh();
    }

    refresh() {
        const a = this.area();
        if (!a) return;
        // Out of the Things tool, the kinds ticked in the Show menu: the editor's own and the original's, as plain markers (doors
        // and placeables as their models), with nothing to grab, no selection, no panel.
        if (!this.active) {
            const shows = t => this.shown.has(t.kind) && !this.hiddenTree(t);
            this.ctx.view.setThings(a.things.filter(shows), null, null, this.markers().filter(shows), null, true);
            this.syncHandle();
            return;
        }
        this.ctx.view.setThings(a.things, this.selectedId, this.draft, this.markers(), this.selectedKey);
        this.syncHandle();
        this.renderProps();
        this.renderOriginals();
        this.ctx.$('thingFinish').hidden = !this.draft;
        this.syncInspector();
        this.lockReadOnly();
    }

    /** A read-only session (someone else's workspace) can look but not change: the tool's controls are turned off (not Go to
     *  linked area, which only opens another area, as Open does). */
    lockReadOnly() {
        if (!this.ctx.readOnly?.()) return;
        for (const el of document.querySelectorAll(
            '#thingProps input, #thingProps select, #thingProps textarea, #thingProps button:not(.goto), #thingOrigs button, #thingMake button, #thingFinish, #thingDelete',
        ))
            el.disabled = true;
    }
}

const round = (v, d = 2) => Math.round(v * 10 ** d) / 10 ** d;

/** An original's look as the editor keeps it, each at what it is when the file names none. */
const LOOK = { scale: 1, pitch: 0, roll: 0, raise: 0 };

/** Original `g` with the size, tilt and raise edit `e` gives it (each left out at its own default, as setScale, setTilt and setRaise
 *  keep them). */
function withLook(g, e) {
    if (!e || !Object.keys(LOOK).some(k => k in e)) return g;
    const out = { ...g };
    for (const [k, own] of Object.entries(LOOK))
        if (k in e) {
            if (e[k] === own) delete out[k];
            else out[k] = e[k];
        }
    return out;
}

/** The size, tilt and raise `g` has. */
function lookOf(g) {
    return Object.fromEntries(
        Object.keys(LOOK)
            .filter(k => g[k] !== undefined)
            .map(k => [k, g[k]]),
    );
}

/** The keys that turn `t`, for the status line: a door or placeable has the Place tool's handles too. */
function turnKeys(t) {
    const turn = `${keymap.label('selected.left')}/${keymap.label('selected.right')}`;
    return MODEL_KINDS.has(t.kind) && !(t.outline?.length >= 3)
        ? `${keymap.label('selected.move')} move · ${keymap.label('selected.rotate')} turn (or the handles) · ${turn} turn 15°`
        : `${turn} to turn`;
}

/** What goes to the server: the area's things, without the editor's own `label`. */
export function thingsForExport(things) {
    return things.map(({ label: _label, ...t }) => ({
        ...t,
        vars: (t.vars ?? []).filter(v => v.name?.trim()),
        fields: t.fields && Object.keys(t.fields).length ? t.fields : undefined,
    }));
}
