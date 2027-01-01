// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

// Vector-only port of the public Atlas HTML5 viewer. All interaction state belongs to this mount.
export const FORMAT = 'finux-atlas-layers/v1';
const bounds = b => Array.isArray(b) && b.length === 4 && b.every(Number.isFinite) && b[0] < b[2] && b[1] < b[3];
const sha = s => typeof s === 'string' && /^[0-9a-f]{64}$/.test(s);
const safeId = s => typeof s === 'string' && /^[a-zA-Z0-9:_-]{1,128}$/.test(s);
const check = (condition, message) => {
    if (!condition) throw new Error(message);
};

export function validateManifest(m) {
    check(m?.format === FORMAT && Array.isArray(m.frames) && m.frames.length && Array.isArray(m.layers), 'Invalid Atlas manifest');
    const frames = new Map();
    for (const f of m.frames) {
        check(safeId(f.id) && !frames.has(f.id) && bounds(f.bounds) && f.units === 'metres' && sha(f.pin), 'Invalid Atlas frame');
        frames.set(f.id, f);
    }
    const ids = new Set();
    for (const l of m.layers) {
        const frame = frames.get(l.frame);
        check(safeId(l.id) && !ids.has(l.id) && frame && sha(l.sha256) && typeof l.title === 'string', 'Invalid layer identity');
        ids.add(l.id);
        const b = l.bounds;
        const [x, y, east, north] = frame.bounds;
        check(bounds(b) && b[0] >= x && b[1] >= y && b[2] <= east && b[3] <= north, 'Invalid layer bounds');
        check(l.opacity === undefined || (Number.isFinite(l.opacity) && l.opacity >= 0 && l.opacity <= 1), 'Invalid opacity');
        check(l.type === 'vector' && !l.tiles && Array.isArray(l.features) && l.features.length <= 50000, 'Expected vector layer');
        for (const f of l.features) {
            check(['LineString', 'Polygon'].includes(f.type) && Array.isArray(f.points), 'Invalid vector feature');
            check(f.points.length >= (f.type === 'Polygon' ? 3 : 2) && f.points.length <= 16384, 'Invalid point count');
            for (const p of f.points) {
                check(Array.isArray(p) && p.length === 2 && p.every(Number.isFinite) &&
                    p[0] >= b[0] && p[1] >= b[1] && p[0] <= b[2] && p[1] <= b[3], 'Invalid vector geometry');
            }
        }
    }
    return m;
}

export function fitBounds(b, width, height, mode = 'all') {
    const sx = width / (b[2] - b[0]), sy = height / (b[3] - b[1]);
    const scale = mode === 'width' ? sx : mode === 'height' ? sy : Math.min(sx, sy);
    return { x: (b[0] + b[2]) / 2, y: (b[1] + b[3]) / 2, scale };
}
export const screenToWorld = (v, p, w, h) => [v.x + (p[0] - w / 2) / v.scale, v.y - (p[1] - h / 2) / v.scale];
export const worldToScreen = (v, p, w, h) => [w / 2 + (p[0] - v.x) * v.scale, h / 2 - (p[1] - v.y) * v.scale];
export function zoomAt(v, p, w, h, factor, min, max) {
    const q = screenToWorld(v, p, w, h);
    const s = Math.max(min, Math.min(max, v.scale * factor));
    return { x: q[0] - (p[0] - w / 2) / s, y: q[1] + (p[1] - h / 2) / s, scale: s };
}

function el(tag, attrs = {}, content = '') {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
    e.textContent = content;
    return e;
}

export function mountAtlas(root, input) {
    const manifest = validateManifest(input);
    root.classList.add('atlas-html5');
    const toolbar = el('div', { class: 'atlas-toolbar' });
    const sidebar = el('aside', { class: 'atlas-layers' });
    const viewport = el('div', { class: 'atlas-viewport' });
    const canvas = el('canvas', { tabindex: '0', 'aria-label': 'Interactive atlas. Arrow keys pan, plus/minus zoom.' });
    const status = el('output', { class: 'atlas-coords' });
    const identity = el('small');
    const layerList = el('div');
    const selector = el('select', { 'aria-label': 'Map frame' });
    for (const f of manifest.frames) selector.append(el('option', { value: f.id }, f.title));
    toolbar.append(selector);
    sidebar.append(el('h3', {}, 'Layers'), layerList, identity);
    viewport.append(canvas, status);
    root.replaceChildren(toolbar, sidebar, viewport);
    const g = canvas.getContext('2d');
    check(g, 'Atlas needs a 2D canvas');
    let frame = manifest.frames[0], view, w = 1, h = 1, raf = 0, fitMode = 'all';
    const pointers = new Map();
    const states = new Map(manifest.layers.map(l => [l.id, { visible: l.visible !== false, opacity: l.opacity ?? 1 }]));
    const initialFit = () => fitBounds(frame.bounds, w, h);
    function invalidate() {
        if (!raf) raf = requestAnimationFrame(draw);
    }
    function draw() {
        raf = 0;
        const ratio = canvas.width / w;
        g.setTransform(ratio, 0, 0, ratio, 0, 0);
        g.fillStyle = '#20262b';
        g.fillRect(0, 0, w, h);
        for (const l of manifest.layers) {
            const state = states.get(l.id);
            if (l.frame !== frame.id || !state.visible || !state.opacity) continue;
            g.save();
            g.globalAlpha = state.opacity;
            for (const f of l.features) {
                g.beginPath();
                f.points.forEach((p, i) => {
                    const q = worldToScreen(view, p, w, h);
                    if (i) g.lineTo(...q);
                    else g.moveTo(...q);
                });
                const color = { road: '#e2c38a', river: '#37b8e7', area: '#b4d4e7' }[f.kind] ?? '#f4da75';
                g.strokeStyle = color;
                g.lineWidth = Math.max(1.3, Math.min(12, (f.width ?? 1) * view.scale));
                if (f.type === 'Polygon') {
                    g.closePath();
                    g.fillStyle = color;
                    g.globalAlpha = state.opacity * 0.14;
                    g.fill();
                    g.globalAlpha = state.opacity;
                }
                g.stroke();
            }
            g.restore();
        }
    }

    function layers() {
        layerList.replaceChildren();
        for (const l of manifest.layers.filter(l => l.frame === frame.id).reverse()) {
            const st = states.get(l.id);
            const row = el('section', { class: 'atlas-layer', 'data-layer-id': l.id });
            const label = el('label');
            const box = el('input', { type: 'checkbox', 'aria-label': 'Show ' + l.title });
            box.checked = st.visible;
            box.onchange = () => {
                st.visible = box.checked;
                invalidate();
            };
            const range = el('input', { type: 'range', min: '0', max: '100', 'aria-label': 'Opacity ' + l.title });
            range.value = String(Math.round(st.opacity * 100));
            const pct = el('span', {}, range.value + '%');
            range.oninput = () => {
                st.opacity = Number(range.value) / 100;
                pct.textContent = range.value + '%';
                invalidate();
            };
            label.append(box, el('span', {}, l.title));
            row.append(label, range, pct);
            layerList.append(row);
        }
    }
    function resize() {
        const rect = viewport.getBoundingClientRect();
        w = Math.max(1, rect.width);
        h = Math.max(1, rect.height);
        const d = Math.min(2, devicePixelRatio || 1);
        canvas.width = Math.round(w * d);
        canvas.height = Math.round(h * d);
        if (fitMode) view = fitBounds(frame.bounds, w, h, fitMode);
        invalidate();
    }
    function setFrame(id) {
        const found = manifest.frames.find(f => f.id === id);
        check(found, 'Unknown Atlas frame');
        frame = found;
        selector.value = id;
        identity.textContent = 'Read-only · Synthetic · ' + id + ' · SHA-256 ' + frame.pin.slice(0, 12);
        identity.title = frame.pin;
        status.textContent = '';
        pointers.clear();
        fitMode = 'all';
        view = initialFit();
        layers();
        invalidate();
    }
    function zoom(p, factor) {
        fitMode = null;
        const base = initialFit().scale;
        view = zoomAt(view, p, w, h, factor, base / 8, base * 128);
        invalidate();
    }
    const pf = e => {
        const r = canvas.getBoundingClientRect();
        return [e.clientX - r.left, e.clientY - r.top];
    };
    canvas.addEventListener('wheel', e => {
        e.preventDefault();
        zoom(pf(e), Math.exp(-Math.max(-250, Math.min(250, e.deltaY)) * 0.003));
    }, { passive: false });
    canvas.addEventListener('pointerdown', e => {
        canvas.setPointerCapture(e.pointerId);
        pointers.set(e.pointerId, pf(e));
        canvas.focus();
    });
    canvas.addEventListener('pointermove', e => {
        const p = pf(e);
        const world = screenToWorld(view, p, w, h);
        status.textContent = world.map(n => n.toFixed(1)).join(', ') + ' m · ' + view.scale.toFixed(2) + ' px/m';
        if (!pointers.has(e.pointerId)) return;
        const prior = pointers.get(e.pointerId);
        const others = [...pointers].filter(([id]) => id !== e.pointerId);
        if (others.length) {
            const q = others[0][1];
            const dist = Math.hypot(prior[0] - q[0], prior[1] - q[1]);
            if (dist > 5) zoom([(p[0] + q[0]) / 2, (p[1] + q[1]) / 2], Math.hypot(p[0] - q[0], p[1] - q[1]) / dist);
        } else {
            fitMode = null;
            view.x -= (p[0] - prior[0]) / view.scale;
            view.y += (p[1] - prior[1]) / view.scale;
        }
        pointers.set(e.pointerId, p);
        invalidate();
    });
    for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) canvas.addEventListener(ev, e => pointers.delete(e.pointerId));
    canvas.addEventListener('keydown', e => {
        const moves = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] };
        if (Object.hasOwn(moves, e.key)) {
            fitMode = null;
            const [x, y] = moves[e.key];
            view.x += x * 60 / view.scale;
            view.y += y * 60 / view.scale;
            invalidate();
            e.preventDefault();
        } else if (['+', '=', '-'].includes(e.key)) {
            zoom([w / 2, h / 2], e.key === '-' ? 0.8 : 1.25);
            e.preventDefault();
        }
    });
    selector.onchange = () => setFrame(selector.value);
    function control(text, action, id) {
        const button = el('button', { type: 'button' }, text);
        button.onclick = action;
        button.dataset.suiteMenuControl = id;
        toolbar.append(button);
    }
    for (const mode of ['all', 'width', 'height']) control('Fit ' + mode, () => {
        fitMode = mode;
        resize();
    }, 'atlas-fit-'+mode);
    control('Zoom in', () => zoom([w / 2, h / 2], 2), 'atlas-zoom-in');
    control('Zoom out', () => zoom([w / 2, h / 2], 0.5), 'atlas-zoom-out');
    const observer = new ResizeObserver(resize);
    observer.observe(viewport);
    resize();
    setFrame(frame.id);
    return {
        canvas,
        destroy() {
            observer.disconnect();
            cancelAnimationFrame(raf);
            root.replaceChildren();
        },
    };
}
