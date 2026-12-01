// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

import { constants } from 'node:fs';
import { mkdir, open, realpath, rmdir, unlink } from 'node:fs/promises';
import { basename, dirname, resolve, sep } from 'node:path';
import { generateRegion } from './generate.js';

const usage = 'Usage: node procedural/regenerate.mjs REGION.json [--edits EDITS.json] --out NEWDIR';
const MAX_BYTES = 128 * 1024 * 1024;

function parse(args) {
    if (!args.length || args[0].startsWith('--')) throw new Error(usage);
    const result = { input: args[0] };
    for (let i = 1; i < args.length; i += 2) {
        const key = args[i] === '--edits' ? 'edits' : args[i] === '--out' ? 'out' : null;
        if (!key || result[key] !== undefined || !args[i + 1] || args[i + 1].startsWith('--')) throw new Error(usage);
        result[key] = args[i + 1];
    }
    if (!result.out) throw new Error(usage);
    if (result.out.split(/[\\/]/).includes('..')) throw new Error('Output directory must not contain traversal components');
    return result;
}

async function readJSON(path) {
    const f = await open(path, constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW);
    try {
        const stat = await f.stat();
        if (!stat.isFile() || stat.size > MAX_BYTES) throw new Error('Expected a regular JSON file of at most 128 MiB');
        const bytes = Buffer.alloc(stat.size + 1);
        let offset = 0;
        while (offset < bytes.length) {
            const { bytesRead } = await f.read(bytes, offset, bytes.length - offset, null);
            if (!bytesRead) break;
            offset += bytesRead;
        }
        if (offset !== stat.size) throw new Error('Input size changed while reading');
        return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, offset)));
    } finally {
        await f.close();
    }
}

async function main() {
    const args = parse(process.argv.slice(2));
    // All loaded grids must be inline. Never dereference region dataRef, source paths,
    // metadata filenames or any other paths from either JSON document.
    const doc = await readJSON(args.input);
    const edits = args.edits ? await readJSON(args.edits) : null;
    const destination = resolve(args.out);
    const parent = await realpath(dirname(destination));
    const out = resolve(parent, basename(destination));
    for (const path of [args.input, args.edits].filter(Boolean)) {
        const source = await realpath(path);
        if (source === out || source.startsWith(out + sep)) throw new Error('Output must be separate from source files');
    }
    const { document, report } = generateRegion(doc, edits);
    const outputs = [['preview.json', document], ['report.json', report]];
    // Serialize before creating anything; also refuse to publish an oversized preview.
    const serialized = outputs.map(([name, value]) => {
        const data = JSON.stringify(value) + '\n';
        if (Buffer.byteLength(data) > MAX_BYTES) throw new Error('Preview output exceeds 128 MiB limit');
        return [name, data];
    });
    await mkdir(out); // No recursive mkdir or reuse; existing files/dirs/symlinks fail.
    const created = [];
    try {
        for (const [name, data] of serialized) {
            const path = resolve(out, name);
            const file = await open(path, 'wx');
            created.push(path);
            try {
                await file.writeFile(data, 'utf8');
            } finally {
                await file.close();
            }
        }
    } catch (error) {
        for (const path of created) await unlink(path).catch(() => {});
        await rmdir(out).catch(() => {});
        throw error;
    }
    process.stdout.write('Procedural preview written: ' + out + '\n');
    for (const warning of document.warnings) process.stderr.write('Warning: ' + warning + '\n');
}
main().catch(error => {
    process.stderr.write('Regeneration failed: ' + error.message + '\n');
    process.exitCode = 1;
});
