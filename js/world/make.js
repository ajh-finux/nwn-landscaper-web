// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Making one module of everything that differs: the areas worked on in the Landscaper, and the exits and routes that wait on the map.
// The engine makes it as an export job; the dialog lists what goes in, follows the job, and says what was left out and why.

import { api, failure } from '../api.js';
import { $, el } from '../dom.js';
import { exportProgressOf } from '../exportjob.js';
import { offerFolder, saveToComputer, savedWhere } from '../savefile.js';
import { capital, sentence } from './scene.js';

const POLL_MS = 400;
const WAITS = ['waiting', 'done', 'failed'];

const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const soft = text => el('p', { className: 'soft' }, text);

/** `list` in words: "a", "a and b", "a, b and c". */
export const listed = list => (list.length < 2 ? list.join('') : `${list.slice(0, -1).join(', ')} and ${list.at(-1)}`);

/** What of the map goes into an area of the engine's list, in words. */
export const changedIn = a =>
    listed(
        [
            a.exits && `${count(a.exits, 'exit')} led elsewhere`,
            a.routes && count(a.routes, 'new route'),
            a.arrivals && count(a.arrivals, 'new arrival point'),
        ].filter(Boolean),
    );

/** What is not in the module made, in words: `{ title, why }`. */
export function leftOut({ kind, what, area, into, why }, nameOf) {
    const to = into ? ` to ${nameOf(into)}` : '';
    const title = { area: nameOf(area), exit: `${nameOf(area)}${to}, by “${what}”`, route: `${nameOf(area)}${to}, with ${what}` }[kind];
    return { title, why: sentence(why) };
}

/** What the engine is doing: the step of an area's export, or the job's own. `copies`: the areas' names in the Landscaper. */
export function doing({ area, progress }, copies) {
    const at = exportProgressOf(progress);
    if (copies.includes(area)) return { title: `Exporting ${area}`, step: WAITS.includes(progress?.step) ? '' : at.step };
    return progress?.step === 'waiting' ? { title: at.step, step: '' } : { title: area, step: '' };
}

export class Make {
    constructor(page) {
        this.page = page;
        this.box = $('make');
        /** The module being made and its job as last read; null while none is. */
        this.job = null;
        /** What was made or went wrong while the dialog was closed: shown when it is opened again. */
        this.unseen = null;
        $('makeOpen').onclick = () => this.open();
    }

    async open() {
        const { atlas } = this.page;
        if (!this.box.open) this.box.showModal();
        if (this.job) return this.#progress();
        const { unseen } = this;
        this.unseen = null;
        if (unseen?.atlas.module === atlas.module) return unseen.show();
        this.#show('Make a module with your changes', soft('Reading what differs…'), this.#row());
        const res = await this.#ask('GET', 'make');
        if (this.page.atlas !== atlas || !this.box.open) return;
        if (!res.ok) return this.#wrong(await failure(res));
        this.#contents(await res.json());
    }

    #ask(method, what, query = {}) {
        return api(`/api/world/${what}?${new URLSearchParams({ module: this.page.atlas.module, ...query })}`, { method });
    }

    #show(title, ...parts) {
        this.box.replaceChildren(el('h2', { id: 'makeTitle' }, title), ...parts.filter(Boolean));
    }

    /** The buttons at the foot: `some`, then one that closes the dialog. */
    #row(...some) {
        const close = el('button', { type: 'button', textContent: 'Close', onclick: () => this.box.close() });
        return el('div', { className: 'two' }, ...some, close);
    }

    #wrong(text) {
        const again = el('button', { type: 'button', textContent: 'Back', onclick: () => this.open() });
        this.#show('The module was not made', el('p', { className: 'bad' }, sentence(text)), this.#row(again));
    }

    /** Lists what would go in, with a tick for each area worked on. */
    #contents({ file, cannot, areas, stale }) {
        const { atlas } = this.page;
        const intro = soft(`Makes ${file} in your modules folder, with everything below in it. ${atlas.module} stays as it is.`);
        const title = 'Make a module with your changes';
        if (cannot) return this.#show(title, el('p', { className: 'bad' }, sentence(cannot)), this.#row());
        const out = stale
            ? soft(
                  `${count(stale, 'change')} on the map no longer ${stale > 1 ? 'fit' : 'fits'} the module and will stay out: see Changes.`,
              )
            : null;
        if (!areas.length) {
            const how =
                'Nothing differs from the module yet. Import an area and work on it in the Landscaper, or change where an exit leads.';
            return this.#show(title, el('p', {}, how), out, this.#row());
        }
        const byName = (a, b) => atlas.byName(a.area, b.area);
        const worked = areas.filter(a => a.copy).sort(byName);
        const ticks = new Map();
        const mine = worked.map(a => {
            const tick = el('input', { type: 'checkbox', checked: true });
            ticks.set(a.area, tick);
            const more = changedIn(a);
            const text = `your ${a.copy}${more ? `, with ${more}` : ''}`;
            return el('label', { className: 'tick' }, tick, el('span', {}, atlas.name(a.area), el('small', {}, text)));
        });
        const rest = areas
            .filter(a => !a.copy)
            .sort(byName)
            .map(a => el('li', {}, atlas.name(a.area), el('small', {}, changedIn(a))));
        const go = el('button', { type: 'button', className: 'main', id: 'makeGo', textContent: 'Make the module' });
        go.onclick = () =>
            this.#start(
                [...ticks].filter(([, t]) => t.checked).map(([r]) => r),
                worked.map(a => a.copy),
            );
        const allowed = () => {
            go.disabled = !rest.length && ![...ticks.values()].some(t => t.checked) && !worked.some(a => changedIn(a));
        };
        for (const t of ticks.values()) t.onchange = allowed;
        this.#show(
            title,
            intro,
            mine.length ? el('h3', {}, 'Worked on in the Landscaper') : null,
            ...mine,
            mine.length ? soft('One without its tick goes in with the ground and objects the module has.') : null,
            rest.length ? el('h3', {}, 'Changed on the map') : null,
            rest.length ? el('ul', {}, ...rest) : null,
            out,
            this.#row(go),
        );
        go.focus();
    }

    async #start(areas, copies) {
        const { atlas } = this.page;
        this.job = { copies, last: { area: 'Starting', progress: null } };
        this.#progress();
        let end;
        try {
            const made = await this.#follow(await this.#ask('POST', 'make', { areas: areas.join() }));
            end = () => this.#made(made);
        } catch (err) {
            end = err.cancelled ? () => this.open() : () => this.#wrong(err.message);
            if (err.cancelled && !this.box.open) end = null;
        }
        this.job = null;
        await this.page.modules();
        const same = this.page.atlas?.module === atlas.module;
        if (this.box.open && same) return end?.();
        if (end) {
            this.unseen = { atlas, show: end };
            this.page.tell(`The module of ${atlas.module} is done: press “Make the module…” there to see it.`);
        }
    }

    /** Follows the job `res` started to its end: what it made, or throws. */
    async #follow(res) {
        for (;;) {
            if (!res.ok) throw new Error(await failure(res));
            const job = await res.json();
            if (!job.running) {
                if (job.error) throw Object.assign(new Error(job.error), { cancelled: job.cancelled });
                return job.result;
            }
            this.job.last = job;
            this.#step();
            await new Promise(r => setTimeout(r, POLL_MS));
            res = await api('/api/export/job');
        }
    }

    #progress() {
        const cancel = el('button', { type: 'button', textContent: 'Cancel' });
        cancel.onclick = () => {
            cancel.disabled = true;
            api('/api/export/job/cancel', { method: 'POST' });
        };
        const title = el('p', { id: 'makeDoing' });
        title.setAttribute('role', 'status');
        this.#show(
            'Making the module',
            title,
            el('progress', { id: 'makeBar' }),
            el('p', { className: 'soft', id: 'makeStep' }),
            soft('You can close this and go on: it is made meanwhile.'),
            this.#row(cancel),
        );
        this.#step();
    }

    #step() {
        if (!$('makeDoing') || !this.job) return;
        const { title, step } = doing(this.job.last, this.job.copies);
        if ($('makeDoing').textContent !== title) $('makeDoing').textContent = title;
        $('makeStep').textContent = step;
        const { fraction } = exportProgressOf(this.job.last.progress);
        if (step && fraction !== null) $('makeBar').value = fraction;
        else $('makeBar').removeAttribute('value');
    }

    /** Says what was made, what is in it and what isn't. */
    #made({ path, file, areas, exits, routes, left, notes, problems, haks }) {
        const { atlas } = this.page;
        const nameOf = r => atlas.name(r);
        const row = (title, why) => el('li', {}, title, el('small', {}, why));
        const inIt = [exits && `${count(exits, 'exit')} led elsewhere`, routes && count(routes, 'new route')].filter(Boolean);
        const said = el('p', { className: 'soft' });
        said.setAttribute('role', 'status');
        const save = el('button', { type: 'button', className: 'main', id: 'makeSave', textContent: 'Download it as a zip' });
        const folder = offerFolder(null);
        save.onclick = () => this.#save(save, said, folder);
        this.#show(
            `${file} is made`,
            el('p', {}, `It is at ${path}. The game lists it with your other modules.`),
            el(
                'p',
                {},
                `${capital(count(areas.length, 'area'))} changed: ${listed(areas.map(nameOf))}.${inIt.length ? ` In it: ${listed(inIt)}.` : ''}`,
            ),
            left.length ? el('h3', {}, `Left out, and still waiting (${left.length})`) : null,
            left.length
                ? el(
                      'ul',
                      { id: 'makeLeft' },
                      ...left.map(l => {
                          const { title, why } = leftOut(l, nameOf);
                          return row(title, why);
                      }),
                  )
                : null,
            problems.length ? el('h3', {}, `Broken by the changes (${problems.length})`) : null,
            problems.length ? el('ul', {}, ...problems.map(f => row(nameOf(f.area), f.text))) : null,
            ...notes.map(soft),
            haks.length
                ? soft(
                      `It needs ${listed(haks.map(h => `${h}.hak`))}, which ${haks.length > 1 ? 'are' : 'is'} in your hak folder. The zip has them too, for another machine.`,
                  )
                : null,
            said,
            this.#row(save, folder),
        );
        save.focus();
    }

    async #save(go, said, folder) {
        go.disabled = true;
        said.textContent = 'Packing it…';
        try {
            const res = await this.#ask('GET', 'download');
            if (!res.ok) throw new Error(sentence(await failure(res)));
            const name = /filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') ?? '')?.[1] ?? 'module.zip';
            const saved = await saveToComputer(name, await res.blob(), 'application/zip');
            said.textContent = saved ? `Saved ${savedWhere(saved)}. Unpack it in the game's user folder there.` : 'Not saved.';
            offerFolder(saved, folder);
        } catch (err) {
            said.textContent = err.message;
        }
        go.disabled = false;
    }
}
