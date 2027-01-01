// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Leading an exit elsewhere: the area it should lead to in a dialog, to choose where one arrives there, and whether the exit there
// leads back. The engine finds the ground for it and works out both sides; the page keeps them in the world file as one edit.

import { el } from '../dom.js';
import { capital } from './scene.js';

const BESIDE = 15; // metres from where one arrives to the exit that leads back
const MOVED = 1; // metres an arrival point goes before it is told

/** Says how far a new arrival point at `lands` went from `at`, where it was asked for; empty when it is there. */
export function movedOver(at, lands) {
    const off = at && lands ? Math.hypot(lands[0] - at[0], lands[1] - at[1]) : 0;
    return off > MOVED ? ` The arrival point went ${Math.round(off)} m over, to clear ground.` : '';
}

/** An exit in words, inside a sentence. */
export const exitName = e => `the ${e.kind === 'door' ? 'door' : 'transition'} “${e.tag || 'no tag'}”`;

/** How far `p` is from exit `e`, in metres: from a transition's outline, or 0 inside it. */
export function awayFrom(e, p) {
    const shape = e.shape ?? [];
    if (shape.length < 3) return Math.hypot(e.at[0] - p[0], e.at[1] - p[1]);
    let inside = false;
    let least = Number.POSITIVE_INFINITY;
    shape.forEach((a, i) => {
        const b = shape[(i + 1) % shape.length];
        if (a[1] > p[1] !== b[1] > p[1] && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
        const long = (b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2;
        const t = long && Math.max(0, Math.min(1, ((p[0] - a[0]) * (b[0] - a[0]) + (p[1] - a[1]) * (b[1] - a[1])) / long));
        least = Math.min(least, Math.hypot(a[0] + t * (b[0] - a[0]) - p[0], a[1] + t * (b[1] - a[1]) - p[1]));
    });
    return inside ? 0 : least;
}

/** The exit of `spots` that belongs to an arrival at `p`: the door `at` itself, else the closest exit; not `but`. Null when none is. */
export function wayBack(spots, at, p, but) {
    if (at?.kind === 'door') return at;
    const near = spots
        .filter(s => s.kind !== 'waypoint' && s !== but && (s.kind === 'trigger' || s.to))
        .map(s => [awayFrom(s, p), s])
        .filter(([away]) => away < BESIDE)
        .sort((a, b) => a[0] - b[0]);
    return near[0]?.[1] ?? null;
}

export class Arrive {
    constructor(page, scene) {
        Object.assign(this, { page, scene });
    }

    /** The exits of area `r` that lead nowhere yet: doors and transitions with no destination. */
    async loose(r) {
        return (await this.scene.spots(r)).filter(s => s.kind !== 'waypoint' && !s.to);
    }

    /** Asks where in area `b` exit `e` (`{ kind, n, tag, at }`) of area `a` should arrive, and leads it there. */
    async open(a, e, b) {
        const { scene } = this;
        const read = Promise.all([scene.spots(a), scene.spots(b)]);
        const shown = await scene.open(b, `Where in ${this.page.atlas.name(b)} do you arrive?`, read);
        if (!shown) return;
        const [here, there] = shown.read;
        const same = s => a === b && s.kind === e.kind && s.n === e.n;
        const src = here.find(s => s.kind === e.kind && s.n === e.n);
        this.#choose({ ...shown, a, b, e, src, there, own: there.find(same) });
    }

    /** The doors and waypoints to choose from, on the picture and by tag, and what comes of the choice. */
    #choose(it) {
        const { scene } = this;
        const { atlas } = this.page;
        const { a, e, src, there, own, side, cancel, drawing } = it;
        const ends = there
            .filter(s => s.kind !== 'trigger' && s !== own)
            .sort((p, q) => (q.kind === 'door') - (p.kind === 'door') || (p.tag < q.tag ? -1 : 1));
        const said = el('p', {});
        said.setAttribute('role', 'status');
        const back = el('div', {});
        const wrong = el('p', { className: 'bad' });
        wrong.setAttribute('role', 'alert');
        const go = el('button', { type: 'button', className: 'main', id: 'leadHere', textContent: 'Lead it here', disabled: true });
        let land = null;
        let ret = null;
        const { byTag } = scene.choose(it, there, ends, (s, p) => {
            land = s ? { kind: s.kind, n: s.n } : { at: p };
            wrong.textContent = '';
            go.disabled = false;
            const shared = s && !s.own ? ' Something else has the same tag, so a new arrival point goes beside it.' : '';
            said.textContent = s ? `Arrive at ${s.kind} “${s.tag || 'no tag'}”.${shared}` : 'A new arrival point goes here.';
            ret = this.#back(it, wayBack(there, s, p, own), back);
        });
        const script = `A script of its own runs here (${src?.script}). It may send the player elsewhere, whatever is set.`;
        side.replaceChildren(
            el('p', {}, `${capital(exitName(e))} in ${atlas.name(a)} will lead here.`),
            el(
                'p',
                { className: 'soft' },
                'Click a door (green) or a waypoint (blue) in the picture, or any ground to make a new arrival point.',
            ),
            drawing,
            ...(byTag ? [el('label', {}, 'Or choose a door or waypoint by its tag', byTag)] : []),
            ...(src?.script ? [el('p', { className: 'bad' }, script)] : []),
            said,
            back,
            wrong,
            el('div', { className: 'two' }, go, cancel),
        );
        go.onclick = () => scene.run(it, go, 'Checking the ground…', wrong, () => this.#lead(it, land, ret?.()));
        (byTag ?? cancel).focus();
    }

    /** Offers in `box` to lead exit `r` of the other area back; a function that answers the exit when that is wanted. */
    #back({ a, b }, r, box) {
        const { atlas } = this.page;
        const soft = text => box.replaceChildren(el('p', { className: 'soft' }, text));
        if (!r) {
            soft('No exit is near that spot, so nothing there leads back.');
            return null;
        }
        const now = atlas.ways.find(w => !w.by && w.from === b && w.kind === r.kind && w.n === r.n);
        if (now?.to === a) {
            soft(`${capital(exitName(r))} there already leads back to ${atlas.name(a)}.`);
            return null;
        }
        const tick = el('input', { type: 'checkbox', id: 'leadBack', checked: !now?.to });
        const leads = now?.to ? `It leads to ${atlas.name(now.to)} now.` : 'It leads nowhere now.';
        const script = r.script ? ` It runs a script of its own (${r.script}), which may decide otherwise.` : '';
        box.replaceChildren(
            el('label', { className: 'tick' }, tick, el('span', {}, `Make ${exitName(r)} there lead back. ${leads}${script}`)),
        );
        return () => (tick.checked ? { kind: r.kind, n: r.n } : null);
    }

    /** Leads the exit to `land`, with exit `back` there leading back. */
    async #lead({ a, b, e, turn }, land, back) {
        const { page, scene } = this;
        const { atlas } = page;
        const ask = { area: a, kind: e.kind, n: e.n, into: b, land, back: back ?? null };
        const { exits } = await scene.ask('POST', 'lead', {}, ask);
        if (page.atlas !== atlas || scene.turn !== turn) return;
        scene.box.close();
        if (!(await page.edit({ exits }, a))) return;
        page.pick(a, { exit: { area: a, at: e.at } });
        const made = page.atlas.changes.find(c => c.area === a && c.kind === e.kind && c.into === b && `${c.at}` === `${e.at}`);
        const over = movedOver(land.at, made?.lands);
        page.tell(`${capital(exitName(e))} now leads to ${page.atlas.name(b)}.${over} The module itself is as it was.`);
    }
}
