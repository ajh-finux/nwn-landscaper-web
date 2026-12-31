// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// A module's world as the engine answers it (`GET /api/world`), with what the page asks of it: which areas are outdoors, what an
// area's region and pin are, and which areas lie together. The module says what exists; the world file (`world`) says where it is.

const order = new Intl.Collator(undefined, { numeric: true });

/** The kinds of way only scripts make, by what the page draws them as. */
export const MODES = {
    ship: { name: 'Ships', by: 'By ship' },
    portal: { name: 'Portals', by: 'By portal' },
    foot: { name: 'Climbs and passages', by: 'Climbs and passages' },
};

/** What the page draws a way of the world file's `kind` as: a key of MODES. */
export const modeOf = kind => (/ship|boat|ferry/i.test(kind) ? 'ship' : /portal|teleport/i.test(kind) ? 'portal' : 'foot');

const HOW = { climb: 'climb, swim or jump', hidden: 'hidden passage', passage: 'ladder, hole or tunnel', script: 'a script' };

/** A way of the world file in words. */
export const howOf = way => HOW[way.kind] ?? way.kind;

/** What a way costs, in words; empty when it is free. */
export const priceOf = way => [way.cost ? `${way.cost} gold` : '', way.ticket ?? ''].filter(Boolean).join(' and ');

/** The parts of a world file the page reads, for a module that has none. */
const EMPTY = { places: {}, areas: {}, regions: {}, ways: [], exits: [], routes: [], people: [], meant: [] };

/** Whether a finding is a fault: neither a note nor one the world file says is meant. */
export const isFault = finding => !finding.note && !finding.meant;

export class Atlas {
    constructor(answer) {
        this.module = answer.module;
        this.areas = answer.areas;
        this.ways = answer.ways;
        this.findings = answer.findings;
        this.start = answer.start;
        this.copies = answer.copies ?? {};
        this.version = answer.version;
        /** The exits led elsewhere that the module doesn't have yet; one with `stale` no longer fits it, and says why. */
        this.changes = answer.changes ?? [];
        /** The routes by ship and portal it doesn't have yet, in the same way. */
        this.routes = answer.routes ?? [];
        /** The areas whose copy in the Landscaper doesn't have those as they are now. */
        this.behind = new Set(answer.behind);
        this.missingHaks = answer.missing_haks;
        this.lost = answer.lost;
        this.gone = answer.gone;
        Object.assign(this, { at: {}, groups: [], inside: {}, unplaced: {}, adrift: [] }, answer.layout);
        /** The world file as it is kept, or null. */
        this.file = answer.world;
        this.world = { ...EMPTY, ...answer.world };
        const names = new Map();
        for (const r in this.areas) names.set(this.name(r), (names.get(this.name(r)) ?? 0) + 1);
        this.names = names;
        this.besides = new Map();
        const pins = [...Object.values(this.world.places), ...Object.values(this.world.areas)].map(e => e.pin).filter(Boolean);
        /** Whether pins are kilometres on a flat map, and not degrees on a planet. */
        this.flat = pins.length ? pins.some(p => 'x' in p) : !this.world.planet;
        this.pinned = Object.keys(this.areas).some(r => this.pin(r));
    }

    /** What the world file says of area `r`. */
    said(r) {
        return this.world.areas[r] ?? {};
    }

    name(r) {
        return this.areas[r]?.name ?? r;
    }

    /** Area `r`'s resref when another area has the same name, else empty. */
    twin(r) {
        return this.names.get(this.name(r)) > 1 ? r : '';
    }

    size(r) {
        return this.areas[r].size;
    }

    outdoor(r) {
        return this.areas[r].kind !== 'interior' || r in this.at;
    }

    /** The change waiting for the exit way `w` is; undefined when there is none. */
    changeOf(w) {
        if (!w.changed) return undefined;
        return this.changes.find(c => !c.stale && c.area === w.from && c.kind === w.kind && c.tag === w.tag && c.to === w.linked_to);
    }

    /** The region of area `r` (its own, else that of the area it is inside), or empty. */
    region(r) {
        return this.said(r).region ?? this.said(this.inside[r]).region ?? '';
    }

    regionName(id) {
        return id ? (this.world.regions[id]?.name ?? id) : 'No region';
    }

    group(r) {
        return this.groups.find(g => g.areas.includes(r));
    }

    /** What group `g` is called: its place's name, else its areas'. */
    groupName(g) {
        const kept = g.place && this.world.places[g.place]?.name;
        return kept || (g.areas.length > 1 ? `${this.name(g.areas[0])} and ${g.areas.length - 1} beside it` : this.name(g.areas[0]));
    }

    /** The spot on the world map area `r` or its place has, or null. */
    ownPin(r) {
        const pin = this.said(r).pin ?? this.world.places[this.said(r).place]?.pin;
        return pin && Object.values(pin).every(Number.isFinite) ? pin : null;
    }

    /** ownPin(), else that of the area it is inside. */
    pin(r) {
        return this.ownPin(r) ?? (this.inside[r] ? this.ownPin(this.inside[r]) : null);
    }

    /** The pinned area an area without a pin is shown at: one its exits lead to, best one it lies against. Null when none is. */
    beside(r) {
        if (!this.besides.has(r)) {
            const near = new Map();
            const group = this.group(r);
            for (const w of this.ways)
                if (!w.by && w.from === r && w.to && w.to !== r && this.pin(w.to))
                    near.set(w.to, (near.get(w.to) ?? 0) + 1 + (group?.areas.includes(w.to) ? 100 : 0));
            this.besides.set(r, [...near].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0]?.[0] ?? null);
        }
        return this.besides.get(r);
    }

    /** Where area `r` is shown on the world map: its pin, else that of the area beside it. */
    shownPin(r) {
        return this.pin(r) ?? (this.beside(r) ? this.pin(this.beside(r)) : null);
    }

    /** Sorts resrefs by their areas' names. */
    byName = (a, b) => order.compare(this.name(a), this.name(b)) || (a < b ? -1 : 1);
}
