// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The live path check: Check paths again a moment after each edit, its result on the Paths button and as markers on the map.

import { shared } from './canvas-state.js';
import { api, engine, NEEDS_ENGINE } from './api.js';
import { $, say, store } from './dom.js';
import { rememberKept } from './exportsettings.js';
import { showError } from './report.js';
import { liveCheckArea } from './export.js';
import { liveButton, liveState } from './routes.js';
import { guest } from './guest.js';

/** What app.js gives this file (initLive): `area()`, `readOnly()`, `view`, `stroke()` (the stroke under way, if any) and
 *  `showEngine()` (the banner when the engine is not running). */
let ctx = null;

/** Whether the check is on (remembered in this browser), its timer, and the edits it has seen. */
export const live = { on: store.get('landscaper.live') !== 'off', timer: null, running: false, again: false, edits: 0 };

// Live check: Check paths again a moment after each edit, one at a time
// (serve does one request at a time; an export waits behind it). A result
// for an area that has changed since is dropped and the check runs again.
const LIVE_DELAY = 1500;

/** Shows the live check on its button: `state` is 'ok', 'warn', 'bad', 'busy' or 'off', `text` its label and `title` its
 *  tooltip (routes.js liveButton). Off, no engine, or a page opened by invite shows that whatever is asked. */
export function showLive(state, text, title) {
    const b = $('btnLive');
    const s = liveButton({ on: live.on, up: engine.up, state, text, title, owner: guest.owner, area: guest.area });
    b.className = `top-btn live ${s.state}`;
    b.setAttribute('aria-disabled', String(s.off));
    $('liveText').textContent = s.text;
    b.title = s.title;
}

/** Counts an edit and checks paths again a moment after the last one, when Paths is on and the engine is there. */
export function checkSoon() {
    if (shared.active || ctx.readOnly() || guest.owner) return;
    live.edits++;
    clearTimeout(live.timer);
    // (a canvas is checked by its pieces, which come with cutting)
    if (shared.active || !live.on || !ctx.area() || ctx.area().canvas || !engine.up) return;
    showLive('busy', 'Paths…', 'Waiting for you to stop editing.');
    live.timer = setTimeout(liveCheck, LIVE_DELAY);
}

async function liveCheck() {
    if (shared.active || guest.owner || ctx.readOnly() || !live.on || !ctx.area() || !engine.up) return;
    if (ctx.stroke()) return; // its end schedules one
    if (live.running) {
        live.again = true;
        return;
    }
    live.running = true;
    const edits = live.edits,
        checked = ctx.area();
    showLive('busy', 'Paths…', 'Checking how NWN will path this area.');
    let report = null,
        error = null;
    try {
        report = await liveCheckArea();
        rememberKept(checked, report);
    } catch (err) {
        error = err;
    }
    live.running = false;
    if (live.again || edits !== live.edits || checked !== ctx.area()) {
        live.again = false;
        if (live.on && ctx.area()) live.timer = setTimeout(liveCheck, LIVE_DELAY);
        return;
    }
    if (error) {
        if (engine.up) showLive('bad', 'Paths error', error.message);
        else ctx.showEngine(); // (the engine stopped: Paths goes off rather than red)
        return;
    }
    ctx.view.setMarkers(report.warnings || []);
    const [state, text, title] = liveState(report);
    showLive(state, text, report.warnings?.length ? `${title}\nMarkers (M) shows or hides them on the map.` : title);
}

// The markers on the map: shown or hidden (M); the checks go on. Hidden until the builder shows them, and then remembered.
// (A new key: the old one was written on every start, so it can't tell a choice from the old default.)
const MARKERS_KEY = 'landscaper.markersShown';
function showMarkers(on) {
    ctx.view.setShowMarkers(on);
    $('btnMarkers').classList.toggle('active', on);
    $('btnMarkers').querySelector('.lbl').textContent = on ? 'Markers' : 'Markers hidden';
    $('btnMarkers').title = on
        ? "The path check's markers show on the map (M): click to hide them; the checks go on"
        : "The path check's markers are hidden (M): click to show them on the map";
}

/** Sets up the Paths and Markers buttons. */
export function initLive(c) {
    ctx = c;
    $('btnMarkers').onclick = () => {
        const on = !$('btnMarkers').classList.contains('active');
        store.set(MARKERS_KEY, on ? 'on' : 'off');
        showMarkers(on);
    };
    showMarkers(store.get(MARKERS_KEY) === 'on');

    $('btnLive').onclick = async () => {
        if (shared.active || guest.owner) {
            say(guest.owner ? $('btnLive').title : 'Use Check paths through the shared session.');
            return;
        }
        // Off for want of the engine: started since? (Asking again sets engine.up when it answers.) Then the click turns it on.
        const wasDown = !engine.up;
        if (wasDown) {
            // (api() says the engine is up only for its JSON answer, not for a file server's page)
            await api('/api/me');
            if (engine.up) ctx.showEngine();
        }
        if (!engine.up) {
            showError(NEEDS_ENGINE, 'Path check needs the engine');
            return;
        }
        live.on = wasDown || !live.on;
        store.set('landscaper.live', live.on ? 'on' : 'off');
        if (live.on) checkSoon();
        else {
            clearTimeout(live.timer);
            ctx.view.setMarkers([]);
            showLive('off');
        }
    };
    showLive('off');
}
