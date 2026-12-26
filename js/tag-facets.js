// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

/**
 * @typedef {{id:string, facet:string, value:string, label:string}} TagOption
 */

/**
 * @template Row
 * @typedef {Readonly<{facet:string, value:(row:Row)=>string, label:(row:Row, value:string)=>string}>} TagFacet
 */

/**
 * Index genuine source metadata in row order. Supply one stable value per facet
 * or '' for an absent fact. Labels are for display only. IDs are facet:value.
 * Search all words, then union explicit choices within a facet and intersect
 * across facets. Counts ignore only their own facet. An unselected option
 * shared by every row of a nonempty result is implied and never filters rows.
 * @template Row
 * @param {readonly Row[]} source
 * @param {{facets:readonly TagFacet<Row>[], text:(row:Row)=>string, name:string}} schema
 */
export function createTagResolver(source, { facets, text, name }) {
    if (!Array.isArray(facets) || !facets.length || typeof text !== 'function' || typeof name !== 'string' || !name.trim())
        throw new TypeError('Invalid tag schema');
    const keys = new Set();
    const ids = new Set();
    const groups = Array.from(facets, descriptor => {
        const { facet, value, label } = descriptor;
        if (typeof facet !== 'string' || !/^[a-zA-Z][a-zA-Z0-9_-]*$/.test(facet) || keys.has(facet) ||
            typeof value !== 'function' || typeof label !== 'function') throw new TypeError('Invalid tag facet');
        keys.add(facet);
        /** @type {Map<string, TagOption>} */
        const tags = new Map();
        const values = source.map(row => {
            const raw = value(row);
            if (raw === '') return raw;
            if (typeof raw !== 'string' || raw.trim() !== raw) throw new TypeError('Invalid tag value');
            const caption = label(row, raw);
            const previous = tags.get(raw);
            if (typeof caption !== 'string' || !caption.trim() || (previous && previous.label !== caption))
                throw new TypeError('Invalid tag label');
            const id = facet + ':' + raw;
            ids.add(id);
            tags.set(raw, { id, facet, value: raw, label: caption });
            return raw;
        });
        return { facet, values, tags: [...tags.values()] };
    });
    const index = source.map((row, i) => {
        const content = text(row);
        if (typeof content !== 'string') throw new TypeError('Invalid search text');
        return { row, i, text: content.toLowerCase() };
    });

    /** @param {{query?:string, selected?:Iterable<string>}} options */
    return function resolve({ query = '', selected = [] } = {}) {
        if (typeof query !== 'string') throw new TypeError('Expected a search string');
        if (typeof selected === 'string' || typeof selected?.[Symbol.iterator] !== 'function')
            throw new TypeError('Expected tag IDs');
        const explicit = new Set(selected);
        for (const id of explicit) {
            if (!ids.has(id)) throw new Error('Unknown ' + name + ' tag');
        }
        const words = query.slice(0, 1000).toLowerCase().split(/[\s_]+/).filter(Boolean);
        const searched = index.filter(entry => words.every(word => entry.text.includes(word)));
        const filters = groups.map(({ facet, values, tags }) => ({
            facet, values, allowed: tags.filter(tag => explicit.has(tag.id)).map(tag => tag.value),
        })).filter(filter => filter.allowed.length);
        const matches = (i, except = '') => filters.every(({ facet, values, allowed }) =>
            facet === except || allowed.includes(values[i]));
        const result = searched.filter(({ i }) => matches(i));
        const ranked = groups.map(({ facet, values, tags }) => {
            const candidates = searched.filter(({ i }) => matches(i, facet));
            const options = tags.map(tag => {
                const hasTag = ({ i }) => values[i] === tag.value;
                const active = explicit.has(tag.id);
                return { ...tag, count: candidates.filter(hasTag).length, active,
                    implied: !active && result.length > 0 && result.every(hasTag) };
            });
            options.sort((a, b) => Number(b.active) - Number(a.active) || b.count - a.count);
            return { facet, options };
        });
        return { rows: result.map(entry => entry.row), groups: ranked };
    };
}
