// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// File, Hand over… (a team server): gives the area open to another builder of the team, to edit, export and publish as theirs
// (nwn-landscaper's docs/TEAM-SERVER.md, "Handing an area over"). Its owner may, and an admin for anyone's, also from their
// read-only view of another workspace. The engine asks first what would go (`dry=1`), which the question names, and checks
// everything again when it moves it.

import { api, failure, json } from './api.js';
import { ask } from './ask.js';
import { $, el, say } from './dom.js';
import { USER_NAME, guest, ownerOf, people } from './guest.js';

/** What app.js gives this file: `area()`, `me()` (/api/me's answer), `flushSave()` and `gone(a)` (save.js: area `a` left this
 *  workspace; another opens in its place). */
let ctx = null;
/** The area and owner the dialog is about, while it is open. */
let about = null;

/** Why Hand over… can't be used for the page as it is, or null when it can. `me` is /api/me's answer, `a` the area open. Only
 *  on a team server, for a single area, by its owner or an admin, and not while editing by invite. */
export function cantHandOver(me, a) {
    if (!me?.team) return 'handing an area over is for a team server';
    if (!a) return 'no area is open';
    if (a.canvas) return "a canvas can't be handed over: only a single area can";
    if (guest.owner) return `only ${guest.owner} or an admin can hand ${guest.area} over`;
    if (me.viewing && !me.admin) return "someone else's workspace is read-only here";
    return null;
}

/** Whom the dialog may hand `owner`'s area to: the team's names (`names`, /api/invites/people's, which leaves out the one
 *  asking), and the one asking (`me`) when the area isn't theirs (an admin taking it on), sorted, never the owner. */
export const handoverPeople = (names, owner, me) => people([...(names ?? []), ...(me && me !== owner ? [me] : [])], owner, []);

/** The name typed or picked, checked as the engine will: `{ user }`, or `{ error }` to show. */
export function recipient(text, owner) {
    const user = (text ?? '').trim().toLowerCase();
    if (!user) return { error: 'Type or pick the team user to hand it over to.' };
    if (!USER_NAME.test(user)) return { error: `${text.trim()} isn't a sign-in name: letters, digits, dots, dashes and _ only.` };
    if (user === owner) return { error: `${user} owns this area already.` };
    return { user };
}

/** The question before a hand-over, from the engine's plan (`dry=1`'s answer): its title, text and button. `me` is who asks. */
export function handoverQuestion(plan, me) {
    const { area, from, to } = plan;
    const whose = from === me ? 'You keep' : `${from} keeps`;
    const paras = [
        `${area} goes to ${to}'s workspace, to edit, export, package and publish as theirs. ${whose} a copy only among deleted areas, which an admin can bring back.`,
    ];
    if (plan.moved?.length) paras.push(`Moves: ${plan.moved.join(', ')}.`);
    if (plan.copied?.length) paras.push(`Copied, as other areas of ${from}'s may use them: ${plan.copied.join(', ')}.`);
    if (plan.assignments?.length)
        paras.push(`${to} is given the assignment of ${plan.assignments.join(', ')} it is built from, ending when ${from}'s does.`);
    return { title: `Hand ${area} over to ${to}?`, text: paras.join('\n\n'), ok: `Hand ${area} over` };
}

/** Sets up File, Hand over… and its dialog. */
export function initHandover(c) {
    ctx = c;
    $('btnHandover').onclick = openHandover;
    $('handoverGo').onclick = next;
    $('handoverUser').onkeydown = e => {
        if (e.key === 'Enter') {
            e.preventDefault();
            next();
        }
    };
}

/** Shows File, Hand over… on a team server, and turns it off when the area open can't be handed over. */
export function showHandoverButton() {
    if (!ctx) return;
    const me = ctx.me();
    $('btnHandover').hidden = !me.team || !!guest.owner;
    $('btnHandover').disabled = !!cantHandOver(me, ctx.area());
}

async function openHandover() {
    const me = ctx.me();
    const why = cantHandOver(me, ctx.area());
    if (why) {
        say(`Can't hand over: ${why}.`);
        return;
    }
    about = { owner: ownerOf(me), area: ctx.area() };
    $('handoverTitle').textContent = `Hand ${about.area.name} over`;
    $('handoverNote').textContent =
        about.owner === me.user
            ? `${about.area.name} leaves your workspace for theirs, with its export, import and module: they finish and publish it. Anyone else invited to it, or a live session on it, has to end first.`
            : `${about.area.name} is ${about.owner}'s: it leaves their workspace for the one you pick, with its export, import and module.`;
    $('handoverError').hidden = true;
    $('handoverUser').value = '';
    $('handoverDialog').showModal();
    $('handoverUser').focus();
    let names = [];
    const res = await api('/api/invites/people');
    if (res.ok) names = (await json(res)).people ?? [];
    const pick = $('handoverPeople');
    pick.textContent = '';
    for (const n of handoverPeople(names, about.owner, me.user)) pick.append(el('option', { value: n }));
}

function showError(text) {
    $('handoverError').textContent = text;
    $('handoverError').hidden = false;
}

/** Next: what would go (the engine's plan), then the question that names it, then the hand-over. */
async function next() {
    if (!about) return;
    const me = ctx.me();
    const { owner, area } = about;
    const who = recipient($('handoverUser').value, owner);
    if (who.error) {
        showError(who.error);
        return;
    }
    $('handoverError').hidden = true;
    const query = `area=${encodeURIComponent(area.name)}&to=${encodeURIComponent(who.user)}&owner=${encodeURIComponent(owner)}`;
    $('handoverGo').disabled = true;
    try {
        // (its last change goes along)
        if (owner === me.user) await ctx.flushSave();
        const dry = await api(`/api/areas/handover?${query}&dry=1`, { method: 'POST' });
        if (!dry.ok) {
            showError(await failure(dry));
            return;
        }
        const plan = await json(dry);
        $('handoverDialog').close();
        const q = handoverQuestion(plan, me.user);
        if ((await ask({ ...q, danger: true })) !== true) return;
        say(`Handing ${area.name} over to ${who.user}…`);
        if (owner === me.user) await ctx.flushSave();
        const res = await api(`/api/areas/handover?${query}`, { method: 'POST' });
        if (!res.ok) {
            say(`Couldn't hand ${area.name} over: ${await failure(res)}`);
            return;
        }
        const done = await json(res);
        await ctx.gone(area);
        say(
            `Handed ${area.name} over to ${who.user}${done.aside ? `; ${owner === me.user ? 'your' : `${owner}'s`} copy is in ${done.aside}` : ''}.`,
        );
    } finally {
        $('handoverGo').disabled = false;
        about = null;
    }
}
