// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT
import { toolRegistry, viewContext } from './finux-tool-registry.js';
import { bindSuiteHeaderModes } from './suite-chrome.js';
import { draftExitLabels } from './draft-exit.js';
import { ask } from './ask.js';
import { ICONS } from './icons.js';
import { mountSuiteCommandMenus } from './suite-command-menu.js';
import { keymap } from './keys.js';

/** Keep the map and its editor instance mounted. An active view gets a read-only
 * snapshot, and the modal layer prevents click-through and editor shortcuts. */
export function initFinuxToolShell({ entry, label, dialog, picker, close, content, description, context, snapshot, chat, nativeHandoff }) {
    const registry = toolRegistry();
    let active = 'landscaper', cancel, previous, suspended=null, nativeBusy=false;
    const preferenceKey = 'finux.suite.activeTool.v1';
    const suiteName = 'NWN World Builder';
    const valid = id => id === 'landscaper' || !!registry.get(id);
    function remember(id) {
        if (!valid(id)) return;
        try { localStorage.setItem(preferenceKey, id); } catch { /* private/disabled storage */ }
    }
    function remembered() {
        try { const id = localStorage.getItem(preferenceKey); return valid(id) ? id : 'landscaper'; }
        catch { return 'landscaper'; }
    }
    const pickers = [entry, picker];
    // One registry, two existing chrome surfaces. The native chooser remains
    // the responsive fallback, not an independent source of navigation state.
    const viewIcons = {
        atlas: 'suite-atlas', worldview: 'suite-worldview', landscaper: 'suite-landscaper',
        architect: 'room', placeables: 'things', 'texture-foundry': 'suite-texture-foundry',
    };
    const preferredOrder = Object.keys(viewIcons);
    const viewCaptions={atlas:'Atlas',worldview:'GIS',landscaper:'Landscaper',architect:'Architect',placeables:'Library','texture-foundry':'Foundry'};
    const visibleLabel=view=>viewCaptions[view.id]??view.label;
    let iconRequest = 0;
    function switcher(select) {
        const wrapper = document.createElement('div');
        wrapper.className = 'suite-view-switcher';
        const strip = document.createElement('div');
        strip.className = 'suite-view-icons';
        strip.setAttribute('role', 'group');
        strip.setAttribute('aria-label', suiteName + ' views');
        wrapper.title = suiteName;
        select.before(wrapper);
        const name=document.createElement('span');
        name.className='suite-brand-name';name.textContent=suiteName;
        wrapper.append(name, select, strip);
        const buttons = new Map();
        strip.addEventListener('keydown', event => {
            const keys = ['ArrowLeft', 'ArrowRight', 'Home', 'End'];
            if (!keys.includes(event.key)) return;
            const items = [...strip.querySelectorAll('button')];
            const at = items.indexOf(event.target);
            if (at < 0) return;
            event.preventDefault();
            event.stopPropagation();
            const i = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 :
                (at + items.length + (event.key === 'ArrowLeft' ? -1 : 1)) % items.length;
            items[i]?.focus();
        });
        return { wrapper, strip, select, buttons, name };
    }
    const surfaces = pickers.map(switcher);
    async function chooseIcon(id) {
        if (id === active) return;
        const request = ++iconRequest;
        await open(id);
        // Keep keyboard focus in the appropriate existing chrome on success
        // or cancellation, without stealing focus from a newer navigation.
        if (request !== iconRequest) return;
        focusCurrentView();
    }
    function focusCurrentView() {
        const surface = surfaces[active === 'landscaper' ? 0 : 1];
        const button = surface.buttons.get(active);
        if (button?.getClientRects().length) button.focus({ preventScroll: true });
        else if (surface.select.getClientRects().length) surface.select.focus({ preventScroll: true });
        else surface.wrapper.closest('.suite-three-state-header')?.querySelector('.suite-header-cycle')?.focus({preventScroll:true});
    }
    function updateSwitcher(surface, items) {
        const ids = new Set(items.map(v => v.id));
        for (const [id, button] of surface.buttons) {
            if (!ids.has(id)) { button.remove(); surface.buttons.delete(id); }
        }
        for (const [index, view] of items.entries()) {
            let button = surface.buttons.get(view.id);
            if (!button) {
                button = document.createElement('button');
                button.type = 'button';
                button.className = 'suite-view-icon';
                button.dataset.suiteView = view.id;
                const glyph = document.createElement('span');
                glyph.setAttribute('aria-hidden', 'true');
                glyph.className = 'suite-view-glyph';
                glyph.innerHTML = ICONS[viewIcons[view.id]] ?? ICONS.open;
                const caption=document.createElement('span');caption.className='suite-view-caption';caption.setAttribute('aria-hidden','true');
                button.append(glyph,caption);
                button.addEventListener('click', () => void chooseIcon(view.id));
                surface.buttons.set(view.id, button);
            }
            button.setAttribute('aria-label', view.label);
            button.title = view.label;
            button.querySelector('.suite-view-caption').textContent=visibleLabel(view);
            button.setAttribute('aria-pressed', String(view.id === active));
            if (surface.strip.children[index] !== button)
                surface.strip.insertBefore(button, surface.strip.children[index] ?? null);
        }
        surface.wrapper.hidden = items.length === 1;
    }

    // Trusted bundled same-origin srcdoc views inherit the one host preference,
    // not a second saved scale or the host's CSS zoom. Maps remain unscaled.
    function syncFrameAppearance(frame) {
        if (!(frame instanceof HTMLIFrameElement) || !frame.classList.contains('finux-suite-frame') || !frame.hasAttribute('srcdoc')) return;
        try {
            const root=frame.contentDocument?.documentElement;
            if (!root) return;
            const host=getComputedStyle(document.documentElement);
            for (const name of ['--editor-ui-scale','--editor-text-scale']) {
                const value=Number(host.getPropertyValue(name).trim());
                root.style.setProperty(name, String(value>=.75&&value<=1.5?value:1));
            }
        } catch { /* ignore unavailable frame; no unrelated document access */ }
    }
    content.addEventListener('load',event=>syncFrameAppearance(event.target),true);
    if(typeof MutationObserver!=='undefined') {
        const observer=new MutationObserver(()=>content.querySelectorAll('iframe.finux-suite-frame[srcdoc]').forEach(syncFrameAppearance));
        observer.observe(document.documentElement,{attributes:true,attributeFilter:['style']});
    }

    const viewBar = surfaces[1].wrapper.parentElement;
    const homeBar=entry.closest('#topbar');
    const homeBrand=entry.closest('.brand'),homeSummary=homeBar?.querySelector('#areaInfo');
    homeBar?.classList.add('suite-compact-topbar');
    homeBrand?.classList.add('suite-topbar-brand');homeSummary?.classList.add('suite-topbar-summary');
    // Presentation-only float: never reparent the mounted tool or replace its
    // browsing context. The underlying editor remains inert while modal.
    const bar=surfaces[1].wrapper.parentElement;
    const applicationMenus=mountSuiteCommandMenus({nativeHost:homeBar,companionHost:bar,content,active:()=>active,keyLabel:key=>keymap.label(key)});
    const floatButton=document.createElement('button');
    floatButton.type='button'; floatButton.id='suiteViewDockToggle'; floatButton.className='suite-tool-float suite-chrome-keep';
    floatButton.setAttribute('aria-pressed','false');
    bar.insertBefore(floatButton,close);
    const handle=document.createElement('button');
    handle.type='button';handle.className='suite-tool-move suite-chrome-keep';
    handle.textContent='Move';handle.hidden=true;handle.title='Drag or use arrow keys to move this floating view';
    bar.insertBefore(handle,floatButton);
    let floating=false, drag=null;
    function position(x,y) {
        const r=dialog.getBoundingClientRect();
        const left=Math.max(0,Math.min(x,Math.max(0,innerWidth-r.width)));
        const top=Math.max(0,Math.min(y,Math.max(0,innerHeight-r.height)));
        dialog.style.setProperty('--tool-float-left',left+'px');
        dialog.style.setProperty('--tool-float-top',top+'px');
    }
    function setFloating(value) {
        floating=Boolean(value);
        dialog.classList.toggle('suite-tool-floating',floating);
        floatButton.textContent=floating?'Redock':'Float view';
        floatButton.title=floating?'Restore full suite view':'Float inside suite; not a separate window';
        floatButton.setAttribute('aria-pressed',String(floating));
        handle.hidden=!floating;
        if(floating)position(innerWidth*.04,innerHeight*.04);
        else {
            dialog.style.removeProperty('--tool-float-left');
            dialog.style.removeProperty('--tool-float-top');
        }
    }
    floatButton.addEventListener('click',()=>setFloating(!floating));
    handle.addEventListener('pointerdown',e=>{
        if(!floating||e.button!==0)return;
        const r=dialog.getBoundingClientRect();
        drag={id:e.pointerId,x:e.clientX-r.left,y:e.clientY-r.top};
        handle.setPointerCapture(e.pointerId);
    });
    handle.addEventListener('pointermove',e=>{if(drag?.id===e.pointerId)position(e.clientX-drag.x,e.clientY-drag.y)});
    function finish(e){if(drag?.id===e.pointerId)drag=null}
    handle.addEventListener('pointerup',finish);handle.addEventListener('pointercancel',finish);
    handle.addEventListener('lostpointercapture',finish);
    handle.addEventListener('keydown',e=>{
        const d={ArrowUp:[0,-16],ArrowDown:[0,16],ArrowLeft:[-16,0],ArrowRight:[16,0]}[e.key];
        if(!floating||!d)return;
        e.preventDefault();const r=dialog.getBoundingClientRect();position(r.left+d[0],r.top+d[1]);
    });
    window.addEventListener('resize',()=>{if(floating){const r=dialog.getBoundingClientRect();position(r.left,r.top)}});
    setFloating(false);
    bindSuiteHeaderModes([{container:homeBar,keep:[homeBrand,homeSummary,applicationMenus?.nativeMenu]},
        {container:viewBar,keep:[surfaces[1].wrapper,description,close,floatButton,handle,dialog.querySelector('.suite-chat-entry'),applicationMenus?.companionMenu]}]);
    function menu() {
        const rank = id => preferredOrder.includes(id) ? preferredOrder.indexOf(id) : preferredOrder.length;
        const items = [{ id: 'landscaper', label: 'NWN Landscaper' }, ...registry.list()]
            .sort((a,b) => rank(a.id)-rank(b.id));
        for (const el of pickers) {
            el.replaceChildren(...items.map(v=>{
                const option=new Option(visibleLabel(v),v.id);
                option.title=v.label;option.setAttribute('aria-label',v.label);
                return option;
            }));
            el.value = active;
            el.title = items.find(v=>v.id===active)?.label??suiteName;
        }
        for (const surface of surfaces) updateSwitcher(surface, items);
        entry.hidden = items.length === 1;
        for (const part of Array.isArray(label) ? label : [label]) part.hidden = !entry.hidden;
    }
    function sourceDraftLabels(){
        const labels=draftExitLabels(window);
        for(const frame of content.querySelectorAll('iframe.finux-suite-frame[srcdoc]'))try{labels.push(...draftExitLabels(frame.contentWindow));}catch{}
        return labels;
    }
    // Preserve the original companion DOM and its abort controller while
    // revealing the already-mounted real native editor. No page navigation,
    // iframe detachment or draft-exit confirmation occurs for this round trip.
    async function openNative(tool,url){
        if(!nativeHandoff||nativeBusy||suspended||!dialog.open||active!==tool||!['atlas','worldview'].includes(tool))return false;
        nativeBusy=true;const from=active,focus=document.activeElement,button=nativeHandoff.button;
        try{
            if(!await nativeHandoff.load(url,tool))return false;
            const original={hidden:button.hidden,text:button.textContent,title:button.title,href:button.getAttribute('href'),target:button.getAttribute('target'),className:button.className,onclick:button.onclick};
            suspended={id:from,focus,original};active='landscaper';dialog.close();chat?.setTool(false);menu();
            button.hidden=false;button.textContent=from==='atlas'?'Return to Atlas':'Return to NWN GIS';button.title='Return to the preserved original view';button.href='#';button.target='_self';button.classList.add('suite-chrome-keep');
            button.onclick=e=>{e.preventDefault();void resumeNative()};
            button.focus({preventScroll:true});return true;
        } finally {nativeBusy=false}
    }
    async function resumeNative(){
        if(!suspended||nativeBusy)return false;
        nativeBusy=true;
        try{
            if(!await nativeHandoff.canReturn())return false;
            const saved=suspended,button=nativeHandoff.button;
            dialog.showModal();chat?.setTool(true);active=saved.id;suspended=null;menu();
            Object.assign(button,{hidden:saved.original.hidden,textContent:saved.original.text,title:saved.original.title,className:saved.original.className,onclick:saved.original.onclick});
            for(const k of ['href','target'])if(saved.original[k]===null)button.removeAttribute(k);else button.setAttribute(k,saved.original[k]);
            if(saved.focus?.isConnected)saved.focus.focus({preventScroll:true});else focusCurrentView();
            return true;
        }catch{nativeHandoff.notify('Could not return; the original view is still preserved.');return false}
        finally{nativeBusy=false}
    }
    window.addEventListener('beforeunload',e=>{if(suspended&&sourceDraftLabels().length){e.preventDefault();e.returnValue=''}});
    let leaveQuestion=null;
    async function mayLeave() {
        if(active==='landscaper')return true;
        const labels=sourceDraftLabels();
        if(!labels.length)return true;
        if(leaveQuestion)return false;
        leaveQuestion=ask({title:'Unexported work',text:labels.join('\n')+'\n\nStay to export or save with this tool. Leaving may lose session-only drafts; saved copies are not deleted.',ok:'Leave anyway',cancel:'Stay and export/save',danger:true});
        const leave=await leaveQuestion;leaveQuestion=null;
        if(!leave)menu();return leave;
    }
    async function home() {
        if(nativeBusy)return false;
        if(suspended)return true;
        if(!await mayLeave())return false;
        cancel?.abort();
        if (dialog.open) { dialog.close(); chat?.setTool(false); }
        content.replaceChildren();
        active = 'landscaper'; menu(); remember(active);
        if (previous?.isConnected) previous.focus();
        return true;
    }
    async function open(id, object = null) {
        if(nativeBusy)return false;
        if(suspended){if(id===suspended.id)return resumeNative();if(id==='landscaper')return true;nativeHandoff.notify('Return to the preserved '+(suspended.id==='atlas'?'Atlas':'NWN GIS')+' view before switching tools.');return false}
        if (id === 'landscaper') return home();
        if(!await mayLeave())return false;
        const view = registry.get(id);
        if (!view) return false;
        cancel?.abort();
        const pending = cancel = new AbortController();
        const info = viewContext(context());
        const entering = !dialog.open;
        if (entering) { previous = document.activeElement; chat?.setTool(true); dialog.showModal(); }
        active = id; menu();
        if (entering) focusCurrentView();
        description.textContent = [view.label, document.querySelector('meta[name=finux-review-build]')?.content, id==='architect'?'Local drafts · linked areas read-only':id==='worldview'?'Regional drafts · source read-only':'Read-only', info.area].filter(Boolean).join(' · ');
        description.title = description.textContent;
        content.textContent = 'Opening ' + view.label + '…';
        try {
            const result = await view.open({ context: info, object, data: snapshot(info), signal: pending.signal });
            if (pending.signal.aborted || active !== id) return false;
            if (!(result instanceof HTMLElement)) throw new TypeError('View did not return a panel.');
            content.replaceChildren(result);
            remember(id);
            return true;
        } catch (error) {
            if (pending.signal.aborted || active !== id) return false;
            content.textContent = 'Could not open ' + view.label + '. Return to Landscaper or choose another view.';
            console.warn('Finux tool view failed to open.', error);
            return false;
        }
    }
    for (const e of pickers) e.addEventListener('change', () => void open(e.value));
    close.addEventListener('click', home);
    dialog.addEventListener('cancel', e => { e.preventDefault(); home(); });
    dialog.addEventListener('keydown', e => e.stopPropagation());
    menu();
    return Object.freeze({
        install: view => { const accepted = registry.install(view); menu(); return accepted; },
        uninstall: id => { const removed = registry.uninstall(id); if (active === id) home(); else menu(); return removed; },
        openObject: raw => { const route = registry.route(raw, context()); return route ? open(route.id, route.object) : Promise.resolve(false); },
        // Called after registry installation. An explicit URL takes precedence;
        // unknown IDs safely fall back to Landscaper rather than another tool.
        restoreInitial: explicit => open(explicit == null ? remembered() : valid(explicit) ? explicit : 'landscaper'),
        open,openNative,
    });
}
