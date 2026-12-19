// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Which graphics the view draws with (gpu.js), against a real engine on the driver's software GL: Help names it, the notice
// says it is software once, and closed it stays closed after a reload. Run: node tests/browser/graphics.js [OUT]
// (README.md here). Exit 1 on a failure.

import { strict as assert } from 'node:assert';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openEditor } from './driver.js';

const out = resolve(process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), 'out'));
const ed = await openEditor({ width: 1920, height: 1080 });
const state = () =>
    ed.eval(() => ({
        line: document.getElementById('helpGpu').textContent,
        lineHidden: document.getElementById('helpGpu').hidden,
        notice: !document.getElementById('softGpu').hidden,
        text: document.getElementById('softGpuText').textContent,
    }));

try {
    await ed.newArea('graphics', { tiles: 4 });
    let s = await state();
    console.log(s);
    assert.ok(!s.lineHidden && /^3D view: /.test(s.line), 'Help names the graphics');
    assert.match(s.line, /\(software: slow\)$/, "the driver's GL is software");
    assert.ok(s.notice && /drawn by the processor/.test(s.text), 'the notice shows');
    await ed.screenshot(join(out, 'graphics-notice.png'));
    await ed.clickElement('#menuHelp .menu-btn');
    await ed.screenshot(join(out, 'graphics-help.png'));
    await ed.press('Escape');
    // The words the Windows app shows, in place of this browser's.
    const box = await ed.eval(async () => {
        const { softwareAdvice } = await import('./js/gpu.js');
        document.getElementById('softGpuText').textContent = softwareAdvice(true, 'Windows');
        const b = document.getElementById('softGpu').getBoundingClientRect();
        return { x: b.x - 8, y: b.y - 8, width: b.width + 16, height: b.height + 16 };
    });
    await ed.screenshot(join(out, 'graphics-app-windows.png'), { clip: box });
    await ed.clickElement('#softGpuClose');
    await ed.reload();
    s = await state();
    assert.ok(!s.notice, 'closed, it stays closed for this renderer');
    assert.ok(!s.lineHidden, 'Help still names it');
    console.log('graphics: ok');
} catch (err) {
    console.error(await ed.explain(err));
    await ed.screenshot(join(out, 'failed.png')).catch(() => {});
    process.exitCode = 1;
} finally {
    await ed.close();
}
