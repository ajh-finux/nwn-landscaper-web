// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { open, unlink } from 'node:fs/promises';
import { basename, resolve } from 'node:path';
import { composeRegion } from './region.js';

const MAX_FILE_BYTES = 64 * 1024 * 1024;
const MAX_TOTAL_BYTES = 128 * 1024 * 1024;
const MAX_AREAS = 64;
const usage = 'Usage: node procedural/compose.mjs --grid GRID.json --area RESREF=AREA.json [--area ...] --out REGION.json';

function argumentsFor(args) {
    const options = { areas: [] };
    for (let i = 0; i < args.length; i += 2) {
        const flag = args[i], value = args[i + 1];
        if (!value || value.startsWith('--')) throw new Error(usage);
        if (flag === '--area') {
            const split = value.indexOf('=');
            if (split <= 0 || split === value.length - 1) throw new Error(usage);
            const resref = value.slice(0, split);
            if (options.areas.some(a => a.resref === resref)) throw new Error('Duplicate binding: ' + resref);
            options.areas.push({ resref, path: value.slice(split + 1) });
        } else if (flag === '--grid' && options.grid === undefined) options.grid = value;
        else if (flag === '--out' && options.out === undefined) options.out = value;
        else throw new Error(usage);
    }
    if (!options.grid || !options.out || !options.areas.length || options.areas.length > MAX_AREAS) throw new Error(usage);
    const paths = [options.grid, ...options.areas.map(a => a.path)].map(p => resolve(p));
    if (new Set(paths).size !== paths.length || paths.includes(resolve(options.out))) {
        throw new Error('Duplicate input path or output overlaps input');
    }
    return options;
}

async function readJSON(path, budget) {
    const file = await open(path, constants.O_RDONLY | constants.O_NONBLOCK);
    try {
        const stat = await file.stat();
        if (!stat.isFile() || stat.size > MAX_FILE_BYTES || stat.size > budget.remaining) {
            throw new Error('Input must be regular and within per-file and aggregate byte limits');
        }
        budget.remaining -= stat.size;
        const bytes = Buffer.alloc(stat.size + 1);
        let offset = 0;
        while (offset < bytes.length) {
            const { bytesRead } = await file.read(bytes, offset, bytes.length - offset, null);
            if (!bytesRead) break;
            offset += bytesRead;
        }
        if (offset !== stat.size) throw new Error('Input size changed during read');
        const data = bytes.subarray(0, offset);
        return {
            doc: JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(data)),
            sha256: createHash('sha256').update(data).digest('hex'),
        };
    } catch (error) {
        throw new Error(path + ': ' + error.message);
    } finally {
        await file.close();
    }
}

async function main() {
    const args = argumentsFor(process.argv.slice(2));
    const budget = { remaining: MAX_TOTAL_BYTES };
    const grid = await readJSON(args.grid, budget);
    const sources = [];
    for (const input of args.areas) {
        sources.push({ resref: input.resref, dataRef: basename(input.path), ...await readJSON(input.path, budget) });
    }
    const doc = composeRegion(grid.doc, sources, { gridSha256: grid.sha256 });
    const output = JSON.stringify(doc) + '\n';
    // Never replace existing files, including aliases/hardlinks to input.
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
    process.stderr.write('Composition failed: ' + error.message + '\n');
    process.exitCode = 1;
});
