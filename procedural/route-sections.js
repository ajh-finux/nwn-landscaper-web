// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT
// Stable, anchor-attached route sections and topology operations. Pure data only.
import * as dm from '../js/dmath.js';
import { sampleRoute, splineSegments, validateSpline } from './route-spline.js';

const EPS = 1e-7;
const MAX_SECTIONS = 256;
const MAX_ANCHORS = 256;
const finite = Number.isFinite;
const object = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const fail = (ok, message) => {
    if (!ok) throw new Error(message);
};
const clone = v => JSON.parse(JSON.stringify(v));
const xy = p => [p.x, p.y];
const dist2 = (a, b) => dm.hypot(a[0] - b[0], a[1] - b[1]);
const mix = (a, b, t) => a.map((v, i) => v * (1 - t) + b[i] * t);
const attrs = ['width', 'depth', 'crown', 'falloff', 'height', 'density', 'side', 'blocking'];

function anchorId(routeId, index) {
    return 'anchor:' + routeId + ':' + index;
}
function sectionId(routeId, index) {
    return 'section:' + routeId + ':' + index;
}
function routeAttributes(route) {
    const p = { width: route.width };
    for (const key of attrs.slice(1)) if (route.properties?.[key] !== undefined) p[key] = clone(route.properties[key]);
    if (route.kind === 'river' && p.depth === undefined) p.depth = route.properties?.depthM ?? 1;
    if (route.kind === 'road' && p.crown === undefined) p.crown = route.properties?.crownM ?? 0.03;
    return p;
}
function sourceRecord(route) {
    const prior = route.properties?.topology?.sources;
    if (Array.isArray(prior)) return clone(prior);
    const properties = clone(route.properties ?? {});
    delete properties.sections;
    delete properties.topology;
    return [{ routeId: route.id, provenance: clone(route.provenance ?? {}), properties }];
}
function sectionSources(route) {
    const properties = clone(route.properties ?? {});
    delete properties.spline;
    delete properties.sections;
    delete properties.topology;
    return [{ routeId: route.id, provenance: clone(route.provenance ?? {}), properties }];
}
function copySection(section, patch = {}) {
    return {
        ...clone(section),
        ...patch,
        properties: clone(patch.properties ?? section.properties),
        sources: clone(patch.sources ?? section.sources ?? []),
    };
}

function linearSpline(route) {
    const coordinates = route.geometry?.coordinates;
    fail(
        Array.isArray(coordinates) && coordinates.length >= 2 && coordinates.length <= MAX_ANCHORS,
        'Route must have 2–256 anchors for topology editing',
    );
    const anchors = coordinates.map((p, i) => ({
        id: anchorId(route.id, i),
        x: p[0],
        y: p[1],
        ...(p.length === 3 ? { z: p[2] } : {}),
    }));
    for (let i = 0; i < anchors.length - 1; i++) {
        const dx = (anchors[i + 1].x - anchors[i].x) / 3,
            dy = (anchors[i + 1].y - anchors[i].y) / 3;
        anchors[i].outgoing = { x: dx, y: dy };
        anchors[i + 1].incoming = { x: -dx, y: -dy };
    }
    return { type: 'cubic-bezier', anchors };
}

function materializeHandles(spline) {
    const anchors = clone(spline.anchors),
        segments = splineSegments(spline);
    for (let i = 0; i < segments.length; i++) {
        const [p, q, r, s] = segments[i];
        anchors[i].outgoing = { x: q[0] - p[0], y: q[1] - p[1] };
        anchors[i + 1].incoming = { x: r[0] - s[0], y: r[1] - s[1] };
    }
    return anchors;
}

export function canonicalRoute(route) {
    fail(object(route) && typeof route.id === 'string' && route.id.length > 0, 'Invalid route identity');
    const spline = route.properties?.spline === undefined ? linearSpline(route) : clone(route.properties.spline);
    validateSpline(spline);
    const anchors = clone(spline.anchors),
        ids = new Set();
    for (let i = 0; i < anchors.length; i++) {
        if (anchors[i].id === undefined) anchors[i].id = anchorId(route.id, i);
        fail(
            typeof anchors[i].id === 'string' && anchors[i].id.length > 0 && anchors[i].id.length <= 1024 && !ids.has(anchors[i].id),
            'Missing or duplicate stable anchor identity',
        );
        ids.add(anchors[i].id);
    }
    const next = { ...clone(route), properties: { ...clone(route.properties ?? {}), spline: { ...spline, anchors } } };
    next.geometry = { type: 'LineString', coordinates: sampleRoute(next) };
    return next;
}

export function routeSections(route) {
    const spline = route.properties?.spline;
    if (!spline) {
        fail(route.properties?.sections === undefined, 'Sections require canonical spline anchors');
        const coordinates = route.geometry?.coordinates;
        fail(Array.isArray(coordinates) && coordinates.length >= 2, 'Route geometry missing for section inspection');
        return [
            {
                id: sectionId(route.id, 0),
                startAnchorId: anchorId(route.id, 0),
                endAnchorId: anchorId(route.id, coordinates.length - 1),
                properties: routeAttributes(route),
                sources: sectionSources(route),
            },
        ];
    }
    validateSpline(spline);
    const sections = route.properties.sections;
    if (sections === undefined) {
        const anchors = spline.anchors;
        return [
            {
                id: sectionId(route.id, 0),
                startAnchorId: anchors[0].id ?? anchorId(route.id, 0),
                endAnchorId: anchors.at(-1).id ?? anchorId(route.id, anchors.length - 1),
                properties: routeAttributes(route),
                sources: sectionSources(route),
            },
        ];
    }
    const anchors = spline.anchors,
        index = new Map();
    for (const [i, a] of anchors.entries()) {
        fail(typeof a.id === 'string' && a.id.length > 0, 'Topology sections require stable anchor IDs');
        fail(!index.has(a.id), 'Duplicate anchor identity: ' + a.id);
        index.set(a.id, i);
    }
    fail(Array.isArray(sections) && sections.length > 0 && sections.length <= MAX_SECTIONS, 'Invalid route section count');
    const ids = new Set();
    let previousEnd = 0;
    for (const section of sections) {
        fail(
            object(section) &&
                typeof section.id === 'string' &&
                section.id.length > 0 &&
                section.id.length <= 1024 &&
                !ids.has(section.id) &&
                object(section.properties),
            'Invalid or duplicate route section',
        );
        ids.add(section.id);
        const start = index.get(section.startAnchorId),
            end = index.get(section.endAnchorId);
        fail(
            Number.isInteger(start) && Number.isInteger(end) && start === previousEnd && end > start,
            'Route sections must be contiguous and anchor-attached',
        );
        previousEnd = end;
        const p = section.properties;
        fail(finite(p.width) && p.width > 0 && p.width <= 100, 'Invalid section width');
        if (p.depth !== undefined) fail(finite(p.depth) && p.depth > 0 && p.depth <= 100, 'Invalid section depth');
        if (p.crown !== undefined) fail(finite(p.crown) && p.crown >= 0 && p.crown <= 1, 'Invalid section crown');
        for (const k of ['falloff', 'height', 'density'])
            if (p[k] !== undefined) fail(finite(p[k]) && p[k] >= 0, 'Invalid section profile: ' + k);
        if (p.side !== undefined) fail(['left', 'right', 'both'].includes(p.side), 'Invalid section side');
        if (p.blocking !== undefined) fail(typeof p.blocking === 'boolean', 'Invalid section blocking');
        if (section.sources !== undefined)
            fail(Array.isArray(section.sources) && section.sources.length <= 64, 'Invalid section provenance');
    }
    fail(previousEnd === anchors.length - 1, 'Route sections do not cover the full spline');
    return clone(sections);
}

export function validateRouteSections(route) {
    if (route?.properties?.sections !== undefined) {
        fail(route.properties.spline !== undefined, 'Sections require canonical spline anchors');
        routeSections(route);
    }
    return route;
}

export function sectionForSegment(route, segmentIndex) {
    const canonical = canonicalRoute(route),
        anchors = canonical.properties.spline.anchors;
    fail(Number.isInteger(segmentIndex) && segmentIndex >= 0 && segmentIndex < anchors.length - 1, 'Invalid route segment index');
    const sections = routeSections(canonical);
    const index = new Map(anchors.map((a, i) => [a.id, i]));
    return sections.find(s => segmentIndex >= index.get(s.startAnchorId) && segmentIndex < index.get(s.endAnchorId));
}

export function sectionProperties(route, sectionIdValue) {
    const section = routeSections(route).find(s => s.id === sectionIdValue);
    fail(section, 'Unknown route section');
    return clone(section.properties);
}

export function sectionRoute(route, sectionIdValue) {
    let canonical;
    if (route.properties?.spline) {
        const spline = route.properties.spline;
        const anchors = spline.anchors.map((a, i) => ({ ...a, id: a.id ?? anchorId(route.id, i) }));
        canonical = { ...route, properties: { ...route.properties, spline: { ...spline, anchors } } };
    } else canonical = canonicalRoute(route);
    const anchors = canonical.properties.spline.anchors;
    const index = new Map(anchors.map((a, i) => [a.id, i]));
    const section = routeSections(canonical).find(s => s.id === sectionIdValue);
    fail(section, 'Unknown route section');
    const a = index.get(section.startAnchorId),
        b = index.get(section.endAnchorId);
    const properties = { ...canonical.properties, spline: { ...canonical.properties.spline, anchors: anchors.slice(a, b + 1) } };
    delete properties.sections;
    const result = { ...canonical, width: section.properties.width, properties };
    setBaseProperties(result, section);
    result.geometry = { type: 'LineString', coordinates: sampleRoute(result) };
    return result;
}

function setBaseProperties(route, first) {
    route.width = first.properties.width;
    for (const key of attrs.slice(1)) {
        if (first.properties[key] === undefined) delete route.properties[key];
        else route.properties[key] = clone(first.properties[key]);
    }
    return route;
}

export function setSectionProperties(route, sectionIdValue, patch, remove = []) {
    const next = canonicalRoute(route),
        sections = routeSections(next);
    fail(object(patch) && Array.isArray(remove), 'Invalid section property update');
    const i = sections.findIndex(s => s.id === sectionIdValue);
    fail(i >= 0, 'Unknown route section');
    const properties = { ...sections[i].properties };
    for (const key of remove) delete properties[key];
    for (const [key, value] of Object.entries(patch)) properties[key] = clone(value);
    sections[i] = { ...sections[i], properties };
    next.properties.sections = sections;
    setBaseProperties(next, sections[0]);
    validateRouteSections(next);
    next.geometry = { type: 'LineString', coordinates: sampleRoute(next) };
    return next;
}

function splitSectionAtAnchor(route, anchorIndex, idPrefix) {
    const anchors = route.properties.spline.anchors,
        sections = routeSections(route);
    const index = new Map(anchors.map((a, i) => [a.id, i]));
    const before = [],
        after = [];
    for (const section of sections) {
        const start = index.get(section.startAnchorId),
            end = index.get(section.endAnchorId);
        if (end <= anchorIndex) before.push(copySection(section));
        else if (start >= anchorIndex) after.push(copySection(section));
        else {
            before.push(
                copySection(section, {
                    id: idPrefix + ':before:' + section.id,
                    endAnchorId: anchors[anchorIndex].id,
                    splitFromSectionId: section.id,
                }),
            );
            after.push(
                copySection(section, {
                    id: idPrefix + ':after:' + section.id,
                    startAnchorId: anchors[anchorIndex].id,
                    splitFromSectionId: section.id,
                }),
            );
        }
    }
    return { before, after };
}

function splitSectionForBreak(route, anchorIndex, prefix) {
    const anchors = route.properties.spline.anchors,
        sections = routeSections(route);
    const index = new Map(anchors.map((a, i) => [a.id, i]));
    const result = [];
    let split = false;
    for (const section of sections) {
        const start = index.get(section.startAnchorId),
            end = index.get(section.endAnchorId);
        if (anchorIndex === start || anchorIndex === end) {
            result.push(copySection(section));
            split ||= anchorIndex === end && sections.some(s => s !== section && s.startAnchorId === anchors[anchorIndex].id);
            continue;
        }
        if (start < anchorIndex && anchorIndex < end) {
            result.push(
                copySection(section, {
                    id: prefix + ':before:' + section.id,
                    endAnchorId: anchors[anchorIndex].id,
                    splitFromSectionId: section.id,
                }),
            );
            result.push(
                copySection(section, {
                    id: prefix + ':after:' + section.id,
                    startAnchorId: anchors[anchorIndex].id,
                    splitFromSectionId: section.id,
                }),
            );
            split = true;
        } else result.push(copySection(section));
    }
    return { sections: result, split };
}

function stationId(route, anchors) {
    const ids = new Set(anchors.map(a => a.id));
    for (let i = 0; i < MAX_ANCHORS; i++) {
        const id = anchorId(route.id, 'station-' + (anchors.length + i));
        if (!ids.has(id)) return id;
    }
    throw new Error('Unable to allocate stable station identity');
}

function insertStation(route, segmentIndex, t, splitProperty) {
    const next = canonicalRoute(route),
        spline = next.properties.spline;
    const anchors = materializeHandles(spline),
        segments = splineSegments({ ...spline, anchors });
    fail(
        Number.isInteger(segmentIndex) && segmentIndex >= 0 && segmentIndex < anchors.length - 1 && finite(t) && t > EPS && t < 1 - EPS,
        'Choose a point inside a route segment',
    );
    const [p, q, r, s] = segments[segmentIndex];
    const pq = mix(p, q, t),
        qr = mix(q, r, t),
        rs = mix(r, s, t);
    const pqr = mix(pq, qr, t),
        qrs = mix(qr, rs, t),
        mid = mix(pqr, qrs, t);
    const z0 = anchors[segmentIndex].z,
        z1 = anchors[segmentIndex + 1].z;
    const id = stationId(next, anchors);
    anchors[segmentIndex].outgoing = { x: pq[0] - p[0], y: pq[1] - p[1] };
    anchors[segmentIndex + 1].incoming = { x: rs[0] - s[0], y: rs[1] - s[1] };
    const station = {
        id,
        x: mid[0],
        y: mid[1],
        ...(z0 !== undefined && z1 !== undefined ? { z: z0 * (1 - t) + z1 * t } : {}),
        incoming: { x: pqr[0] - mid[0], y: pqr[1] - mid[1] },
        outgoing: { x: qrs[0] - mid[0], y: qrs[1] - mid[1] },
        ...(splitProperty ? { propertyBreak: true } : {}),
    };
    anchors.splice(segmentIndex + 1, 0, station);
    fail(anchors.length <= MAX_ANCHORS, 'Route anchor limit exceeded (256)');
    next.properties.spline = { ...spline, anchors };
    if (splitProperty) {
        const changed = splitSectionForBreak(
            { ...next, properties: { ...next.properties, spline: next.properties.spline } },
            segmentIndex + 1,
            'break:' + id,
        );
        next.properties.sections = changed.sections;
        fail(changed.split, 'Property break already exists at this station');
    } else {
        // Preserve any existing section's span; it naturally includes the new station.
        next.properties.sections = routeSections(next); // unchanged endpoint IDs span the inserted station.
    }
    next.geometry = { type: 'LineString', coordinates: sampleRoute(next) };
    validateRouteSections(next);
    return { route: next, anchorId: id, anchorIndex: segmentIndex + 1 };
}

function ensureSectionBreakAtAnchor(route, anchorIndex) {
    const next = canonicalRoute(route),
        anchors = next.properties.spline.anchors;
    fail(Number.isInteger(anchorIndex) && anchorIndex > 0 && anchorIndex < anchors.length - 1, 'A property break must be inside the route');
    const current = routeSections(next),
        id = anchors[anchorIndex].id;
    if (current.some(s => s.startAnchorId === id && anchorIndex > 0)) return { route: next, anchorId: id, anchorIndex, created: false };
    const changed = splitSectionForBreak(next, anchorIndex, 'break:' + id);
    fail(changed.split, 'Could not create property break at this anchor');
    next.properties.sections = changed.sections;
    anchors[anchorIndex].propertyBreak = true;
    next.geometry = { type: 'LineString', coordinates: sampleRoute(next) };
    validateRouteSections(next);
    return { route: next, anchorId: id, anchorIndex, created: true };
}

export function addPropertyBreakAtAnchor(route, anchorIndex) {
    return ensureSectionBreakAtAnchor(route, anchorIndex);
}
export function addPropertyBreakAtPoint(route, worldXY) {
    const location = closestSplineLocation(route, worldXY);
    if (location.t <= EPS) return ensureSectionBreakAtAnchor(canonicalRoute(route), location.segmentIndex);
    if (location.t >= 1 - EPS) return ensureSectionBreakAtAnchor(canonicalRoute(route), location.segmentIndex + 1);
    const inserted = insertStation(route, location.segmentIndex, location.t, true);
    return { ...inserted, created: true, distance: location.distance };
}

export function closestSplineLocation(route, worldXY) {
    const canonical = canonicalRoute(route),
        segments = splineSegments(canonical.properties.spline);
    fail(Array.isArray(worldXY) && worldXY.length >= 2 && worldXY.slice(0, 2).every(finite), 'Invalid world point');
    let best = null;
    const steps = 128;
    for (const [segmentIndex, segment] of segments.entries()) {
        for (let i = 0; i < steps; i++) {
            const t0 = i / steps,
                t1 = (i + 1) / steps;
            const point = t => {
                const u = 1 - t;
                return segment[0].map(
                    (v, axis) =>
                        u * u * u * v + 3 * u * u * t * segment[1][axis] + 3 * u * t * t * segment[2][axis] + t * t * t * segment[3][axis],
                );
            };
            const a = point(t0),
                b = point(t1),
                dx = b[0] - a[0],
                dy = b[1] - a[1],
                d = dx * dx + dy * dy;
            const local = d ? Math.max(0, Math.min(1, ((worldXY[0] - a[0]) * dx + (worldXY[1] - a[1]) * dy) / d)) : 0;
            const projected = [a[0] + dx * local, a[1] + dy * local];
            const distance = dist2(projected, worldXY);
            if (!best || distance < best.distance) best = { segmentIndex, t: t0 + (t1 - t0) * local, distance, point: projected };
        }
    }
    fail(best, 'Route has no selectable curve');
    return best;
}

export function addPropertyBreakAtPointForRoute(route, worldXY) {
    return addPropertyBreakAtPoint(route, worldXY);
}

// Only the known directional profile fields are interpreted. Opaque metadata,
// nested source evidence, stable IDs and provenance are not directional fields.
function reverseDirectional(properties) {
    const result = clone(properties);
    if (result.side === 'left') result.side = 'right';
    else if (result.side === 'right') result.side = 'left';
    for (const [left, right] of [['leftWidth', 'rightWidth']]) {
        if (Object.hasOwn(properties, right)) result[left] = clone(properties[right]);
        else delete result[left];
        if (Object.hasOwn(properties, left)) result[right] = clone(properties[left]);
        else delete result[right];
    }
    return result;
}

function reverseRoute(route) {
    const next = canonicalRoute(route);
    const { spline, sections, ...properties } = next.properties;
    const anchors = spline.anchors
        .slice()
        .reverse()
        .map(a => {
            const { incoming, outgoing, ...anchor } = a;
            if (outgoing !== undefined) anchor.incoming = outgoing;
            if (incoming !== undefined) anchor.outgoing = incoming;
            return anchor;
        });
    next.properties = {
        ...reverseDirectional(properties),
        spline: { ...spline, anchors },
    };
    if (sections !== undefined) {
        next.properties.sections = sections
            .slice()
            .reverse()
            .map(section => ({
                ...section,
                startAnchorId: section.endAnchorId,
                endAnchorId: section.startAnchorId,
                properties: reverseDirectional(section.properties),
            }));
        validateRouteSections(next);
        setBaseProperties(next, next.properties.sections[0]);
    }
    next.geometry = { type: 'LineString', coordinates: sampleRoute(next) };
    return next;
}

function orient(route, reverse) {
    return reverse ? reverseRoute(route) : canonicalRoute(route);
}

export function describeJoin(routeA, routeB, options = {}) {
    fail(routeA && routeB && routeA.id !== routeB.id, 'Choose two different routes');
    fail(routeA.kind === routeB.kind, 'Only routes of the same kind can be joined');
    fail(
        !routeA.properties?.terrainGeneration?.filled && !routeB.properties?.terrainGeneration?.filled,
        'Unfill closed terrain outlines before joining',
    );
    if (['forest-edge', 'cliff'].includes(routeA.kind))
        fail(
            JSON.stringify(routeA.properties?.terrainGeneration ?? null) === JSON.stringify(routeB.properties?.terrainGeneration ?? null),
            'Align forest/cliff generation configuration before joining',
        );
    fail(routeA.enabled === routeB.enabled, 'Align preview enabled/disabled state before joining routes');
    const aEnd = options.aEnd ?? 'end',
        bEnd = options.bEnd ?? 'start';
    fail(['start', 'end'].includes(aEnd) && ['start', 'end'].includes(bEnd), 'Invalid join endpoint orientation');
    const a = orient(routeA, aEnd === 'start'),
        b = orient(routeB, bEnd === 'end');
    const pa = a.properties.spline.anchors.at(-1),
        pb = b.properties.spline.anchors[0];
    const xyGap = dist2(xy(pa), xy(pb));
    const zCompatible = (pa.z === undefined) === (pb.z === undefined);
    const zGap = zCompatible && pa.z !== undefined ? Math.abs(pa.z - pb.z) : zCompatible ? 0 : null;
    return {
        a,
        b,
        aEnd,
        bEnd,
        from: [pa.x, pa.y],
        to: [pb.x, pb.y],
        xyGap,
        zGap,
        zCompatible,
        gap: zCompatible && zGap !== null ? dm.hypot(xyGap, zGap) : Infinity,
        touching: zCompatible && xyGap <= EPS && zGap <= EPS,
    };
}

function uniqueSectionIds(sections, used, routeId) {
    return sections.map((section, i) => {
        let id = section.id;
        if (used.has(id)) {
            let suffix = 0;
            do {
                id = sectionId(routeId + ':joined', i + ':' + suffix++);
            } while (used.has(id));
        }
        used.add(id);
        return { ...section, id };
    });
}
function remapSectionIds(sections, mapping) {
    return sections.map(s => ({
        ...s,
        startAnchorId: mapping.get(s.startAnchorId) ?? s.startAnchorId,
        endAnchorId: mapping.get(s.endAnchorId) ?? s.endAnchorId,
    }));
}
function mergeSectionsAtJoin(a, b) {
    const result = a.map(s => copySection(s));
    for (const section of b) {
        const previous = result.at(-1);
        if (previous && JSON.stringify(previous.properties) === JSON.stringify(section.properties)) {
            result[result.length - 1] = {
                ...previous,
                endAnchorId: section.endAnchorId,
                sources: [...(previous.sources ?? []), ...(section.sources ?? [])],
                mergedFromSectionIds: [
                    ...(previous.mergedFromSectionIds ?? [previous.id]),
                    ...(section.mergedFromSectionIds ?? [section.id]),
                ],
            };
        } else result.push(copySection(section));
    }
    return result;
}

export function joinRoutes(routeA, routeB, options = {}) {
    const description = describeJoin(routeA, routeB, options);
    const { a, b, xyGap, zCompatible, touching } = description;
    const mode = options.gapMode ?? 'touch';
    fail(['touch', 'connector', 'snap'].includes(mode), 'Choose an explicit gap handling mode');
    fail(zCompatible, 'Cannot join routes with different or unassigned endpoint Z availability');
    if (!touching) fail(mode !== 'touch', 'Route endpoints do not touch; choose a visible connector or snap option');
    if (!touching && mode === 'connector') fail(xyGap > EPS, 'A vertical-only gap cannot use an XY connector');
    if (!touching && mode === 'snap') {
        const first = b.properties.spline.anchors[0];
        first.x = a.properties.spline.anchors.at(-1).x;
        first.y = a.properties.spline.anchors.at(-1).y;
        if (first.z !== undefined) first.z = a.properties.spline.anchors.at(-1).z;
    }
    const aa = clone(a.properties.spline.anchors),
        bb = clone(b.properties.spline.anchors);
    const originalBStartId = bb[0].id;
    const seen = new Set(aa.map(p => p.id)),
        mapping = new Map();
    for (let i = 0; i < bb.length; i++) {
        const old = bb[i].id;
        if (seen.has(old)) {
            const replacement = anchorId(routeB.id + ':joined', i);
            mapping.set(old, replacement);
            bb[i].id = replacement;
        }
        seen.add(bb[i].id);
    }
    if (touching || mode === 'snap') mapping.set(originalBStartId, aa.at(-1).id);
    const bSections = remapSectionIds(routeSections(b), mapping);
    const aSections = routeSections(a);
    let anchors;
    if (touching || mode === 'snap') {
        const left = aa.at(-1),
            right = bb[0];
        const merged = {
            ...left,
            ...right,
            id: left.id,
            x: left.x,
            y: left.y,
            ...(left.z === undefined ? {} : { z: left.z }),
            ...(left.incoming ? { incoming: left.incoming } : {}),
            ...(right.outgoing ? { outgoing: right.outgoing } : {}),
            sourceAnchorIds: [...new Set([...(left.sourceAnchorIds ?? [left.id]), ...(right.sourceAnchorIds ?? [right.id])])],
        };
        if (left.propertyBreak || right.propertyBreak) merged.propertyBreak = true;
        anchors = [...aa.slice(0, -1), merged, ...bb.slice(1)];
    } else {
        const left = aa.at(-1),
            right = bb[0],
            dx = right.x - left.x,
            dy = right.y - left.y;
        left.outgoing = { x: dx / 3, y: dy / 3 };
        right.incoming = { x: -dx / 3, y: -dy / 3 };
        anchors = [...aa, ...bb];
    }
    fail(anchors.length <= MAX_ANCHORS, 'Joined route exceeds 256 anchors');
    const connector = !touching && mode === 'connector';
    let sections;
    if (connector) {
        const left = aSections.at(-1),
            id = sectionId(routeA.id, 'connector:' + anchors.length);
        const bridge = {
            id,
            startAnchorId: aa.at(-1).id,
            endAnchorId: bb[0].id,
            properties: clone(left.properties),
            sources: [...(left.sources ?? [])],
            connector: true,
        };
        sections = mergeSectionsAtJoin(aSections, [bridge, ...bSections]);
    } else sections = mergeSectionsAtJoin(aSections, bSections);
    const propertiesA = clone(a.properties);
    delete propertiesA.sections;
    const sources = [...sourceRecord(routeA), ...sourceRecord(routeB)];
    fail(sources.length <= 128, 'Joined route source provenance limit exceeded (128)');
    sections = uniqueSectionIds(sections, new Set(), routeA.id);
    const properties = {
        ...propertiesA,
        spline: { ...a.properties.spline, anchors },
        sections,
        topology: { ...(propertiesA.topology ?? {}), version: 1, sources },
    };
    const joined = {
        ...a,
        properties,
        provenance: {
            ...clone(a.provenance),
            joinedSources: [
                ...(a.provenance?.joinedSources ?? [{ routeId: routeA.id, provenance: clone(routeA.provenance) }]),
                ...(b.provenance?.joinedSources ?? [{ routeId: routeB.id, provenance: clone(routeB.provenance) }]),
            ],
        },
    };
    setBaseProperties(joined, sections[0]);
    joined.geometry = { type: 'LineString', coordinates: sampleRoute(joined) };
    validateRouteSections(joined);
    return { route: joined, description, connector };
}

function clipSections(route, splitIndex, prefix) {
    return splitSectionAtAnchor(route, splitIndex, prefix);
}

function splitAtIndex(route, index, secondId) {
    fail(!route.properties?.terrainGeneration?.filled, 'Unfill closed terrain outlines before splitting');
    const next = canonicalRoute(route),
        anchors = next.properties.spline.anchors;
    fail(Number.isInteger(index) && index > 0 && index < anchors.length - 1, 'Split requires an interior anchor');
    fail(typeof secondId === 'string' && secondId.length > 0 && secondId !== route.id, 'Invalid second route identity');
    const clipped = clipSections(next, index, 'split:' + secondId);
    const firstProperties = {
        ...clone(next.properties),
        spline: { ...next.properties.spline, anchors: anchors.slice(0, index + 1) },
        sections: clipped.before,
    };
    const secondProperties = {
        ...clone(next.properties),
        spline: { ...next.properties.spline, anchors: anchors.slice(index) },
        sections: clipped.after,
    };
    firstProperties.topology = {
        ...(firstProperties.topology ?? {}),
        version: 1,
        split: { secondRouteId: secondId, anchorId: anchors[index].id, side: 'first' },
    };
    secondProperties.topology = {
        ...(secondProperties.topology ?? {}),
        version: 1,
        split: { sourceRouteId: route.id, anchorId: anchors[index].id, side: 'second' },
    };
    const first = { ...next, properties: firstProperties };
    const second = {
        ...next,
        id: secondId,
        properties: secondProperties,
        provenance: { ...clone(next.provenance), splitFromRouteId: route.id },
    };
    setBaseProperties(first, clipped.before[0]);
    setBaseProperties(second, clipped.after[0]);
    first.geometry = { type: 'LineString', coordinates: sampleRoute(first) };
    second.geometry = { type: 'LineString', coordinates: sampleRoute(second) };
    validateRouteSections(first);
    validateRouteSections(second);
    return { first, second, anchorId: anchors[index].id, anchorIndex: index };
}

export function splitRouteAtAnchor(route, anchorIndex, secondId) {
    return splitAtIndex(route, anchorIndex, secondId);
}
export function splitRouteAtPoint(route, worldXY, secondId) {
    const location = closestSplineLocation(route, worldXY);
    const next = canonicalRoute(route);
    if (location.t <= EPS) return splitAtIndex(next, location.segmentIndex, secondId);
    if (location.t >= 1 - EPS) return splitAtIndex(next, location.segmentIndex + 1, secondId);
    const inserted = insertStation(next, location.segmentIndex, location.t, false);
    return { ...splitAtIndex(inserted.route, inserted.anchorIndex, secondId), distance: location.distance };
}

export function assertTerrainSectionsSupported(route) {
    const sections = routeSections(route);
    if (route.properties?.sections === undefined) return true;
    const supported =
        route.kind === 'river'
            ? new Set(['width', 'depth'])
            : route.kind === 'road'
              ? new Set(['width', 'crown'])
              : route.kind === 'forest-edge' || route.kind === 'cliff'
                ? new Set(['width', 'falloff', 'height', 'density', 'side', 'blocking'])
                : new Set();
    for (const section of sections) {
        for (const key of Object.keys(section.properties)) {
            fail(supported.has(key), 'Terrain preview does not support section property "' + key + '"; route retained for authoring');
        }
    }
    return true;
}
