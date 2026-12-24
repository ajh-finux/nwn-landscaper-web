// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The Add your own textures dialog's logic (owntextures.js): sorting files, naming them and what is said once they are in.

import { test } from 'node:test';
import assert from 'node:assert/strict';

const { addText, doneText, howSent, nameOf, sortFiles } = await import('../js/owntextures.js');

test('the engine reads PNG, TGA and DDS; other pictures are drawn here first, and the rest are refused', () => {
    assert.deepEqual(['a.PNG', 'b.tga', 'c.dds'].map(howSent), ['as is', 'as is', 'as is']);
    assert.deepEqual(['a.jpg', 'b.WebP'].map(howSent), ['drawn', 'drawn']);
    assert.deepEqual(['a.hak', 'png', '.png', 'a.png.txt'].map(howSent), [null, null, null, null]);
});

test('a name reads as the engine makes it', () => {
    assert.equal(nameOf('wet_moss-rock.png'), 'Wet moss rock');
    assert.equal(nameOf('my_road_01'), 'My road 01');
});

test('a normal map goes with its picture, whatever kinds of file they are, and alone it is a picture', () => {
    const f = name => ({ name });
    const { pictures, refused } = sortFiles([f('Rock_N.tga'), f('rock.png'), f('wall_n.png'), f('notes.txt')]);
    assert.deepEqual(
        pictures.map(p => [p.file.name, p.normal?.name ?? null]),
        [
            ['rock.png', 'Rock_N.tga'],
            ['wall_n.png', null],
        ],
    );
    assert.deepEqual(refused, ['notes.txt']);
});

test('what adding did is said in words', () => {
    const t = (name, how) => ({ name, how });
    assert.equal(doneText([t('A', 'added')], 'Moss'), 'Added 1 texture to Moss.');
    assert.equal(
        doneText([t('A', 'added'), t('B', 'added'), t('C', 'updated'), t('D', 'kept')], 'Moss'),
        'Added 2 textures to Moss. Updated 1 texture you had added before. The library already had D.',
    );
    assert.equal(doneText([], 'Moss'), '');
    assert.deepEqual([addText(0), addText(1), addText(3)], ['Add', 'Add 1 texture', 'Add 3 textures']);
});
