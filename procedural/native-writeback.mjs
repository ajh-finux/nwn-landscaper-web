// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

// Offline staged writeback only. This command never discovers NWN_HOME, calls an
// engine service, or writes into a source/workspace/module directory.
import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, mkdir, mkdtemp, open, rename, rm } from 'node:fs/promises';
import { basename, dirname, join, parse, resolve, sep } from 'node:path';
import { prepareNativeWriteback } from './native-writeback.js';

const MAX_JSON_BYTES = 128 * 1024 * 1024;
const MAX_SOURCE_BYTES = 64 * 1024 * 1024;
const usage = 'Usage: node procedural/native-writeback.mjs REGION.json PREVIEW.json REPORT.json --source AREA=ORIGINAL-SAVED-AREA.json [--source ...] [--road-materials ROUTE-MATERIALS.json] [--water-materials BED-MATERIALS.json] [--forest-blueprints BLUEPRINT-RECEIPTS.json] --out NEWDIR';

function parseArgs(args) {
    if (args.length < 3 || args[0].startsWith('--') || args[1].startsWith('--') || args[2].startsWith('--')) {
        throw new Error(usage);
    }
    const options = { region: args[0], preview: args[1], report: args[2], sources: [] };
    for (let i = 3; i < args.length; i += 2) {
        const flag = args[i], value = args[i + 1];
        if (!value || value.startsWith('--')) throw new Error(usage);
        if (flag === '--source') {
            const split = value.indexOf('=');
            if (split <= 0 || split === value.length - 1) throw new Error(usage);
            const areaId = value.slice(0, split);
            const path = value.slice(split + 1);
            if (!/^[a-z0-9_]{1,16}$/.test(areaId) || options.sources.some(s => s.areaId === areaId)) {
                throw new Error('Invalid or duplicate area source binding: ' + areaId);
            }
            options.sources.push({ areaId, path });
        } else if (flag === '--road-materials' && options.roadMaterials === undefined) {
            options.roadMaterials = value;
        } else if (flag === '--water-materials' && options.waterMaterials === undefined) {
            options.waterMaterials = value;
        } else if (flag === '--forest-blueprints' && options.forestBlueprints === undefined) {
            options.forestBlueprints = value;
        } else if (flag === '--out' && options.out === undefined) {
            options.out = value;
        } else {
            throw new Error(usage);
        }
    }
    if (!options.sources.length || !options.out) throw new Error(usage);
    if (options.out.split(/[\\/]/).includes('..')) throw new Error('Output path must not contain traversal components');
    return options;
}

async function assertNoSymlinkComponents(path, { allowMissingLeaf = false } = {}) {
    const absolute = resolve(path);
    const root = parse(absolute).root;
    const parts = absolute.slice(root.length).split(sep).filter(Boolean);
    let current = root;
    for (let i = 0; i < parts.length; i++) {
        current = join(current, parts[i]);
        let stat;
        try {
            stat = await lstat(current);
        } catch (error) {
            if (allowMissingLeaf && i === parts.length - 1 && error.code === 'ENOENT') return absolute;
            throw error;
        }
        if (stat.isSymbolicLink()) throw new Error('Symlink path component refused: ' + current);
        if (i < parts.length - 1 && !stat.isDirectory()) throw new Error('Non-directory path component: ' + current);
    }
    return absolute;
}

async function readBytes(path, maxBytes) {
    await assertNoSymlinkComponents(path);
    const file = await open(path, constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW);
    try {
        const before = await file.stat();
        if (!before.isFile() || before.size > maxBytes) throw new Error('Input must be a regular file within the byte limit');
        const bytes = Buffer.alloc(before.size);
        let offset = 0;
        while (offset < bytes.length) {
            const { bytesRead } = await file.read(bytes, offset, bytes.length - offset, null);
            if (!bytesRead) break;
            offset += bytesRead;
        }
        const after = await file.stat();
        if (offset !== before.size || after.size !== before.size) throw new Error('Input changed size while being read');
        return bytes;
    } finally {
        await file.close();
    }
}

function sha256(bytes) {
    return createHash('sha256').update(bytes).digest('hex');
}

function parseJSON(bytes, label) {
    try {
        return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    } catch (error) {
        throw new Error(label + ': ' + error.message);
    }
}

async function exists(path) {
    try {
        await lstat(path);
        return true;
    } catch (error) {
        if (error.code === 'ENOENT') return false;
        throw error;
    }
}

async function writeExclusive(path, text) {
    const file = await open(path, 'wx', 0o600);
    try {
        await file.writeFile(text, 'utf8');
        await file.sync();
    } finally {
        await file.close();
    }
}

async function main() {
    const args = parseArgs(process.argv.slice(2));
    const named = [args.region, args.preview, args.report, args.roadMaterials, args.waterMaterials, args.forestBlueprints, ...args.sources.map(s => s.path)].filter(Boolean);
    if (named.some(p => p.split('/').includes('..') || p.split('\\').includes('..'))) throw new Error('Input paths must not contain traversal components');
    const resolvedInputs = named.map(p => resolve(p));
    if (new Set(resolvedInputs).size !== resolvedInputs.length) throw new Error('Input paths must be distinct');
    const out = resolve(args.out);
    if (!basename(out) || basename(out) === '.' || basename(out) === '..') throw new Error('Output must name a new directory');
    if (resolvedInputs.some(p => p === out || p.startsWith(out + sep))) throw new Error('Output must not contain an input file');

    const [regionBytes, previewBytes, reportBytes, materialBytes, waterMaterialBytes, forestBlueprintBytes] = await Promise.all([
        readBytes(args.region, MAX_JSON_BYTES),
        readBytes(args.preview, MAX_JSON_BYTES),
        readBytes(args.report, MAX_JSON_BYTES),
        args.roadMaterials ? readBytes(args.roadMaterials, MAX_JSON_BYTES) : null,
        args.waterMaterials ? readBytes(args.waterMaterials, MAX_JSON_BYTES) : null,
        args.forestBlueprints ? readBytes(args.forestBlueprints, MAX_JSON_BYTES) : null,
    ]);
    const region = parseJSON(regionBytes, args.region);
    const preview = parseJSON(previewBytes, args.preview);
    const report = parseJSON(reportBytes, args.report);
    const roadMaterials = materialBytes ? parseJSON(materialBytes, args.roadMaterials) : {};
    const waterMaterials = waterMaterialBytes ? parseJSON(waterMaterialBytes, args.waterMaterials) : {};
    if (!roadMaterials || typeof roadMaterials !== 'object' || Array.isArray(roadMaterials)) {
        throw new Error('Road material file must be a route-ID to existing-palette-texture JSON object');
    }

    if (!waterMaterials || typeof waterMaterials !== 'object' || Array.isArray(waterMaterials)) {
        throw new Error('Water material file must be a route-ID to exact existing-palette texture or null JSON object');
    }
    const forestBlueprints = forestBlueprintBytes ? parseJSON(forestBlueprintBytes, args.forestBlueprints) : {};
    const bindings = [];
    for (const item of args.sources) {
        const bytes = await readBytes(item.path, MAX_SOURCE_BYTES);
        bindings.push({
            areaId: item.areaId,
            path: item.path,
            text: new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes),
            sha256: sha256(bytes),
            byteLength: bytes.length,
        });
    }
    // Complete validation and patch construction happen before a staging directory exists.
    const prepared = prepareNativeWriteback(region, { document: preview, report }, bindings, { roadMaterials, waterMaterials, forestBlueprints });
    const manifest = prepared.manifest;
    manifest.inputHashes = { region: sha256(regionBytes), preview: sha256(previewBytes), report: sha256(reportBytes), ...(materialBytes ? { roadMaterials: sha256(materialBytes) } : {}), ...(waterMaterialBytes ? { waterMaterials: sha256(waterMaterialBytes) } : {}), ...(forestBlueprintBytes ? { forestBlueprints: sha256(forestBlueprintBytes) } : {}) };
    const outputFiles = [];
    const areaSummary = new Map(manifest.areas.map(a => [a.areaId, a]));
    for (const file of prepared.files) {
        if (!/^[a-z0-9_]{1,16}\.json$/.test(file.fileName)) throw new Error('Unsafe staged filename: ' + file.fileName);
        const bytes = Buffer.from(file.text, 'utf8');
        if (bytes.length > MAX_JSON_BYTES) throw new Error('Staged area exceeds the 128 MiB limit: ' + file.fileName);
        const digest = sha256(bytes);
        const area = areaSummary.get(file.areaId);
        area.outputSha256 = digest;
        area.outputBytes = bytes.length;
        outputFiles.push({ areaId: file.areaId, fileName: file.fileName, sha256: digest, bytes: bytes.length, text: file.text });
    }
    manifest.outputFiles = outputFiles.map(({ text: _text, ...entry }) => entry);
    const manifestText = JSON.stringify(manifest, null, 2) + '\n';
    if (Buffer.byteLength(manifestText) > MAX_JSON_BYTES) throw new Error('Writeback manifest exceeds 128 MiB limit');

    const parent = dirname(out);
    await assertNoSymlinkComponents(parent);
    const parentStat = await lstat(parent);
    if (!parentStat.isDirectory()) throw new Error('Output parent must be an existing directory');
    if (await exists(out)) throw new Error('Output directory already exists; refusing to overwrite: ' + out);
    const lock = join(parent, '.' + basename(out) + '.writeback-lock');
    await mkdir(lock, { mode: 0o700 }); // Serializes cooperating invocations targeting this output.
    let staging = null;
    try {
        if (await exists(out)) throw new Error('Output directory appeared during staging; refusing to overwrite');
        staging = await mkdtemp(join(parent, '.' + basename(out) + '.staging-'));
        for (const file of outputFiles) await writeExclusive(join(staging, file.fileName), file.text);
        await writeExclusive(join(staging, 'writeback.json'), manifestText);

        // Detect source edits made while preview/patch artifacts were being prepared.
        for (const item of args.sources) {
            const bytes = await readBytes(item.path, MAX_SOURCE_BYTES);
            const expected = bindings.find(b => b.areaId === item.areaId).sha256;
            if (sha256(bytes) !== expected) throw new Error('Original source changed during writeback preparation: ' + item.areaId);
        }
        // Inputs other than the source files are also immutable for this transaction.
        for (const [label, input] of [['region', args.region], ['preview', args.preview], ['report', args.report], ['roadMaterials', args.roadMaterials], ['waterMaterials', args.waterMaterials], ['forestBlueprints', args.forestBlueprints]]) {
            if (input && sha256(await readBytes(input, MAX_JSON_BYTES)) !== manifest.inputHashes[label])
                throw new Error('Input changed during writeback preparation: ' + label);
        }
        if (await exists(out)) throw new Error('Output directory appeared before publication; refusing to overwrite');
        await rename(staging, out); // One same-filesystem directory rename publishes the complete set.
        staging = null;
        process.stdout.write('Offline staged writeback published: ' + out + '\n');
        process.stdout.write('Files: ' + [...outputFiles.map(f => f.fileName), 'writeback.json'].join(', ') + '\n');
    } finally {
        if (staging) await rm(staging, { recursive: true, force: true });
        await rm(lock, { recursive: true, force: true });
    }
}

main().catch(error => {
    process.stderr.write('Native writeback refused: ' + error.message + '\n');
    process.exitCode = 1;
});
