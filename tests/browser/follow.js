// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Share live with an AI, as a person watching sees it: its name on the ground it last changed, and Follow, which takes the camera
// there and on to its next change until the view is moved by hand. The AI is the MCP server's participant, in a process of its
// own. Run: node tests/browser/follow.js [OUT] (README.md here; needs `npm ci` in mcp/). Exit 1 on a failure.

import { strict as assert } from 'node:assert';
import { spawn } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { openEditor, WEB } from './driver.js';

const out = resolve(process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), 'out'));

/** An AI at engine `url`: `call(tool, args)` runs one of the MCP server's tools, `leave()` ends it. */
function agent(url) {
    const code = `
        await import('./mcp/modules.js');
        const { engineAt } = await import('./mcp/engine.js');
        const { makeServer } = await import('./mcp/serve.js');
        const { callTool } = await import('./mcp/tools.js');
        const { createInterface } = await import('node:readline');
        const ctx = makeServer(engineAt(${JSON.stringify(url)}), { name: 'Claude' }).ctx;
        for await (const line of createInterface({ input: process.stdin })) {
            const [tool, args] = JSON.parse(line);
            if (tool === 'leave') break;
            console.log((await callTool(ctx, tool, args)).content[0].text.replace(/\\n/g, ' '));
        }
        await ctx.p.leave();
        process.exit(0);`;
    const child = spawn(process.execPath, ['--input-type=module', '-e', code], { cwd: WEB, stdio: ['pipe', 'pipe', 'inherit'] });
    const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
    const send = v => child.stdin.write(`${JSON.stringify(v)}\n`);
    return {
        async call(tool, args) {
            send([tool, args]);
            const r = JSON.parse((await lines.next()).value);
            assert.ok(!r.error, `${tool}: ${r.error}`);
            return r;
        },
        leave: () => send(['leave']),
    };
}

const ed = await openEditor();
let ai = null;
try {
    await ed.newArea('watch', { tiles: 14 });
    await ed.frameAll();
    await ed.saved();
    await ed.clickElement('#btnShare');
    await ed.answer(true);
    await ed.waitFor(() => window.landscaper.share.status === 'live', { what: 'the session' });
    ai = agent(ed.url);
    await ai.call('join_area', { area: 'watch' });
    await ed.waitFor(() => document.querySelector('#shareWho .follow'), { what: 'Follow beside the AI' });

    const raise = (x, y) => ai.call('stroke', { tool: 'raise', points: [{ x, y }], radius: 8, strength: 1 });
    /** The mark's text and point on the page, and the ground point the camera looks at. */
    const seen = () =>
        ed.eval(() => {
            const m = document.querySelector('.live-mark'),
                v = window.landscaper.view,
                r = m?.getBoundingClientRect(),
                t = v.controls.target;
            return {
                mark: m && !m.hidden ? { text: m.textContent, x: r.x + r.width / 2, y: r.bottom + 9 } : null,
                at: { x: t.x, y: v.area.sizeY - t.z },
                follow: document.querySelector('#shareWho .follow')?.textContent,
            };
        });
    const near = (a, b, d) => Math.hypot(a.x - b.x, a.y - b.y) < d;

    /** Polls seen() until `ok(it)`, then gives it; throws with the last one. */
    const until = async (ok, what) => {
        const end = Date.now() + 30000;
        for (;;) {
            const s = await seen();
            if (ok(s)) return s;
            if (Date.now() > end) throw new Error(`${what}: ${JSON.stringify(s)}`);
            await new Promise(go => setTimeout(go, 200));
        }
    };
    const markAt = async (x, y) => {
        const p = await ed.eval(([x, y]) => window.landscaper.view.screenAt(x, y), [x, y]);
        return s => s.mark?.text === 'Claude (AI)' && near(s.mark, p, 12);
    };

    await raise(25, 30);
    await until(await markAt(25, 30), 'its name on the ground it changed');
    await ed.screenshot(join(out, 'follow-mark.png'));

    await ed.clickElement('#shareWho .follow');
    await until(s => s.follow === 'Following' && near(s.at, { x: 25, y: 30 }, 3), 'the camera goes there');
    await raise(110, 105);
    await until(s => near(s.at, { x: 110, y: 105 }, 3), 'and on to the next change');
    await until(await markAt(110, 105), 'with the mark');
    await ed.screenshot(join(out, 'follow-on.png'));

    const box = await ed.viewBox();
    await ed.page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await ed.page.mouse.wheel(0, 200);
    await until(s => s.follow === 'Follow', 'moving the view stops it');
    await raise(30, 100);
    await until(s => !s.mark, 'the mark goes on, out of view');
    assert.ok(near((await seen()).at, { x: 110, y: 105 }, 25), 'and the camera stays');

    ai.leave();
    await ed.waitFor(() => !document.querySelector('.live-mark'), { what: 'the mark going with the AI' });
    console.log(`ok: pictures in ${out}`);
} catch (err) {
    await ed.screenshot(join(out, 'follow-failed.png')).catch(() => {});
    ai?.leave();
    throw err;
} finally {
    await ed.close();
}
