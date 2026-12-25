// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

import * as dm from './dmath.js';
import { FLOW_MATERIALS, planMaterialFlow } from './flow-materials.js';
import { curvePath, curveProfile } from './roads.js';

/** Private review flag until the combined, real-mouse acceptance is complete. */
export const streamFlowQA = () => globalThis.location && new URLSearchParams(location.search).get('previewFlow') === '1';

export const sourceRateMax = 100;
export const validFlowSettings = f =>
    !!f && typeof f === 'object' && !Array.isArray(f) &&
    Object.keys(f).every(k => ['material', 'rate', 'minGrade', 'reverse', 'end'].includes(k)) &&
    Object.hasOwn(FLOW_MATERIALS, f.material) &&
    Number.isFinite(f.rate) && f.rate >= 0.01 && f.rate <= sourceRateMax &&
    Number.isFinite(f.minGrade) && f.minGrade >= 0 && f.minGrade <= 4 &&
    typeof f.reverse === 'boolean' && ['outlet', 'basin', 'drain'].includes(f.end);

/** Samples the editable curve in its native area coordinates. Smooth gradient over 2 m reaches rather than grid microsteps. */
export function flowOfStream(area, curve) {
    if (!validFlowSettings(curve.flow) || curve.anchors.length < 2) return null;
    const f = curve.flow, path = curvePath(curve.anchors);
    const points = [{ ...path[0], at: 0 }];
    let at = 0, next = 2;
    for (let i = 1; i < path.length; i++) {
        const a = path[i - 1], b = path[i], d = dm.hypot(b.x - a.x, b.y - a.y);
        if (d <= 1e-7) continue;
        while (next <= at + d) {
            const t = (next - at) / d;
            points.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, at: next });
            next += 2;
        }
        at += d;
    }
    if (at <= 1e-6 || points.length > 4000) return null;
    if (at - points.at(-1).at > 0.01) {
        if (points.length > 1 && at - points.at(-1).at < 0.5) points.pop();
        points.push({ ...path.at(-1), at });
    }
    if (f.reverse) points.reverse();
    const sections = curveProfile(curve), nodes = points.map(({ x, y }, i) => ({
        id: String(i), x, y, z: area.heightAt(x, y),
    }));
    if (f.end !== 'outlet') nodes.at(-1).sinkhole = f.end;
    const reaches = points.slice(1).flatMap((b, i) => {
        const a = points[i];
        if (dm.hypot(a.x - b.x, a.y - b.y) <= 1e-6) return [];
        const s = sections?.at((a.at + b.at) / 2) ?? curve;
        return [{ id: String(i), from: String(i), to: String(i + 1), width: s.width, depth: s.depth }];
    });
    if (!reaches.length || nodes.some(n => !Number.isFinite(n.z))) return null;
    const plan = planMaterialFlow({ material: f.material, profile: { minGrade: f.minGrade }, nodes, reaches, sources: [{ node: '0', rate: f.rate }] });
    return { plan, nodes, width: curve.width };
}

export function streamFlowExportBlock(area) {
    if (!area?.curves?.some(c => c.flow != null)) return '';
    return 'Directional Stream flow is an editor preview. Native export is blocked rather than exporting a dry channel or replacing lava, mud, rapids, or a sinkhole with stock water. Use ordinary Stream water to export stock water.';
}
