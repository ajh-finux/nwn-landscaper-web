// SPDX-License-Identifier: MIT
import { suggestSplineCull } from '../procedural/spline-cull.js';
import { curveLayer } from './authoring-tools.js';
import { filledSamples, handles, roadSamples, savedCurveShape, validateAnchors } from './paint-curve.js';
import { prepareAuthoringGeneration } from './authoring-generation.js';
import { preparePalisade } from './palisade.js';
import { WATTLE_SPLINE } from './wattle-spline-fit.js';

const equal = (a,b) => {
    if (a === b) return true;
    if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false;
    const keys = Object.keys(a);
    return keys.length === Object.keys(b).length && keys.every(k => Object.hasOwn(b,k) && equal(a[k],b[k]));
};
const poses = new Set(['x','y','z','zOffset','bearing']);
function sameGeneration(before, after) {
    if (equal(before, after)) return true;
    if (before?.kind !== 'palisade' || after?.kind !== 'palisade') return false;
    const {members:a,...fixedA}=before, {members:b,...fixedB}=after;
    return equal(fixedA,fixedB) && Array.isArray(a) && Array.isArray(b) && a.length === b.length &&
        a.every((record,i) => {
            const other = b[i], keys = Object.keys(record);
            // Equivalent placement arithmetic can differ at machine epsilon.
            // Retain the original member bytes; this tolerance guards only the
            // predicted position/bearing, never identity, pose vars or assets.
            return keys.length === Object.keys(other).length && keys.every(k =>
                Object.hasOwn(other,k) && (poses.has(k) && Number.isFinite(record[k]) && Number.isFinite(other[k])
                    ? Math.abs(record[k] - other[k]) <= 1e-9 : equal(record[k],other[k])));
        });
}
const token = v => typeof v === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(v);
const sameSamples = (a,b) => a.size === b.size && [...a].every(k => b.has(k));
const blocked = (saved, reason) => ({ anchors:saved?.anchors ?? [], removed:[], maxDeviationMetres:0, reason });

export function splineCullBlock(area, saved) {
    if (!saved) return 'Choose a saved spline first.';
    if (area.canvas || area.readOnly) return 'Cull handles requires one writable area.';
    const layer = curveLayer(area, saved);
    if (!layer?.visible || layer.locked || layer.enabled === false) return 'Show and unlock the spline’s layer first.';
    if (!['road', 'freeform', WATTLE_SPLINE].includes(savedCurveShape(saved)))
        return 'Keep the required handles on fixed templates and angled stock.';
    if (saved.profile?.dryStone)
        return 'Dry-stone wall fitting can change its stone layout. Cull is not qualified for it.';
    if (saved.generation && !['road','stream','lake','coastline','forest-edge','cliff','custom','palisade'].includes(saved.generation.kind))
        return 'Cull is not qualified for this generated spline.';
    if (saved.anchors.length <= (saved.closed || saved.fill ? 3 : 2))
        return 'This spline already has the minimum number of handles.';
    return '';
}

export function previewSplineCull(area, saved, originals = [], leanOptions = {}) {
    const reason = splineCullBlock(area, saved);
    if (reason) return blocked(saved, reason);

    const closed = !!(saved.closed || saved.fill);
    const result = suggestSplineCull(saved.anchors, {
        closed,
        resolveHandle(anchors, i, part) {
            const point = handles(anchors, i, closed)[part];
            return [point.x, point.y];
        },
    });
    if (!result.removed.length)
        return blocked(saved, 'No redundant handles can be removed without changing the spline.');

    // Sampling a mathematically identical cubic at different intervals can
    // still change snapped paint, water, pieces, and fitted gate placement.
    // Compare the actual plan against the saved ownership without applying it.
    try {
        validateAnchors(area, result.anchors, closed);
        const record = { ...saved, anchors:result.anchors };
        if (saved.generation) {
            const rebuilt = saved.generation.kind === 'palisade'
                ? preparePalisade(area, saved, record, originals, leanOptions).record
                : prepareAuthoringGeneration(area, saved, record).record;
            if (!sameGeneration(saved.generation, rebuilt.generation) || !equal(saved.runs, rebuilt.runs) || saved.texture !== rebuilt.texture)
                return blocked(saved, 'Cull would change the generated pieces or terrain footprint, so no handles were removed.');
        } else if (!saved.authoringOnly) {
            const footprint = anchors => saved.fill ? filledSamples(area, anchors) :
                roadSamples(area, anchors, saved.radius, saved.strength, closed);
            if (!sameSamples(footprint(saved.anchors), footprint(result.anchors)))
                return blocked(saved, 'Cull would change the painted footprint, so no handles were removed.');
        }
    } catch {
        return blocked(saved, 'The existing placement or terrain fit could not be verified, so no handles were removed.');
    }
    return result;
}

export function prepareSplineCullEdit(doc, command) {
    const a = doc.area, q = command.curve;
    if (doc.readOnly === true || command.type !== 'brush' || command.tool !== 'paint' ||
        Object.keys(command).some(k => !['type','tool','curve'].includes(k)) ||
        Object.keys(q).some(k => !['action','id','base','version','anchors'].includes(k)) ||
        !token(q.id) || !token(q.base) || !token(q.version) || q.base === q.version)
        throw new Error('Invalid Cull handles command.');
    const matches = a.paintCurves.filter(c => c.id === q.id);
    const saved = matches[0];
    if (matches.length !== 1 || saved.version !== q.base) throw new Error('This spline changed. Reopen it before culling.');
    const result = previewSplineCull(a, saved, doc.originals, doc.leanOptions);
    if (!result.removed.length || !equal(result.anchors, q.anchors))
        throw new Error(result.reason ?? 'The preview no longer matches. Preview Cull handles again.');
    // Shape only: never regenerate, so paint and native records survive
    // exactly, and the normal CanvasDocument transaction owns one Undo.
    return () => {
        a.paintCurves = a.paintCurves.map(c => c === saved ?
            { ...c, anchors:structuredClone(result.anchors), version:q.version } : c);
    };
}
