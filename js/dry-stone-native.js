// SPDX-License-Identifier: MIT
import { hasWallFeatures, attachedWallFeatures, featurePolicy } from './dry-stone-features.js';
import { SPACING } from './area.js';
import { dryStoneUsesGuide } from './dry-stone-shapes.js';
import { dryStoneRequest } from './dry-stone-profile.js';
import { verifyDryStoneGate } from './wall-accessories.js';

const linked = wall => ['junctionStubOf','junctionStation','junctionTargetOf','junctionTargetStation']
    .some(key => wall[key] != null);

function segment(w) {
    const p = w.profile.dryStone;
    if (w.shapePreset !== 'open-polyline' || (w.closed != null && w.closed !== false) ||
        w.anchors?.length !== 2 || attachedWallFeatures(p).length || p.terminations != null) return null;
    const [a,b] = w.anchors;
    const dx = b.x-a.x, dy = b.y-a.y, length = Math.hypot(dx,dy);
    return Number.isFinite(length) && length >= 1.2 ? {a,b,dx,dy,length} : null;
}

// Check the saved graph before starting a worker. The exporter repeats this
// independently because clients may submit packets without using this editor.
function junctionRestriction(walls) {
    if (!walls.some(linked)) return '';
    const byId = new Map(), seats = new Map();
    for (const wall of walls) {
        if (typeof wall.id !== 'string' || !wall.id || byId.has(wall.id)) return 'T junctions need unique wall identities.';
        byId.set(wall.id,wall);
    }
    const unsupported = 'T junctions require straight open walls without fittings and at least 1.2 m long.';
    for (const arm of walls.filter(linked)) {
        const branch = segment(arm);
        if (!branch) return unsupported;
        const ends = [[branch.a,arm.junctionStubOf,arm.junctionStation]];
        if (arm.junctionTargetOf != null || arm.junctionTargetStation != null) {
            if (arm.junctionStubOf === arm.junctionTargetOf) return 'Join each end to a different wall.';
            ends.push([branch.b,arm.junctionTargetOf,arm.junctionTargetStation]);
        }
        for (const [end,id,t] of ends) {
            const host = byId.get(id);
            if (!host || linked(host) || !Number.isFinite(t)) return 'Repair the T junction host or station before export.';
            const line = segment(host);
            if (!line) return unsupported;
            const {a,dx,dy,length} = line, station = t*length;
            if (station < .55 || length-station < .55) return 'Leave at least 0.55 m on either side of a T junction.';
            if (Math.hypot(end.x-(a.x+t*dx),end.y-(a.y+t*dy)) > .001) return 'Repair the detached T junction before export.';
            const normal = Math.abs(dx*branch.dy-dy*branch.dx)/(length*branch.length);
            if (normal < Math.SQRT1_2-1e-9) return 'T junctions need an approach of at least 45 degrees.';
            const prior = seats.get(id) ?? [];
            if (prior.some(s => Math.abs(s-station) < 1.2)) return 'Separate T junctions on the same wall by at least 1.2 m.';
            prior.push(station);
            seats.set(id,prior);
        }
    }
    return '';
}

export function dryStoneNativeRestriction(record, area){
    if (linked(record)) {
        if (!area) return 'The complete wall group is needed to verify native junction collision.';
        const issue = junctionRestriction([...savedDryStone(area).filter(w => w.id !== record.id),record]);
        if (issue) return issue;
    }
    const p=record.profile.dryStone;
    if(p.terminations?.some(t=>t.choice==='wall-end-post'))return 'Dry-stone End Posts are editor-only until native post collision is verified.';
    if(p.overgrowth>0||p.deterioration>0)return 'Dry-stone weathering and overgrowth are not supported by this exporter yet.';
    if(!hasWallFeatures(p))return '';
    // First native shaped-attachment candidate: explicit sharp open legs and
    // field gates. Other fittings stay editable without enabling their export.
    const shapedSeats = record.shapePreset === 'open-polyline' && !record.closed &&
        record.anchors.length > 2 && p.cornerRadius === 0 &&
        attachedWallFeatures(p).every(f => f.choice === 'wall-field');
    if(!shapedSeats && (record.closed||record.anchors.length!==2))return 'Curved and closed walls with gates are editable previews only until native course and collision validation is qualified.';
    if(attachedWallFeatures(p).some(f=>p.exposedHeightFt!==featurePolicy(f.choice).nativeWallHeightFt))
        return 'Non-stock gate/wall heights are editable previews only; native frame-to-masonry transitions need qualification.';
    return '';
}
export const savedDryStone = area => area.paintCurves?.filter(c => c.profile?.dryStone) ?? [];
export const dryStoneExportRevision = walls => walls.some(c=>c.profile.dryStone.terminations?.length) ? 4 :
    walls.some(c=>dryStoneUsesGuide(c.shapePreset,c.anchors.length)) ? 3 :
    walls.some(c=>c.profile.dryStone.features !== undefined) ? 2 : 1;
// A newer supported engine still receives the lowest applicable wire format.
// Unknown capabilities must never silently select an unverified packet layout.
export function supportsWallExport(revision, walls, straightJunctions = false) {
    if (walls.some(linked) && straightJunctions !== true) return false;
    return [1, 2, 3, 4].includes(revision) && revision >= dryStoneExportRevision(walls);
}
const limit = 40 << 20; // Aggregate decoded geometry; engine export routes allow 64 MiB including base64 and terrain.

function fitWall(spec) {
    return new Promise((resolve, reject) => {
        const worker = new Worker(new URL('./dry-stone-worker.js', import.meta.url));
        const finish = (f, value) => {
            clearTimeout(timer);
            worker.terminate();
            f(value);
        };
        const timer = setTimeout(() => finish(reject, new Error('Dry-stone wall fitting timed out. Nothing was exported.')), 90000);
        worker.onmessage = ({ data }) => finish(resolve, data);
        worker.onerror = e => finish(reject, new Error(e.message || 'Dry-stone wall fitting failed.'));
        worker.onmessageerror = () => finish(reject, new Error('The fitted dry-stone mesh could not be read.'));
        worker.postMessage({ requestId: 1, ...spec });
    });
}

function b64(bytes) {
    if (bytes.toBase64) return bytes.toBase64();
    let text = '';
    for (let i = 0; i < bytes.length; i += 16384) text += String.fromCharCode(...bytes.subarray(i, i+16384));
    return btoa(text);
}

export function encodeCourse(vertices, span, origin) {
    const { first, count, points } = span;
    if (!Number.isSafeInteger(first) || first < 0 || !Number.isSafeInteger(count) ||
        count <= 0 || count % 3 || (first+count)*10 > vertices.length || !Array.isArray(points) || points.length < 2)
        throw new Error('The wall fit returned an incomplete course.');
    const bytes = new Uint8Array(count*15), view = new DataView(bytes.buffer);
    for (let i = 0; i < count; i++) {
        const j = (first+i)*10, k = i*15;
        const xyz = [vertices[j]+origin[0], vertices[j+1]+origin[1], vertices[j+2]];
        if (!xyz.every(Number.isFinite)) throw new Error('The wall fit returned invalid coordinates.');
        for (let p = 0; p < 3; p++) view.setFloat32(k+4*p, xyz[p], true);
        for (let p = 0; p < 3; p++) bytes[k+12+p] = Math.max(0, Math.min(255, Math.round(vertices[j+6+p]*255)));
    }
    return { vertices: b64(bytes), points: points.map(([x,y]) => [x+origin[0], y+origin[1]]) };
}

export async function prepareDryStoneNative(area, fit = fitWall) {
    const walls = savedDryStone(area);
    if (!walls.length) return undefined;
    const issue = junctionRestriction(walls);
    if (issue) throw new Error(issue);
    const shape = JSON.stringify(walls), heights = area.heights.slice();
    // Verify the exact native Things, not just the saved spline's gap.
    for (const c of walls) if(hasWallFeatures(c.profile.dryStone)) verifyDryStoneGate(area,c);
    const payload = [];
    let bytes = 0;
    for (const c of walls) {
        const p = c.profile.dryStone;
        const restriction=dryStoneNativeRestriction(c,area);
        if(restriction)throw new Error(restriction);
        const req = dryStoneRequest(area, c.anchors, Boolean(c.closed), p, c.id, SPACING, c.shapePreset);
        const result = await fit(req);
        if (result?.status !== 'preview-ready' || !result.courseSpans)
            throw new Error(result?.findings?.[0]?.message || 'Dry-stone wall fit could not be exported.');
        if (req.tapers?.length && JSON.stringify(result.taperIds)!==JSON.stringify(req.tapers.map(t=>t.id)))
            throw new Error('The worker did not fit the saved tapered ends.');
        const parts = req.courses ?? [req.spec];
        for (const [index, part] of parts.entries()) {
            if (!part.pathPoints) continue;
            const expected = part.closed ? part.pathPoints.slice(0,-1) : part.pathPoints;
            if (JSON.stringify(result.courseSpans[index]?.points) !== JSON.stringify(expected))
                throw new Error('The fitted wall returned a different collision guide.');
        }
        let count = 0;
        for (const course of result.courseSpans) {
            if (course.first !== count) throw new Error('The fitted courses overlap or leave parts unassigned.');
            count += course.count;
        }
        if (count*10 !== result.vertices?.length || result.courseSpans.length !== (req.courses?.length ?? 1))
            throw new Error('The wall fit returned an incomplete set of courses.');
        if ((bytes += 15*count) > limit) throw new Error('The fitted wall meshes exceed the export request budget.');
        payload.push({ id: c.id, version: c.version, closed: Boolean(c.closed),
            ...(p.terminations?.length?{terminations:p.terminations}:{}),
            courses: result.courseSpans.map(s => encodeCourse(result.vertices, s, req.origin)) });
    }
    if (shape !== JSON.stringify(savedDryStone(area)) || area.heights.length !== heights.length ||
        heights.some((h,i) => !Object.is(h, area.heights[i])))
        throw new Error('The wall or terrain changed during fitting. Export again to use the latest edits.');
    for (const c of walls) if(hasWallFeatures(c.profile.dryStone)) verifyDryStoneGate(area,c);
    return { revision: dryStoneExportRevision(walls), walls: payload };
}
