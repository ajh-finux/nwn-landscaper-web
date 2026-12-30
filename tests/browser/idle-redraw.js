// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// A new flat area has nothing that casts a shadow; three.js then never clears the shadow map's request, which kept the view
// drawing every frame. Checks the request is cleared once the view has drawn. Run: node tests/browser/idle-redraw.js

import { strict as assert } from 'node:assert';
import { openEditor } from './driver.js';

const ed = await openEditor();
try {
    await ed.newArea('idle', { tiles: 4 });
    await ed.frameAll({ top: true });
    await new Promise(r => setTimeout(r, 1500));
    const still = await ed.eval(() => window.landscaper.view.renderer.shadowMap.needsUpdate);
    assert.equal(still, false, 'the shadow map still asks to be drawn, so the view draws every frame');
    console.log('ok: the view stops drawing every frame with nothing casting a shadow');
} catch (err) {
    console.error(err);
    process.exitCode = 1;
} finally {
    await ed.close();
}
