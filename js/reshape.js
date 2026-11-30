// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

import { SPACING } from './area.js';

// A single smooth pull. The handle moves at most half the radius, so the radial
// falloff has slope below one and the surrounding stationary grid stays ordered.
export function pullEnd(from, p, radius) {
    const dx = p.x - from.x,
        dy = p.y - from.y;
    const scale = Math.min(1, radius / (2 * Math.hypot(dx, dy)));
    return { x: from.x + dx * scale, y: from.y + dy * scale };
}

// Imported water seeds carry fixed sample bounds. Fit the entire deformation disk
// inside those bounds so all shared edge samples and adjacent tiles stay pinned.
export function channelRadius(body, from, requested) {
    if (!body?.bounds) return requested;
    const [i0, j0, i1, j1] = body.bounds;
    return Math.min(requested, from.x - i0 * SPACING, from.y - j0 * SPACING, i1 * SPACING - from.x, j1 * SPACING - from.y);
}

export function preparePull(a, c) {
    if (!['pullRoad', 'pullStream'].includes(c.tool)) throw new Error('Unknown reshape tool');
    for (const p of [c.from, c.to]) {
        if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y) || p.x < 0 || p.y < 0 || p.x > a.sizeX || p.y > a.sizeY)
            throw new Error('Handle must be on the map');
    }
    const { from, to, radius } = c;
    const dx = to.x - from.x,
        dy = to.y - from.y;
    if (!Number.isFinite(radius) || radius < 1 || radius > 25 || Math.hypot(dx, dy) > radius / 2 + 1e-8)
        throw new Error('Use a brush of 1–25 m and pull up to half its radius');
    const { i, j } = a.sampleAt(from.x, from.y);
    const index = (x, y) => {
        const sample = a.sampleAt(x, y);
        return sample.j * a.nx + sample.i;
    };
    const source = j * a.nx + i;
    const material = a.materials[source];
    const road = c.tool === 'pullRoad';
    let body, wet;
    if (road) {
        if (a.palette[material]?.startsWith('@import:')) throw new Error('This texture is baked into the imported tile');
        if (material === 0) throw new Error('Pick a painted strip rather than the base ground');
    } else {
        body = a.bodyAt(i, j);
        if (!body) throw new Error('Choose flooded ground in the channel');
        if (radius > channelRadius(body, from, radius) + 1e-8) throw new Error('Keep the pull inside the fixed water bounds');
        wet = a.flood(body);
    }
    const x0 = Math.max(1, Math.ceil((from.x - radius) / SPACING));
    const x1 = Math.min(a.nx - 2, Math.floor((from.x + radius) / SPACING));
    const y0 = Math.max(1, Math.ceil((from.y - radius) / SPACING));
    const y1 = Math.min(a.ny - 2, Math.floor((from.y + radius) / SPACING));
    const weight = (x, y) => {
        const t = Math.max(0, 1 - Math.hypot(x - from.x, y - from.y) / radius);
        return t * t * (3 - 2 * t);
    };
    // Limit road edits to the connected strip picked inside the brush, even when
    // another nearby road uses the same palette entry.
    const strip = new Set();
    let ground;
    if (road) {
        const neighbours = new Map();
        const queue = [source];
        strip.add(source);
        for (let n = 0; n < queue.length; n++) {
            const k = queue[n],
                col = k % a.nx,
                row = Math.floor(k / a.nx);
            for (const [ii, jj] of [
                [col - 1, row],
                [col + 1, row],
                [col, row - 1],
                [col, row + 1],
            ]) {
                const next = jj * a.nx + ii;
                if (ii < 0 || ii >= a.nx || jj < 0 || jj >= a.ny || strip.has(next) || !weight(ii * SPACING, jj * SPACING)) continue;
                const value = a.materials[next];
                if (value !== material) {
                    neighbours.set(value, (neighbours.get(value) ?? 0) + 1);
                    continue;
                }
                strip.add(next);
                queue.push(next);
            }
        }
        ground = [...neighbours.keys()].sort((a, b) => neighbours.get(b) - neighbours.get(a))[0];
    }
    const edits = new Map();
    const foreignWet = new Set();
    const neighbours = road
        ? []
        : a.water.filter(other => {
              if (other === body) return false;
              const b = other.bounds;
              return !b || (b[0] <= x1 && b[2] >= x0 && b[1] <= y1 && b[3] >= y0);
          });
    if (!road) {
        for (const other of neighbours) {
            const mask = a.flood(other);
            for (let j = y0; j <= y1; j++) for (let i = x0; i <= x1; i++) if (mask[j * a.nx + i]) foreignWet.add(j * a.nx + i);
        }
    }
    for (let row = y0; row <= y1; row++) {
        for (let col = x0; col <= x1; col++) {
            const k = row * a.nx + col,
                x = col * SPACING,
                y = row * SPACING;
            if (!weight(x, y)) continue;
            // Invert x' = x + delta * weight(x) along the one-dimensional displacement.
            let lo = 0,
                hi = 1;
            for (let step = 0; step < 16; step++) {
                const t = (lo + hi) / 2;
                if (weight(x - t * dx, y - t * dy) > t) lo = t;
                else hi = t;
            }
            const sx = Math.min(a.sizeX, Math.max(0, x - lo * dx)),
                sy = Math.min(a.sizeY, Math.max(0, y - lo * dy));
            const old = index(sx, sy);
            if (road) {
                if (a.materials[k] === a.materials[old] && a.blend[k] === a.blend[old]) continue;
                if (!strip.has(k) && !strip.has(old)) continue;
                if (a.materials[k] !== a.materials[old] && a.materials[k] !== ground && a.materials[old] !== ground)
                    throw new Error('This pull crosses another painted texture; use a smaller brush');
                edits.set(k, [a.materials[old], a.blend[old]]);
            } else if (wet[k] || wet[old]) {
                if (foreignWet.has(k) || foreignWet.has(old)) throw new Error('Another water body overlaps this pull');
                const height = Math.fround(a.heightAt(sx, sy));
                if (height !== a.heights[k]) edits.set(k, height);
            }
        }
    }
    if (!edits.size) return Object.assign(() => {}, { noop: true });
    if (road) {
        for (const curve of a.paintCurves || [])
            for (const [start, count] of curve.runs) {
                const end = Math.min(start + count, (y1 + 1) * a.nx);
                for (let k = Math.max(start, y0 * a.nx); k < end; k++)
                    if (edits.has(k)) throw new Error('Use the saved curve’s anchors here');
            }
    }
    let seed;
    if (body) {
        const x = body.i * SPACING,
            y = body.j * SPACING,
            t = weight(x, y);
        seed = a.sampleAt(x + dx * t, y + dy * t);
        const k = seed.j * a.nx + seed.i;
        if ((edits.get(k) ?? a.heights[k]) >= body.level) throw new Error('The moved seed would be dry; use a smaller pull');
        const candidate = Object.create(a);
        candidate.heights = a.heights.slice();
        for (const [at, h] of edits) candidate.heights[at] = h;
        for (const other of neighbours) {
            const original = a.flood(other),
                moved = candidate.flood(other);
            if (original.some((v, k) => moved[k] !== v)) throw new Error('This pull would change another water body');
        }
        const flooded = candidate.flood({ ...body, ...seed });
        for (let k = 0; k < wet.length; k++) {
            if (wet[k] === flooded[k]) continue;
            if (!weight((k % a.nx) * SPACING, Math.floor(k / a.nx) * SPACING))
                throw new Error('This pull would flood or drain land outside the brush; use a smaller pull');
        }
    }
    return () => {
        for (const [k, v] of edits) {
            if (road) {
                a.materials[k] = v[0];
                a.blend[k] = v[1];
            } else a.heights[k] = v;
        }
        if (body) Object.assign(body, seed);
    };
}
