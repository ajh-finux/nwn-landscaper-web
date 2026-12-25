// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Invites on a team server (nwn-landscaper's docs/TEAM-SERVER.md, "Invites"): what the Invite dialog, Open's "Shared with me"
// and a page editing someone else's area by invite work out, without the page, so the tests run it in Node. The dialogs
// themselves are inviteui.js.
//
// A page opened as `?shared=<owner>/<area>` is a guest's: it edits that one area of the owner's workspace through its live
// session and nothing else, and api() sends `in=<owner>` with every engine request (scoped), which the engine checks before
// anything else. Without it, a request is the guest's own, in their own workspace.

/** Whose area this page edits by invite: `owner` and `area`, or null for one's own workspace. Read from the page's address
 *  as it loads, before any request goes to the engine. `refused`: why the engine no longer lets this page in, once it says. */
export const guest = { owner: null, area: null, refused: null };

/** A team user's sign-in name as the engine keeps it (its clean_user): lower case letters, digits and `. _ -`, 1 to 64. */
export const USER_NAME = /^(?!\.)[a-z0-9._-]{1,64}$/;
const AREA_NAME = /^[a-z0-9_]{1,9}$/;

/** How long an invite runs, as the Invite dialog offers it (`hours`, 0: until revoked). */
export const EXPIRY_CHOICES = [
    { label: 'Until I revoke it', hours: 0 },
    { label: '1 hour', hours: 1 },
    { label: '8 hours', hours: 8 },
    { label: '1 day', hours: 24 },
    { label: '1 week', hours: 168 },
    { label: '30 days', hours: 720 },
];

/** The invite a page's address names (`?shared=<owner>/<area>`, `search` as location.search), or null when it names none or
 *  one that can't be a user and an area. */
export function sharedFrom(search) {
    const v = new URLSearchParams(search).get('shared');
    if (!v) return null;
    const [owner, area, ...rest] = v.split('/');
    const o = (owner ?? '').toLowerCase();
    if (rest.length || !USER_NAME.test(o) || !AREA_NAME.test(area ?? '')) return null;
    return { owner: o, area };
}

{
    const named = sharedFrom(globalThis.location?.search ?? '');
    guest.owner = named?.owner ?? null;
    guest.area = named?.area ?? null;
}

/** The address of a page that edits `owner`'s `area` by invite, from the page at `href` (its other parameters kept), or of
 *  one's own workspace again when `owner` is null. */
export function sharedHref(href, owner, area) {
    const u = new URL(href);
    if (owner) u.searchParams.set('shared', `${owner}/${area}`);
    else u.searchParams.delete('shared');
    return u.pathname + u.search;
}

/** `url` with `in=<owner>` added when this page edits by invite and `url` is an engine route (`/api/...`) on `origin`: what
 *  tells the engine the request is for the owner's workspace. Anything else as it is, and `/api/me`, which is always about who
 *  is signed in (and must answer even once the invite has ended). */
export function scoped(url, origin = globalThis.location?.origin ?? 'http://localhost') {
    if (!guest.owner) return url;
    const u = new URL(url, origin);
    if (u.origin !== origin || !u.pathname.startsWith('/api/') || u.pathname === '/api/me') return url;
    u.searchParams.set('in', guest.owner);
    return u.pathname + u.search;
}

/** Why the Invite dialog can't be opened for the page as it is, or null when it can. `me` is /api/me's answer, `a` the area
 *  open. Only on a team server, for a single area (a canvas can't be shared live), and not while editing by invite. */
export function cantInvite(me, a) {
    if (!me?.team) return 'invites are for a team server';
    if (!a) return 'no area is open';
    if (a.canvas) return "a canvas can't be shared live: only a single area can";
    if (guest.owner) return `only ${guest.owner} or an admin can invite others to ${guest.area}`;
    if (me.viewing && !me.admin) return "someone else's workspace is read-only here";
    return null;
}

/** Whose area the Invite dialog is about: the workspace on show (an admin looking at another's), else one's own. */
export const ownerOf = me => me?.viewing || me?.user || null;

/** The name typed or picked in the Invite dialog, checked as the engine will: `{ user }`, or `{ error }` to show. */
export function invitee(text, owner) {
    const user = (text ?? '').trim().toLowerCase();
    if (!user) return { error: 'Type or pick the team user to invite.' };
    if (!USER_NAME.test(user)) return { error: `${text.trim()} isn't a sign-in name: letters, digits, dots, dashes and _ only.` };
    if (user === owner) return { error: `${user} owns this area: they need no invite.` };
    return { user };
}

/** When an invite ends, as the dialogs say it: "no end", or the day and time in the browser's own time (`t` Unix seconds). */
export function until(t, now = Date.now() / 1000) {
    if (!t) return 'no end';
    const left = t - now;
    if (left <= 0) return 'ended';
    const at = new Date(t * 1000);
    const hm = at.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
    if (left < 20 * 3600) return `until ${hm}`;
    return `until ${at.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })} ${hm}`;
}

/** The Invite dialog's list: the invites of `area` that still count, newest first, each as `{ user, text }`. `rows` is
 *  /api/invites's `invites`. */
export function inviteRows(rows, area, now = Date.now() / 1000) {
    return (rows ?? [])
        .filter(r => r.area === area && r.active && !(r.expires_at && r.expires_at <= now))
        .sort((p, q) => q.at - p.at)
        .map(r => ({ user: r.user, text: `${r.user} · ${until(r.expires_at, now)}${r.by !== r.owner ? ` · invited by ${r.by}` : ''}` }));
}

/** The names the Invite dialog offers to pick from: the team's users but the owner and those invited already, sorted. */
export function people(names, owner, invited) {
    const taken = new Set([owner, ...invited]);
    return [...new Set(names ?? [])].filter(n => !taken.has(n)).sort();
}

/** Open's "Shared with me" rows: `{ owner, area, title, note }` for each of /api/invites/shared's `shared`, by owner then area. */
export function sharedRows(list, now = Date.now() / 1000) {
    return (list ?? [])
        .filter(s => !(s.expires_at && s.expires_at <= now))
        .sort((p, q) => (p.owner === q.owner ? (p.area < q.area ? -1 : 1) : p.owner < q.owner ? -1 : 1))
        .map(s => ({
            owner: s.owner,
            area: s.area,
            title: `${s.owner}'s ${s.area}`,
            note: `${s.live ? 'being edited live now · ' : ''}invited by ${s.by} · ${until(s.expires_at, now)}`,
        }));
}

/** What the page says when the engine lets an invitee go mid-session (`why` is its words: revoked, ended, the area deleted):
 *  the title and text of the message, and the status line. */
export function endedMessage(why) {
    const reason = (why ?? '').trim() || `your invite to edit ${guest.owner}'s ${guest.area} has ended`;
    const text = `${reason[0].toUpperCase()}${reason.slice(1)}. You can no longer change it: what you changed before this is in the area. Back to my workspace opens your own areas again.`;
    return { title: 'No longer shared with you', text, status: `No longer shared: ${reason}.` };
}

/** Whether an engine answer's body says the guest's invite has lapsed (revoked, ended, or the owner's assignment of the area
 *  ended), rather than refusing one request. */
export const lapsed = body => !!body?.ended;

/** The Share live button's label and tooltip, `on` while this page is in the area's live session (`team`: on a team server).
 *  By invite it is the way out when on: Leave goes back to one's own workspace, as Back to mine does (the session already saved
 *  every change). */
export function shareButton(on, team = false) {
    if (guest.owner)
        return on
            ? {
                  label: 'Leave',
                  title: `Leave ${guest.owner}'s ${guest.area} and go back to your own areas (as Back to mine does). What you changed is in the area already.`,
              }
            : { label: 'Join live', title: `Join ${guest.owner}'s ${guest.area} live again, to edit it with the others` };
    return {
        label: on ? 'Sharing live' : 'Share live',
        // (On a team server nobody else can open an area in your workspace: an invite is how they get in.)
        title: team
            ? 'Edit this area with others, live. They open it by invite: File, Invite… lets them in'
            : 'Edit this area with others, live: everyone who opens it on this engine sees each change as it is made',
    };
}
