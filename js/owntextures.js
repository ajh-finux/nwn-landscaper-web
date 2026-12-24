// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The Add your own textures dialog's logic (owndialog.js shows it): which files are pictures and which are another's normal
// map, the names they get, and what is said once they are in. No page here, so the tests run it in Node.

/** The files the engine reads as they are; any other picture the browser can draw is made a PNG first. */
const READ = ['png', 'tga', 'dds'];
const DRAWN = ['jpg', 'jpeg', 'webp', 'bmp', 'gif', 'avif'];

const splitName = name => {
    const at = name.lastIndexOf('.');
    return at > 0 ? [name.slice(0, at), name.slice(at + 1).toLowerCase()] : [name, ''];
};

/** How a file called `name` goes to the engine: 'as is', 'drawn' (made a PNG here first), or null when it is no picture. */
export function howSent(name) {
    const ext = splitName(name)[1];
    return READ.includes(ext) ? 'as is' : DRAWN.includes(ext) ? 'drawn' : null;
}

/** A file's or a hak texture's name as one for people, as the engine makes it: no extension, separators to spaces, first letter up. */
export function nameOf(name) {
    const s = splitName(name)[0].replace(/[_-]/g, ' ').trim();
    return s.charAt(0).toUpperCase() + s.slice(1);
}

/**
 * Sorts `files` (each with a `name`) into pictures to add and what isn't one: `{ pictures: [{ file, normal }], refused: [name] }`.
 * `<name>_n` beside `<name>` is that one's normal map, not a picture of its own, whichever kinds of file the two are.
 */
export function sortFiles(files) {
    const stem = f => splitName(f.name)[0].toLowerCase();
    const usable = files.filter(f => howSent(f.name));
    const stems = new Set(usable.map(stem));
    const isNormal = f => stem(f).endsWith('_n') && stems.has(stem(f).slice(0, -2));
    const normals = new Map(usable.filter(isNormal).map(f => [stem(f).slice(0, -2), f]));
    return {
        pictures: usable.filter(f => !isNormal(f)).map(file => ({ file, normal: normals.get(stem(file)) ?? null })),
        refused: files.filter(f => !howSent(f.name)).map(f => f.name),
    };
}

const count = n => `${n} texture${n === 1 ? '' : 's'}`;

/** What adding did, from the engine's `textures` ([{ name, how }]: added, updated or kept) and where they went. */
export function doneText(textures, category) {
    const of = how => textures.filter(t => t.how === how);
    const said = [];
    if (of('added').length) said.push(`Added ${count(of('added').length)} to ${category}.`);
    if (of('updated').length) said.push(`Updated ${count(of('updated').length)} you had added before.`);
    const kept = of('kept');
    if (kept.length) said.push(`The library already had ${kept.map(t => t.name).join(', ')}.`);
    return said.join(' ');
}

/** The Add button's words for `n` chosen. */
export const addText = n => (n ? `Add ${count(n)}` : 'Add');
