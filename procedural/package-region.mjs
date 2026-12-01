// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

import { createHash } from 'node:crypto';
import { constants, closeSync, fstatSync, lstatSync, mkdirSync, openSync, readSync, realpathSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { checkMaxSide, packageRegion, packageSources } from './region-package.js';

const MiB = 1024 * 1024;
const usage = 'Usage: node procedural/package-region.mjs INPUT.json --out NEWDIR [--max-side N] OR --grid GRID.json --area RESREF=AREA.json [--area ...] --out NEWDIR [--max-side N]';

function argumentsFor(args) {
    const options = { areas: [], maxSide: 65 };
    if (args[0] && !args[0].startsWith('--')) options.input = args.shift();
    const seen = new Set();
    for (let i = 0; i < args.length; i += 2) {
        const flag = args[i], value = args[i + 1];
        if (!value || value.startsWith('--') || (flag !== '--area' && seen.has(flag))) throw new Error(usage);
        seen.add(flag);
        if (flag === '--area') {
            const split = value.indexOf('=');
            if (split <= 0 || split === value.length - 1) throw new Error(usage);
            options.areas.push({ resref: value.slice(0, split), path: value.slice(split + 1) });
        } else if (flag === '--input' && !options.input) options.input = value;
        else if (flag === '--grid') options.grid = value;
        else if (flag === '--out') options.out = value;
        else if (flag === '--max-side' && /^[0-9]+$/.test(value)) options.maxSide = checkMaxSide(Number(value));
        else throw new Error(usage);
    }
    if (!options.out || (options.input ? options.grid || options.areas.length : !options.grid || !options.areas.length) ||
        options.areas.length > 4096 || new Set(options.areas.map(a => a.resref)).size !== options.areas.length) throw new Error(usage);
    return options;
}

// Require an existing real parent and reject symlinks in every component.
// No JSON-supplied path is ever passed to filesystem calls.
function safePath(path) {
    if (path.split(/[\\/]/).includes('..')) throw new Error('Parent traversal is not allowed: ' + path);
    const absolute = resolve(path);
    const parent = dirname(absolute);
    if (realpathSync(parent) !== parent) throw new Error('Symlinked parent is not allowed: ' + path);
    return absolute;
}

function readJSON(path, maxBytes) {
    const absolute = safePath(path);
    if (lstatSync(absolute).isSymbolicLink()) throw new Error('Symlink input refused: ' + path);
    const fd = openSync(absolute, constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW);
    try {
        const stat = fstatSync(fd);
        if (!stat.isFile() || stat.size > maxBytes) throw new Error('Input must be a bounded regular file: ' + path);
        const bytes = Buffer.alloc(stat.size + 1);
        let offset = 0;
        while (offset < bytes.length) {
            const count = readSync(fd, bytes, offset, bytes.length - offset, null);
            if (!count) break;
            offset += count;
        }
        if (offset !== stat.size) throw new Error('Input size changed during read: ' + path);
        const data = bytes.subarray(0, offset);
        return {
            doc: JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(data)),
            sha256: createHash('sha256').update(data).digest('hex'),
        };
    } finally {
        closeSync(fd);
    }
}

function main() {
    const options = argumentsFor(process.argv.slice(2));
    const out = safePath(options.out);
    const paths = (options.input ? [options.input] : [options.grid, ...options.areas.map(a => a.path)]).map(safePath);
    if (new Set(paths).size !== paths.length || paths.some(p => p === out || p.startsWith(out + sep))) throw new Error('Duplicate input or output overlaps input');
    // mkdir is exclusive, including existing directories and symlink targets.
    // Keep a failed partial package for inspection; receipt is written LAST.
    mkdirSync(out, { mode: 0o700 });
    const details = join(out, 'details');
    mkdirSync(details, { mode: 0o700 });
    const write = (path, bytes) => {
        if (realpathSync(dirname(path)) !== dirname(path)) throw new Error('Output parent changed');
        writeFileSync(path, bytes, { flag: 'wx', mode: 0o600 });
    };
    const common = {
        maxSide: options.maxSide,
        onDetail: ({ url, bytes }) => {
            if (!/^details\/(?:a-[a-z0-9_-]{1,80}|h-[a-f0-9]{64})\.json$/.test(url)) throw new Error('Unsafe detail URL');
            write(join(out, url), bytes);
        },
    };
    let result;
    if (options.input) result = packageRegion(readJSON(options.input, 128 * MiB).doc, common);
    else {
        const grid = readJSON(options.grid, 64 * MiB);
        result = packageSources(grid.doc, options.areas, {
            ...common,
            gridSha256: grid.sha256,
            readSource: binding => ({ resref: binding.resref, dataRef: basename(binding.path), ...readJSON(binding.path, 64 * MiB) }),
        });
    }
    write(join(out, 'overview.json'), result.overviewBytes);
    write(join(out, 'receipt.json'), JSON.stringify(result.receipt) + '\n');
    process.stdout.write(JSON.stringify(result.receipt) + '\n');
}

try {
    main();
} catch (error) {
    process.stderr.write('Packaging failed: ' + error.message + '\n');
    process.exitCode = 1;
}
