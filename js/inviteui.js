// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The Invite dialog (File, Invite…: who may edit the area open with you, live, and for how long), Open's "Shared with me",
// and the message when an invite ends under an invitee. The rules are guest.js's; the engine checks every request again
// (nwn-landscaper's docs/TEAM-SERVER.md, "Invites").

import { api, failure, json } from './api.js';
import { $, el, say } from './dom.js';
import { EXPIRY_CHOICES, cantInvite, endedMessage, guest, invitee, inviteRows, ownerOf, people, sharedHref, sharedRows } from './guest.js';

/** What app.js gives this file: `area()` and `me()` (/api/me's answer). */
let ctx = null;
/** The area and owner the Invite dialog is about, while it is open. */
let about = null;

/** Sets up the Invite button and dialogs. */
export function initInvites(c) {
    ctx = c;
    for (const choice of EXPIRY_CHOICES) $('inviteFor').add(new Option(choice.label, String(choice.hours)));
    $('btnInvite').onclick = openInvite;
    $('inviteGo').onclick = add;
    $('inviteUser').onkeydown = e => {
        if (e.key === 'Enter') {
            e.preventDefault();
            add();
        }
    };
    $('sharedEndBack').onclick = backToMine;
}

/** Shows File, Invite… on a team server, and turns it off when the area open can't be shared. */
export function showInviteButton() {
    if (!ctx) return;
    const me = ctx.me();
    $('btnInvite').hidden = !me.team || !!guest.owner;
    $('btnInvite').disabled = !!cantInvite(me, ctx.area());
}

/** Back to one's own workspace from a page that edits someone's area by invite. */
export function backToMine() {
    location.assign(sharedHref(location.href, null));
}

async function openInvite() {
    const me = ctx.me();
    const why = cantInvite(me, ctx.area());
    if (why) {
        say(`Can't invite: ${why}.`);
        return;
    }
    about = { owner: ownerOf(me), area: ctx.area().name };
    $('inviteTitle').textContent = `Invite to edit ${about.area} live`;
    $('inviteNote').textContent =
        about.owner === me.user
            ? `Who you invite opens ${about.area} from File, Open, "Shared with me", and edits it with you live, in your workspace. They can't export, publish or delete it, or open anything else of yours.`
            : `${about.area} is ${about.owner}'s: who you invite edits it live in ${about.owner}'s workspace, and nothing else of theirs.`;
    $('inviteError').hidden = true;
    $('inviteUser').value = '';
    $('inviteFor').value = '0';
    $('inviteList').textContent = '';
    $('inviteDialog').showModal();
    $('inviteUser').focus();
    await refresh();
}

/** The area's invites again, and the names to pick from. */
async function refresh() {
    if (!about) return;
    const { owner, area } = about;
    const res = await api(`/api/invites?area=${encodeURIComponent(area)}&owner=${encodeURIComponent(owner)}`);
    if (!res.ok) {
        showError(await failure(res));
        return;
    }
    const rows = inviteRows((await json(res)).invites, area);
    const list = $('inviteList');
    list.textContent = '';
    for (const r of rows) {
        const revoke = el('button', {
            type: 'button',
            textContent: 'Revoke',
            title: `${r.user} can no longer edit ${area}: they leave its live session at once`,
        });
        revoke.onclick = () => revokeOne(r.user, revoke);
        list.append(el('div', { className: 'invite-row' }, el('span', { textContent: r.text }), revoke));
    }
    let names = [];
    const pr = await api('/api/invites/people');
    if (pr.ok) names = (await json(pr)).people ?? [];
    const pick = $('invitePeople');
    pick.textContent = '';
    for (const n of people(
        names,
        owner,
        rows.map(r => r.user),
    ))
        pick.append(el('option', { value: n }));
}

function showError(text) {
    $('inviteError').textContent = text;
    $('inviteError').hidden = false;
}

async function add() {
    if (!about) return;
    const { owner, area } = about;
    const who = invitee($('inviteUser').value, owner);
    if (who.error) {
        showError(who.error);
        return;
    }
    $('inviteError').hidden = true;
    const hours = Number($('inviteFor').value) || 0;
    $('inviteGo').disabled = true;
    const res = await api(
        `/api/invites?area=${encodeURIComponent(area)}&user=${encodeURIComponent(who.user)}&owner=${encodeURIComponent(owner)}${hours ? `&hours=${hours}` : ''}`,
        { method: 'POST' },
    );
    $('inviteGo').disabled = false;
    if (!res.ok) {
        showError(await failure(res));
        return;
    }
    $('inviteUser').value = '';
    say(`Invited ${who.user} to edit ${area} live.`);
    await refresh();
}

async function revokeOne(user, button) {
    const { owner, area } = about;
    button.disabled = true;
    const res = await api(
        `/api/invites/revoke?area=${encodeURIComponent(area)}&user=${encodeURIComponent(user)}&owner=${encodeURIComponent(owner)}`,
        {
            method: 'POST',
        },
    );
    if (!res.ok) {
        button.disabled = false;
        showError(await failure(res));
        return;
    }
    say(`${user} can no longer edit ${area}.`);
    await refresh();
}

/**
 * Fills Open's "Shared with me" (team server only, and not while an admin looks at someone else's workspace): each area an
 * invite lets this user edit, which opens that area by invite. Hidden when there are none.
 */
export async function showShared(me) {
    const box = $('openShared');
    const list = $('openSharedList');
    list.textContent = '';
    box.hidden = true;
    if (!me.team || me.viewing) return;
    const res = await api('/api/invites/shared', { own: true });
    if (!res.ok) return;
    const rows = sharedRows((await json(res)).shared);
    for (const r of rows) {
        const b = el(
            'button',
            { type: 'button' },
            el('span', {}, el('b', { textContent: r.title }), guest.owner === r.owner && guest.area === r.area && ' (open)'),
            el('small', { textContent: r.note }),
        );
        b.onclick = () => {
            $('openDialog').close();
            location.assign(sharedHref(location.href, r.owner, r.area));
        };
        list.append(el('div', { className: 'open-row' }, b));
    }
    box.hidden = !rows.length && !guest.owner;
}

/** The engine let this invitee go (`why`: revoked, run out, the area deleted): says so, and offers the way back. */
export function inviteEnded(why) {
    const m = endedMessage(why);
    $('sharedEndTitle').textContent = m.title;
    $('sharedEndText').textContent = m.text;
    say(m.status);
    if (!$('sharedEndDialog').open) $('sharedEndDialog').showModal();
}
