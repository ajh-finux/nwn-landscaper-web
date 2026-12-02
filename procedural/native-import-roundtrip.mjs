// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

// Explicit, frozen source capture -> exclusive isolated native export profile.
// No server API, no inherited NWN_HOME, no live workspace writes.
import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, mkdir, mkdtemp, open, readdir, rename, rm, rmdir, writeFile } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, parse, resolve, sep } from 'node:path';
import { spawnSync } from 'node:child_process';
import { aliasOK, resrefOK, hashOK, jsonBytes, parseJSON, prepareImportedRoundtrip, sha256 } from './native-import-roundtrip.js';

const MAX_FILE = 2 * 1024 ** 3;
const MAX_TOTAL = 32 * 1024 ** 3;
const MAX_JSON = 128 * 1024 ** 2;
const MAX_FILES = 100000;
const usage = 'Usage: native-import-roundtrip.mjs capture ROOT --out CUSTODY.json | stage ROOT --custody CUSTODY.json --out NEWDIR [--engine ABSOLUTE_BINARY --game ABSOLUTE_GAME_ROOT]';

function requireThat(ok, message) {
    if (!ok) throw new Error(message);
}
function safePart(s) {
    return /^[A-Za-z0-9_][A-Za-z0-9_. -]{0,254}$/.test(s) && !s.endsWith('.') && !s.endsWith(' ') && !s.includes('..');
}
function hakOK(s) {
    return typeof s === 'string' && s.length <= 64 && safePart(s) && s.toLowerCase() !== 'module';
}
function relOK(s) {
    return typeof s === 'string' && s.split('/').every(safePart);
}
function inside(a, b) {
    return a === b || a.startsWith(b + sep);
}
async function existing(path, kind) {
    requireThat(typeof path === 'string' && !path.split(/[\\/]/).includes('..'), 'Traversal path: ' + path);
    const absolute = resolve(path);
    const root = parse(absolute).root;
    let p = root;
    for (const part of absolute.slice(root.length).split(sep).filter(Boolean)) {
        p = join(p, part);
        const s = await lstat(p);
        requireThat(!s.isSymbolicLink(), 'Symlink refused: ' + p);
        if (p !== absolute) requireThat(s.isDirectory(), 'Non-directory ancestor: ' + p);
        else requireThat(kind === 'dir' ? s.isDirectory() : s.isFile(), 'Unexpected file type: ' + p);
    }
    return absolute;
}
async function absent(path) {
    const parent = await existing(dirname(path), 'dir');
    requireThat(safePart(basename(path)), 'Unsafe output name');
    const out = join(parent, basename(path));
    try {
        await lstat(out);
        throw new Error('Output already exists: ' + out);
    } catch (e) {
        if (e.code !== 'ENOENT') throw e;
    }
    return out;
}
async function maybe(path) {
    try {
        return await lstat(path);
    } catch (e) {
        if (e.code !== 'ENOENT') throw e;
        return null;
    }
}
function within(root, rel) {
    requireThat(relOK(rel), 'Unsafe custody relative path: ' + rel);
    const path = resolve(root, ...rel.split('/'));
    requireThat(inside(path, root) && path !== root, 'Path escaped capture');
    return path;
}

// A single streaming read, with file identity and size checked around it.
// Optional destination is newly created; no hard links to original custody.
async function transfer(root, rel, { target, collect = false } = {}) {
    const path = await existing(within(root, rel), 'file');
    const before = await lstat(path);
    requireThat(before.size <= (collect ? MAX_JSON : MAX_FILE), 'File exceeds limit: ' + rel);
    const flags = constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW;
    const src = await open(path, flags);
    let dst;
    try {
        const stat = await src.stat();
        requireThat(stat.isFile() && stat.ino === before.ino && stat.dev === before.dev && stat.size === before.size,
            'Source replaced while opening: ' + rel);
        if (target) {
            await mkdir(dirname(target), { recursive: true });
            dst = await open(target, 'wx');
        }
        const hash = createHash('sha256');
        const buffer = Buffer.alloc(1024 * 1024);
        const parts = [];
        let size = 0;
        for (;;) {
            const { bytesRead } = await src.read(buffer, 0, buffer.length, null);
            if (!bytesRead) break;
            size += bytesRead;
            requireThat(size <= stat.size, 'Source grew during read: ' + rel);
            const bytes = buffer.subarray(0, bytesRead);
            hash.update(bytes);
            if (collect) parts.push(Buffer.from(bytes));
            if (dst) await dst.writeFile(bytes);
        }
        const end = await src.stat();
        const current = await lstat(path);
        requireThat(size === stat.size && end.size === stat.size && end.mtimeMs === stat.mtimeMs &&
            end.ctimeMs === stat.ctimeMs && current.ino === stat.ino && current.dev === stat.dev &&
            !current.isSymbolicLink(), 'Source changed during read: ' + rel);
        return { entry: { path: rel, size, sha256: hash.digest('hex') }, ...(collect ? { bytes: Buffer.concat(parts, size) } : {}) };
    } finally {
        if (dst) await dst.close();
        await src.close();
    }
}
function entryEqual(a, b) {
    return a?.path === b?.path && a.size === b.size && a.sha256 === b.sha256;
}
async function walk(root, rel, add) {
    const p = await existing(within(root, rel), 'dir');
    const names = await readdir(p);
    names.sort();
    const seen = new Set();
    for (const name of names) {
        requireThat(safePart(name) && !seen.has(name.toLowerCase()), 'Unsafe or case-colliding custody entry: ' + name);
        seen.add(name.toLowerCase());
        const child = rel + '/' + name;
        const st = await lstat(within(root, child));
        requireThat(!st.isSymbolicLink(), 'Symlink refused: ' + child);
        if (st.isDirectory()) await walk(root, child, add);
        else {
            requireThat(st.isFile(), 'Special file refused: ' + child);
            await add(child);
        }
    }
}
function validatePlan(plan) {
    requireThat(plan?.format === 'finux-native-import-plan' && plan.version === 1 &&
        Array.isArray(plan.areas) && plan.areas.length > 0 && plan.areas.length <= 64,
        'Invalid native import plan');
    const aliases = new Set(), refs = new Set();
    for (const a of plan.areas) {
        requireThat(aliasOK(a.alias) && resrefOK(a.resref) && !aliases.has(a.alias) && !refs.has(a.resref) &&
            (a.saved === undefined || typeof a.saved === 'boolean') && (a.module === undefined || resrefOK(a.module)), 'Invalid/duplicate area plan');
        aliases.add(a.alias);
        refs.add(a.resref);
    }
    requireThat(plan.roadMaterials && typeof plan.roadMaterials === 'object' &&
        !Array.isArray(plan.roadMaterials), 'Road material map required');
    requireThat(plan.waterMaterials === undefined || (plan.waterMaterials && typeof plan.waterMaterials === 'object' &&
        !Array.isArray(plan.waterMaterials) && Object.values(plan.waterMaterials).every(v => v === null || typeof v === 'string' && v.length > 0)),
        'Invalid water material map');
    requireThat(plan.forestBlueprints === undefined || (plan.forestBlueprints && typeof plan.forestBlueprints === 'object' &&
        !Array.isArray(plan.forestBlueprints)), 'Invalid forest blueprint map');
    requireThat(plan.haks === undefined || (Array.isArray(plan.haks) && plan.haks.every(hakOK)), 'Invalid additional haks');
    requireThat(plan.adapterContract === 'legacy-saved-hash-v1' || plan.adapterContract === 'converted-hash-v2',
        'Explicit adapter hash contract required');
}
async function capture(root) {
    const files = [];
    let total = 0;
    const add = async (rel, collect = false) => {
        requireThat(files.length < MAX_FILES, 'Too many custody files');
        const r = await transfer(root, rel, { collect });
        total += r.entry.size;
        requireThat(total <= MAX_TOTAL, 'Custody exceeds total size limit');
        files.push(r.entry);
        return r.bytes;
    };
    const plan = parseJSON(await add('plan.json', true), 'plan');
    validatePlan(plan);
    await add('grid.json');
    if (await maybe(within(root, 'edits.json'))) await add('edits.json');
    for (const a of plan.areas) {
        const base = 'exports/' + a.alias;
        const h = parseJSON(await add(base + '.json', true), 'descriptor');
        requireThat(h.name === a.alias && h.imported === true && h.data === a.alias + '.f32' &&
            h.materials === a.alias + '.materials' && (h.blend == null || h.blend === a.alias + '.blend'),
            'Unexpected importer header filenames');
        requireThat(Number.isInteger(h.tiles) && h.tiles >= 3 && h.tiles <= 32 &&
            Number.isInteger(h.tilesY ?? h.tiles) && (h.tilesY ?? h.tiles) >= 3 && (h.tilesY ?? h.tiles) <= 32,
            'Invalid importer dimensions');
        await add(base + '.f32');
        await add(base + '.materials');
        if (h.blend != null) await add(base + '.blend');
        const view = base + '.import.view.png';
        if (await maybe(within(root, view))) await add(view);
        if (await maybe(within(root, base + '.import.png'))) await add(base + '.import.png');
        await walk(root, base + '.import', add);
        for (const required of ['area.are', 'area.git', 'source.json', 'haks.json', 'keep.json', 'legacy-tiles.json']) {
            requireThat(files.some(e => e.path === base + '.import/' + required), 'Missing native sidecar: ' + required);
        }
        await add('originals/' + a.alias + '.json');
        await add('converted/' + a.alias + '.json');
        if (a.saved) await add('areas/' + a.alias + '.json');
        const underlay = 'areas/' + a.alias + '.underlay';
        const underlays = 'areas/' + a.alias + '.underlays';
        if (await maybe(within(root, underlay))) await add(underlay);
        if (await maybe(within(root, underlays))) await walk(root, underlays, add);
    }
    // Explicit resource snapshots only: never copy ambient settings or a live
    // NWN module. The engine reads this private texture/blueprint/script library.
    for (const subtree of ['resources/data/textures', 'resources/data/skies', 'resources/data/blueprints',
        'resources/data/scripts', 'resources/nwn/hak', 'resources/nwn/tlk', 'resources/nwn/override', 'resources/module']) {
        if (await maybe(within(root, subtree))) await walk(root, subtree, add);
    }
    files.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
    requireThat(new Set(files.map(f => f.path.toLowerCase())).size === files.length, 'Duplicate custody path');
    return { format: 'finux-native-import-custody', version: 1, totalBytes: total, files };
}
function validateCustody(c) {
    requireThat(c?.format === 'finux-native-import-custody' && c.version === 1 &&
        Array.isArray(c.files) && c.files.length <= MAX_FILES && Number.isSafeInteger(c.totalBytes) &&
        c.totalBytes >= 0 && c.totalBytes <= MAX_TOTAL, 'Invalid custody manifest');
    requireThat(c.files.every(e => relOK(e.path) && hashOK(e.sha256) && Number.isSafeInteger(e.size) &&
        e.size >= 0 && e.size <= MAX_FILE), 'Invalid custody entry');
    requireThat(new Set(c.files.map(e => e.path.toLowerCase())).size === c.files.length, 'Duplicate custody path');
}
function compareCustody(a, b) {
    requireThat(a.totalBytes === b.totalBytes && a.files.length === b.files.length &&
        a.files.every((e, i) => entryEqual(e, b.files[i])), 'Frozen source inventory/hash changed');
}
async function checkedBytes(root, byPath, rel) {
    const r = await transfer(root, rel, { collect: true });
    requireThat(entryEqual(r.entry, byPath.get(rel)), 'Stale custody entry: ' + rel);
    return r.bytes;
}
function outputPath(stage, rel) {
    if (rel.startsWith('areas/') && !rel.endsWith('.json')) return within(stage, 'profile/data/landscaper/' + rel);
    if (rel.startsWith('exports/')) return within(stage, 'profile/data/landscaper/' + rel);
    if (rel.startsWith('resources/data/')) return within(stage, 'profile/data/landscaper/' + rel.slice('resources/data/'.length));
    if (rel.startsWith('resources/nwn/')) return within(stage, 'profile/nwn/' + rel.slice('resources/nwn/'.length));
    if (rel.startsWith('resources/module/')) return within(stage, 'profile/module/' + rel.slice('resources/module/'.length));
    return within(stage, 'evidence/' + rel);
}
async function put(stage, rel, bytes) {
    const path = within(stage, rel);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, bytes, { flag: 'wx' });
}
async function readSourceInputs(root, custody, plan) {
    const byPath = new Map(custody.files.map(e => [e.path, e]));
    const bytes = rel => checkedBytes(root, byPath, rel);
    const inputs = [];
    const resourceInfo = new Map();
    for (const a of plan.areas) {
        const base = 'exports/' + a.alias;
        const descriptorBytes = await bytes(base + '.json');
        const h = parseJSON(descriptorBytes, 'descriptor');
        const side = base + '.import/';
        const sidecarFiles = custody.files.filter(f => f.path.startsWith(side)).map(f => f.path.slice(side.length));
        const source = parseJSON(await bytes(side + 'source.json'), 'import source');
        requireThat(source.area === a.resref, 'Native source resref does not match the import record: ' + a.alias);
        const haks = parseJSON(await bytes(side + 'haks.json'), 'import haks');
        requireThat(Array.isArray(haks) && haks.every(hakOK), 'Unsafe original hak list');
        const tlk = byPath.has(side + 'tlk.txt') ? (await bytes(side + 'tlk.txt')).toString('utf8').trim() : null;
        requireThat(tlk === null || resrefOK(tlk), 'Unsafe native talk-table name');
        resourceInfo.set(a.resref, { haks: [...new Set([...haks, ...(plan.haks ?? [])])], tlk });
        for (let y = 0; y < (h.tilesY ?? h.tiles); y++) {
            for (let x = 0; x < h.tiles; x++) {
                const tile = String(x).padStart(2, '0') + String(y).padStart(2, '0') + '.png';
                requireThat(byPath.has(side + tile), 'Missing original ground tile picture: ' + tile);
            }
        }
        inputs.push({
            alias: a.alias, resref: a.resref, module: a.module, descriptorBytes,
            grids: { heights: await bytes(base + '.f32'), materials: await bytes(base + '.materials'),
                ...(h.blend == null ? {} : { blend: await bytes(base + '.blend') }) },
            originalsBytes: await bytes('originals/' + a.alias + '.json'),
            convertedBytes: await bytes('converted/' + a.alias + '.json'),
            ...(a.saved ? { savedBytes: await bytes('areas/' + a.alias + '.json') } : {}),
            sidecarFiles,
        });
    }
    const catalogPath = 'resources/data/textures/catalog.json';
    const catalog = parseJSON(await bytes(catalogPath), 'texture catalog');
    requireThat(Array.isArray(catalog.textures), 'Missing staged texture catalog');
    const catalogIds = new Set();
    for (const t of catalog.textures) {
        const f = t.render ?? t.file;
        requireThat(typeof t.id === 'string' && !catalogIds.has(t.id) && relOK(f) &&
            byPath.has('resources/data/textures/' + f), 'Unsafe, duplicate or missing texture entry: ' + t.id);
        catalogIds.add(t.id);
    }
    return { inputs, resourceInfo, catalogIds, gridBytes: await bytes('grid.json'),
        editsBytes: byPath.has('edits.json') ? await bytes('edits.json') : null };
}
async function exportNative(stage, roundtrip, resourceInfo, engine, game) {
    const profile = join(stage, 'profile');
    const env = {
        PATH: process.env.PATH ?? '/usr/bin:/bin',
        HOME: join(profile, 'home'),
        XDG_DATA_HOME: join(profile, 'data'),
        XDG_CONFIG_HOME: join(profile, 'config'),
        XDG_CACHE_HOME: join(profile, 'cache'),
        LANDSCAPER_MODULE_REPO: join(profile, 'module'),
        // Full-size imported areas can exhaust memory with the all-core default.
        LANDSCAPER_JOBS: '1',
    };
    const reports = [];
    requireThat(roundtrip.patched.files.length > 0, 'No affected areas to export');
    for (const file of roundtrip.patched.files) {
        const b = roundtrip.bindings.find(b => b.resref === file.areaId);
        const resources = resourceInfo.get(b.resref);
        const args = ['--root', game, '--user', join(profile, 'nwn')];
        if (resources.haks.length) args.push('--haks', resources.haks.join(',') + ',');
        if (resources.tlk) args.push('--tlk', resources.tlk);
        args.push('export-native-import', join(profile, 'data', 'landscaper', 'areas', file.fileName),
            b.resref, join(stage, 'evidence', 'originals', b.alias + '.json'), '--profile', profile);
        const ran = spawnSync(engine, args, { cwd: profile, env, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
        await put(stage, 'evidence/native-' + b.alias + '.log', Buffer.from((ran.stdout ?? '') + '\n' + (ran.stderr ?? '')));
        requireThat(!ran.error && ran.status === 0, 'Native exporter failed for ' + b.alias + ': ' + (ran.error?.message ?? ran.stderr ?? ran.status));
        const reportRel = 'profile/data/landscaper/exports/' + b.alias + '_nwn/report.json';
        const report = parseJSON((await transfer(stage, reportRel, { collect: true })).bytes, 'native report');
        requireThat(Array.isArray(report.missing_models) && report.missing_models.length === 0, 'Native export omitted models: ' + b.alias);
        const evidenceRel = 'profile/data/landscaper/exports/' + b.alias + '_nwn/roundtrip-evidence.json';
        const evidence = parseJSON((await transfer(stage, evidenceRel, { collect: true })).bytes, 'native evidence');
        const summary = roundtrip.patched.manifest.areas.find(a => a.areaId === file.areaId);
        const forestCount = summary.forest?.generatedPlacements ?? 0;
        requireThat(evidence.format === 'finux-native-import-export-evidence' && evidence.alias === b.alias &&
            evidence.resref === b.resref && evidence.originalsVerified === true && evidence.nativeResrefVerified === true &&
            Array.isArray(evidence.changedTilesRebuilt) &&
            (summary.changedSampleCount === 0 || evidence.changedTilesRebuilt.length > 0) &&
            (forestCount === 0 || evidence.forestThingsVerified === forestCount),
            'Native exporter did not prove owned terrain/Things changes: ' + b.alias);
        const mod = 'profile/data/landscaper/exports/' + b.alias + '_nwn/' + b.alias + '.mod';
        const hak = 'profile/nwn/hak/' + b.alias + '.hak';
        const artifacts = [];
        for (const p of [reportRel, evidenceRel, mod, hak]) artifacts.push((await transfer(stage, p)).entry);
        reports.push({ areaId: b.resref, alias: b.alias, artifacts, rebuilt: evidence.changedTilesRebuilt });
    }
    return reports;
}
async function stageRoundtrip(root, custody, out, engine, game) {
    validateCustody(custody);
    compareCustody(custody, await capture(root));
    const map = new Map(custody.files.map(e => [e.path, e]));
    const plan = parseJSON(await checkedBytes(root, map, 'plan.json'), 'plan');
    const input = await readSourceInputs(root, custody, plan);
    const roundtrip = prepareImportedRoundtrip({ ...input, roadMaterials: plan.roadMaterials, waterMaterials: plan.waterMaterials ?? {},
        forestBlueprints: plan.forestBlueprints ?? {}, adapterContract: plan.adapterContract });
    for (const b of roundtrip.bindings) {
        for (const texture of b.saved.palette) requireThat(texture === '@import:' + b.alias || input.catalogIds.has(texture),
            'Missing exact staged palette texture: ' + texture);
        requireThat(!custody.files.some(f => f.path.toLowerCase() === 'resources/nwn/hak/' + b.alias + '.hak'), 'Generated hak would overwrite captured resource: ' + b.alias);
    }
    // Atomic set publication under an owner-controlled parent. Reject an
    // existing destination rather than merging or overwriting files.
    const lock = out + '.lock';
    await mkdir(lock);
    let stage;
    let nativeStarted = false;
    try {
        requireThat(!(await maybe(out)), 'Output already exists');
        stage = await mkdtemp(join(dirname(out), '.native-import-'));
        for (const entry of custody.files) {
            const copied = await transfer(root, entry.path, { target: outputPath(stage, entry.path) });
            requireThat(entryEqual(entry, copied.entry), 'Source changed while staging: ' + entry.path);
            if (/^exports\/[a-z0-9_]+\.(json|f32|materials|blend)$/.test(entry.path)) {
                const evidence = await transfer(root, entry.path, { target: within(stage, 'evidence/' + entry.path) });
                requireThat(entryEqual(entry, evidence.entry), 'Source changed while preserving baseline');
            }
        }
        for (const d of ['profile/home', 'profile/config', 'profile/cache', 'profile/module', 'profile/nwn/hak',
            'profile/nwn/modules', 'profile/nwn/tlk', 'profile/data/landscaper/areas']) await mkdir(within(stage, d), { recursive: true });
        await put(stage, 'profile/finux-native-import-profile.json', jsonBytes({
            format: 'finux-native-import-profile', version: 1,
            areas: Object.fromEntries(roundtrip.bindings.map(b => [b.alias, b.resref])),
        }));
        for (const b of roundtrip.bindings) {
            await put(stage, 'canonical/' + b.alias + '.json', Buffer.from(b.text));
            await put(stage, 'canonical-converted/' + b.alias + '.json', jsonBytes(b.doc));
            const changed = roundtrip.patched.files.find(f => f.areaId === b.resref);
            await put(stage, 'profile/data/landscaper/areas/' + b.alias + '.json', Buffer.from(changed?.text ?? b.text));
        }
        await put(stage, 'region.json', jsonBytes(roundtrip.region));
        await put(stage, 'preview.json', jsonBytes(roundtrip.generated.document));
        await put(stage, 'generation-report.json', jsonBytes(roundtrip.generated.report));
        await put(stage, 'custody.json', jsonBytes(custody));
        nativeStarted = Boolean(engine);
        const native = engine ? await exportNative(stage, roundtrip, input.resourceInfo, engine, game) : null;
        // The original descriptor/grids survive in evidence even after native
        // export replaces the staged baseline. Native sidecars must not change.
        for (const entry of custody.files.filter(e => e.path.startsWith('exports/') && e.path.includes('.import/'))) {
            const rel = 'profile/data/landscaper/' + entry.path;
            const staged = (await transfer(stage, rel)).entry;
            requireThat(staged.size === entry.size && staged.sha256 === entry.sha256, 'Staged import context was changed: ' + entry.path);
        }
        compareCustody(custody, await capture(root));
        const outputs = [];
        for (const b of roundtrip.bindings) {
            const p = 'profile/data/landscaper/areas/' + b.alias + '.json';
            outputs.push((await transfer(stage, p)).entry);
        }
        const profileInventory = [];
        for (const dir of ['profile/data/landscaper', 'profile/nwn', 'profile/module']) {
            await walk(stage, dir, async rel => {
                requireThat(profileInventory.length < MAX_FILES, 'Too many staged files');
                profileInventory.push((await transfer(stage, rel)).entry);
            });
        }
        profileInventory.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
        await put(stage, 'roundtrip.json', jsonBytes({
            ...roundtrip.provenance, custodySha256: sha256(jsonBytes(custody)), editableOutputs: outputs, profileInventory,
            nativeStatus: native ? 'exporter-completed' : 'not-run', native,
        }));
        requireThat(!(await maybe(out)), 'Output appeared before publication');
        await rename(stage, out);
        stage = undefined;
    } catch (error) {
        if (stage && nativeStarted) {
            // Keep the uniquely created sibling staging directory as evidence.
            // Never publish it as a successful output or copy the large native
            // payloads again. Even a failure while recording the receipt must
            // not discard the existing logs, reports or partial export files.
            const failedStage = stage;
            stage = undefined;
            try {
                await put(failedStage, 'failure.json', jsonBytes({
                    format: 'finux-native-import-failure', version: 1,
                    status: 'failed-unpublished', requestedOutput: out,
                    custodySha256: sha256(jsonBytes(custody)),
                    error: error instanceof Error ? error.message : String(error),
                }));
            } catch (receiptError) {
                console.error('Could not write native failure receipt: ' + receiptError.message);
            }
            console.error('Unpublished native failure evidence retained: ' + failedStage);
        }
        throw error;
    } finally {
        if (stage) await rm(stage, { recursive: true, force: true });
        await rmdir(lock);
    }
}

async function main() {
    const [mode, rootArg, ...rest] = process.argv.slice(2);
    requireThat(['capture', 'stage'].includes(mode) && rootArg && rest.length % 2 === 0, usage);
    const options = {};
    for (let i = 0; i < rest.length; i += 2) {
        requireThat(['--out', '--custody', '--engine', '--game'].includes(rest[i]) && !Object.hasOwn(options, rest[i]) &&
            rest[i + 1] && !rest[i + 1].startsWith('--'), usage);
        options[rest[i]] = rest[i + 1];
    }
    requireThat(options['--out'], usage);
    const root = await existing(rootArg, 'dir');
    const out = await absent(options['--out']);
    requireThat(!inside(out, root) && !inside(root, out), 'Output must be separate from frozen capture');
    if (mode === 'capture') {
        requireThat(Object.keys(options).length === 1, usage);
        await writeFile(out, jsonBytes(await capture(root)), { flag: 'wx' });
        return;
    }
    requireThat(options['--custody'] && Boolean(options['--engine']) === Boolean(options['--game']), usage);
    const custodyPath = await existing(options['--custody'], 'file');
    requireThat(!inside(custodyPath, out), 'Custody manifest inside output');
    const c = await transfer(dirname(custodyPath), basename(custodyPath), { collect: true });
    const custody = parseJSON(c.bytes, 'custody');
    let engine, game;
    if (options['--engine']) {
        requireThat(isAbsolute(options['--engine']) && isAbsolute(options['--game']), 'Use explicit absolute engine/game paths');
        engine = await existing(options['--engine'], 'file');
        game = await existing(options['--game'], 'dir');
        requireThat(!inside(out, game) && !inside(game, out) && !inside(engine, out), 'Export profile must not overlap game or engine');
    }
    await stageRoundtrip(root, custody, out, engine, game);
    console.log('Staged native import roundtrip: ' + out);
}

main().catch(error => {
    console.error('Native import roundtrip failed: ' + error.message);
    process.exitCode = 1;
});
