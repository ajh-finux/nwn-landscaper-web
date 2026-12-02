// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Report a problem (problem.js): the errors it keeps, how it scrubs them, where it says the editor runs, the draft it puts in the
// report page's address, and the links in Help and the report box.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { engine } from './browser.js';

const p = await import('../js/problem.js');
const { api } = await import('../js/api.js');
const { showError, initReport, openTeamReport } = await import('../js/report.js');
const { guest } = await import('../js/guest.js');
const $ = id => document.getElementById(id);

test('home folders and the signed-in name are taken out', () => {
    assert.equal(p.scrub('read /home/jim/.local/share/x.json'), 'read /home/<user>/.local/share/x.json');
    assert.equal(p.scrub('at /Users/Jim Smith/x'), 'at /Users/<user> Smith/x');
    assert.equal(p.scrub('C:\\Users\\jim\\AppData\\x.log'), 'C:\\Users\\<user>\\AppData\\x.log');
    assert.equal(p.scrub('"C:\\\\Users\\\\jim\\\\x"'), '"C:\\\\Users\\\\<user>\\\\x"');
    assert.equal(p.scrub('file:///C:/Users/jim/x'), 'file:///C:/Users/<user>/x');
    assert.equal(p.scrub('/home/jim'), '/home/<user>');
    assert.equal(p.scrub("bob's area is locked by Bob", ['bob', 'Bob Builder']), "<user>'s area is locked by <user>");
    assert.equal(p.scrub('Bob Builder saved it', ['bob', 'Bob Builder']), '<user> saved it');
    // (whole words only, and never the stand-ins of a page without accounts)
    assert.equal(p.scrub('bobcat and bob-2', ['bob']), 'bobcat and bob-2');
    assert.equal(p.scrub('You saved local', ['local', 'You']), 'You saved local');
});

test('the last 10 errors are kept, a repeat once, each cut to 300 characters', () => {
    p.forgetErrors();
    for (let i = 1; i <= 14; i++) p.remember(`error ${i}`);
    p.remember('error 14');
    p.remember('  ');
    assert.deepEqual(
        p.recentErrors(),
        Array.from({ length: 10 }, (_, i) => `error ${i + 5}`),
    );
    p.forgetErrors();
    p.remember(`a\n${'x'.repeat(400)}`);
    assert.equal(p.recentErrors()[0].length, 300);
    assert.match(p.recentErrors()[0], /^a x/);
    p.forgetErrors();
});

test('the draft asks the three questions, then offers the errors scrubbed, oldest dropped past the limit', () => {
    assert.equal(p.draftText([]), 'What happened:\n\nWhat I expected:\n\nSteps:\n\n');
    const t = p.draftText(['Export failed: /home/jim/x missing', 'GET /api/me: 500'], ['jim']);
    assert.equal(
        t,
        "What happened:\n\nWhat I expected:\n\nSteps:\n\n\nRecent errors (edit or remove anything you don't want public):\n" +
            'Export failed: /home/<user>/x missing\nGET /api/me: 500\n',
    );
    const big = Array.from({ length: 40 }, (_, i) => `${i} ${'y'.repeat(295)}`);
    const cut = p.draftText(big, []);
    assert.ok(cut.length <= p.MAX_TEXT, cut.length);
    assert.match(cut, /\n39 y/);
    assert.doesNotMatch(cut, /\n0 y/);
});

test('where the editor runs, in a few words', () => {
    const linuxFirefox = 'Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0';
    const winChrome = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36';
    const winEdge = `${winChrome} Edg/140.0`;
    const macSafari =
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15';
    assert.equal(p.platformName({ app: true, demo: false, ua: linuxFirefox }), 'Linux desktop app');
    assert.equal(p.platformName({ app: true, demo: false, ua: winEdge }), 'Windows desktop app');
    assert.equal(p.platformName({ app: true, demo: false, ua: macSafari }), 'macOS desktop app');
    assert.equal(p.platformName({ app: false, demo: true, ua: winChrome }), 'browser demo, Chrome on Windows');
    assert.equal(p.platformName({ app: false, demo: false, ua: linuxFirefox }), 'program alone, Firefox on Linux');
    assert.equal(p.platformName({ app: false, demo: false, ua: macSafari }), 'program alone, Safari on macOS');
    assert.equal(p.platformName({ app: false, demo: false, ua: '' }), 'program alone, a browser');
    for (const ua of [linuxFirefox, winEdge, macSafari]) assert.ok(p.platformName({ app: false, demo: true, ua }).length <= 60);
});

test("the draft goes in the report page's fragment as base64url JSON, and comes back whole", () => {
    const draft = p.makeDraft({ errors: ['Ünïcode — ok'], editor: '0.9.0+dev', engine: '0.9.0', platform: 'Linux desktop app' });
    assert.deepEqual(Object.keys(draft), ['title', 'text', 'app', 'engine', 'platform']);
    const url = p.draftUrl(draft);
    assert.ok(url.startsWith('https://landscaper.layonara.com/report/#draft='));
    const code = url.split('#draft=')[1];
    assert.match(code, /^[A-Za-z0-9_-]+$/);
    assert.deepEqual(p.decodeDraft(code), draft);
    // (unknown versions are left out)
    assert.deepEqual(Object.keys(p.makeDraft({ errors: [], editor: null, engine: null, platform: 'x' })), ['title', 'text', 'platform']);
});

test('failed engine requests are kept as method, path and status, without the query', async () => {
    p.forgetErrors();
    engine.reset();
    engine.routes.set('POST /api/heightmap', () => [{ error: 'secret body' }, 500]);
    await api('/api/heightmap?name=jims_area', { method: 'POST', body: '{"x":1}' });
    await api('/api/areas');
    assert.deepEqual(p.recentErrors(), ['POST /api/heightmap: 500']);
    p.forgetErrors();
});

test('an error in the report box is kept and offers Report this, which opens a fresh draft', () => {
    p.forgetErrors();
    p.context.team = false;
    showError('No such file /home/jim/x', "Couldn't open the log");
    assert.deepEqual(p.recentErrors(), ["Couldn't open the log: No such file /home/jim/x"]);
    const note = $('reportBody').children.at(-1);
    const link = note.children[0];
    assert.equal(link.textContent, 'Report this');
    assert.equal(link.target, '_blank');
    let stopped = false;
    link.onclick({ preventDefault: () => (stopped = true) });
    assert.equal(stopped, false);
    const draft = p.decodeDraft(link.href.split('#draft=')[1]);
    assert.match(draft.text, /Couldn't open the log: No such file \/home\/<user>\/x/);
    p.forgetErrors();
});

test('on a team server the links say to report to the team, and open nothing', () => {
    p.context.team = true;
    initReport();
    let stopped = false;
    $('helpReport').onclick({ preventDefault: () => (stopped = true) });
    assert.equal(stopped, true);
    assert.equal($('report').hidden, false);
    assert.equal($('reportBody').children.at(-1).textContent, p.TEAM_WORDS);
    showError('x', 'y');
    const note = $('reportBody').children.at(-1);
    stopped = false;
    note.children[0].onclick({ preventDefault: () => (stopped = true) });
    assert.equal(stopped, true);
    p.context.team = false;
    p.forgetErrors();
});

test("a team server's draft is the three questions, its context apart, the errors scrubbed", () => {
    const d = p.teamDraft({
        errors: ['Export failed: /home/jim/x', 'GET /api/me: 500'],
        names: ['jim'],
        editor: '0.10.1',
        engine: null,
        platform: 'program alone, Firefox on Linux',
        ua: 'Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0',
        areaName: 'town',
    });
    assert.equal(d.title, '');
    assert.equal(d.text, 'What happened:\n\nWhat I expected:\n\nSteps:\n\n');
    assert.deepEqual(d.context, {
        editor: '0.10.1',
        platform: 'program alone, Firefox on Linux',
        browser: 'Firefox',
        area_name: 'town',
        errors: ['Export failed: /home/<user>/x', 'GET /api/me: 500'],
    });
});

test('a team report goes to the engine as the reporter themselves, and comes back as its number or the words why not', async () => {
    engine.reset();
    let sent = null;
    engine.routes.set('POST /api/report', (u, opts) => {
        sent = { search: u.search, type: new Headers(opts.headers).get('Content-Type'), body: JSON.parse(opts.body) };
        return [{ id: 12, url: 'https://www.example.org/feedback/12' }];
    });
    guest.owner = 'alice';
    guest.area = 'town';
    const draft = { title: '  Paint stops  ', text: 'What happened: x', context: { editor: '1', errors: ['e1'] } };
    assert.deepEqual(await p.sendTeamReport(draft), { id: 12, url: 'https://www.example.org/feedback/12' });
    assert.equal(sent.search, '', 'no in=: an invitee reports as themselves');
    assert.equal(sent.type, 'application/json');
    assert.deepEqual(sent.body, { title: 'Paint stops', text: 'What happened: x', context: { editor: '1', errors: ['e1'] } });
    guest.owner = null;
    guest.area = null;
    // Without the errors, when the reporter unticks them.
    await p.sendTeamReport(draft, false);
    assert.deepEqual(sent.body.context, { editor: '1' });
    await assert.rejects(p.sendTeamReport({ ...draft, title: ' ' }), { message: 'Give the report a title.' });
    engine.routes.set('POST /api/report', () => [{ error: "Reports aren't set up on this server yet" }, 503]);
    await assert.rejects(p.sendTeamReport(draft), { message: "Reports aren't set up on this server yet" });
    engine.routes.set('POST /api/report', () => [{ error: 'no such route' }, 405]);
    await assert.rejects(p.sendTeamReport(draft), { message: p.OLD_ENGINE });
    engine.routes.set('POST /api/report', () => [{ id: 3 }]);
    assert.deepEqual(await p.sendTeamReport(draft), { id: 3, url: null });
    engine.reset();
    p.forgetErrors();
});

test('on a team server with a reports hub, Help and Report this open the dialog, and Send says the report', async () => {
    engine.reset();
    p.forgetErrors();
    p.context.team = true;
    p.context.reports = true;
    p.context.project = 'Layonara';
    engine.routes.set('POST /api/report', () => [{ id: 41, url: 'https://www.example.org/feedback/41' }]);
    initReport();
    $('report').hidden = true;
    let stopped = false;
    $('helpReport').onclick({ preventDefault: () => (stopped = true) });
    assert.equal(stopped, true);
    assert.equal($('problemDialog').open, true);
    assert.equal($('report').hidden, true, 'the dialog, not the report box');
    assert.match($('problemNote').textContent, /^Goes to the Layonara team: it becomes a report you can follow on the website/);
    assert.match($('problemText').value, /^What happened:/);
    // Send without a title: the dialog says so and stays open.
    $('problemTitle').value = '';
    await $('problemSend').onclick();
    assert.equal($('problemError').hidden, false);
    assert.equal($('problemError').textContent, 'Give the report a title.');
    $('problemTitle').value = 'Paint stops';
    await $('problemSend').onclick();
    assert.equal($('problemError').hidden, true);
    assert.equal($('problemSent').hidden, false);
    const [words, link] = $('problemSent').children;
    assert.equal(words.textContent, 'Sent: report #41. ');
    assert.equal(link.href, 'https://www.example.org/feedback/41');
    assert.equal($('problemCancel').textContent, 'Close');
    assert.equal($('problemSend').hidden, true);
    // Report this in the report box opens it too, fresh, with the error it showed.
    $('problemDialog').close();
    showError('the hub is down', 'Export failed');
    $('reportBody')
        .children.at(-1)
        .children[0].onclick({ preventDefault() {} });
    assert.equal($('problemDialog').open, true);
    assert.equal($('problemSend').hidden, false);
    assert.equal($('problemErrorList').textContent, 'Export failed: the hub is down');
    // The engine's words when it refuses.
    engine.routes.set('POST /api/report', () => [{ error: 'the reports hub did not answer: try again in a moment' }, 502]);
    $('problemTitle').value = 'x';
    await $('problemSend').onclick();
    assert.equal($('problemError').textContent, 'the reports hub did not answer: try again in a moment');
    assert.equal($('problemSend').disabled, false);
    openTeamReport({ title: '', text: '', context: {} });
    assert.equal($('problemErrorsLabel').hidden, true, 'no errors, nothing to untick');
    Object.assign(p.context, { team: false, reports: false, project: null });
    engine.reset();
    p.forgetErrors();
});

test("the page's uncaught errors and unhandled rejections are kept, each once named an error", () => {
    p.forgetErrors();
    const on = {};
    p.watchErrors({ addEventListener: (type, f) => (on[type] = f) });
    on.error({ message: 'Uncaught Error: boom', filename: 'http://127.0.0.1:8765/js/view.js', lineno: 12 });
    on.error({ message: 'Uncaught TypeError: x is null' });
    on.error({ message: 'Script error.' });
    on.unhandledrejection({ reason: new Error('lost') });
    assert.deepEqual(p.recentErrors(), [
        'Error: boom (/js/view.js:12)',
        'TypeError: x is null',
        'Error: Script error.',
        'Unhandled rejection: lost',
    ]);
    p.forgetErrors();
});
