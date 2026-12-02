// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Invites (guest.js): the address of a page that edits someone's area by invite, the engine requests it scopes, the Invite
// dialog's checks and list, Open's "Shared with me", and what the page says when an invite is revoked or runs out.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import './browser.js';

const g = await import('../js/guest.js');
const { guest } = g;

function as(owner, area) {
    guest.owner = owner;
    guest.area = area;
}

test("a page's address names an invite only when it can be a user and an area", () => {
    assert.deepEqual(g.sharedFrom('?shared=alice/town'), { owner: 'alice', area: 'town' });
    assert.deepEqual(g.sharedFrom('?debug&shared=Alice/town'), { owner: 'alice', area: 'town' }, 'names fold to lower case');
    for (const bad of [
        '',
        '?shared=',
        '?shared=alice',
        '?shared=alice/',
        '?shared=../x/town',
        '?shared=alice/town/x',
        '?shared=alice/TOWN',
        '?shared=alice/toolongname',
        '?shared=.a/town',
    ]) {
        assert.equal(g.sharedFrom(bad), null, bad);
    }
    assert.equal(g.sharedHref('http://h/?debug=1', 'alice', 'town'), '/?debug=1&shared=alice%2Ftown');
    assert.equal(g.sharedHref('http://h/?debug=1&shared=alice%2Ftown', null), '/?debug=1');
});

test("an invitee's engine requests say whose workspace, and nothing else changes", () => {
    as(null, null);
    assert.equal(g.scoped('/api/area?name=town', 'http://h'), '/api/area?name=town', 'not by invite: as it is');
    as('alice', 'town');
    assert.equal(g.scoped('/api/area?name=town', 'http://h'), '/api/area?name=town&in=alice');
    assert.equal(g.scoped('/api/session/events?area=town&pid=p1', 'http://h'), '/api/session/events?area=town&pid=p1&in=alice');
    assert.equal(g.scoped('/api/import/town', 'http://h'), '/api/import/town?in=alice', 'pictures too');
    assert.equal(g.scoped('/api/export/job?name=town&in=bob', 'http://h'), '/api/export/job?name=town&in=alice', 'one owner, never two');
    assert.equal(g.scoped('/textures/grass.webp', 'http://h'), '/textures/grass.webp', "the page's own files as they are");
    assert.equal(g.scoped('/api/me', 'http://h'), '/api/me', 'who is signed in, whatever the invite');
    assert.equal(g.scoped('http://other/api/me', 'http://h'), 'http://other/api/me');
    as(null, null);
});

test('the Invite dialog opens for an area of a team server, not by invite, and checks the name typed', () => {
    const me = { team: true, user: 'alice', admin: false };
    const town = { name: 'town' };
    assert.equal(g.cantInvite(me, town), null);
    assert.match(g.cantInvite({ team: false }, town), /team server/);
    assert.match(g.cantInvite(me, null), /no area/);
    assert.match(g.cantInvite(me, { name: 'big', canvas: true }), /canvas/);
    as('bob', 'cave');
    assert.match(g.cantInvite(me, town), /only bob or an admin/);
    as(null, null);
    assert.equal(g.ownerOf({ user: 'root', viewing: 'alice' }), 'alice', "an admin looking: the workspace on show's");
    assert.equal(g.ownerOf(me), 'alice');
    assert.deepEqual(g.invitee(' Bob ', 'alice'), { user: 'bob' });
    assert.match(g.invitee('', 'alice').error, /Type or pick/);
    assert.match(g.invitee('bob smith', 'alice').error, /isn't a sign-in name/);
    assert.match(g.invitee('alice', 'alice').error, /owns this area/);
    assert.deepEqual(g.EXPIRY_CHOICES[0], { label: 'Until I revoke it', hours: 0 });
});

test("the Invite dialog lists the area's invites that still count, newest first, and offers the others to pick", () => {
    const now = 1_000_000;
    const rows = [
        { owner: 'alice', area: 'town', user: 'bob', by: 'alice', at: 10, active: true, expires_at: null },
        { owner: 'alice', area: 'town', user: 'carol', by: 'root', at: 20, active: true, expires_at: now + 3600 },
        { owner: 'alice', area: 'town', user: 'dan', by: 'alice', at: 30, active: false, revoked_at: 40 },
        { owner: 'alice', area: 'town', user: 'erin', by: 'alice', at: 31, active: true, expires_at: now - 1 },
        { owner: 'alice', area: 'cave', user: 'fay', by: 'alice', at: 50, active: true },
    ];
    const list = g.inviteRows(rows, 'town', now);
    assert.deepEqual(
        list.map(r => r.user),
        ['carol', 'bob'],
    );
    assert.match(list[0].text, /^carol · until .* · invited by root$/);
    assert.equal(list[1].text, 'bob · no end');
    assert.deepEqual(g.people(['bob', 'zed', 'alice', 'carol', 'zed'], 'alice', ['bob']), ['carol', 'zed']);
    assert.equal(g.until(null, now), 'no end');
    assert.equal(g.until(now - 5, now), 'ended');
});

test('"Shared with me" lists the invites that count, by owner and area, and says which are live', () => {
    const now = 1_000_000;
    const rows = g.sharedRows(
        [
            { owner: 'zoe', area: 'bay', by: 'zoe', live: false, expires_at: null },
            { owner: 'alice', area: 'town', by: 'root', live: true, expires_at: now + 600 },
            { owner: 'alice', area: 'cave', by: 'alice', live: false, expires_at: now - 1 },
        ],
        now,
    );
    assert.deepEqual(
        rows.map(r => r.title),
        ["alice's town", "zoe's bay"],
    );
    assert.match(rows[0].note, /^being edited live now · invited by root · until /);
    assert.equal(rows[1].note, 'invited by zoe · no end');
});

test('an invite revoked or run out mid-session is said plainly', () => {
    as('alice', 'town');
    const m = g.endedMessage("alice revoked your invite to edit alice's town");
    assert.equal(m.title, 'No longer shared with you');
    assert.match(m.text, /^Alice revoked your invite to edit alice's town\. You can no longer change it/);
    assert.equal(m.status, "No longer shared: alice revoked your invite to edit alice's town.");
    assert.match(g.endedMessage('').text, /^Your invite to edit alice's town has ended\./);
    assert.ok(g.lapsed({ ended: true }) && !g.lapsed({ error: 'x' }) && !g.lapsed(null));
    as(null, null);
});

test('the Share live button is Leave for an invitee in the session, and as before for the owner', () => {
    as(null, null);
    assert.equal(g.shareButton(true).label, 'Sharing live');
    assert.equal(g.shareButton(false).label, 'Share live');
    assert.match(g.shareButton(true).title, /^Edit this area with others, live/);
    assert.match(g.shareButton(false, true).title, /by invite: File, Invite…/, 'on a team server it says how others get in');
    assert.doesNotMatch(g.shareButton(false).title, /Invite/);
    as('alice', 'meadow');
    const leave = g.shareButton(true);
    assert.equal(leave.label, 'Leave');
    assert.match(leave.title, /^Leave alice's meadow and go back to your own areas \(as Back to mine does\)/);
    assert.equal(g.shareButton(false).label, 'Join live');
    as(null, null);
});
