// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

// The Draw tool (ported from ajh-finux's draw-tools.js and paint-curve-editor.js): a Road, a Stream, a Lake or a Coast
// (lakes.js: a stream's bed inside a closed outline, or on the sea side of a shore, by a depth profile shown across in the
// panel and as dots on the ground before it is cut), a Cliff (cliffs.js: one side
// raised, or a plateau inside a closed outline) or a Forest edge (forests.js: Scatter's mix of trees beside it, or all over a
// closed outline's inside). Clicks on the ground lay
// a curve's anchors; dragging as you click pulls out its handles, and an anchor or handle drags to reshape it. Enter applies it
// as one edit (commands.js `curve`): a road painted with the Paint panel's texture or mix, its edge soft over `Soft edge` metres
// and with `Level the ground` the ground under it levelled (with `Ford`, dipping through the streams it crosses); a stream's bed cut (streams.js), and with Paint its bed painted so,
// its edge soft likewise. Escape removes the last new point. A click on the curve puts a point in it there; Backspace takes the chosen point (the
// last one pressed) out, else the last. A saved curve, clicked, opens again to be reshaped, changed or deleted (Delete). Draw
// works on a canvas as on an area. The chosen point inside a curve may start a section (sections.js): the part from it has its
// own width, and a stream's its own depth and banks, up to the next point that starts one.

import { $, el, say } from './dom.js';
import { api, json } from './api.js';
import { newGroupId } from './groups.js';
import { MEGALITH_MAX, planStoneCircle, stoneCirclePoints } from './megalith.js';
import { SPACING } from './area.js';
import { edit as editArea } from './edits.js';
import { withLayer, pickableCurves, refreshLayers } from './layerpanel.js';
import { itemShown, itemFree } from './layers.js';
import { saveSoon } from './save.js';
import { showWater } from './water.js';
import {
    roadEdges,
    handlesOf,
    pathLength,
    nearestOnCurve,
    fadeMax,
    ROAD_WIDTH_MIN,
    ROAD_WIDTH_MAX,
    ANCHORS_MIN,
    ANCHORS_MAX,
    curveProfile,
} from './roads.js';
import { FLOW_MATERIALS } from './flow-materials.js';
import { flowOfStream, streamFlowQA, validFlowSettings } from './stream-flow-tool.js';
import {
    STREAM_WIDTH_MIN,
    STREAM_DEPTH_MIN,
    STREAM_DEPTH_MAX,
    BANK_SLOPE,
    lowestDryGround,
    dryGround,
    wetStream,
    streamDepths,
} from './streams.js';
import {
    shapeBed,
    roughShapeDepth,
    openSea,
    shapeSection,
    LAKE_BANK_MIN,
    LAKE_BANK_MAX,
    LAKE_FADE_WIDTH,
    COAST_WIDTH_MIN,
    COAST_WIDTH_MAX,
    COAST_SHELF_MIN,
} from './lakes.js';
import { SECTION_LIMITS, EASE_MAX, widest } from './sections.js';
import { linePath, curveLine, lineHandles, sideReach } from './sides.js';
import { CLIFF_WIDTH_MAX, CLIFF_HEIGHT_MAX, CLIFF_FALLOFF_MAX, OUTLINE_MIN } from './cliffs.js';
import { FOREST_SPACING_MIN, FOREST_SPACING_MAX } from './forests.js';
import { FALL_HEIGHT_MAX } from './waterfalls.js';
import { scatterMix, scatterCommand, newSeed } from './scatter.js';
import { models } from './place.js';
import {
    initBridgeTool,
    bridgeDown,
    bridgeMove,
    bridgeUp,
    bridgeKey,
    bridgeOverlay,
    bridgeOutlines,
    applyBridge,
    removeBridge,
    closeBridge,
    followBridge,
    bridgeOpen,
    openBridgeId,
    loadBridgeKits,
    bridgeHandles,
    bridgeFrame3d,
} from './bridgetool.js';

/** Pixels from an anchor or handle within which a press takes hold of it. */
const GRAB_PX = 10;
/** Metres a press must be dragged before it pulls out handles rather than only laying an anchor. */
const PULL = 0.5;

/** What strokes.js gives (initDrawTool): its ctx (app.js's), and paintSource(). */
let ctx = null;
let source = null;
/** The curve being drawn or reshaped: `{ area, id (null: a new one), anchors, own (a saved road's or stream's texture or mix,
 *  null for a stream with none), chosen (the anchor Backspace takes out; null: the last) }`, or null. */
let draft = null;
/** What Draw draws: 'road', 'stream', 'lake', 'coast', 'cliff', 'forest-edge' or 'waterfall' (a curve's featureKind, or a stream's
 *  shape), or 'megalith' for a stone-circle group. */
let kind = 'road';
const NOUNS = {
    road: 'road',
    stream: 'stream',
    lake: 'lake',
    coast: 'coast',
    cliff: 'cliff',
    'forest-edge': 'forest edge',
    waterfall: 'waterfall',
    megalith: 'stone circle',
    bridge: 'bridge',
};
const noun = () => NOUNS[kind];
/** Whether the kind being drawn has a side and may close round an outline. */
const sided = () => kind === 'cliff' || kind === 'forest-edge';
/** Whether the kind being drawn cuts a bed (a stream, a lake or a coast: streams.js). */
const bedKind = () => kind === 'stream' || kind === 'lake' || kind === 'coast';
/** Whether the curve being drawn goes round a closed outline (a lake's always does). */
const closed = () => kind === 'lake' || (sided() && $('drawClosed').checked);
/** What a press holds: `{ kind: 'anchor' | 'in' | 'out' | 'pull', k }`, or null. */
let drag = null;
let hover = null;

/** An edit; a new curve goes in the layer chosen in Layers (layerpanel.js). */
const edit = (a, cmd) => editArea(a, cmd.type === 'curve' && cmd.id === undefined ? withLayer(cmd) : cmd);
/** The saved curve open, by id (null: none or a new one): the Layers panel puts it in a layer. */
export const openCurveId = () => draft?.id ?? null;

const metres = v => Math.round(v * 1000) / 1000;
const spot = p => ({ x: metres(p.x), y: metres(p.y) });
/** The road's or stream's width the panel sets, metres. */
export const roadWidth = () =>
    kind === 'coast'
        ? Math.min(COAST_WIDTH_MAX, Math.max(COAST_WIDTH_MIN, +$('stockDrawWidth').value || 12))
        : Math.min(
              sided() ? CLIFF_WIDTH_MAX : ROAD_WIDTH_MAX,
              Math.max(kind === 'stream' ? STREAM_WIDTH_MIN : ROAD_WIDTH_MIN, +$('stockDrawWidth').value || 4),
          );
const depth = () => Math.min(STREAM_DEPTH_MAX, Math.max(STREAM_DEPTH_MIN, +$('drawDepth').value || 1));
/** A wet stream's water depth in its bed the panel sets (empty: full), at most the bed's depth. */
const waterDepth = () => Math.min(depth(), Math.max(STREAM_DEPTH_MIN, +$('drawWaterDepth').value || depth()));
/** The draft wet stream's depth as it is kept: its water's (it is cut that far below its level); a dry one's, its bed's. */
const keptDepth = () => (kind === 'stream' && $('drawWet').checked ? waterDepth() : depth());
const width = roadWidth;
/** The road's or stream bed paint's soft edge the panel sets, metres (0: hard), at most half its width (a lake's, as a 20 m
 *  stream's). */
const fade = () => Math.min(fadeMax(kind === 'lake' ? LAKE_FADE_WIDTH : width()), Math.max(0, +$('drawFade').value || 0));
/** Whether the stream, lake or coast being drawn paints its bed, or the cliff its face. */
const bedPaint = () => (bedKind() && $('drawBed').checked) || (kind === 'cliff' && $('drawFace').checked);
/** The lake's or coast's own values the panel sets, as its command takes them (lakes.js). */
function shapeFields() {
    if (kind === 'lake') {
        const profile = $('stockDrawProfile').value;
        return {
            shape: 'lake',
            depth: depth(),
            bank: clampTo(+$('drawBank').value, LAKE_BANK_MIN, LAKE_BANK_MAX, 4),
            profile,
            ...(profile === 'capped' && { cap: clampTo(+$('drawCap').value, STREAM_DEPTH_MIN, STREAM_DEPTH_MAX, 1.5) }),
        };
    }
    const w = width();
    return {
        shape: 'coast',
        // (its sea on past its width to the edge: lakes.js coastEach)
        far: true,
        width: w,
        depth: depth(),
        bank: clampTo(+$('drawShelf').value, COAST_SHELF_MIN, w - COAST_SHELF_MIN, Math.min(4, w / 2)),
        sea: $('drawSea').value,
    };
}
/** Whether the Draw panel's textures paint what is being drawn (a road always; a forest never). */
const paints = () => kind === 'road' || bedPaint();
const clampTo = (v, lo, hi, d) => Math.min(hi, Math.max(lo, Number.isFinite(v) ? v : d));

function flowSettings() {
    const material = $('drawFlowMaterial').value;
    if (!streamFlowQA()) return draft?.storedFlow;
    return kind === 'stream' && material ? {
        material,
        rate: $('drawFlowRate').valueAsNumber,
        minGrade: $('drawFlowGrade').valueAsNumber / 100,
        reverse: $('drawFlowDirection').value === 'reverse',
        end: $('drawFlowEnd').value,
    } : undefined;
}

function setFlowSettings(f) {
    $('drawFlowMaterial').value = f?.material ?? '';
    $('drawFlowRate').value = f?.rate ?? 1;
    $('drawFlowGrade').value = f ? f.minGrade * 100 : 0.1;
    $('drawFlowDirection').value = f?.reverse ? 'reverse' : 'forward';
    $('drawFlowEnd').value = f?.end ?? 'outlet';
}

function previewFlow(a) {
    const f = flowSettings();
    const curve = f && validFlowSettings(f) && draft?.anchors.length >= 2 ? {
        id: draft.id, anchors: sent(draft.anchors), width: roadWidth(), depth: depth(), flow: f,
    } : null;
    ctx.view.streamFlow?.setDraft(curve, a);
    if (!f) return;
    const status = ' · Editor preview only; no native export.';
    if (!validFlowSettings(f)) {
        $('drawFlowStatus').textContent = 'Set a positive source rate and a valid minimum incline' + status;
        return;
    }
    const result = curve ? flowOfStream(a, curve) : null;
    if (!result) {
        $('drawFlowStatus').textContent = 'Draw from the source end and Apply when ready' + status;
        return;
    }
    const { plan } = result;
    const moved = plan.reaches.filter(r => r.rate > 0);
    const rapids = moved.filter(r => r.state === 'rapids').length;
    const summary = plan.sinks.reduce((o, s) => ({ ...o, [s.state]: (o[s.state] ?? 0) + s.rate }), {});
    const rate = n => (n ?? 0).toFixed(2);
    $('drawFlowStatus').textContent = `${moved.length} moving reaches${rapids ? ` (${rapids} rapids)` : ''} · ${rate(summary.pool)} pooled · ${rate(summary.captured)} drained · ${rate(summary.outlet)} at outlet (m³/s)${status}`;
}

/** Whether a curve is being drawn. */
export const drawingCurve = () => !!draft;
/** A draft is open and can be applied or cancelled. */
export const drawPending = () => kind === 'bridge' ? bridgeOpen() : !!draft;

/** Draws the area's roads, faint, and the draft over them; nothing outside the Draw tool. */
export function refreshDraw() {
    if (!ctx) return;
    $('drawFlowGradeOut').textContent = Number($('drawFlowGrade').value) + '%';
    const a = ctx.area();
    if (draft && draft.area !== a) draft = null;
    // (undo may take away the road being reshaped)
    if (draft?.id != null && (!a.curves.some(c => c.id === draft.id) || !itemFree(a, `curve:${draft.id}`))) draft = null;
    if (ctx.tool() !== 'draw' || !a) {
        $('drawButtons').hidden = true;
        ctx.view.setDrawOverlay(null);
        ctx.view.streamFlow?.setDraft(null, a);
        $('palette').classList.remove('draw-stream');
        return;
    }
    // (a hidden layer's curves aren't drawn: layers.js)
    const saved = a.curves.filter(c => c.id !== draft?.id && itemShown(a, `curve:${c.id}`)).map(c => onTop(a, c, curveLine(c)));
    if (kind === 'bridge') {
        // (Draw > Bridge: bridgetool.js draws the bridge open, the others faint)
        followBridge(a);
        ctx.view.setDrawOverlay({ saved: [...saved, ...bridgeOutlines(a)], draft: bridgeOverlay(a) });
        showButtons();
        refreshLayers();
        return;
    }
    let d = null;
    if (draft?.anchors.length) {
        const stone = kind === 'megalith',
            ring = closed() && draft.anchors.length >= OUTLINE_MIN,
            anchors = sent(draft.anchors);
        let path = [];
        if (draft.anchors.length > 1) {
            path = stone ? stoneCirclePoints(...anchors, 64) : linePath(draft.anchors, ring);
            if (stone) path.push(path[0]);
        }
        d = {
            path: onTop(a, { featureKind: kind }, path),
            edges: path.length && !stone ? edgesOf(path, ring, anchors) : [],
            anchors: draft.anchors,
            sections: anchors.filter(p => p.section),
            handles: !stone && draft.anchors.length > 1 ? draft.anchors.flatMap((_p, k) => handlePairs(k)) : [],
            hover: !stone && !drag && hover ? hover : null,
            chosen: draft.chosen != null ? draft.anchors[draft.chosen] : null,
            dots: stone ? (stonePlan(a).points ?? []).map(p => ({ ...p, f: 0 })) : plannedDots(a),
        };
    }
    ctx.view.setDrawOverlay({ saved, draft: d });
    previewFlow(a);
    showButtons();
    showProfile(a);
    showStreamFit(a);
    refreshLayers();
}

/** Under a wet stream's fields: the level its water depth comes to, and how wide its trench grows where the ground along it
 *  stands higher than where it is lowest (one level for the whole stream: a section with its own water steps it down). */
function showStreamFit(a) {
    const note = $('drawStreamFit'),
        low = kind === 'stream' && $('drawWet').checked ? lowestGround(a) : null;
    note.hidden = low === null;
    if (low === null) return;
    const held = wetStream(low, depth(), waterDepth()),
        path = linePath(draft.anchors, false),
        high = dryGround(a, path, ownStream(a)).reduce((m, g) => (g === null ? m : Math.max(m, g)), low),
        rise = Math.round((high - low) * 10) / 10,
        m = v => `${Math.round(v * 100) / 100} m`;
    note.textContent =
        `Water at ${m(held.level)}, ${m(held.depth)} deep in its bed where the ground is lowest (${m(low)}).` +
        (rise > 0.5
            ? ` The ground rises ${m(rise)} along it: one level holds its water, so there its banks slope up to the ground and the trench is up to ${m(width() + (2 * (high - held.level)) / BANK_SLOPE)} wide. On a slope, start a section where it steps down and give it its own water.`
            : '');
}

/** The lake's or coast's planned bed for the draft, as last worked out: `{ key, bed (shapeBed's), error, ms (how long it
 *  took), rough }`. Worked out again only when its points or fields change, not as the pointer moves; while a point is dragged,
 *  one slower than PLAN_SLOW_MS follows a beat behind (planLater), so the line keeps up with the pointer on a big area, and one
 *  slower than PLAN_ROUGH_MS (a coast across a canvas: seconds) gives way to a rough one (`rough`: lakes.js roughShapeDepth,
 *  milliseconds) until the pointer comes up, when the exact one is worked out once. */
let planned = null;
const PLAN_SLOW_MS = 30,
    PLAN_ROUGH_MS = 150;
let planDue = null;
function plan(a) {
    if (!draft || (kind !== 'lake' && kind !== 'coast') || draft.anchors.length < (closed() ? OUTLINE_MIN : 2)) return null;
    const s = { anchors: draft.anchors.map(p => ({ ...p })), ...shapeFields() },
        key = JSON.stringify(s);
    if (planned?.key === key && planned.area === a && (!planned.rough || drag)) return planned;
    if (planned?.area === a && planned.ms > PLAN_ROUGH_MS && planDue !== true) {
        if (drag) {
            // (its dots on a grid about as sparse as the exact one's: plannedDots shows about 4000)
            const stride = Math.max(1, Math.ceil(Math.sqrt((a.nx * a.ny) / 8000)));
            planned = { key, area: a, s, bed: roughShapeDepth(a, s, stride), error: null, ms: planned.ms, rough: true };
            return planned;
        }
        // (the pointer up: the line drawn where it let go first, then the exact bed)
        if (planned.rough) {
            planLater(0);
            return planned;
        }
    }
    if (drag && planned?.area === a && planned.ms > PLAN_SLOW_MS && planDue !== true) {
        planLater(planned.ms);
        return planned;
    }
    if (typeof planDue === 'number') clearTimeout(planDue);
    planDue = null;
    const t = performance.now();
    planned = { key, area: a, s, bed: null, error: null };
    try {
        const bed = shapeBed(a, s, Infinity),
            own = a.curves.find(c => c.id === draft.id)?.bed ?? [];
        // (a coast's sea stops at other water and chasms past its width, as its cut will: lakes.js openSea)
        planned.bed = { ...bed, depth: openSea(a, bed, () => new Set(own.map(e => e[0]))) };
    } catch (e) {
        planned.error = e.message;
    }
    planned.ms = performance.now() - t;
    return planned;
}

/** The draft's bed worked out again `ms` from now (as long as it took last time: the pointer has the rest), once. */
function planLater(ms) {
    if (planDue) return;
    planDue = setTimeout(() => {
        planDue = true;
        refreshDraw();
    }, ms);
}

/** Dots on the ground where the draft lake or coast will cut, from pale (shallow) to deep blue: how deep each sample's cut is
 *  (`{ x, y, f }`, `f` its share of the deepest), at most about 4000 of them. */
function plannedDots(a) {
    const p = plan(a);
    if (!p?.bed) return null;
    const wet = $('drawWet').checked && $('stockDrawWaterLevel').value !== '',
        level = +$('stockDrawWaterLevel').value,
        cuts = [];
    let most = 0;
    for (const [k, d] of p.bed.depth) {
        const under = a.heights[k],
            cut = under - Math.min(under, (wet ? level : under) - d);
        if (cut > 0.01) {
            cuts.push([k, cut]);
            most = Math.max(most, cut);
        }
    }
    p.most = most;
    const step = p.rough ? 1 : Math.max(1, Math.ceil(Math.sqrt(cuts.length / 4000)));
    return cuts
        .filter(([k]) => (k % a.nx) % step === 0 && Math.floor(k / a.nx) % step === 0)
        .map(([k, cut]) => ({ x: (k % a.nx) * SPACING, y: Math.floor(k / a.nx) * SPACING, f: cut / most }));
}

/** The lake's or coast's cross-section in the panel, metres across and down: a lake through its deepest (its bank's width
 *  until it has an outline), a coast from its shore out to sea. */
function showProfile(a) {
    const view = $('drawProfileView');
    if (!view) return;
    view.hidden = kind !== 'lake' && kind !== 'coast';
    if (view.hidden) return;
    const p = plan(a),
        s = shapeFields(),
        sec = shapeSection(s, p?.bed?.reach ?? null),
        W = 240,
        H = 64,
        pad = 4,
        down = d => pad + ((H - 2 * pad) * d) / s.depth;
    const pts = sec.points.map(([x, d]) => `${((x / sec.width) * W).toFixed(1)},${down(d).toFixed(1)}`);
    $('drawProfileBed').setAttribute('points', `0,${pad} ${pts.join(' ')} ${W},${pad}`);
    const across = `${Math.round(sec.width * 10) / 10} m`,
        deep = `${Math.round(Math.max(...sec.points.map(q => q[1])) * 100) / 100} m deep`;
    $('drawProfileText').textContent = p?.error
        ? `${p.error[0].toUpperCase() + p.error.slice(1)}.`
        : kind === 'coast'
          ? `Shore (left) to sea, ${across}; ${deep} at most.${p?.most ? ` Dots: the cut, ${p.most.toFixed(1)} m at the darkest.` : ''}`
          : `${p?.bed ? 'Across its deepest' : 'Across a lake twice its bank (no outline yet)'}, ${across}; ${deep}.${p?.most ? ` Dots: the cut, ${p.most.toFixed(1)} m at the darkest.` : ''}`;
}

/** Path `path` of curve `c` as the view draws it: a cliff's at the highest ground round each point (its line runs along its
 *  step, so it would show the top and the foot by turns). */
function onTop(a, c, path) {
    if (c.featureKind !== 'cliff') return path;
    const r = 0.7;
    return path.map(p => ({
        ...p,
        z: Math.max(
            ...[
                [0, 0],
                [r, 0],
                [-r, 0],
                [0, r],
                [0, -r],
            ].map(([dx, dy]) => a.groundAt(p.x + dx, p.y + dy)),
        ),
    }));
}

/** The outline of the ground the draft covers along `path`, for the view: a road's or stream's two edges; a cliff's or a forest's
 *  strip on its side (the line itself one edge of it); none round a closed outline. */
function edgesOf(path, ring, anchors) {
    if (kind === 'lake' || kind === 'waterfall') return [];
    if (kind === 'coast') {
        // (the line is its shore; its sea's far edge on the sea's side)
        const [left, right] = roadEdges(path, 2 * width());
        return [$('drawSea').value === 'left' ? left : right];
    }
    if (!sided()) return roadEdges(path, width(), curveProfile({ width: width(), depth: depth(), anchors }));
    if (ring) return [];
    const side = $('stockDrawSide').value,
        [left, right] = roadEdges(path, 2 * sideReach(side, width()));
    return side === 'left' ? [left] : side === 'right' ? [right] : [left, right];
}

/** Anchor `k`'s handles as [anchor, handle, 'in' | 'out'], for the view and to take hold of. */
function handlePairs(k) {
    if (kind === 'megalith') return [];
    const ring = closed() && draft.anchors.length >= OUTLINE_MIN,
        h = ring ? lineHandles(draft.anchors, k, true) : handlesOf(draft.anchors, k),
        p = draft.anchors[k],
        out = [];
    if (k > 0 || ring) out.push([p, h.in, 'in']);
    if (k < draft.anchors.length - 1 || ring) out.push([p, h.out, 'out']);
    return out;
}

/** The draft's anchors as a command takes them: a section only on a point inside the curve (one left at an end by taking out
 *  the points past it starts nothing). */
const sent = anchors =>
    anchors.map((p, k) => {
        if (!p.section || (k > 0 && k < anchors.length - 1)) return p;
        const { section: _, ...rest } = p;
        return rest;
    });

/** The chosen point inside the curve, whose section the panel shows: its index, or null. */
const sectionPoint = () => {
    const k = draft?.chosen;
    return k != null && k > 0 && k < draft.anchors.length - 1 ? k : null;
};

/** Shows the chosen point's section in the panel: whether it starts one, and its values (the curve's own where it has none). */
function showSection() {
    const k = SECTION_LIMITS[kind] ? sectionPoint() : null,
        stream = kind === 'stream';
    $('drawSectionRow').hidden = k === null;
    if (k === null) return;
    const v = draft.anchors[k].section;
    $('drawSection').checked = !!v;
    $('drawSectionFields').hidden = !v;
    $('drawSecDepthRow').hidden = !stream;
    $('drawSecBankRow').hidden = !(stream && $('drawWet').checked);
    $('drawSecLevelRow').hidden = !(stream && $('drawWet').checked);
    if (!v || draft.shownSection === k) return;
    // (filled in when a point is chosen, not as its fields are typed in)
    draft.shownSection = k;
    $('drawSecWidth').value = v.width ?? width();
    $('drawSecDepth').value = v.depth ?? keptDepth();
    $('drawSecBank').value = v.bank ?? 1;
    $('drawSecEase').value = v.ease ?? '';
    $('drawSecLevel').value = v.level ?? '';
}

/** The chosen point's section from the panel's fields, each kept in its range. */
function readSection() {
    const k = sectionPoint();
    if (k === null || !SECTION_LIMITS[kind]) return;
    if (!$('drawSection').checked) {
        delete draft.anchors[k].section;
        draft.shownSection = null;
    } else {
        const L = SECTION_LIMITS[kind],
            clamp = (id, [lo, hi], or) =>
                Math.min(hi, Math.max(lo, Number.isFinite(+$(id).value) && $(id).value !== '' ? +$(id).value : or));
        const was = draft.anchors[k].section;
        // (ticked: the curve's own values to start from, shown in its fields)
        if (!was) {
            draft.anchors[k].section = kind === 'stream' ? { width: width(), depth: keptDepth() } : { width: width() };
            draft.shownSection = null;
        } else {
            const v = { width: clamp('drawSecWidth', L.width, was.width ?? width()) };
            if (kind === 'stream') {
                v.depth = clamp('drawSecDepth', L.depth, was.depth ?? keptDepth());
                if ($('drawWet').checked) v.bank = clamp('drawSecBank', L.bank, was.bank ?? 1);
                else if (was.bank != null) v.bank = was.bank;
                if ($('drawWet').checked && $('drawSecLevel').value !== '') v.level = clamp('drawSecLevel', L.level, 0);
            }
            if ($('drawSecEase').value !== '') v.ease = clamp('drawSecEase', [0, EASE_MAX], 0);
            draft.anchors[k].section = v;
        }
    }
    refreshDraw();
}

// FUTURE FEATURE (pending-change summary): extend this display hook to describe the active draft's
// actual edits, not merely that it is open. Compare the normalized candidate against the same
// committed curve/bridge snapshot used by Apply (new draft vs existing ID); summarize changed
// anchors/sections, dimensions, material and water/profile settings. An unchanged open draft says
// "No changes yet". Do not invent a second draft, apply action or undo history; keep refresh cheap
// enough for dragging, and preserve cancellation. If multiple independent drafts become supported,
// derive the list from their real command/transaction owners rather than from DOM controls.
function showButtons() {
    const pending = ctx?.tool() === 'draw' && drawPending();
    $('drawButtons').hidden = !pending;
    $('drawPendingSummary').textContent = pending ?
        `${kind === 'bridge' ? (openBridgeId() == null ? 'New bridge' : `Bridge ${openBridgeId()}`) : (draft?.id == null ? `New ${noun()}` : `${noun()[0].toUpperCase() + noun().slice(1)} ${draft.id}`)} · Enter applies · Esc cancels` : '';
    showSection();
    if (kind === 'bridge') {
        $('drawApply').disabled = !bridgeOpen();
        $('drawApply').title = 'Build the bridge (Enter)';
        $('drawCancel').disabled = !bridgeOpen();
        $('drawDelete').hidden = openBridgeId() == null;
        $('drawDelete').textContent = 'Delete bridge';
        $('drawOwnRow').hidden = true;
        $('palette').classList.toggle('draw-stream', ctx?.tool() === 'draw');
    }
    const n = draft?.anchors.length ?? 0,
        _stream = kind === 'stream',
        forest = kind === 'forest-edge';
    const stone = kind === 'megalith';
    if (kind === 'bridge') {
        showFields(kind);
        steadyFields();
        showKinds();
        return;
    }
    const placement = stone ? stonePlan(ctx?.area()) : null;
    $('drawApply').disabled = stone ? !placement.points || !$('drawStoneBlueprint').value : n < (closed() ? OUTLINE_MIN : 2);
    if (stone) $('drawStoneFit').textContent = placement.error ?? (placement.points ? `${placement.points.length} stone positions` : '');
    $('drawApply').title = {
        road: 'Paint the road',
        stream: 'Cut the stream',
        lake: 'Cut the lake',
        coast: 'Cut the coast',
        cliff: 'Raise the cliff',
        'forest-edge': 'Plant the trees',
        waterfall: 'Pour the waterfall',
        megalith: 'Place the stones',
    }[kind].concat(' (Enter)');
    $('drawCancel').disabled = !draft;
    $('drawDelete').hidden = draft?.id == null;
    $('drawDelete').textContent = `Delete ${noun()}`;
    // (a reopened curve keeps its own texture or mix, or a forest its trees, unless this is unticked)
    $('drawOwnRow').hidden = draft?.id == null || !(forest || (paints() && draft?.own));
    $('drawOwnWhat').textContent = forest ? 'Keep its trees' : 'Keep its texture or mix';
    $('drawOwnRow').title = forest ? "Untick to plant Scatter's mix" : 'Untick to paint it with the texture or mix chosen below';
    showFields(kind);
    $('drawFade').disabled = bedKind() && !bedPaint();
    $('drawCap').disabled = $('stockDrawProfile').value !== 'capped';
    $('drawFord').disabled = !$('stockDrawLevelGround').checked;
    $('stockDrawSide').disabled = closed();
    $('stockDrawWidth').disabled = closed();
    // (a stream is no narrower than its bed can be cut)
    $('stockDrawWidth').min = $('drawSecWidth').min = kind === 'stream' ? String(STREAM_WIDTH_MIN) : '1';
    $('stockDrawWidth').max = sided() ? String(CLIFF_WIDTH_MAX) : kind === 'coast' ? String(COAST_WIDTH_MAX) : String(ROAD_WIDTH_MAX);
    if (forest) showTrees();
    $('stockDrawWaterLevel').disabled = !$('drawWet').checked;
    $('drawWaterDepth').disabled = !$('drawWet').checked;
    $('drawWaterDepth').max = String(depth());
    $('palette').classList.toggle('draw-stream', !paints() && ctx?.tool() === 'draw');
    steadyFields();
    showKinds();
}

/** The kind buttons, the one being drawn pressed. */
function showKinds() {
    for (const [id, k] of [
        ['drawRoad', 'road'],
        ['drawStream', 'stream'],
        ['drawLake', 'lake'],
        ['drawCoast', 'coast'],
        ['drawCliff', 'cliff'],
        ['drawForest', 'forest-edge'],
        ['drawFall', 'waterfall'],
        ['drawMegalith', 'megalith'],
        ['drawBridge', 'bridge'],
    ]) {
        $(id).classList.toggle('active', kind === k);
        $(id).setAttribute('aria-pressed', String(kind === k));
    }
}

/** The rows of the Draw panel that apply to kind `k`, every other one hidden. A row that applies but waits on a tick (Water's
 *  level, a stream's soft edge) is greyed out instead, so ticking it moves nothing. */
const FIELDS = {
    road: ['drawWidthRow', 'drawFadeRow', 'drawLevelRow', 'drawFordRow', 'drawRoadNote'],
    stream: [
        'drawStreamFlow', 'drawWidthRow',
        'drawDepthRow',
        'drawWaterDepthRow',
        'drawFadeRow',
        'drawWetRow',
        'drawBedRow',
        'drawStreamNote',
        'drawStreamFit',
    ],
    lake: [
        'drawDepthRow',
        'drawBankRow',
        'drawProfileRow',
        'drawCapRow',
        'drawWaterLevelRow',
        'drawFadeRow',
        'drawWetRow',
        'drawBedRow',
        'drawLakeNote',
        'drawProfileView',
    ],
    coast: [
        'drawWidthRow',
        'drawDepthRow',
        'drawShelfRow',
        'drawSeaRow',
        'drawWaterLevelRow',
        'drawFadeRow',
        'drawWetRow',
        'drawBedRow',
        'drawCoastNote',
        'drawProfileView',
    ],
    cliff: [
        'drawWidthRow',
        'drawHeightRow',
        'drawFalloffRow',
        'drawRoughRow',
        'drawSideRow',
        'drawClosedRow',
        'drawFaceRow',
        'drawCliffNote',
    ],
    'forest-edge': ['drawWidthRow', 'drawSpacingRow', 'drawDensityRow', 'drawSideRow', 'drawClosedRow', 'drawTrees', 'drawForestNote'],
    waterfall: ['drawFallHeightRow', 'drawFallSoundRow', 'drawFallNote'],
    megalith: ['drawStoneFields'],
    bridge: ['drawBridgeFields', 'drawBridgeNote'],
};
const ALL_FIELDS = [...new Set(Object.values(FIELDS).flat())];

function showFields(k) {
    const on = new Set(FIELDS[k]);
    for (const id of ALL_FIELDS) $(id).hidden = !on.has(id);
    $('drawStreamFlow').hidden = k !== 'stream' || !streamFlowQA();
    const flow = k === 'stream' && flowSettings();
    $('drawFlowSettings').hidden = !flow;
    if (flow) {
        $('drawWetRow').hidden = true;
        $('drawWaterLevelRow').hidden = true;
        $('drawSecBankRow').hidden = true;
        $('drawSecLevelRow').hidden = true;
    }
}

/** Holds the Draw box's fields at the height of the tallest kind's, so its buttons and the texture list below don't move when
 *  the kind does. Measured (four layouts) once the panel is laid out, and again when its width or font changes: not on every
 *  pointer move, which refreshes the panel too. */
let tallest = 0;
function steadyFields(again = false) {
    const box = $('drawFields');
    if (!box.offsetParent) return;
    if (again || !tallest) {
        box.style.minHeight = '';
        tallest = 0;
        for (const k of Object.keys(FIELDS)) {
            showFields(k);
            tallest = Math.max(tallest, box.getBoundingClientRect().height);
        }
        showFields(kind);
    }
    box.style.minHeight = `${tallest}px`;
}

/** The trees a forest edge will plant, as the Draw panel says them: the reopened forest's own, or Scatter's mix. */
function showTrees() {
    const own = draft?.id != null && $('drawOwn').checked ? draft.own?.models : null;
    const names = own ? own.map(m => m.model) : [...scatterMix.keys()];
    $('drawTrees').textContent = names.length
        ? `Trees: ${names.map(m => models.nameOf(m)).join(', ')}${own ? ' (its own)' : ' (Scatter’s mix)'}.`
        : 'No trees yet: pick them in Scatter (its mix, sizes and shares), then come back.';
}

/** Draws `k` (a curve kind) from now on; a curve under way of another kind is dropped. */
function setKind(k) {
    if (k === kind) return;
    if (draft) cancelDraw();
    closeBridge();
    kind = k;
    refreshDraw();
    showButtons();
}

/** The lowest ground along the draft's line and round its ends (a bank's width and a metre out), to the 10 cm below: a
 *  stream's first level, which doesn't spill at its low end where the slope runs on down past it. */
function lowestGround(a) {
    if (!draft || draft.anchors.length < (closed() ? OUTLINE_MIN : 2)) return null;
    if (kind === 'stream') return lowestDryGround(a, linePath(draft.anchors, false), width(), ownStream(a));
    const path = linePath(draft.anchors, closed()),
        reach = kind === 'coast' ? 1 : width() / 2 + 1,
        round = [];
    // (a lake's shore goes round: it has no ends)
    for (const p of kind === 'lake' ? [] : [path[0], path.at(-1)])
        for (let k = 0; k < 16; k++)
            for (const r of [reach / 2, reach]) {
                const q = { x: p.x + r * Math.cos((k * Math.PI) / 8), y: p.y + r * Math.sin((k * Math.PI) / 8) };
                if (q.x >= 0 && q.y >= 0 && q.x <= a.sizeX && q.y <= a.sizeY) round.push(q);
            }
    return Math.floor(Math.min(...[...path, ...round].map(p => a.groundAt(p.x, p.y))) * 10) / 10;
}

/** The saved stream open in Draw, or null. */
const ownStream = a => (draft?.id != null && a.curves.find(c => c.id === draft.id)) || null;

/** Drops the curve under way; a saved road being reshaped stays as it was. */
export function cancelDraw() {
    closeBridge();
    draft = null;
    drag = null;
    hover = null;
    refreshDraw();
}

/** Enters the existing sectioned Stream authoring surface from Draw → Stream. */
export function openDirectionalStream() {
    if (!streamFlowQA()) return;
    cancelDraw();
    setKind('stream');
    setFlowSettings({ material: 'water', rate: 1, minGrade: FLOW_MATERIALS.water.minGrade, reverse: false, end: 'outlet' });
    refreshDraw();
    $('drawFlowMaterial').focus();
}

/** Wires the Draw panel. `c`: strokes.js's ctx; `paintSource()`: what Paint paints now. */
export function initDrawTool(c, paintSource) {
    ctx = c;
    source = paintSource;
    $('drawApply').onclick = apply;
    $('drawCancel').onclick = () => {
        cancelDraw();
        say('');
    };
    $('drawDelete').onclick = remove;
    // (measured again when the panel is shown, or its width changes the fields' wrapping)
    let boxWidth = 0;
    if (globalThis.ResizeObserver)
        new ResizeObserver(([e]) => {
            const w = Math.round(e.contentRect.width);
            if (w === boxWidth) return;
            boxWidth = w;
            steadyFields(true);
        }).observe($('drawBox'));
    document.fonts?.ready.then(() => steadyFields(true));
    $('stockDrawWidth').oninput = refreshDraw;
    for (const id of ['drawDepth', 'drawBank', 'drawShelf', 'drawCap', 'stockDrawWaterLevel', 'drawWaterDepth']) $(id).oninput = refreshDraw;
    for (const id of ['stockDrawProfile', 'drawSea']) $(id).onchange = refreshDraw;
    $('drawFade').oninput = refreshDraw;
    $('drawBed').onchange = showButtons;
    $('stockDrawLevelGround').onchange = showButtons;
    $('drawSection').onchange = readSection;
    for (const id of ['drawSecWidth', 'drawSecDepth', 'drawSecBank', 'drawSecEase', 'drawSecLevel']) $(id).oninput = readSection;
    // (Enter and Escape in the panel's own fields apply and drop too: the editor's keys pass over a field being typed in)
    $('drawBox').addEventListener('keydown', e => {
        if (!e.target.matches('input') || (e.key !== 'Enter' && e.key !== 'Escape')) return;
        e.preventDefault();
        if (e.key === 'Enter') apply();
        else {
            cancelDraw();
            say('');
        }
    });
    $('drawRoad').onclick = () => setKind('road');
    $('drawStream').onclick = () => setKind('stream');
    $('drawFlowMaterial').onchange = () => {
        const profile = FLOW_MATERIALS[$('drawFlowMaterial').value];
        if (profile) $('drawFlowGrade').value = profile.minGrade * 100;
        refreshDraw();
    };
    for (const id of ['drawFlowRate', 'drawFlowGrade', 'drawFlowDirection', 'drawFlowEnd']) $(id).oninput = refreshDraw;
    $('drawLake').onclick = () => setKind('lake');
    $('drawCoast').onclick = () => setKind('coast');
    $('drawCliff').onclick = () => setKind('cliff');
    $('drawForest').onclick = () => setKind('forest-edge');
    $('drawFall').onclick = () => setKind('waterfall');
    $('drawMegalith').onclick = () => {
        setKind('megalith');
        if (!$('drawStoneBlueprint').options.length) findStoneBlueprints();
    };
    $('drawBridge').onclick = () => {
        setKind('bridge');
        loadBridgeKits();
    };
    initBridgeTool({ area: () => ctx.area(), view: ctx.view, refresh: refreshDraw, readOnly: () => ctx.readOnly?.() });
    $('drawStoneFind').onclick = findStoneBlueprints;
    $('drawStoneQuery').addEventListener('keydown', e => {
        if (e.key !== 'Enter') return;
        e.preventDefault();
        e.stopPropagation();
        findStoneBlueprints();
    });
    $('drawStoneCount').max = String(MEGALITH_MAX);
    $('drawStoneCount').oninput = $('drawStoneBlueprint').onchange = refreshDraw;
    $('stockDrawSide').onchange = refreshDraw;
    $('drawClosed').onchange = () => {
        refreshDraw();
        showButtons();
    };
    $('drawFace').onchange = showButtons;
    $('drawOwn').onchange = showButtons;
    $('drawWet').onchange = () => {
        // (a first level from the ground under the line, once there is one)
        if ($('drawWet').checked && kind !== 'stream' && $('stockDrawWaterLevel').value === '') {
            const l = lowestGround(ctx.area());
            if (l !== null) $('stockDrawWaterLevel').value = l;
        }
        showButtons();
    };
    showButtons();
}

/** The road or stream whose middle line passes nearest ground point `p`, within its half width and a metre; else whose drawn
 *  line passes within GRAB_PX of the pointer (`e`): a stream's bed can lie below the bank the pointer meets first. Or null. */
function curveAt(a, p, e) {
    return opening ?? groundCurveAt(a, p) ?? screenCurveAt(a, e);
}

/** The saved curve openCurve opens, in place of the one under the pointer. */
let opening = null;
/** Opens saved curve `id` as a click on it does (the Select tool's Open). False when the area has none of that id. */
export function openCurve(id) {
    const c = ctx.area()?.curves.find(x => x.id === id);
    // (one in a hidden or locked layer can't be picked)
    if (!c || !itemFree(ctx.area(), `curve:${c.id}`)) return false;
    draft = null;
    opening = c;
    try {
        drawDown({ clientX: Number.NaN, clientY: Number.NaN }, { x: c.anchors[0].x, y: c.anchors[0].y });
    } finally {
        opening = null;
    }
    return true;
}

function screenCurveAt(a, e) {
    let best = null,
        near = GRAB_PX;
    for (const c of pickableCurves(a))
        for (const q of curveLine(c)) {
            const s = ctx.view.screenAt(q.x, q.y),
                d = s ? Math.hypot(s.x - e.clientX, s.y - e.clientY) : Infinity;
            if (d <= near) {
                near = d;
                best = c;
            }
        }
    return best;
}

function groundCurveAt(a, p) {
    let best = null,
        near = Infinity;
    for (const c of pickableCurves(a)) {
        // (a cliff, forest edge, lake or coast by its line: its strip may lie wide to one side)
        const reach = (c.featureKind === 'road' || c.featureKind === 'stream') && !c.shape ? widest(c) / 2 + 1 : 1.5;
        for (const q of curveLine(c)) {
            const d = Math.hypot(q.x - p.x, q.y - p.y);
            if (d <= reach && d < near) {
                near = d;
                best = c;
            }
        }
    }
    return best;
}

/** The anchor or handle of the draft within GRAB_PX of the pointer, as a drag, or null. */
function grab(e) {
    const close = q => {
        const s = ctx.view.screenAt(q.x, q.y);
        return s && Math.hypot(s.x - e.clientX, s.y - e.clientY) <= GRAB_PX;
    };
    for (let k = 0; k < draft.anchors.length; k++) if (close(draft.anchors[k])) return { kind: 'anchor', k };
    if (draft.anchors.length < 2) return null;
    for (let k = 0; k < draft.anchors.length; k++) for (const [, h, kind] of handlePairs(k)) if (close(h)) return { kind, k };
    return null;
}

/** A press on the ground at `p` in the Draw tool. Whether the pointer should be kept until it comes up. */
export function drawDown(e, p) {
    if (kind === 'bridge') return bridgeDown(e, p);
    const a = ctx.area();
    if (draft && draft.area !== a) draft = null;
    if (kind === 'megalith') {
        draft ??= { area: a, id: null, anchors: [], chosen: null };
        drag = grab(e);
        if (!drag) {
            if (draft.anchors.length === 2) {
                say('Drag the centre or rim to adjust the circle. Enter places the stones.');
                return false;
            }
            draft.anchors.push(spot(p));
            drag = { kind: 'anchor', k: draft.anchors.length - 1 };
        }
        draft.chosen = drag.k;
        refreshDraw();
        say(draft.anchors.length === 1 ? 'Click the rim to set the radius.' : 'Drag either point to adjust. Enter places the stones.');
        return true;
    }
    if (draft) {
        drag = grab(e);
        if (drag) {
            draft.chosen = drag.k;
            return true;
        }
        // A click on the curve puts a point in it there.
        const ring = closed() && draft.anchors.length >= OUTLINE_MIN,
            near = draft.anchors.length > 1 ? nearestOnCurve(ring ? [...draft.anchors, draft.anchors[0]] : draft.anchors, p) : null;
        if (near && near.distance <= Math.max(1, sided() ? 1 : width() / 2)) {
            if (draft.anchors.length >= ANCHORS_MAX) {
                say(`A ${noun()} has at most ${ANCHORS_MAX} points.`);
                return false;
            }
            draft.anchors.splice(near.k + 1, 0, spot(near.at));
            draft.chosen = near.k + 1;
            drag = { kind: 'anchor', k: near.k + 1 };
            refreshDraw();
            hint();
            return true;
        }
    } else {
        const c = curveAt(a, p, e);
        if (c) {
            kind = c.shape ?? c.featureKind;
            const own = c.models
                ? { models: c.models, min: c.min, max: c.max, solid: !!c.solid, steep: !!c.steep }
                : c.mix
                  ? { mix: c.mix }
                  : c.texture
                    ? { texture: c.texture }
                    : null;
            draft = { area: a, id: c.id, anchors: structuredClone(c.anchors), own, chosen: null, seed: c.seed };
            if (c.width !== undefined) $('stockDrawWidth').value = c.width;
            $('drawFade').value = c.fade ?? 0;
            if (sided()) {
                $('drawClosed').checked = !!c.closed;
                if (c.side) $('stockDrawSide').value = c.side;
            }
            if (kind === 'cliff') {
                $('stockDrawHeight').value = c.height;
                $('drawFalloff').value = c.falloff ?? '';
                $('drawRough').value = c.rough ?? 1;
                $('drawFace').checked = !!own;
            }
            if (kind === 'forest-edge') {
                $('drawSpacing').value = c.spacing;
                $('stockDrawDensity').value = c.density;
            }
            if (kind === 'waterfall') {
                $('drawFallHeight').value = c.height ?? '';
                $('drawFallSound').checked = c.sound !== false;
            }
            if (kind === 'road') {
                $('stockDrawLevelGround').checked = !!c.level;
                $('drawFord').checked = !!c.ford;
            }
            $('drawOwn').checked = true;
            if (kind === 'stream') {
                draft.storedFlow = c.flow;
                setFlowSettings(c.flow);
            }
            if (bedKind()) {
                $('drawDepth').value = c.depth;
                $('drawWet').checked = c.level !== undefined;
                if (c.level !== undefined) $('stockDrawWaterLevel').value = Math.round(c.level * 1000) / 1000;
                // (a wet stream's bed depth worked back from its level and the ground it was cut into)
                const low = kind === 'stream' && c.level !== undefined ? lowestGround(a) : null;
                if (low !== null) {
                    const d = streamDepths(low, c);
                    $('drawDepth').value = d.depth;
                    $('drawWaterDepth').value = d.water < d.depth ? d.water : '';
                }
                $('drawBed').checked = !!own;
            }
            if (kind === 'lake') {
                $('drawBank').value = c.bank;
                $('stockDrawProfile').value = c.profile ?? 'bell';
                if (c.cap != null) $('drawCap').value = c.cap;
            }
            if (kind === 'coast') {
                $('drawShelf').value = c.bank;
                $('drawSea').value = c.sea;
            }
            refreshDraw();
            showButtons();
            say(
                `${noun()[0].toUpperCase() + noun().slice(1)} ${c.id} is open: drag its points and handles, click on it to put a point in, past its end to add one. Backspace takes the chosen point out; Enter applies, Escape leaves it as it was, Delete removes the ${noun()}.`,
            );
            return false;
        }
    }
    draft ??= { area: a, id: null, anchors: [], own: null, chosen: null, seed: null };
    if (draft.anchors.length >= ANCHORS_MAX) {
        say(`A ${noun()} has at most ${ANCHORS_MAX} anchors: press Enter to apply it.`);
        return false;
    }
    draft.anchors.push(spot(p));
    draft.chosen = null;
    drag = { kind: 'pull', k: draft.anchors.length - 1 };
    refreshDraw();
    hint();
    return true;
}

function hint() {
    if (kind === 'megalith') {
        say('Click the rim to set the radius. Escape cancels.');
        return;
    }
    const n = draft.anchors.length;
    if (n < (closed() ? OUTLINE_MIN : 2)) say(`Click the next point of the ${noun()} (drag as you click to curve it). Escape removes the last new point.`);
    else
        say(
            `${n} points, ${Math.round(pathLength(linePath(draft.anchors, closed())))} m. Enter applies it; click on it to put a point in; Backspace takes ${draft.chosen != null ? 'the chosen' : 'the last'} point out; Escape removes the last new point.`,
        );
}

/** The pointer moved to ground point `p` (null: off the ground), with event `e`. */
export function drawMove(p, e) {
    if (kind === 'bridge') {
        bridgeMove(p, e);
        return;
    }
    if (!draft || !p) return;
    if (!drag) {
        hover = draft.anchors.length ? spot(p) : null;
        refreshDraw();
        return;
    }
    const at = draft.anchors[drag.k],
        off = { x: metres(p.x - at.x), y: metres(p.y - at.y) };
    if (drag.kind === 'anchor') Object.assign(at, spot(p));
    else if (drag.kind === 'pull') {
        if (Math.hypot(off.x, off.y) < PULL) return;
        at.out = off;
        at.in = { x: -off.x, y: -off.y };
    } else {
        // (the other handle mirrors it, so the curve stays smooth through the anchor)
        const other = drag.kind === 'in' ? 'out' : 'in';
        at[drag.kind] = off;
        at[other] = { x: -off.x, y: -off.y };
    }
    refreshDraw();
}

/** The open bridge's handles (Draw > Bridge), or null in another of Draw's kinds or out of Draw. */
export const drawHandles = () => (ctx?.tool() === 'draw' && kind === 'bridge' ? bridgeHandles() : null);

/** Each frame: the open bridge's handles follow it, with Draw > Bridge; out of it, they go. */
export function drawFrame() {
    if (ctx) bridgeFrame3d(ctx.tool() === 'draw' && kind === 'bridge');
}

/** The pointer came up. Whether the Draw tool held it. */
export function drawUp() {
    if (kind === 'bridge') return bridgeUp();
    if (!drag) return false;
    drag = null;
    refreshDraw();
    return true;
}

/** Enter, Backspace, Delete and Escape while a curve is being drawn. Whether `e` was one of them. */
export function drawKey(e) {
    if (kind === 'bridge') return bridgeKey(e);
    if (!draft || e.ctrlKey || e.metaKey || e.altKey) return false;
    if (e.key === 'Enter') apply();
    else if (e.key === 'Escape') {
        if (e.repeat) return true;
        // For a new curve, back out one placement. Editing an existing curve
        // still has the original discard-draft behavior.
        if (draft.id == null && draft.anchors.length) {
            draft.anchors.pop();
            draft.chosen = null;
            drag = null;
            if (draft.anchors.length) {
                refreshDraw();
                hint();
            } else {
                cancelDraw();
                say('Last point removed. Click to start again.');
            }
        } else {
            cancelDraw();
            say('');
        }
    } else if (e.key === 'Backspace') {
        // (an open curve keeps two points: Delete takes it)
        if (draft.id != null && draft.anchors.length <= (closed() ? OUTLINE_MIN : ANCHORS_MIN)) {
            say(`A ${noun()} keeps ${closed() ? OUTLINE_MIN : ANCHORS_MIN} points at least: Delete removes the ${noun()}.`);
            return true;
        }
        draft.anchors.splice(draft.chosen ?? draft.anchors.length - 1, 1);
        draft.chosen = null;
        if (!draft.anchors.length) cancelDraw();
        else {
            refreshDraw();
            hint();
        }
    } else if (e.key === 'Delete' && draft.id != null) remove();
    else return false;
    return true;
}

/** Applies the draft as one edit: a new road or stream, or the open one redrawn. */
function apply() {
    if (kind === 'bridge') {
        applyBridge();
        return;
    }
    if (!draft || draft.anchors.length < (closed() ? OUTLINE_MIN : 2)) return;
    if (kind === 'megalith') {
        applyStoneCircle();
        return;
    }
    if (bedKind()) {
        applyStream();
        return;
    }
    if (kind === 'cliff') {
        applyCliff();
        return;
    }
    if (kind === 'forest-edge') {
        applyForest();
        return;
    }
    if (kind === 'waterfall') {
        applyFall();
        return;
    }
    const a = ctx.area();
    const src = draft.id != null && $('drawOwn').checked ? draft.own : source();
    if (src.error) {
        say(src.error);
        return;
    }
    const cmd = {
        type: 'curve',
        featureKind: 'road',
        anchors: sent(draft.anchors),
        width: width(),
        ...(src.mix ? { mix: src.mix } : { texture: src.texture }),
        ...(fade() > 0 && { fade: fade() }),
        ...($('stockDrawLevelGround').checked && { level: true }),
        ...($('stockDrawLevelGround').checked && $('drawFord').checked && { ford: true }),
        ...(draft.id != null && { id: draft.id }),
    };
    let r;
    try {
        r = edit(a, cmd);
    } catch (err) {
        say(`The road wasn't drawn: ${err.message}`);
        return;
    }
    const was = draft.id;
    draft = null;
    hover = null;
    shown(r);
    ctx.view.syncPalette();
    saveSoon();
    refreshDraw();
    say(`${was != null ? `Road ${was} redrawn` : `Road ${r.curve} drawn`}. Click it to change it again; Ctrl+Z takes it back.`);
}

let stoneSearch = 0;

async function findStoneBlueprints() {
    const find = ++stoneSearch;
    const box = $('drawStoneBlueprint');
    const status = $('drawStoneResults');
    const query = $('drawStoneQuery').value.trim();
    box.replaceChildren();
    status.textContent = 'Finding placeables…';
    showButtons();
    try {
        const response = await api(`/api/blueprints?kind=placeable&q=${encodeURIComponent(query)}&limit=60`);
        if (!response.ok) throw new Error('Search failed. Try again.');
        const { blueprints = [] } = await json(response);
        if (find !== stoneSearch) return;
        box.replaceChildren(...blueprints.map(b => el('option', { value: b.resref, textContent: b.name || b.resref })));
        status.textContent = blueprints.length ? '' : 'No placeables found. Try a different search.';
    } catch (error) {
        if (find === stoneSearch) status.textContent = error.message;
    } finally {
        if (find === stoneSearch && kind === 'megalith') showButtons();
    }
}

function stoneDraft() {
    const [centre, rim] = draft.anchors;
    return { centre, rim, count: +$('drawStoneCount').value };
}

function stonePlan(area) {
    if (!area || draft?.anchors.length !== 2) return {};
    try {
        return { points: planStoneCircle(area, stoneDraft()) };
    } catch (error) {
        return { error: error.message };
    }
}

function applyStoneCircle() {
    const blueprint = $('drawStoneBlueprint').value;
    if (!blueprint) {
        say('Choose a placeable for the stones.');
        return;
    }
    const option = $('drawStoneBlueprint').selectedOptions[0],
        label = option && option.textContent !== blueprint ? option.textContent : undefined;
    try {
        const r = edit(ctx.area(), { type: 'megalith', blueprint, label, groupId: newGroupId(), ...stoneDraft() });
        draft = null;
        hover = null;
        // (Placeables aren't in the default Show list: the stones would vanish once placed.)
        ctx.thingsTool.setShown('placeable', true);
        const shown = document.querySelector('#menuShow input[data-kind="placeable"]');
        if (shown && !shown.checked) {
            shown.checked = true;
            shown.dispatchEvent(new Event('change'));
        }
        ctx.thingsTool.refreshAll();
        saveSoon();
        refreshDraw();
        say(`Placed ${r.added.length} stones as one editable group. Ctrl+Z takes it back.`);
    } catch (error) {
        say(error.message);
    }
}

const dropLevel = ({ level: _, ...rest }) => rest;

/** Cuts the draft stream as one edit: a new one, or the open one cut anew. */
function applyStream() {
    const a = ctx.area();
    const flow = flowSettings();
    if (flow && !validFlowSettings(flow)) {
        say('Set a positive source rate and a valid minimum incline.');
        return;
    }
    const wet = !flow && $('drawWet').checked,
        stream = kind === 'stream';
    // (a lake's or coast's water at the level given; a stream's in its bed, the depth given)
    if (wet && !stream && $('stockDrawWaterLevel').value === '') $('stockDrawWaterLevel').value = lowestGround(a);
    const low = wet && stream ? lowestGround(a) : null,
        held = !wet ? null : stream ? (low === null ? null : wetStream(low, depth(), waterDepth())) : { level: +$('stockDrawWaterLevel').value };
    if (wet && stream && !held) {
        say('The stream runs only through other water: it has no ground of its own to hold its water in.');
        return;
    }
    if (wet && !Number.isFinite(held.level)) {
        say('Give the water a level, in metres.');
        return;
    }
    const src = !bedPaint() ? null : draft.id != null && draft.own && $('drawOwn').checked ? draft.own : source();
    if (src?.error) {
        say(src.error);
        return;
    }
    const cmd = {
        type: 'curve',
        featureKind: 'stream',
        // (a dry stream holds no water: its sections' levels are left out)
        anchors: wet
            ? sent(draft.anchors)
            : sent(draft.anchors).map(p => (p.section?.level == null ? p : { ...p, section: dropLevel(p.section) })),
        ...(kind === 'stream' ? { width: roadWidth(), depth: held?.depth ?? depth() } : shapeFields()),
        ...(held && { level: held.level }),
        ...(flow && { flow }),
        ...(src && (src.mix ? { mix: src.mix } : { texture: src.texture })),
        ...(src && fade() > 0 && { fade: fade() }),
        ...(draft.id != null && { id: draft.id }),
    };
    let r;
    const Noun = noun()[0].toUpperCase() + noun().slice(1);
    try {
        r = edit(a, cmd);
    } catch (err) {
        say(`The ${noun()} wasn't cut: ${err.message}.`);
        return;
    }
    const was = draft.id;
    draft = null;
    hover = null;
    ctx.view.markDirty(r.rect);
    // (a road over it may level again past the area's edge)
    if (r.band) ctx.view.markBand();
    if (src) ctx.view.syncPalette();
    showWater(r.wet);
    if (r.objects) ctx.view.syncObjects();
    saveSoon();
    refreshDraw();
    say(`${was != null ? `${Noun} ${was} cut anew` : `${Noun} ${r.curve} cut`}. Click it to change it again; Ctrl+Z takes it back.`);
}

function remove() {
    if (kind === 'bridge') {
        removeBridge();
        return;
    }
    if (draft?.id == null) return;
    const a = ctx.area(),
        id = draft.id,
        c = a.curves.find(q => q.id === id),
        was = c?.featureKind,
        what = c?.shape ?? was;
    const r = edit(a, { type: 'curveRemove', id });
    draft = null;
    if (was === 'stream') {
        ctx.view.markDirty(r.rect, true);
        if (r.band) ctx.view.markBand();
        showWater(r.wet);
        if (r.objects) ctx.view.syncObjects();
    } else if (was === 'forest-edge') showObjects(r);
    else if (was === 'waterfall') ctx.view.syncFalls?.();
    else shown(r);
    saveSoon();
    refreshDraw();
    say(
        {
            stream: `Stream ${id} removed: the ground it cut and painted is back, but where you changed it since. Ctrl+Z takes it back.`,
            lake: `Lake ${id} removed: the ground it cut and painted is back, but where you changed it since. Ctrl+Z takes it back.`,
            coast: `Coast ${id} removed: the ground it cut and painted is back, but where you changed it since. Ctrl+Z takes it back.`,
            road: `Road ${id} removed: the ground under it is back, but where it was painted over. Ctrl+Z takes it back.`,
            cliff: `Cliff ${id} removed: the ground under it is back, but where you changed it since. Ctrl+Z takes it back.`,
            'forest-edge': `Forest edge ${id} removed with its trees, but those you moved or changed: they stay. Ctrl+Z takes it back.`,
            waterfall: `Waterfall ${id} removed. Ctrl+Z takes it back.`,
        }[what],
    );
}

/** Raises the draft cliff as one edit: a new one, or the open one raised anew. */
function applyCliff() {
    const a = ctx.area();
    const src = !bedPaint() ? null : draft.id != null && draft.own && $('drawOwn').checked ? draft.own : source();
    if (src?.error) {
        say(src.error);
        return;
    }
    const height = clampTo(+$('stockDrawHeight').value, -CLIFF_HEIGHT_MAX, CLIFF_HEIGHT_MAX, 4),
        // (empty: the cliff's own, from its height)
        falloff = $('drawFalloff').value.trim() === '' ? null : clampTo(+$('drawFalloff').value, 0, CLIFF_FALLOFF_MAX, 0),
        rough = $('drawRough').value.trim() === '' ? 1 : clampTo(+$('drawRough').value, 0, 1, 1);
    const cmd = {
        type: 'curve',
        featureKind: 'cliff',
        anchors: draft.anchors,
        height,
        ...(closed() ? { closed: true } : { side: $('stockDrawSide').value, width: width() }),
        ...(falloff != null && { falloff }),
        rough,
        ...(src && (src.mix ? { mix: src.mix } : { texture: src.texture })),
        ...(draft.id != null && { id: draft.id }),
    };
    let r;
    try {
        r = edit(a, cmd);
    } catch (err) {
        say(`The cliff wasn't raised: ${err.message}.`);
        return;
    }
    const was = draft.id;
    draft = null;
    hover = null;
    shown(r);
    if (src) ctx.view.syncPalette();
    saveSoon();
    refreshDraw();
    say(
        `${was != null ? `Cliff ${was} raised anew` : `Cliff ${r.curve} raised`}. Click its line to change it again; Ctrl+Z takes it back.`,
    );
}

/** Plants the draft forest edge as one edit: a new one, or the open one planted anew. Its trees are its own (Keep its trees) or
 *  Scatter's mix, read (each model's footprint) before the edit. */
async function applyForest() {
    const a = ctx.area(),
        d = draft;
    const own = d.id != null && $('drawOwn').checked ? d.own : null;
    let trees;
    if (own) trees = own;
    else {
        if (!scatterMix.size) {
            say('Pick the trees in Scatter first: its mix, shares and sizes are the forest’s.');
            return;
        }
        const flats = (
            await Promise.all(
                [...scatterMix.keys()].map(m =>
                    models.flat(m).then(
                        f => [m, f],
                        () => null,
                    ),
                ),
            )
        ).filter(Boolean);
        const sc = scatterCommand(false, flats, 0);
        trees = { models: sc.models, min: sc.min, max: sc.max, solid: sc.solid, steep: sc.steep };
    }
    // (the draft may have been dropped or changed area while the models were read)
    if (draft !== d || ctx.area() !== a) return;
    const cmd = {
        type: 'curve',
        featureKind: 'forest-edge',
        anchors: d.anchors,
        ...(closed() ? { closed: true } : { side: $('stockDrawSide').value, width: width() }),
        spacing: clampTo(+$('drawSpacing').value, FOREST_SPACING_MIN, FOREST_SPACING_MAX, 4),
        density: clampTo(+$('stockDrawDensity').value, 0, 1, 0.6),
        seed: d.seed ?? newSeed(),
        models: trees.models,
        min: trees.min,
        max: trees.max,
        ...(trees.solid && { solid: true }),
        ...(trees.steep && { steep: true }),
        ...(d.id != null && { id: d.id }),
    };
    let r;
    try {
        r = edit(a, cmd);
    } catch (err) {
        say(`The forest edge wasn't planted: ${err.message}.`);
        return;
    }
    const was = d.id;
    draft = null;
    hover = null;
    showObjects(r);
    saveSoon();
    refreshDraw();
    say(
        `${was != null ? `Forest edge ${was} planted anew` : `Forest edge ${r.curve} planted`}: ${r.added.length} trees. Click its line to change it again; Ctrl+Z takes it back.`,
    );
}

/** Pours the draft waterfall as one edit: a new one, or the open one again. */
function applyFall() {
    const a = ctx.area(),
        height = clampTo(+$('drawFallHeight').value, 0, FALL_HEIGHT_MAX, 0);
    const cmd = {
        type: 'curve',
        featureKind: 'waterfall',
        anchors: draft.anchors.map(({ section: _, ...p }) => p),
        ...(height > 0 && { height }),
        ...(!$('drawFallSound').checked && { sound: false }),
        ...(draft.id != null && { id: draft.id }),
    };
    let r;
    try {
        r = edit(a, cmd);
    } catch (err) {
        say(`The waterfall wasn't poured: ${err.message}.`);
        return;
    }
    const was = draft.id;
    draft = null;
    hover = null;
    ctx.view.syncFalls?.();
    saveSoon();
    refreshDraw();
    say(
        `${was != null ? `Waterfall ${was} poured anew` : `Waterfall ${r.curve} poured`}: it shows in the export. Click its line to change it; Ctrl+Z takes it back.`,
    );
}

/** Shows the objects a forest edge's edit placed and took away. */
function showObjects(r) {
    for (const o of r.added ?? []) ctx.view.addObject(o);
    if (r.removed?.length) ctx.view.removeObjects(new Set(r.removed));
}

/** Shows what a road's edit changed: its paint, its heights (and the water over them), and the band past the edge. */
function shown(r) {
    ctx.view.markDirty(r.rect, !!r.heights);
    if (r.band) ctx.view.markBand();
    if (r.heights && ctx.area().water.length) showWater(r.wet);
    if (r.objects) ctx.view.syncObjects();
}
