// SPDX-License-Identifier: MIT
import {mountDockResize} from './dock-resize.js';
import { paneHeading, bindPresentationShade, mountDockPaneActions, createPaneMenu } from './suite-pane.js';
export function mountDockZones(root,zones,names,key,signal,surface=root,options={}) {
    // A dock owns every listener for its lifetime, even in standalone GIS.
    const upstream=signal, lifetime=new AbortController();
    signal=lifetime.signal;
    if(upstream?.aborted) return;
    upstream?.addEventListener('abort',()=>lifetime.abort(),{once:true,signal});
    window.addEventListener('pagehide',event=>{if(!event.persisted)lifetime.abort();},{signal});
    const registered=new Map();
    const activeSurface=()=>root.isConnected&&root.getClientRects().length>0&&
        (!document.querySelector('dialog:modal')||document.querySelector('dialog:modal').contains(root));
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem(key)) || {}; } catch {}
    const menu=createPaneMenu(root,signal,{toggle:options.toggleMenu===true});
    const resize=options.resize?mountDockResize(root,zones,key,signal,options.resize):null;
    let dragged;
    let gesture;
    const moveHint = document.createElement('div');
    moveHint.className = 'dock-move-hint';
    moveHint.setAttribute('role', 'status');
    root.append(moveHint);
    const line = document.createElement('div');
    line.className = 'dock-line';
    const panes = zone => Array.from(zone.children).filter(el => el.matches('[data-dock-pane]'));
    function save() {
        const layout = Object.fromEntries(zones.map(zone => [zone.id, panes(zone).map(el => el.id)]));
        try { localStorage.setItem(key, JSON.stringify(layout)); } catch {}
    }
    function finish(message = '') {
        const active = gesture;
        clearTimeout(active?.timer);
        moveHint.textContent = message;
        gesture = null;
        dragged = null;
        if (active?.id != null && active.handle.hasPointerCapture(active.id)) active.handle.releasePointerCapture(active.id);
        line.remove();
        root.classList.remove('docking');
    }
    function position(zone, event) {
        const before = panes(zone).find(el => {
            if (el === dragged || !el.getClientRects().length) return false;
            const rect = el.getBoundingClientRect();
            return event.clientY < rect.top + rect.height / 2;
        });
        showPosition(zone, before);
    }
    function showPosition(zone, before) {
        zone.insertBefore(line, before || null);
        const bounds = zone.getBoundingClientRect();
        const visible = panes(zone).filter(el => el !== dragged && el.getClientRects().length);
        const offset = before?.getBoundingClientRect().top ?? visible.at(-1)?.getBoundingClientRect().bottom ?? bounds.bottom;
        line.style.top = zone.scrollTop + Math.max(0, Math.min(offset - bounds.top, zone.clientHeight - 3)) + 'px';
    }
    function zoneAt(event) {
        const hit = document.elementFromPoint(event.clientX, event.clientY)?.closest('[data-dock-zone]');
        return zones.includes(hit) ? hit : null;
    }
    function place(zone) {
        const handle = gesture.handle;
        const accessible = gesture.latched || gesture.keyboard;
        zone.insertBefore(dragged, line);
        save();
        const slot = panes(zone).filter(el => el.getClientRects().length).indexOf(dragged) + 1;
        finish(accessible ? `Placed in ${zone.dataset.dockZone}, position ${slot}.` : '');
        if (accessible) handle.focus({preventScroll: true});
    }
    function commit(zone, event) {
        position(zone, event);
        place(zone);
    }
    function keyboardPosition() {
        const zone = zones[gesture.zoneIndex];
        const others = panes(zone).filter(el => el !== dragged && el.getClientRects().length);
        gesture.slot = Math.max(0, Math.min(gesture.slot, others.length));
        const next = others[gesture.slot];
        showPosition(zone, next);
        moveHint.textContent = `${gesture.name} · ${zone.dataset.dockZone}, position ${gesture.slot + 1} of ${others.length + 1}. Left/Right: dock. Up/Down: position. Enter: place. Esc: cancel.`;
    }
    function keyboardMove(event, handle, el, name) {
        const confirm = ['Enter', ' '].includes(event.key);
        if (!gesture && confirm) {
            event.preventDefault();
            if (event.repeat) return;
            const zone = el.parentElement;
            gesture = {handle, keyboard: true, name, zoneIndex: zones.indexOf(zone),
                slot: panes(zone).filter(pane => pane.getClientRects().length).indexOf(el)};
            dragged = el;
            root.classList.add('docking');
            keyboardPosition();
            event.stopImmediatePropagation();
            return;
        }
        if (!gesture?.keyboard || gesture.handle !== handle) return;
        if (confirm) {
            if (!event.repeat) {
                place(line.parentElement);
            }
        } else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
            const delta = event.key === 'ArrowLeft' ? -1 : 1;
            gesture.zoneIndex = (gesture.zoneIndex + delta + zones.length) % zones.length;
            gesture.slot = 0;
            keyboardPosition();
        } else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
            gesture.slot += event.key === 'ArrowUp' ? -1 : 1;
            keyboardPosition();
        } else if (event.key === 'Tab') {
            finish();
            return;
        } else return;
        event.preventDefault();
        event.stopImmediatePropagation();
    }
    function register(el) {
        if (!el.matches('section[id], #canvasPanel, [data-suite-pane][id]') || el.hasAttribute('data-dock-pane')) return;
        el.dataset.dockPane = '';
        const handle = document.createElement('button');
        handle.type = 'button';
        handle.className = 'dock-grip';
        const heading = el.querySelector('h3,h2,h4');
        const name = el.getAttribute('aria-label') || heading?.textContent.trim() || el.id;
        handle.setAttribute('aria-label', 'Move ' + name);
        handle.title = 'Drag, hold then click, or press Enter or Space to choose a dock with the arrow keys.';
        handle.setAttribute('aria-description', handle.title);
        handle.textContent = '⠿';
        const header=paneHeading(el,name);
        const hasShade=header.querySelector('.pane-windowshade,.suite-chrome-toggle');
        if(!hasShade) bindPresentationShade(el,{header,label:name,key:key+'.shade.'+el.id});
        const record=mountDockPaneActions(el,header,name,{reopen:options.reopen?.[el.id],menuButton:menu.summary,signal,beforeClose:options.beforeClose?.[el.id]});
        menu.register(record);
        header.prepend(handle);resize?.register(el,header,name);
        registered.set(el,handle);
        handle.addEventListener('pointerdown', event => {
            if (!activeSurface() || gesture || !event.isPrimary || event.button !== 0) return;
            moveHint.textContent = '';
            gesture = {handle, id: event.pointerId, x: event.clientX, y: event.clientY};
            gesture.timer = setTimeout(() => {
                gesture.latched = true;
                handle.focus({preventScroll: true});
                dragged = el;
                root.classList.add('docking');
                moveHint.textContent = 'Move pane · Click a dock position or press Esc to cancel';
            }, 450);
            handle.setPointerCapture(event.pointerId);
            event.preventDefault();
        });
        if (options.headerDrag !== false && header) {
            header.dataset.headerDrag = '';
            header.addEventListener('pointerdown', event => {
                if (!activeSurface() || gesture || !event.isPrimary || event.button !== 0 || event.target.closest('button,input,select,textarea,a,[contenteditable],[role=button]')) return;
                moveHint.textContent = '';
                gesture = {handle, id:event.pointerId, x:event.clientX, y:event.clientY};
                handle.setPointerCapture(event.pointerId);
                event.preventDefault();
            },{signal});
        }
        handle.addEventListener('pointermove', event => {
            if (gesture?.handle !== handle || gesture.id !== event.pointerId) return;
            if (!dragged) {
                if (Math.hypot(event.clientX - gesture.x, event.clientY - gesture.y) < 4) return;
                clearTimeout(gesture.timer);
                dragged = el;
                root.classList.add('docking');
            }
            const zone = zoneAt(event);
            if (zone) position(zone, event);
            else line.remove();
        });
        handle.addEventListener('pointerup', event => {
            if (gesture?.handle !== handle || gesture.id !== event.pointerId) return;
            if (gesture.latched) {
                gesture.released = true;
                return;
            }
            const zone = dragged && zoneAt(event);
            if (zone) commit(zone, event);
            else finish();
        });
        const cancel = event => {
            if (gesture?.handle === handle && gesture.id === event.pointerId) finish();
        };
        handle.addEventListener('pointercancel', cancel);
        handle.addEventListener('lostpointercapture', event => { if (!gesture?.released) cancel(event); });
        const dest = zones.find(z => Array.isArray(saved[z.id]) && saved[z.id].includes(el.id));
        if (dest) {
            const order = saved[dest.id];
            const next = panes(dest).find(other => order.indexOf(other.id) > order.indexOf(el.id));
            dest.insertBefore(el, next || null);
        }
    }

    zones.forEach((zone, index) => {
        zone.dataset.dockZone = names[index];
        [...zone.children].forEach(register);
        const observer=new MutationObserver(records => {
            for (const record of records) for (const el of record.addedNodes) if (el.nodeType === 1) register(el);
        });
        observer.observe(zone, {childList:true});
        signal?.addEventListener('abort',()=>observer.disconnect(),{once:true});
    });
    // Only the placement gesture owns map input while Move mode is latched.
    window.addEventListener('pointermove', event => {
        if(gesture&&!activeSurface()) finish();
        if (!gesture?.released || !event.isPrimary) return;
        const zone = zoneAt(event);
        if (zone) position(zone, event);
        else line.remove();
    }, {capture:true,signal});
    window.addEventListener('pointerdown', event => {
        if(gesture&&!activeSurface()) finish();
        if (!gesture?.released || !event.isPrimary || event.button !== 0) return;
        gesture.destination = zoneAt(event);
        if (!gesture.destination && !surface.contains(event.target)) {
            finish();
            return;
        }
        event.preventDefault();
        event.stopImmediatePropagation();
    }, {capture:true,signal});
    window.addEventListener('click', event => {
        if(gesture&&!activeSurface()) finish();
        if (!gesture?.released || event.button !== 0) return;
        const zone = zoneAt(event);
        if (zone && zone === gesture.destination) commit(zone, event);
        event.preventDefault();
        event.stopImmediatePropagation();
    }, {capture:true,signal});
    window.addEventListener('blur', () => finish(), {signal});
    window.addEventListener('keydown', event => {
        if(!activeSurface()){if(gesture)finish();return;}
        const handle = event.target.closest?.('.dock-grip');
        if (handle && root.contains(handle) && event.key !== 'Escape') {
            const pane = handle.closest('[data-dock-pane]');
            keyboardMove(event, handle, pane, handle.getAttribute('aria-label'));
            return;
        }
        if (!gesture || event.key !== 'Escape') return;
        finish('Move cancelled. Original position kept.');
        event.preventDefault();
        event.stopImmediatePropagation();
    }, {capture:true,signal});
    const dialogObserver=new MutationObserver(()=>{if(gesture&&!activeSurface())finish();});
    dialogObserver.observe(document.body,{subtree:true,attributes:true,attributeFilter:['open','hidden']});
    root.classList.add('dock-layout');
    signal.addEventListener('abort',()=>{
        finish();dialogObserver.disconnect();
        for(const [pane,handle] of registered){handle.remove();delete pane.dataset.dockPane;}
        menu.destroy();moveHint.remove();root.classList.remove('dock-layout');
    },{once:true});
}
