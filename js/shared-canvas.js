// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

import { curveLayer, identityEditable } from './authoring-tools.js';
import { Area } from './area.js';
import { CanvasDocument } from './canvas-document.js';
import { ParticipantHistory } from './participant-history.js';
import { isWaterfallCommand, requireWaterfallRevision } from './shared-waterfalls.js';
import { initFinuxLegacyPurge } from './legacy-purge-ui.js';
import { assertLegacyPurgeAccess } from './legacy-purge.js';
import { captureGroup, groupPose, translateCapturedGroup } from './persistent-groups.js';
import { shared } from './canvas-state.js';
import { initCanvasChat } from './canvas-chat.js';
import { ParticipantView, validCamera } from './participant-view.js';
import { bindings, textFocus } from './keybindings.js';
import { keyBelongsTo } from './keys.js';
import { api, failure } from './api.js';
import { $, say, store } from './dom.js';
import { flushSave } from './save.js';
import { sendArea } from './export.js';
import { live } from './live.js';
import { mapFile, rememberMap } from './canvas-files.js';
import { savedWallPreviews } from './saved-wall-previews.js';
import { paintCurveEditor } from './paint-curve-editor.js';
import { selectSpines, roadSpines, nativeSpines, waterHandles, palisadeSpineFor, drawFenceTarget } from './select-spines.js';
import { angularCedarOwnsThing } from './cedar-rail-fence.js';
import { selectObjects } from './select-objects.js';
import { selectPointerStyle } from './select-feedback.js';
import { bindTimedBrushRelease, canvasInput } from './canvas-input.js';
import { ask } from './ask.js';
import { reshapeHandle } from './reshape-handle.js';
import { models, groundUnder, appearanceOf, selectObject, transformer } from './place.js';

/** Personal editor shared mode: HTTP polling keeps the transport small and behind
 * the engine's existing request gate. A host alone applies commands and saves. */
export async function initCanvas(ctx) {
    let lostHost = false,
        hostPump = false,
        switchingMap = false;
    const history = new ParticipantHistory();
    let doc,
        cursor = 0,
        selected = null,
        people = [],
        pendingAck = null,
        busy = false,
        check = null;
    const pull = reshapeHandle(ctx, c => shared.command(c));
    shared.clearPull = pull.clear;
    let applyingCamera = false,
        lastCamera = '',
        drag = null,
        pointer = null,
        lastPresence = 0;
    const disabled = new Map(),
        lineCommands = new Map();
    const originalDamping = ctx.view.controls.enableDamping;
    const participantView = new ParticipantView(shared.contributor, ctx.area().name);
    let followOptions = '';
    function updateViewChoice() {
        const peopleKey = JSON.stringify(people.map(p => [p.id, p.name, p.connected, p.presence?.host]));
        if (peopleKey !== followOptions) {
            followOptions = peopleKey;
            const options = [
                ['', 'Independent'],
                ...people
                    .filter(p => p.id !== shared.contributor && p.connected !== false)
                    .map(p => [p.id, `Follow ${p.name}${p.presence?.host ? ' (host)' : ''}`]),
            ];
            $('canvasViewFollow').replaceChildren(
                ...options.map(([value, text]) => {
                    const o = document.createElement('option');
                    o.value = value;
                    o.textContent = text;
                    return o;
                }),
            );
        }
        $('canvasViewFollow').value = participantView.target || '';
        ctx.view.controls.enableDamping = participantView.target ? false : originalDamping;
        const person = people.find(p => p.id === participantView.target);
        $('canvasViewStatus').textContent = participantView.target
            ? `Following ${person?.name || 'participant'}. Move your camera or choose Independent to stop.`
            : 'Your camera, tool, brush and selection stay yours.';
    }
    $('canvasViewFollow').onchange = () => {
        const pose = participantView.follow($('canvasViewFollow').value);
        updateViewChoice();
        if (pose) camera(pose);
    };

    const setStatus = text => {
        $('canvasStatus').textContent = text;
    };
    const url = path => `${path}?session=${encodeURIComponent(shared.session)}`;
    async function request(path, body, suffix = '') {
        const r = await api(url(path) + suffix, {
            ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}),
            headers: { 'Content-Type': 'application/json', 'X-Canvas-Token': shared.token },
        });
        if (!r.ok) throw Object.assign(new Error(await failure(r)), { status: r.status });
        return r.json();
    }
    const chat = initCanvasChat({
        // Chat authorization is independent of map-edit permission. The relay
        // still checks the authenticated session contributor.
        allowed: () => shared.active && shared.connected && !lostHost,
        sendMessage: body => request('/api/canvas/chat', body),
        poll: () => poll(),
    });
    function frozen(err) {
        shared.connected = false;
        inputs.cancel();
        pull.clear();
        curve.reset();
        drag = null;
        $('canvasStatus').dataset.failed = '1';
        setStatus(`Disconnected — edits frozen: ${err.message}`);
        chat.disconnected();
    }
    async function command(c, op = crypto.randomUUID()) {
        if (switchingMap) throw new Error('Map switch is in progress; retry after it opens');
        if (lostHost) throw new Error('the host document was reloaded; recover the saved map explicitly');
        if (!shared.active || !shared.connected) throw new Error('shared session is disconnected; reconnect first');
        if (c.type === 'focus') {
            participantView.localInput();
            updateViewChoice();
        }
        const line = objectSelection.beginLineCommand(c);
        if (line) lineCommands.set(op, line);
        try {
            return await request('/api/canvas/command', { op, area: ctx.area().name, command: c });
        } catch (err) {
            if (lineCommands.delete(op)) objectSelection.finishLineCommand(line, null);
            if (err.status === 409 && err.message.includes('map changed')) {
                if (['presence', 'camera'].includes(c.type)) return { changed: false };
                poll(true);
                throw err;
            }
            frozen(err);
            throw err;
        }
    }
    shared.command = c => command(c).catch(err => say(err.message));
    const inputs = canvasInput(ctx, shared.command, async c => {
        try {
            return await shared.run(c);
        } catch (err) {
            say(err.message);
            throw err;
        }
    });
    const fitDetail=new URLSearchParams(location.search).get('wallFit')==='1';
    const savedWalls = savedWallPreviews(ctx.view.scene,{fitDetail,report:({total,ready,pending,failures,proxies})=>{
        const el=$('savedWallPreviewStatus');
        if(!el)return;
        el.hidden=!total;
        el.textContent=!total?'':fitDetail?`${ready}/${total} fitted · ${proxies} light preview${pending?` · ${pending} fitting`:''}${failures.length?` · ${failures.length} blocked`:''}`:
            `${total} walls · lightweight editor preview${failures.length?` · ${failures.length} check guide`:''}`;
        el.title=failures.join('\n');
    }});
    const updateWallView=(motion=false)=>savedWalls.view(ctx.view.camera,ctx.view.controls.target,{motion});
    ctx.view.controls.addEventListener('change',()=>updateWallView(true));
    updateWallView();
    if(globalThis.window?.landscaper)window.landscaper.wallPreviewStats=savedWalls.stats;
    const curve = paintCurveEditor(
        {
            ...ctx,
            selectSavedWall: (id,covered)=>savedWalls.select(id,covered),
            adoptSavedWall: (a,id,version,meshFactory)=>savedWalls.adopt(a,id,version,meshFactory),
            readOnly: () => ctx.canvasReadOnly?.() ?? ctx.readOnly?.() ?? false,
            connected: () => !shared.active || shared.connected,
            drawKind: () => shared.drawKind,
            sharedBarrierApply: () => shared.active,
            waterfallContext: () => ({ revision: shared.active ? shared.revision : 0, session: shared.active ? shared.session : null }),
            onDrawExit: () => {
                if (!shared.drawKind) return;
                shared.drawKind = null;
                ctx.selectTool('select');
                ctx.refreshDrawToolbar?.();
            },
            onRoadDeleted: identity => {
                if (ctx.tool() === 'select' && selection.selectedId === `road:${identity}`) selection.deselect();
            },
        },
        async (c, op) => {
            if (ctx.canvasReadOnly?.() ?? (!shared.active && ctx.readOnly())) throw new Error('This map is read-only');
            if (shared.active) return shared.run(c, op);
            const result = new CanvasDocument(ctx.area(), ctx.thingsTool.originals).apply(c);
            if (result.changed) ctx.refreshAll();
            return result;
        },
    );
    shared.canStartDraw = () => !curve.hasPreview && !inputs.hasPreview && !objectSelection.hasPreview && !pull.active && !drag;
    // A toolbar switch is not consent to discard an unfinished curve.
    shared.leaveDraw = () => {
        if (!shared.drawKind) return true;
        if (!shared.canStartDraw()) {
            say('Apply or cancel the current Draw draft before switching tools.');
            return false;
        }
        shared.drawKind = null;
        shared.resetPaint();
        return true;
    };
    shared.armWallFeature = choice => curve.armWallFeature(choice);
    shared.wallEditPending = () => curve.wallOpen && curve.hasPreview;
    shared.retainWallForSelect = () => {
        if (!shared.drawKind || !curve.wallOpen || !curve.savedWallId || !shared.canStartDraw()) return false;
        shared.drawKind = null;
        return true;
    };
    shared.adoptWallSelection = () => {
        if (!curve.savedWallId) return;
        // Line selection is the mode that owns an editable wall guide.
        if ($('selectionShape').value !== 'lines') {
            $('selectionShape').value = 'lines';
            $('selectionShape').onchange();
        }
        selection.adopt('road:' + curve.savedWallId);
    };
    function beginDraw(kind, start) {
        if (!shared.canStartDraw() || ctx.canvasReadOnly?.() || (shared.active && !shared.connected)) {
            say('Apply or cancel the current edit, or reconnect to a writable map.');
            return false;
        }
        ctx.selectTool('paint', true);
        selection.clear();
        objectSelection.clear();
        shared.drawKind = kind;
        start();
        ctx.refreshDrawToolbar?.();
        return true;
    }
    shared.startDesignCurve = (kind, layerId, profile, barrierType) => beginDraw(kind, () => curve.startDesign(kind, layerId, profile, barrierType));
    shared.startShapeCurve = () => beginDraw('shape', () => curve.startShape());
    shared.editDesignCurve = (id, profile) => {
        const record = ctx.area().paintCurves.find(c => c.id === id);
        if (!record?.authoringOnly) return false;
        const l = curveLayer(ctx.area(), record);
        if (!l.visible || l.locked) return false;
        return beginDraw(record.featureKind, () => curve.editDesign(id, profile));
    };
    const selection = selectSpines(ctx, [
        () => (objectSelection.active() ? [] : roadSpines(ctx, curve)()),
        () => (objectSelection.active() || shared.active ? [] : nativeSpines(ctx)()),
        () => (objectSelection.active() ? [] : waterHandles(ctx)()),
    ]);
    const objectSelection = selectObjects(
        {
            ...ctx,
            readOnly: () => ctx.canvasReadOnly?.() ?? ctx.readOnly?.() ?? false,
            connected: () => !shared.active || shared.connected,
            openOwnedSpline,
            // Use the same session originals and exact document as the host
            // command path, not an independently reloaded preview catalogue.
            selectionObjects: () => {
                if (shared.active && doc)
                    return doc.area === ctx.area() ? doc.objects().filter(o => identityEditable(ctx.area(), o.identity)) : [];
                return new CanvasDocument(ctx.area(), ctx.thingsTool.originals)
                    .objects()
                    .filter(o => identityEditable(ctx.area(), o.identity));
            },
            clearLineSelection: identity => {
                if (selected === identity) {
                    selected = null;
                    $('canvasSelection').textContent = 'No selection';
                }
                if (ctx.view.selected && identity === `object:${ctx.view.selected.id}`) selectObject(null);
                if (
                    (ctx.thingsTool.selectedId != null && identity === `thing:${ctx.thingsTool.selectedId}`) ||
                    (ctx.thingsTool.selectedKey != null && identity === `original:${ctx.thingsTool.selectedKey}`)
                ) {
                    ctx.thingsTool.selectedId = ctx.thingsTool.selectedKey = null;
                    ctx.thingsTool.refresh();
                }
            },
            beforeSelectionFocus: () => {
                participantView.localInput();
                updateViewChoice();
            },
        },
        async c => {
            if (shared.active) return shared.run(c);
            if (ctx.readOnly()) throw new Error('This map is read-only');
            const result = new CanvasDocument(ctx.area(), ctx.thingsTool.originals).apply(c);
            if (result.changed) ctx.refreshAll();
            return result;
        },
        shapeMode => {
            if (shapeMode) {
                selection.clear();
                curve.reset();
                selectObject(null);
                ctx.thingsTool.selectedId = ctx.thingsTool.selectedKey = null;
                ctx.thingsTool.refresh();
            }
            shared.refreshSelection();
        },
    );
    // Native fence members use the saved curve's editor in Lines mode.
    // Box/Circle/Lasso retain the existing whole-group Move workflow.
    shared.selectOwnedSplineMenu = (identity, x, y) => {
        if (objectSelection.active()) return null;
        const spine = palisadeSpineFor(ctx.area(), identity);
        return spine ? shared.selectSplineMenu(x, y, spine) : null;
    };
    function dragOwnedAngularFence(event) {
        if (!event) return;
        const p = ctx.view.pick(event.clientX, event.clientY);
        if (!curve.beginOwnedAngularFenceDrag(event, p)) return;
        pointer = p;
        try {
            canvas.setPointerCapture(event.pointerId);
        } catch {
            curve.release({ type: 'pointercancel', pointerId: event.pointerId });
        }
    }
    function openOwnedSpline(identity, fromGroup = false, event) {
        if (ctx.tool() !== 'select' || (!fromGroup && objectSelection.active())) return false;
        const spine = palisadeSpineFor(ctx.area(), identity);
        if (!spine) return false;
        if ((ctx.canvasReadOnly?.() ?? ctx.readOnly?.()) || (shared.active && (!shared.connected || lostHost)) || switchingMap || drag) {
            say('This palisade cannot be edited right now.');
            return true;
        }
        if (selection.selectedId === spine && curve.active && !objectSelection.active()) {
            if (!fromGroup) dragOwnedAngularFence(event);
            return true;
        }
        if (curve.hasPreview) {
            say('Apply or cancel the current spline edit first.');
            return true;
        }
        if (objectSelection.active() && !objectSelection.useLines()) return false;
        objectSelection.pickLine(null);
        selection.select(spine, event);
        const opened = selection.selectedId === spine;
        if (opened && !fromGroup) dragOwnedAngularFence(event);
        return opened;
    }
    shared.selectObjectMenu = identity => objectSelection.menuFor(identity);
    shared.selectSplineMenu = (x, y, identity = null) => {
        if (shared.drawKind || objectSelection.active()) return [];
        return selection.contextItems(
            { clientX: x, clientY: y },
            () =>
                !shared.drawKind &&
                !objectSelection.active() &&
                !(ctx.canvasReadOnly?.() ?? ctx.readOnly?.()) &&
                (!shared.active || (shared.connected && !lostHost)) &&
                !switchingMap &&
                !drag &&
                !curve.hasPreview &&
                !objectSelection.hasPreview,
            () => objectSelection.pickLine(null),
            identity,
        );
    };
    shared.refreshSelection = () => {
        if (objectSelection.active()) selection.clear();
        selection.refresh();
        if (!objectSelection.active()) curve.refresh();
        objectSelection.refresh();
        savedWalls.sync(ctx.area());
    };
    savedWalls.sync(ctx.area());
    const changeSelectionShape = $('selectionShape').onchange;
    $('selectionShape').onchange = () => {
        if (curve.wallOpen && curve.hasPreview) {
            $('selectionShape').value = 'lines';
            say('Apply or cancel the current wall edit before changing selection shape.');
            return;
        }
        return changeSelectionShape();
    };
    ctx.editorSettings?.attachSelection({
        busy: () => objectSelection.hasPreview || curve.hasPreview || inputs.hasPreview || pull.active || !!drag,
        apply: p => objectSelection.applyDefaults(p),
    });
    const cancelCurve = $('paintCurveCancel').onclick;
    $('paintCurveCancel').onclick = () => {
        if (!curve.awaiting) return ctx.tool() === 'select' && !curve.wallOpen ? selection.deselect() : cancelCurve();
    };
    const closeCurve = $('paintCurveClose').onclick;
    $('paintCurveClose').onclick = () => {
        if (curve.awaiting) return;
        if (ctx.tool() === 'select' && curve.wallOpen) {
            closeCurve();
            if (!curve.wallOpen) selection.deselect();
        } else return ctx.tool() === 'select' ? selection.deselect() : closeCurve();
    };
    const chooseCurve = $('paintCurveList').onchange;
    $('paintCurveList').onchange = () => {
        const list = $('paintCurveList');
        if (ctx.tool() === 'select' && curve.wallOpen && curve.hasPreview) {
            list.value = curve.savedWallId ?? '';
            say('Apply or cancel the current wall edit before opening another wall.');
            return;
        }
        if (ctx.tool() === 'select' && !curve.awaiting) return selection.select(`road:${list.value}`);
        if (shared.drawKind && list.value && shared.canStartDraw()) {
            const record = ctx.area().paintCurves.find(c => c.id === list.value);
            if (record?.authoringOnly) return shared.editDesignCurve(record.id, record.profile);
        }
        return chooseCurve();
    };
    shared.paintTextureChanged = curve.selectMaterial;
    shared.resetPaint = () => {
        inputs.resetPaint();
        selection.clear();
        objectSelection.clear();
        curve.reset();
    };
    for (const [mode, base] of [
        ['pullRoad', 'paint'],
        ['pullStream', 'water'],
    ]) {
        $(mode).onclick = () => ctx.selectTool(ctx.tool() === mode ? base : mode);
    }
    shared.run = async (c, op = crypto.randomUUID()) => {
        await command(c, op);
        for (let n = 0; n < 1800; n++) {
            const r = await request('/api/canvas/result', null, `&op=${encodeURIComponent(op)}`);
            if (r.status === 'applied') {
                if (r.error) throw new Error(r.error);
                return r;
            }
            await new Promise(resolve => setTimeout(resolve, 100));
        }
        throw new Error(`Host has not finished; operation ${op}`);
    };
    function purgeGuard(c) {
        assertLegacyPurgeAccess(
            {
                readOnly: ctx.canvasReadOnly?.() ?? (!shared.active && ctx.readOnly()),
                disconnected: shared.active && (!shared.connected || lostHost),
                pending:
                    switchingMap ||
                    pendingAck ||
                    objectSelection.hasPreview ||
                    curve.hasPreview ||
                    inputs.hasPreview ||
                    pull.active ||
                    drag ||
                    transformer.active ||
                    ctx.stroke?.() ||
                    ctx.thingsTool.draft?.length,
                revision: shared.active ? shared.revision : 0,
                catalogue: ctx.library?.catalog,
            },
            c,
        );
    }
    async function purgeSource(c) {
        purgeGuard(c);
        const a = ctx.area(),
            session = shared.active ? shared.session : null;
        const r = await api('/api/legacy-tile-provenance?name=' + encodeURIComponent(a.name));
        if (!r.ok) throw new Error(await failure(r));
        const source = await r.json();
        purgeGuard(c);
        if (a !== ctx.area() || session !== (shared.active ? shared.session : null))
            throw new Error('Map changed while checking legacy provenance');
        return source;
    }
    initFinuxLegacyPurge(ctx, {
        guard: purgeGuard,
        revision: () => (shared.active ? shared.revision : 0),
        session: () => (shared.active ? shared.session : null),
        async submit(c, op) {
            purgeGuard(c);
            if (shared.active) return shared.run(c, op);
            const a = ctx.area(),
                source = await purgeSource(c);
            if (a !== ctx.area() || shared.active) throw new Error('Map changed; preview again');
            const result = new CanvasDocument(a, ctx.thingsTool.originals).apply(c, source);
            if (result.changed) ctx.refreshAll();
            return { result };
        },
    });
    const action = f => async () => {
        try {
            await f();
        } catch (err) {
            say(err.message);
        }
    };
    function objects() {
        const query = $('canvasSearch').value.toLowerCase();
        const list = $('canvasObjects'),
            old = list.value;
        list.textContent = '';
        for (const o of doc
            .objects()
            .filter(o => `${o.name} ${o.tag} ${o.identity}`.toLowerCase().includes(query))
            .slice(0, 250)) {
            const e = document.createElement('option');
            e.value = o.identity;
            e.textContent = `${o.name || o.tag || o.identity} · ${o.tag || o.kind}`;
            list.append(e);
        }
        list.value = [...list.options].some(e => e.value === old) ? old : list.options[0]?.value || '';
    }
    function localSelectionIdentity() {
        return ctx.view.selected
            ? `object:${ctx.view.selected.id}`
            : ctx.thingsTool.selectedKey
              ? `original:${ctx.thingsTool.selectedKey}`
              : ctx.thingsTool.selectedId != null
                ? `thing:${ctx.thingsTool.selectedId}`
                : null;
    }
    function select(o) {
        selected = o.identity;
        $('canvasSelection').textContent = `${o.name || o.tag || o.identity} · ${o.identity}`;
        $('canvasEast').value = o.x.toFixed(2);
        $('canvasNorth').value = o.y.toFixed(2);
        if (o.identity.startsWith('object:')) selectObject(ctx.area().objects.find(x => x.id === o.id));
        else {
            ctx.thingsTool.selectedId = o.identity.startsWith('thing:') ? o.id : null;
            ctx.thingsTool.selectedKey = o.key ?? null;
            ctx.thingsTool.refresh();
        }
    }
    function camera(c) {
        if (!validCamera(c)) return;
        const previous = applyingCamera;
        applyingCamera = true;
        try {
            ctx.view.camera.position.fromArray(c.position);
            ctx.view.controls.target.fromArray(c.target);
            ctx.view.controls.update();
            lastCamera = JSON.stringify(c);
            $('canvasPanel').dataset.view = lastCamera;
        } finally {
            applyingCamera = previous;
        }
    }
    function selectionForResync(nextDoc, events) {
        const previous = ctx.area(),
            next = nextDoc.area;
        // Only a same-document snapshot can restore local selection. An
        // explicit open/replacement, even under the same name, is not a resync.
        if (
            !doc ||
            doc.area !== previous ||
            !previous.created ||
            previous.name !== next.name ||
            previous.created !== next.created ||
            events.some(event => event.seq > cursor && event.patch?.replacement)
        )
            return null;
        const line = objectSelection.lineSelection;
        if (line?.busy || drag) return null;
        const identity = line?.identity ?? localSelectionIdentity() ?? selected;
        if (!identity) return null;
        const before = doc.objects().find(o => o.identity === identity),
            after = nextDoc.objects().find(o => o.identity === identity);
        if (!before || !after) return null;
        const expected = line?.expected ?? groupPose(before);
        const matches = o => {
            const actual = groupPose(o);
            return (
                Object.keys(expected).length === Object.keys(actual).length && Object.keys(expected).every(k => expected[k] === actual[k])
            );
        };
        return matches(before) && matches(after) ? { object: after, line: !!line } : null;
    }
    function replaceArea(a) {
        const pose = { position: ctx.view.camera.position.toArray(), target: ctx.view.controls.target.toArray() };
        const same = ctx.area().name === a.name;
        const local = {
            tool: ctx.tool(),
            texture: ctx.paintTexture?.(),
            radius: ctx.sizeIn.value,
            strength: ctx.strengthIn.value,
            softness: ctx.softnessIn?.value,
        };
        applyingCamera = true;
        try {
            participantView.setArea(a.name);
            ctx.setArea(a);
            // Replacement invalidates line snapshots and open menus even
            // when the name is unchanged. Keep outstanding tokens until their
            // receipts arrive so an old select receipt cannot reselect here.
            selected = null;
            drag = null;
            $('canvasSelection').textContent = 'No selection';
            ctx.thingsTool.selectedId = null;
            ctx.thingsTool.selectedKey = null;
            ctx.view.select?.(null);
            if (same && validCamera(pose)) camera(pose);
            if (ctx.tool() !== local.tool) ctx.selectTool(local.tool);
            if (local.texture && (a.palette.includes(local.texture) || ctx.library?.catalog?.some(t => t.id === local.texture)))
                ctx.selectTexture?.(local.texture);
            ctx.sizeIn.value = local.radius;
            ctx.strengthIn.value = local.strength;
            if (ctx.softnessIn) ctx.softnessIn.value = local.softness;
        } finally {
            applyingCamera = false;
        }
    }
    function showResult(input, result) {
        if (input.contributor === shared.contributor) {
            const line = lineCommands.get(input.op);
            lineCommands.delete(input.op);
            const current = !line || objectSelection.finishLineCommand(line, result);
            if (current && result.selection && Number.isFinite(result.selection.x)) select(result.selection);
        }
        const pose = participantView.receive(input, result);
        updateViewChoice();
        if (pose) camera(pose);
        if (result.check) check = result.check;
    }
    function checkStatus() {
        if (!check) return;
        const stale = check.revision !== shared.revision;
        $('canvasCheckStatus').textContent =
            `Paths r${check.revision}${stale ? ' — obsolete' : ''}: ${check.error || check.status || ''}` +
            (check.report?.routes ? ` · ${check.report.routes.ok}/${check.report.routes.total} routes` : '');
        if (!stale && check.report) ctx.view.setMarkers(check.report.warnings || []);
        else if (stale) ctx.view.setMarkers([]);
    }
    async function apply(input) {
        const c = input.command;
        let result;
        try {
            if (input.area && input.area !== ctx.area().name) {
                if (['presence', 'camera'].includes(c.type)) result = { changed: false };
                else throw new Error('map changed since this command was sent; inspect and retry');
            }
            if (result) {
                /* stale presence is ignored after a map switch */
            } else if (isWaterfallCommand(c)) {
                requireWaterfallRevision(c, shared.revision);
                result = history.run(doc, input.contributor, c);
            } else if (c.type === 'file') {
                switchingMap = c.action === 'open';
                result = await mapFile(c, ctx);
                if (result.replacement) {
                    const a = result.replacement;
                    replaceArea(a);
                    rememberMap(a);
                    await ctx.thingsTool.loadOriginals();
                    doc = new CanvasDocument(a, ctx.thingsTool.originals);
                    history.clear();
                    result.patch = { replacement: a.toJSON({ exactObjects: true }), originals: ctx.thingsTool.originals };
                    result.camera = { position: ctx.view.camera.position.toArray(), target: ctx.view.controls.target.toArray() };
                    delete result.replacement;
                    inputs.cancel();
                    drag = null;
                    selected = null;
                    check = null;
                    objects();
                }
            } else if (Object.hasOwn(c, 'legacyPurge')) {
                const source = await purgeSource(c);
                result = history.run(doc, input.contributor, c, source);
            } else {
                if (c.type === 'brush' && (c.conversion || ['pullRoad', 'pullStream'].includes(c.tool)) && c.revision !== shared.revision)
                    throw new Error('The map changed; check the current ground and submit the edit again');
                if (c.conversion?.textures?.some(id => !ctx.library.byId.has(id) && !ctx.area().palette.includes(id)))
                    throw new Error('Unknown conversion texture; import its resource first');
                if (c.texture && !ctx.library.byId.has(c.texture) && !ctx.area().palette.includes(c.texture))
                    throw new Error('Unknown texture; choose one from the resource catalogue');
                if (
                    c.type === 'entrance' &&
                    c.properties?.rock &&
                    !ctx.library.byId.has(c.properties.rock) &&
                    !ctx.area().palette.includes(c.properties.rock)
                )
                    throw new Error('Unknown entrance rock texture');
                // Resolve model geometry before the undo boundary. Unknown models
                // fail without leaving a half-created object or a consumed ID.
                if (
                    (c.type === 'create' && c.kind === 'object') ||
                    (c.type === 'edit' &&
                        c.identity.startsWith('object:') &&
                        ['model', 'x', 'y', 'z', 'bearing', 'scale'].some(k => k in c.properties))
                ) {
                    const base = c.type === 'edit' ? doc.find(c.identity) : {};
                    const o = { ...base, ...c.properties };
                    if (o.model) {
                        const flat = await models.flat(o.model);
                        const pose = { bearing: 0, scale: 1, ...o };
                        c.properties = {
                            ...c.properties,
                            appearance: appearanceOf(o.model) ?? o.appearance ?? 0,
                            z: flat.fixed ? (o.z ?? 0) : groundUnder(pose, flat),
                        };
                    }
                }
                if (c.type === 'scatter' && c.action === 'add') for (const model of c.models || []) await models.flat(model.model);
                result = history.run(doc, input.contributor, c);
            }
            if (c.type === 'presence' && (!input.area || input.area === ctx.area().name)) {
                result.host = input.contributor === shared.contributor;
                result.view = validCamera(c.view) ? structuredClone(c.view) : null;
                result.viewArea = ctx.area().name;
                result.viewSeq = input.seq;
            }
            if (c.type === 'focus') {
                const o = result.selection,
                    h = ctx.area().heightAt(o.x, o.y),
                    z = ctx.area().sizeY - o.y;
                result.camera = { position: [o.x, h + 24, z + 28], target: [o.x, h, z] };
            }
            if (c.type === 'checkpoint') {
                await flushSave();
                result.checkpoint = await request('/api/canvas/checkpoint', { label: c.label || 'Shared checkpoint' });
            }
            if (c.type === 'check') {
                const revision = shared.revision;
                result.check = { status: 'running', revision };
                // areaRequest captures this exact revision synchronously; edits may
                // continue while the engine checks. All clients label stale results.
                sendArea('check')
                    .then(
                        report => request('/api/canvas/check-result', { revision, report, status: 'complete' }),
                        err => request('/api/canvas/check-result', { revision, error: err.message, status: 'failed' }),
                    )
                    .catch(err => frozen(err));
            }
            if (result.changed) {
                ctx.refreshAll();
                if (
                    c.legacyPurge ||
                    c.curve?.featureKind === 'palisade' ||
                    c.curve?.action === 'delete' ||
                    !['terrain', 'brush', 'water', 'room', 'ramp', 'descent', 'properties'].includes(c.type)
                )
                    objects();
            }
            showResult(input, result);
        } catch (err) {
            result = { changed: false, error: err.message };
            if (input.contributor === shared.contributor) say(result.error);
        }
        const patch = result.patch;
        delete result.patch;
        pendingAck = {
            seq: input.seq,
            changed: result.changed,
            error: result.error || null,
            result,
            patch: patch || null,
            ...(result.changed ? { snapshot: ctx.area().toJSON({ exactObjects: true }) } : {}),
        };
        await ack();
        switchingMap = false;
    }
    async function ack() {
        const r = await request('/api/canvas/ack', pendingAck);
        cursor = r.cursor;
        shared.revision = r.revision;
        pendingAck = null;
    }
    async function poll(snapshot = false) {
        if (busy || !shared.active || lostHost) return;
        busy = true;
        try {
            if (pendingAck) await ack(); // retry acknowledgement, never reapply
            const chatSession = shared.session;
            const state = await request('/api/canvas', null, `&after=${cursor}${snapshot ? '&snapshot=1' : ''}`);
            shared.connected = true;
            delete $('canvasStatus').dataset.failed;
            people = state.contributors;
            participantView.self = shared.contributor;
            participantView.people(people);
            updateViewChoice();
            chat.update(state, chatSession);
            check = state.check ?? check;
            if (state.snapshot && !shared.host) {
                // setArea frames a new document. A reconnect must not publish that
                // automatic framing as this contributor's camera input.
                const nextDoc = new CanvasDocument(Area.fromJSON(state.snapshot), state.originals || []),
                    retained = selectionForResync(nextDoc, state.events || []);
                replaceArea(nextDoc.area);
                participantView.people(people);
                participantView.history(state.events || []);
                if (participantView.current()) camera(participantView.current());
                doc = nextDoc;
                await ctx.thingsTool.loadOriginals();
                cursor = state.cursor;
                objects();
                if (retained && ctx.area() === nextDoc.area) {
                    select(retained.object);
                    // A new member on the new Area preserves an exact pose;
                    // old context menus and outstanding receipts stay invalid.
                    if (retained.line) objectSelection.pickLine(retained.object.identity);
                }
            } else if (!shared.host) {
                for (const event of state.events) {
                    if (event.seq <= cursor) continue;
                    if (event.patch) {
                        if (event.patch.replacement) {
                            replaceArea(Area.fromJSON(event.patch.replacement));
                            doc = new CanvasDocument(ctx.area(), event.patch.originals || []);
                            await ctx.thingsTool.loadOriginals();
                            selected = null;
                            check = null;
                            objects();
                        } else doc.patch(event.patch);
                        ctx.refreshAll();
                        if (
                            event.command.legacyPurge ||
                            event.command.curve?.featureKind === 'palisade' ||
                            event.command.curve?.action === 'delete' ||
                            !['terrain', 'brush', 'water', 'room', 'ramp', 'descent', 'properties'].includes(event.command.type)
                        )
                            objects();
                    }
                    showResult(
                        { seq: event.seq, op: event.receipt.op, command: event.command, contributor: event.receipt.contributor },
                        event.receipt.result || {},
                    );
                    if (event.receipt.error && event.receipt.contributor === shared.contributor) say(event.receipt.error);
                    cursor = event.seq;
                }
            }
            shared.revision = state.revision;
            if (shared.host && state.pending) await apply(state.pending);
            setStatus(`${shared.host ? 'Hosting' : 'Connected'} ${state.area} · revision ${shared.revision}`);
            $('btnCanvas').textContent = `Shared · r${shared.revision}`;
            $('canvasPeople').textContent = people
                .map(
                    p =>
                        `${p.connected ? '●' : '○'} ${p.name}${p.id === shared.contributor ? ' (you)' : ''} · ${p.presence?.tool || 'select'}${p.presence?.selection?.identity ? ` · ${p.presence.selection.name || p.presence.selection.identity}` : ''}`,
                )
                .join('\n');
            ctx.view.setContributors?.(people, shared.contributor);
            if (selected) {
                try {
                    const o = doc.find(selected),
                        preview = ctx.view.originalPreviews?.get(o.key);
                    $('canvasSelection').textContent =
                        `${o.name || o.tag || o.identity} · ${o.identity}` +
                        (o.preview
                            ? ` · Preview: ${preview?.status || o.preview.error || 'loading'} (${o.preview.model || 'marker'})`
                            : '');
                    if (![$('canvasEast'), $('canvasNorth')].includes(document.activeElement)) {
                        $('canvasEast').value = o.x.toFixed(2);
                        $('canvasNorth').value = o.y.toFixed(2);
                    }
                } catch {
                    selected = null;
                    $('canvasSelection').textContent = 'No selection';
                }
            }
            const following = participantView.current();
            if (following && JSON.stringify(following) !== lastCamera) camera(following);
            checkStatus();
            curve.refreshDelete();
        } catch (err) {
            frozen(err);
        } finally {
            busy = false;
        }
    }
    async function pumpHost() {
        if (hostPump || lostHost || !shared.host) return;
        hostPump = true;
        try {
            while (shared.active && shared.host && !lostHost) {
                await request('/api/canvas/wake');
                await poll();
                if (!shared.connected) break;
            }
        } catch (err) {
            frozen(err);
        } finally {
            hostPump = false;
            switchingMap = false;
        }
    }
    function lock() {
        $('sharedPaintHelp').hidden = false;
        $('sharedCurvePanel').hidden = false;
        for (const id of ['btnDelete', 'btnVersion', 'btnLive', 'btnNewCanvas', 'btnOpenCanvas', 'btnCanvasFromArea', 'btnModePieces']) {
            const e = $(id);
            if (e) {
                disabled.set(e, e.disabled);
                e.disabled = true;
            }
        }
        $('btnCanvasCopy').hidden = false;
        ctx.refreshPaintMode?.();
        ctx.thingsTool.refresh();
        clearTimeout(live.timer);
        $('canvasEnd').hidden = !shared.host;
        $('canvasEnd').textContent = lostHost ? 'Recover saved map' : 'End session';
        $('canvasReconnect').disabled = lostHost;
    }
    async function enter(credentials, host) {
        if (!host && transformer.active) transformer.cancel();
        Object.assign(shared, credentials, { host, active: true, connected: true, revision: 0 });
        participantView.reset(credentials.contributor, ctx.area().name);
        followOptions = '';
        updateViewChoice();
        cursor = 0;
        history.clear();
        lineCommands.clear();
        chat.show(shared.session);
        selected = localSelectionIdentity();
        pendingAck = null;
        doc = new CanvasDocument(ctx.area(), ctx.thingsTool.originals);
        if (host) {
            ctx.area().undoStack = [];
            ctx.area().redoStack = [];
            ctx.area().undoBase = null;
            ctx.area().bandBase = null;
        }
        $('canvasJoin').close();
        $('canvasPanel').hidden = false;
        lock();
        sessionStorage.setItem('landscaper.canvas', JSON.stringify({ ...credentials, host }));
        await poll(!host);
        objects();
        if (host) {
            pumpHost();
            const v = ctx.view;
            await command({ type: 'camera', position: v.camera.position.toArray(), target: v.controls.target.toArray() });
        }
    }
    $('btnCanvas').onclick = () => {
        if (shared.active) $('canvasPanel').hidden = !$('canvasPanel').hidden;
        else $('canvasJoin').showModal();
    };
    $('canvasPanelClose').onclick = () => {
        $('canvasPanel').hidden = true;
        $('btnCanvas').focus({ preventScroll: true });
    };
    $('canvasClose').onclick = () => $('canvasJoin').close();
    $('canvasStart').onclick = action(async () => {
        if (ctx.area()?.canvas) throw new Error('Live sharing of a multi-area canvas is not supported. Open a single area.');
        if (transformer.active) transformer.confirm();
        await flushSave();
        await ctx.thingsTool.loadOriginals();
        const r = await api('/api/canvas/start', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                name: $('sharedCanvasName').value,
                snapshot: ctx.area().toJSON({ exactObjects: true }),
                originals: ctx.thingsTool.originals,
            }),
        });
        if (!r.ok) throw Object.assign(new Error(await failure(r)), { status: r.status });
        await enter(await r.json(), true);
    });
    $('canvasFind').onclick = action(async () => {
        const r = await api('/api/canvas/sessions');
        if (!r.ok) throw Object.assign(new Error(await failure(r)), { status: r.status });
        const list = $('canvasSessions');
        list.textContent = '';
        for (const s of (await r.json()).sessions) {
            const b = document.createElement('button');
            b.textContent = `Join ${s.area} (${s.contributors.length} contributors)`;
            b.onclick = action(async () => {
                await flushSave();
                shared.session = s.session;
                const creds = await request('/api/canvas/join', { name: $('sharedCanvasName').value });
                await enter(creds, false);
            });
            list.append(b);
        }
        if (!list.children.length) list.textContent = 'No active shared session. Open a saved map and host it.';
    });
    $('canvasSearch').oninput = () => objects();
    $('canvasSelect').onclick = action(() => {
        const identity = $('canvasObjects').value;
        if (openOwnedSpline(identity)) return;
        if (ctx.tool() === 'select' && !objectSelection.active()) objectSelection.pickLine(identity);
        return command({ type: 'select', identity });
    });
    $('canvasFocus').onclick = action(() => {
        const identity = $('canvasObjects').value;
        if (ctx.tool() === 'select' && !objectSelection.active()) objectSelection.pickLine(identity);
        return command({ type: 'focus', identity });
    });
    $('canvasMove').onclick = action(() => {
        const identity = selected || $('canvasObjects').value,
            x = +$('canvasEast').value,
            y = +$('canvasNorth').value;
        const group = captureGroup(new CanvasDocument(ctx.area(), ctx.thingsTool.originals), identity);
        return command(
            group ? translateCapturedGroup(group, x - group.selected.x, y - group.selected.y) : { type: 'move', identity, x, y },
        );
    });
    $('canvasSave').onclick = action(() => command({ type: 'checkpoint', label: 'Save through host' }));
    $('canvasCheckpoint').onclick = action(() => command({ type: 'checkpoint', label: 'Explicit checkpoint' }));
    $('canvasCheck').onclick = action(() => command({ type: 'check' }));
    $('btnCheck').addEventListener(
        'click',
        e => {
            if (shared.active) {
                e.preventDefault();
                e.stopImmediatePropagation();
                shared.command({ type: 'check' });
            }
        },
        true,
    );
    $('canvasReconnect').onclick = action(async () => {
        await poll(!shared.host);
        if (shared.host) pumpHost();
    });
    $('canvasEnd').onclick = action(async () => {
        await flushSave();
        try {
            await request('/api/canvas/end', {});
        } catch (err) {
            // A restarted engine may have no session left to end. Authentication,
            // network and unrelated conflicts must keep the host guarded.
            if (err.status !== 409 || !/^(authoritative session is gone(?:;|$)|session was replaced or ended$)/.test(err.message))
                throw err;
        }
        inputs.cancel();
        sessionStorage.removeItem('landscaper.canvas');
        lostHost = false;
        pull.clear();
        ctx.view.controls.enableDamping = originalDamping;
        $('sharedPaintHelp').hidden = true;
        $('sharedCurvePanel').hidden = true;
        curve.reset();
        Object.assign(shared, { active: false, host: false, connected: false });
        for (const line of lineCommands.values()) objectSelection.finishLineCommand(line, null);
        lineCommands.clear();
        if (ctx.tool() === 'pullRoad') ctx.selectTool('paint');
        else if (ctx.tool() === 'pullStream') ctx.selectTool('water');
        $('roadReshapePanel').hidden = true;
        $('streamReshapePanel').hidden = true;
        for (const [e, value] of disabled) e.disabled = value;
        disabled.clear();
        ctx.refreshPaintMode?.();
        $('canvasPanel').hidden = true;
        $('btnCanvasCopy').hidden = true;
        chat.hide();
        $('btnCanvas').textContent = 'Shared canvas';
        $('canvasReconnect').disabled = false;
        ctx.thingsTool.refresh();
        say(`Saved map ${ctx.area().name} remains open. Choose Shared canvas to host it again.`);
    });
    $('btnCanvasCopy').onclick = action(async () => {
        const name = await ask({
            title: 'Save shared map as',
            text: 'Make a separate copy and open it for everyone. An existing map is never replaced.',
            ok: 'Save copy',
            input: { label: 'New map name', value: '', placeholder: '1–9 letters, digits or _' },
            submit: v => (/^[a-z0-9_]{1,9}$/.test(v) ? undefined : 'Use 1–9 lower case letters, digits or _.'),
        });
        if (name === null) return;
        await shared.run({ type: 'file', action: 'copy', name });
        await shared.run({ type: 'file', action: 'open', name });
    });
    $('btnExport').addEventListener(
        'click',
        e => {
            if (!shared.active) return;
            e.preventDefault();
            e.stopImmediatePropagation();
            shared
                .run({ type: 'file', action: 'export' })
                .then(r => say(`Export completed for ${ctx.area().name}: ${JSON.stringify(r.result?.report?.routes || {})}`))
                .catch(err => say(err.message));
        },
        true,
    );
    $('thingFinish').addEventListener(
        'click',
        e => {
            if (!shared.active) return;
            e.preventDefault();
            e.stopImmediatePropagation();
            try {
                inputs.finishShape();
            } catch (err) {
                say(err.message);
            }
        },
        true,
    );
    document.addEventListener(
        'keydown',
        e => {
            const localRoadDelete = ctx.tool() === 'paint' && bindings.is('selection.delete', e);
            // This capture route runs before the ordinary window shortcut handler.
            // Preserve native control activation even while a curve draft is open.
            if (textFocus(e) || ((e.key === 'Enter' || e.key === ' ') && keyBelongsTo(e.target, e)) || e.target?.closest?.('#canvasChat')) return;
            if (shared.drawKind) {
                try {
                    if (curve.key(e)) {
                        e.preventDefault();
                        e.stopImmediatePropagation();
                    }
                } catch (err) {
                    say(err.message);
                }
                return;
            }
            if (!shared.active && ctx.tool() !== 'select' && !curve.active && !localRoadDelete) return;
            try {
                if (
                    objectSelection.key(e) ||
                    (!objectSelection.active() &&
                        (((curve.awaiting || curve.inserting || curve.placingWallFeature || (curve.wallOpen && curve.hasPreview)) && curve.key(e)) || selection.key(e) || curve.key(e) || inputs.key(e)))
                ) {
                    e.preventDefault();
                    e.stopImmediatePropagation();
                }
            } catch (err) {
                say(err.message);
            }
        },
        true,
    );
    const canvas = ctx.view.renderer.domElement;
    function selectPointer(e, released = false) {
        if (ctx.tool() !== 'select' || !canvas.style) return;
        const moving = !released && (objectSelection.moving || curve.dragging || !!drag);
        const handle = !moving && !objectSelection.active() && ['pointermove', 'pointerup'].includes(e.type) && curve.hit(e);
        canvas.style.cursor = curve.inserting || curve.placingWallFeature ? 'crosshair' : selectPointerStyle(moving, handle);
    }
    const stop = e => {
        e.preventDefault();
        e.stopImmediatePropagation();
    };
    canvas.addEventListener(
        'dblclick',
        e => {
            if (
                (!shared.active && ctx.tool() !== 'select' && !curve.active && !shared.drawKind) ||
                (shared.active && !shared.connected) ||
                e.button !== 0
            )
                return;
            try {
                if (curve.doubleClick(e) || ctx.tool() === 'select' || shared.drawKind) stop(e);
            } catch (err) {
                say(err.message);
            }
        },
        true,
    );
    canvas.addEventListener(
        'pointerdown',
        e => {
            // Draw owns primary input even if its curve closes or is blocked.
            if (shared.drawKind && e.button === 0) {
                stop(e);
                if (!curve.active || ctx.canvasReadOnly?.() || (shared.active && !shared.connected)) return;
                try {
                    if (curve.canRegrabDrawFence(e)) {
                        const target = drawFenceTarget(ctx.area(), ctx.view, e);
                        if (target.id && curve.openDrawFence(target.id, e)) {
                            dragOwnedAngularFence(e);
                            return;
                        }
                        if (target.blocked) {
                            say('That piece does not have an editable fence spline. Click open ground to start a new fence.');
                            return;
                        }
                    }
                    curve.down(e, ctx.view.pick(e.clientX, e.clientY));
                    canvas.setPointerCapture(e.pointerId);
                } catch (err) {
                    curve.release({ type: 'pointercancel', pointerId: e.pointerId });
                    say(err.message);
                }
                return;
            }
            if (
                (!shared.active && ctx.tool() !== 'select' && !curve.active) ||
                e.button !== 0 ||
                (!shared.active && curve.active && (e.altKey || ctx.picking()))
            )
                return;
            stop(e);
            if (shared.active && !shared.connected) return;
            if (ctx.tool() === 'select' && curve.placingWallFeature) {
                try { curve.down(e, ctx.view.pick(e.clientX, e.clientY)); } catch (err) { say(err.message); }
                return;
            }
            // An attached Dry-stone gate is an explicit grip, even with Add node armed.
            if (curve.inserting && !e.altKey &&
                !(ctx.tool() === 'select' && !e.shiftKey && curve.savedBarrierHandleAt(e)) && curve.down(e, null)) return;
            if (ctx.tool() === 'select' && curve.wallOpen && curve.hasPreview && !curve.hit(e)) {
                say('Apply or cancel the current wall edit before selecting another object.');
                return;
            }
            // Shift on these two junction grips belongs to the editor,
            // not to Select's add-to-selection or remove-object gestures.
            const junctionGrip=ctx.tool()==='select' && !e.altKey && curve.junctionGripAt(e);
            if (!junctionGrip && objectSelection.down(e)) return;
            if (junctionGrip || (ctx.tool() === 'select' && !e.shiftKey && !e.altKey && curve.savedBarrierHandleAt(e))) {
                const p = ctx.view.pick(e.clientX, e.clientY);
                if (!p) return;
                pointer = p;
                try {
                    if (curve.down(e, p)) canvas.setPointerCapture(e.pointerId);
                } catch (err) {
                    curve.release({ type: 'pointercancel', pointerId: e.pointerId });
                    say(err.message);
                }
                return;
            }
            if (ctx.tool() === 'select' && !e.shiftKey && !e.altKey) {
                const hit = ctx.view.pickThing(e.clientX, e.clientY, true);
                const onGuide = curve.hit(e);
                // Explicit handles were handled above. A native Angular Cedar hit instead moves
                // its whole saved guide, even where the visible rails overlap its drawn line.
                if (typeof hit === 'number' && angularCedarOwnsThing(ctx.area(), hit)) {
                    if (!openOwnedSpline('thing:' + hit, false, e))
                        say('This Cedar piece belongs to a saved fence. Check that its group and layer are intact before editing.');
                    return;
                }
                if (!onGuide && typeof hit === 'number' &&
                    (openOwnedSpline('thing:' + hit, false, e) || objectSelection.pickMonolithGroup('thing:' + hit))) return;
                if (!onGuide && hit == null) {
                    const owned = selection.ownedPieceAt(e);
                    if (owned && !ctx.view.pickObject(e.clientX, e.clientY) && openOwnedSpline(owned, false, e)) return;
                }
            }
            if (ctx.tool() === 'select') objectSelection.pickLine(null);
            const selectionHit = ctx.tool() === 'select' ? selection.down(e) : null;
            if (selectionHit === true) return;
            const p = ctx.view.pick(e.clientX, e.clientY);
            if (!p) return;
            pointer = p;
            try {
                if (['pullRoad', 'pullStream'].includes(ctx.tool()))
                    pull.down(p, ctx.tool(), Math.min(25, +ctx.sizeIn.value), shared.revision);
                else if (selectionHit === 'empty' || (!curve.down(e, p) && !inputs.down(e, p))) {
                    const t = ctx.view.pickThing(e.clientX, e.clientY, true),
                        o = ctx.tool() === 'select' && t != null ? null : ctx.view.pickObject(e.clientX, e.clientY);
                    const identity = o ? `object:${o.id}` : t != null ? (typeof t === 'string' ? `original:${t}` : `thing:${t}`) : null;
                    if (identity && !identityEditable(ctx.area(), identity)) return;
                    if (identity && ctx.tool() === 'select' && !e.shiftKey) objectSelection.pickLine(identity);
                    if (identity && !shared.active) {
                        if (o) selectObject(o);
                        else ctx.thingsTool.pick(t);
                    } else if (identity) {
                        if (e.shiftKey) shared.command({ type: 'remove', identity });
                        else {
                            shared.command({ type: 'select', identity });
                            drag = {
                                identity,
                                start: p,
                                group: captureGroup(new CanvasDocument(ctx.area(), ctx.thingsTool.originals), identity),
                            };
                        }
                    }
                }
            } catch (err) {
                say(err.message);
            }
            try {
                canvas.setPointerCapture(e.pointerId);
            } catch {
                inputs.endTimedPointer(e); // Capture failed: do not leave a repeating brush armed.
            }
        },
        true,
    );
    canvas.addEventListener(
        'pointermove',
        e => {
            if (shared.drawKind) {
                if (curve.active && !ctx.canvasReadOnly?.() && (!shared.active || shared.connected)) {
                    try {
                        curve.move(e, ctx.view.pick(e.clientX, e.clientY));
                    } catch (err) {
                        say(err.message);
                    }
                }
                if (e.buttons & 1) stop(e);
                return;
            }
            if (!shared.active && ctx.tool() !== 'select' && !curve.active) return;
            selectPointer(e);
            if (objectSelection.move(e)) {
                stop(e);
                return;
            }
            const p = ctx.view.pick(e.clientX, e.clientY);
            if (p) pointer = p;
            if (pull.active) {
                pull.move(p);
                stop(e);
                return;
            }
            if (curve.move(e, p)) {
                stop(e);
                return;
            }
            inputs.move(e, p);
            if (drag || inputs.dragging) stop(e);
        },
        true,
    );
    function end(e) {
        if (shared.drawKind && (e.type !== 'pointerup' || e.button === 0)) {
            try {
                if (curve.dragging && e.type === 'pointerup' && !ctx.canvasReadOnly?.() && (!shared.active || shared.connected))
                    curve.move(e, ctx.view.pick(e.clientX, e.clientY));
            } catch (err) {
                say(err.message);
            } finally {
                curve.release(e);
                stop(e);
            }
            return;
        }
        if (inputs.timedDragging) {
            if (inputs.endTimedPointer(e)) stop(e);
            return;
        }
        if (!shared.active && ctx.tool() !== 'select' && !curve.active) return;
        if (e.type === 'pointerup' && e.button !== 0) return;
        selectPointer(e, true);
        if (objectSelection.up(e)) {
            stop(e);
            return;
        }
        if (pull.active) {
            stop(e);
            const p = e.type === 'pointerup' ? ctx.view.pick(e.clientX, e.clientY) : null;
            if (p) {
                pull.move(p);
                pull.up();
            } else pull.clear();
            return;
        }
        if (curve.dragging) {
            if (e.type === 'pointerup') curve.move(e, ctx.view.pick(e.clientX, e.clientY));
            curve.release(e);
            stop(e);
            return;
        }
        if (!drag && !inputs.dragging) return;
        stop(e);
        try {
            if (e.type === 'pointerup') inputs.move(e, ctx.view.pick(e.clientX, e.clientY));
            inputs.up();
        } catch (err) {
            say(err.message);
        }
        if (e.type === 'pointerup' && drag?.identity && pointer && Math.hypot(pointer.x - drag.start.x, pointer.y - drag.start.y) > 0.05)
            shared.command(
                drag.group
                    ? translateCapturedGroup(drag.group, pointer.x - drag.start.x, pointer.y - drag.start.y)
                    : { type: 'move', identity: drag.identity, x: pointer.x, y: pointer.y },
            );
        drag = null;
    }
    // globalThis is the window in the editor; keep test harnesses injectable.
    bindTimedBrushRelease(inputs, canvas, globalThis, document, stop);
    canvas.addEventListener('pointerleave', () => curve.leave());
    canvas.addEventListener('pointerup', end, true);
    canvas.addEventListener('pointercancel', end, true);
    canvas.addEventListener(
        'lostpointercapture',
        e => {
            selectPointer(e, true);
            if (inputs.endTimedPointer(e) || inputs.timedDragging) return;
            objectSelection.cancelGesture();
            drag = null;
            inputs.release();
            pull.clear();
            curve.release(e);
        },
        true,
    );
    setInterval(() => {
        if (!shared.active) return;
        if (shared.connected && !switchingMap) inputs.dab();
        if (shared.connected && !switchingMap && Date.now() - lastPresence > 1500) {
            lastPresence = Date.now();
            shared.command({
                type: 'presence',
                cursor: pointer ? { x: pointer.x, y: pointer.y } : null,
                selection: selected ? { identity: selected } : null,
                tool: ctx.tool(),
                radius: +ctx.sizeIn.value,
                strength: +ctx.strengthIn.value,
                view: { position: ctx.view.camera.position.toArray(), target: ctx.view.controls.target.toArray() },
            });
        }
    }, 120);
    // OrbitControls changes are commands too; applying a remote camera never echoes it.
    ctx.view.controls.addEventListener('change', () => {
        if (!shared.active || applyingCamera) return;
        const c = { position: ctx.view.camera.position.toArray(), target: ctx.view.controls.target.toArray() },
            key = JSON.stringify(c);
        if (key === lastCamera) return;
        participantView.localInput();
        updateViewChoice();
        lastCamera = key;
        $('canvasPanel').dataset.view = key;
        if (!shared.connected) return;
        // Coalesce only locally generated camera frames; server order remains explicit.
        clearTimeout(shared.cameraTimer);
        shared.cameraTimer = setTimeout(() => shared.command({ type: 'camera', ...c }), 80);
    });
    setInterval(() => {
        if (!shared.host) poll();
    }, 180);
    addEventListener('beforeunload', e => {
        if (shared.active && shared.host) {
            e.preventDefault();
            e.returnValue = 'Keep the authoritative host tab open.';
        }
    });
    const kept = JSON.parse(sessionStorage.getItem('landscaper.canvas') || 'null');
    if (kept && !kept.host) await enter(kept, false);
    else if (kept?.host) {
        lostHost = true;
        // Reload is deliberately not host migration: undo/pending operations lived in
        // the old host. Recover the saved map by explicitly ending the old session.
        Object.assign(shared, kept, { active: true, host: true, connected: false });
        doc = new CanvasDocument(ctx.area(), ctx.thingsTool.originals);
        lock();
        $('canvasPanel').hidden = false;
        chat.show(shared.session);
        frozen(new Error('host tab reloaded; choose Recover saved map, then host the saved map again'));
        shared.active = true; // keep all writes guarded until explicit recovery
    }
    return shared;
}
