// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The Share live button and the people in the session (the status bar), over share.js. An area opened while others edit it
// live joins their session at once: its own autosave would be refused meanwhile.

import { Share, shareTransport, fingerprint } from './share.js';
import { shareEdits, relog, editing } from './edits.js';
import { ask } from './ask.js';
import { $, el, store, say } from './dom.js';
import { web } from './web.js';
import { noteVersion } from './save.js';
import { guest, shareButton } from './guest.js';
import { backToMine } from './inviteui.js';
import { initChat, sender } from './chatui.js';
import { historyHooks, undoFromHistory } from './historyui.js';
import { placeOf, Whereabouts } from './whereabouts.js';

const NAME_KEY = 'landscaper.shareName';

/** What app.js gives this file: `area()`, `view`, `me()`, `viewing()` (someone else's workspace on show), `replace(a)` (opens `a` in
 *  the open area's place, keeping the session), `refresh()` (redraws from `area.lastChange`) and `ended(why)` (the engine let
 *  this invitee go: inviteui.js says so). */
let ctx = null;
/** The session (share.js). */
export let share = null;
/** The chat panel (chatui.js). */
let chat = null;
/** Where the others work, and who the camera follows (whereabouts.js). */
let others = null;
// What changed since the last redraw, drawn at the next frame.
let change = null;
let frame = 0;

/** Sets up the session, its button and its list of people. Returns the session. */
export function initShare(c) {
    ctx = c;
    share = new Share({
        transport: shareTransport(),
        area: () => ctx.area(),
        replace: a => ctx.replace(a),
        refresh: redraw,
        editing,
        relog,
        say,
        changed: show,
        saved: noteVersion,
        ended: why => ctx.ended?.(why),
        chat: messages => chat.heard(messages),
        ...historyHooks,
        worked: (pid, cmd, out) => others.worked(pid, placeOf(ctx.area(), cmd, out.rect ?? out.heights)),
    });
    others = new Whereabouts({ view: ctx.view, area: ctx.area, changed: show });
    chat = initChat(share);
    shareEdits(share);
    $('btnShare').onclick = toggle;
    addEventListener('pagehide', () => share.stop());
    if (new URLSearchParams(location.search).has('debug') && window.landscaper) {
        window.landscaper.share = share;
        window.landscaper.fingerprint = () => fingerprint(ctx.area());
    }
    show();
    return share;
}

/** Glides the camera to `place` (`{ x, y, size }`, metres), when it isn't in view. */
export const lookAt = place => others.go(place);

/** Redraws what someone else's commands changed, once a frame. */
function redraw(c) {
    if (!c) return;
    change = change
        ? {
              rect: grow(change.rect, c.rect),
              heights: grow(change.heights, c.heights),
              entrances: [...new Set([...change.entrances, ...c.entrances])],
              shadow: true,
          }
        : c;
    if (frame) return;
    frame = requestAnimationFrame(() => {
        frame = 0;
        const a = ctx.area();
        if (!a || !change) return;
        a.lastChange = change;
        change = null;
        ctx.refresh();
    });
}

function grow(a, b) {
    if (!a || !b) return a ?? b ?? null;
    return { i0: Math.min(a.i0, b.i0), i1: Math.max(a.i1, b.i1), j0: Math.min(a.j0, b.j0), j1: Math.max(a.j1, b.j1) };
}

/** Why the area open can't be shared, or null. */
function cantShare() {
    const a = ctx.area();
    if (!a) return 'no area is open';
    if (a.canvas) return "a canvas can't be shared live: only a single area can";
    if (web.on) return 'sharing needs the Landscaper engine running on its own (not the one in this page)';
    if (ctx.viewing()) return "someone else's workspace is read-only here";
    return null;
}

async function toggle() {
    // (By invite, leaving the session is leaving the area: the page can do nothing else with it.)
    if (guest.owner && share.status !== 'off') {
        backToMine();
        return;
    }
    if (share.status !== 'off') {
        await share.stop();
        undoFromHistory(ctx.area());
        say('Stopped sharing: autosave is back on.');
        return;
    }
    const why = cantShare();
    if (why) {
        say(`Can't share live: ${why}.`);
        return;
    }
    let name = ctx.me().name;
    if (!ctx.me().team) {
        name = await ask({
            title: `Share ${ctx.area().name} live`,
            text: 'Everyone who opens this area on this engine edits it with you, live. Your name, as the others see it:',
            ok: 'Share live',
            input: { label: 'Your name', value: store.get(NAME_KEY) ?? '', placeholder: 'Builder' },
        });
        if (name === null) return;
        store.set(NAME_KEY, name);
    }
    await join(name);
}

/** Joins the session of the area open, `a` when given (it may have been left meanwhile). */
async function join(name, a = ctx.area()) {
    await ctx.flush();
    if (ctx.area() !== a) return;
    try {
        if (await share.start(name || 'Builder'))
            say(
                guest.owner
                    ? `Editing ${guest.owner}'s ${a.name} live, by invite.`
                    : ctx.me().team
                      ? `Sharing ${a.name} live. Others get in by invite: File, Invite… lets them open it and edit with you.`
                      : `Sharing ${a.name} live: others who open it edit with you.`,
            );
    } catch (err) {
        if (err.ended) ctx.ended?.(err.message);
        else say(`Couldn't share live: ${err.message}`);
    }
}

/** Area `a` was opened: when others are editing it live, this editor joins them. Opened by invite, it always joins: the
 *  session is the only way an invitee changes the owner's area. */
export async function joinIfLive(a) {
    if (!a || a.canvas || web.on || ctx.viewing() || share.has(a)) return;
    if (guest.owner) {
        await join(ctx.me().name, a);
        return;
    }
    const st = await shareTransport()
        .status(a.name)
        .catch(() => ({ active: false }));
    if (!st.active || ctx.area() !== a) return;
    const name = ctx.me().team ? ctx.me().name : (store.get(NAME_KEY) ?? 'Builder');
    await join(name, a);
}

const STATUS = {
    joining: 'joining…',
    syncing: 'loading the area…',
    offline: 'connection lost: edits wait, reconnecting…',
};

/** The button and the status bar's list of people. */
function show() {
    chat?.changed();
    const on = share.status !== 'off';
    const b = $('btnShare');
    b.classList.toggle('active', on);
    // (By invite it is Leave, an action rather than a switch.)
    if (guest.owner) b.removeAttribute('aria-pressed');
    else b.setAttribute('aria-pressed', String(on));
    const look = shareButton(on, !!ctx.me().team);
    b.querySelector('.lbl').textContent = look.label;
    b.title = look.title;
    const who = $('shareWho');
    who.hidden = !on;
    who.classList.toggle('offline', share.status === 'offline');
    others.people(on ? share.people : [], share.pid);
    if (!on) {
        who.textContent = '';
        return;
    }
    // (An AI that joined through the MCP server is marked as one.)
    const state = STATUS[share.status] ?? '';
    const names = share.people.flatMap((p, k) => [
        `${k ? ', ' : ''}${sender(p)}${p.pid === share.pid ? ' (you)' : ''}`,
        ...(p.pid === share.pid ? [] : [followButton(p)]),
    ]);
    who.replaceChildren('Live: ', ...(names.length ? names : ['…']), state ? ` · ${state}` : '');
}

/** Follow, beside the name of `p` in the status bar. */
function followButton(p) {
    const on = others.following === p.pid;
    const b = el('button', {
        type: 'button',
        className: `follow${on ? ' active' : ''}`,
        textContent: on ? 'Following' : 'Follow',
        title: on ? 'The camera goes where they work. Click, or move the view, to stop' : `Move the camera with ${sender(p)}'s changes`,
    });
    b.setAttribute('aria-pressed', String(on));
    b.setAttribute('aria-label', `Follow ${sender(p)}`);
    b.onclick = () => others.toggle(p.pid);
    return b;
}
