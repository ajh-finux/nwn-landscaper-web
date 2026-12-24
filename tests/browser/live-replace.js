// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// An AI starts an area over while a person has it open: it asks in the chat, the person says yes there, and their editor shows
// the new area, of another size, with the session and its chat going on, undo not reaching back, and both editing it. The AI
// is the MCP server's participant, in a process of its own. Run: node tests/browser/live-replace.js [OUT] (README.md here;
// needs `npm ci` in mcp/). Exit 1 on a failure.

import { strict as assert } from 'node:assert';
import { spawn } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { openEditor, WEB } from './driver.js';

const out = resolve(process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), 'out'));

/** An AI at engine `url`: `call(tool, args)` runs one of the MCP server's tools and gives its answer, `leave()` ends it. */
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
        async call(tool, args = {}) {
            send([tool, args]);
            return JSON.parse((await lines.next()).value);
        },
        leave: () => send(['leave']),
    };
}

const ed = await openEditor({ engineOpts: { keep: true } });
let ai = null;
try {
    await ed.newArea('bay', { tiles: 4 });
    await ed.frameAll();
    await ed.saved();
    await ed.clickElement('#btnShare');
    await ed.answer(true);
    await ed.waitFor(() => window.landscaper.share.status === 'live', { what: 'the session' });
    ai = agent(ed.url);
    assert.ok(!(await ai.call('join_area', { area: 'bay' })).error);

    // Each changes the old area.
    assert.ok(!(await ai.call('stroke', { tool: 'raise', points: [{ x: 10, y: 10 }], radius: 6, strength: 1 })).error);
    await ed.tool('raise');
    await ed.dragGround([
        [28, 28],
        [30, 30],
    ]);
    await ed.waitFor(() => window.landscaper.area().heightAt(29, 29) > 5.05, { what: 'the hill drawn by hand' });

    const over = () => ai.call('new_area', { name: 'bay', start: 'hills', tiles: 6, replace: true });
    assert.match((await over()).asked, /May I start bay over\?/);
    await ed.waitFor(() => window.landscaper.share.chat.some(m => /May I start/.test(m.text)), { what: 'the question' });
    await ed.screenshot(join(out, 'replace-1-asked.png'));
    assert.equal(await ed.eval(() => window.landscaper.area().tiles), 4, 'nothing replaced before a yes');
    await ed.eval(() => window.landscaper.share.say('yes, start over'));
    await ai.call('wait_for_chat', { timeout_s: 10 });
    const r = await over();
    assert.ok(!r.error, r.error);
    assert.equal(r.tiles.east, 6, JSON.stringify(r));

    await ed.waitFor(() => window.landscaper.area().tiles === 6 && window.landscaper.share.status === 'live', { what: 'the new area' });
    await ed.frameAll();
    await ed.screenshot(join(out, 'replace-2-new.png'));
    const here = await ed.eval(() => ({
        chat: window.landscaper.share.chat.length,
        people: window.landscaper.share.people.map(p => p.kind).sort(),
        undos: window.landscaper.share.undos.length,
    }));
    assert.deepEqual(here, { chat: 2, people: ['agent', 'human'], undos: 0 });

    // Undo leaves the new area as it is, and both go on in it.
    const before = await ed.eval(() => window.landscaper.fingerprint());
    await ed.press('Control+z');
    assert.equal(await ed.eval(() => window.landscaper.fingerprint()), before, 'undo does not reach into the old one');
    assert.ok(!(await ai.call('stroke', { tool: 'raise', points: [{ x: 50, y: 50 }], radius: 6, strength: 1 })).error);
    await ed.waitFor(was => window.landscaper.fingerprint() !== was, { arg: before, what: 'the AI’s change in the new area' });
    await ed.saved();

    // The engine kept the old one, with both hills.
    const dir = join(ed.engine.data, 'areas');
    const kept = readdirSync(dir).filter(f => f.startsWith('bay.json.replaced-'));
    assert.equal(kept.length, 1, readdirSync(dir).join());
    assert.equal(JSON.parse(readFileSync(join(dir, kept[0]), 'utf8')).tiles, 4);
    console.log(`ok: asked, answered and replaced for both; screenshots in ${out}`);
} catch (err) {
    console.error(err);
    await ed.screenshot(join(out, 'failed.png')).catch(() => {});
    process.exitCode = 1;
} finally {
    ai?.leave();
    await ed.close();
}
