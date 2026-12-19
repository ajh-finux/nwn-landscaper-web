// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The Publish dialog's check: one line for what goes and where, shared-file updates grouped, what isn't sent in a quiet line.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { engine } from './browser.js';

const { initPublish, planNotes } = await import('../js/publish.js');

const $ = id => document.getElementById(id);
const shaders = ['ls_tp_fs', 'ls_bl_fs', 'ls_bl8_fs'];
const update = s => `updates the Landscaper's shared shader ${s}.shd used by every Landscaper area (tilesets/shared_lstex)`;
const warnings = [
    ...shaders.map(update),
    '1120 shared texture library files are already in nwn-haks, identical: not sent again',
    "34 of the skies' files are already in nwn-haks, identical: not sent again",
    'no GIC file (nothing to write for it)',
    "the tile files go to the website's asset drafts for staff review, not a nwn-haks pull request",
];

test('planNotes groups the shared updates, keeps the rest, and quiets what is not sent', () => {
    const n = planNotes([...warnings, `bay2: ${update('ls_tp_fs')}`]);
    assert.deepEqual(n.attention, ['Updates 3 shared shaders every Landscaper area uses: ls_tp_fs, ls_bl_fs, ls_bl8_fs']);
    assert.deepEqual(n.quiet, ['1,120 shared texture library files', '34 sky files']);
    assert.deepEqual(n.other, ['no GIC file (nothing to write for it)']);
    assert.deepEqual(n.where, ['The tile files go to the asset drafts for staff review']);
});

test('the dialog leads with what goes and where, then the notes', async () => {
    engine.reset();
    engine.routes.set('POST /api/publish', () => [
        { plan: { module_files: [], hak_files: 7497, library: true, warnings, area: 'bay1', new: false }, findings: [] },
    ]);
    engine.routes.set('GET /api/dev-trial', () => [{ enabled: false }]);
    $('pubNote').value = '';
    $('pubWhole').checked = false;
    initPublish({ area: () => ({ name: 'bay1', module: 'bay1' }), me: () => ({ team: true, publish: true }), readOnly: () => false });
    await $('btnPublish').onclick();
    assert.equal(
        $('pubText').textContent,
        'Sends bay1 (rework) to the asset drafts for staff review: 7,497 tile files (with the shared texture library).',
    );
    assert.match($('pubSub').textContent, /^Nothing goes live until your reviewers review it\. Export first/);
    const notes = [...$('pubNotes').children];
    assert.deepEqual(
        notes.map(li => [li.className, li.textContent]),
        [
            ['finding warn', 'Updates 3 shared shaders every Landscaper area uses: ls_tp_fs, ls_bl_fs, ls_bl8_fs'],
            ['finding', 'No GIC file (nothing to write for it)'],
        ],
    );
    assert.equal($('pubSkipped').textContent, 'Already in nwn-haks, so not sent again: 1,120 shared texture library files, 34 sky files.');
});
