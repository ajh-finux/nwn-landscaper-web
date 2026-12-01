// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

// Convert one saved area, with an optional /api/originals response, without opening the editor.
import { createHash } from 'node:crypto';
import { open, unlink } from 'node:fs/promises';
import { constants } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { convertArea } from './model.js';

const MAX_INPUT_BYTES = 64 * 1024 * 1024;
const usage = 'Usage: node procedural/convert.mjs INPUT.json --out OUTPUT.json [--originals ORIGINALS.json]';

function argumentsFor(args) {
    if (!args.length || args[0].startsWith('--')) throw new Error(usage);
    const options = { input: args[0] };
    for (let i = 1; i < args.length; i += 2) {
        const key = args[i] === '--out' ? 'out' : args[i] === '--originals' ? 'originals' : null;
        if (!key || options[key] !== undefined || !args[i + 1] || args[i + 1].startsWith('--')) throw new Error(usage);
        options[key] = args[i + 1];
    }
    if (!options.out) throw new Error(usage);
    if ([options.input, options.originals].filter(Boolean).some(p => resolve(p) === resolve(options.out)))
        throw new Error('Output must not be a source file');
    return options;
}

async function readBytes(path, expected = null) {
    // Reject symlinks for sibling files, and avoid blocking on a FIFO.
    const file = await open(path, constants.O_RDONLY | constants.O_NONBLOCK | (expected === null ? 0 : constants.O_NOFOLLOW));
    try {
        const stat = await file.stat();
        if (!stat.isFile() || stat.size > MAX_INPUT_BYTES) throw new Error('Input must be a regular file of at most 64 MiB');
        if (expected !== null && stat.size !== expected) throw new Error('Invalid binary grid length: expected ' + expected + ' bytes');
        // Bounded even if the file changes after stat.
        const bytes = Buffer.alloc(stat.size + 1);
        let offset = 0;
        while (offset < bytes.length) {
            const { bytesRead } = await file.read(bytes, offset, bytes.length - offset, null);
            if (!bytesRead) break;
            offset += bytesRead;
        }
        if (offset !== stat.size) throw new Error('Input size changed during read');
        const data = bytes.subarray(0, offset);
        return { data, sha256: createHash('sha256').update(data).digest('hex') };
    } catch (error) {
        throw new Error(path + ': ' + error.message);
    } finally {
        await file.close();
    }
}

async function readJSON(path) {
    const { data, sha256 } = await readBytes(path);
    try {
        return { value: JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(data)), sha256 };
    } catch (error) {
        throw new Error(path + ': ' + error.message);
    }
}

// The native header stores paths, not packed JSON grids. Follow only flat local
// filenames. No import pictures, textures, ARE/GIT or other native files are read.
async function normalize(input, path) {
    const h = input.value;
    if (!h || typeof h !== 'object' || Array.isArray(h) || !Object.hasOwn(h, 'data')) return { value: h };
    if (Object.hasOwn(h, 'heights')) throw new Error('Ambiguous input: both native data and saved heights');
    if (h.imported !== true) throw new Error('Only native import descriptors (imported: true) are supported');
    const tilesY = h.tilesY ?? h.tiles;
    if (!Number.isSafeInteger(h.tiles) || h.tiles <= 0 || !Number.isSafeInteger(tilesY) || tilesY <= 0 ||
        h.width !== h.tiles * 16 + 1 || h.height !== tilesY * 16 + 1 || h.spacing !== 0.625 ||
        h.width * h.height > 1048576) throw new Error('Invalid native descriptor dimensions or spacing');
    if (h.halo != null && h.halo !== 0) throw new Error('Native descriptors with halo grids are not supported in this slice');
    const n = h.width * h.height;
    const files = {};
    async function sibling(name, bytes, kind) {
        if (typeof name !== 'string' || !/^[A-Za-z0-9_][A-Za-z0-9_.-]{0,254}$/.test(name) || name.includes('..'))
            throw new Error(kind + ': expected a local sibling filename');
        const result = await readBytes(resolve(dirname(path), name), bytes);
        files[kind] = { path: name, sha256: result.sha256 };
        return result.data.toString('base64');
    }
    const value = { ...h, heights: await sibling(h.data, n * 4, 'heights') };
    // The engine's export loader uses editorThings when present.
    if (Array.isArray(h.editorThings)) value.things = h.editorThings;
    if (h.materials != null) value.materials = await sibling(h.materials, n, 'materials');
    if (h.blend != null) value.blend = await sibling(h.blend, n * 2, 'blend');
    if (Array.isArray(h.chasm)) {
        const mask = Buffer.alloc(n);
        let end = 0;
        for (const run of h.chasm) {
            if (!Array.isArray(run) || run.length !== 2 || !run.every(Number.isSafeInteger) ||
                run[0] < end || run[1] <= 0 || run[0] + run[1] > n) throw new Error('Invalid native chasm run');
            end = run[0] + run[1];
            mask.fill(1, run[0], end);
        }
        value.chasm = mask.toString('base64');
    }
    return { value, nativeImport: { descriptor: h, files } };
}

async function main() {
    const args = argumentsFor(process.argv.slice(2));
    const input = await readJSON(args.input);
    const normalized = await normalize(input, args.input);
    const originals = args.originals ? await readJSON(args.originals) : null;
    const doc = convertArea(normalized.value, {
        path: args.input,
        sha256: input.sha256,
        ...(normalized.nativeImport ? { nativeImport: normalized.nativeImport } : {}),
        ...(originals ? { originals: originals.value, originalsSource: { path: args.originals, sha256: originals.sha256 } } : {}),
    });
    const output = JSON.stringify(doc) + '\n';
    // Exclusive creation rejects existing files, including symlinks/hardlinks to either source.
    const file = await open(args.out, 'wx');
    try {
        await file.writeFile(output, 'utf8');
        await file.close();
    } catch (error) {
        await file.close().catch(() => {});
        await unlink(args.out).catch(() => {});
        throw error;
    }
    for (const warning of doc.warnings) process.stderr.write('Warning: ' + warning + '\n');
}

main().catch(error => {
    process.stderr.write('Conversion failed: ' + error.message + '\n');
    process.exitCode = 1;
});
