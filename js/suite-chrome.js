// SPDX-License-Identifier: MIT
import { bindPaneDisclosure } from './pane-disclosure.js';
// Shared presentation controller. Do not mutate existing hidden properties,
// editor commands, draft data, or controls' event bindings.
export function bindChromeCollapse(container, {keep=[], label='top menu', collapsedClass='suite-chrome-collapsed', key, storage=globalThis.localStorage, onChange, edgeHost, edge="start", windowshade=false}={}) {
    if (!container || container.dataset.suiteChromeBound || container.querySelector(':scope > .suite-chrome-toggle')) return null;
    container.dataset.suiteChromeBound='true';
    const button=document.createElement('button');
    button.type='button';
    button.className='suite-chrome-toggle';
    if(windowshade) button.classList.add('pane-windowshade');
    button.dataset.chromeLabel=label;
    if(!container.id) container.id=`suite-pane-${key?.replace(/[^a-z0-9-]/gi,'-')??label.replace(/[^a-z0-9-]/gi,'-')}`;
    button.setAttribute('aria-controls',container.id);
    if(edgeHost){
        button.classList.add('suite-edge-handle',`suite-edge-${edge}`);
        button.innerHTML='<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 3L5 8l5 5"/></svg>';
    }
    for(const node of keep) node?.classList.add('suite-chrome-keep');
    container.classList.add('suite-chrome');
    let collapsed=false;
    try{collapsed=key&&storage?.getItem(key)==='true'}catch{}
    function applyCollapsed(value){
        collapsed=Boolean(value);
        container.classList.toggle(collapsedClass,collapsed);
        try{if(key)storage?.setItem(key,String(collapsed))}catch{}
        onChange?.(collapsed);
    }
    function set(value){
        collapsed=Boolean(value);
        container.classList.toggle(collapsedClass,collapsed);
        if(!edgeHost) button.textContent=collapsed?'⌄':'⌃';
        button.setAttribute('aria-expanded',String(!collapsed));
        button.setAttribute('aria-label',(collapsed?'Expand ':'Collapse ')+label);
        button.title=button.getAttribute('aria-label');
        try{if(key)storage?.setItem(key,String(collapsed))}catch{}
        onChange?.(collapsed);
    }
    if(windowshade){
        // Class visibility preserves each child’s own hidden/disabled state.
        // Do not repurpose edge controls or the independent Dockview mechanism.
        (edgeHost??container).append(button);
        const disclosure=bindPaneDisclosure(button,{open:!collapsed,label,
            hidesFocus:active=>container.contains(active)&&!keep.some(node=>node?.contains(active)),
            apply:open=>applyCollapsed(!open)});
        return Object.freeze({set:value=>disclosure.set(!value),button});
    }
    button.onclick=()=>set(!collapsed);
    (edgeHost??container).append(button);
    set(collapsed);
    return Object.freeze({set,button});
}

/** One compact top menu for Landscaper and GIS. Its owning surface provides
 * the existing brand and status summary; collapse retains both original
 * nodes and the existing preference key. No command state is copied. */
export function bindCompactTopbar(container, {brand, summary, key, toggleAfterSummary=false}) {
    if (!container || container.dataset.suiteChromeBound) return null;
    container.classList.add('suite-compact-topbar');
    brand?.classList.add('suite-topbar-brand');
    summary?.classList.add('suite-topbar-summary');
    const collapse=bindChromeCollapse(container,{keep:[brand,summary],label:'top menu',key});
    // A surface with its summary first keeps the actual keyboard-focusable
    // toggle beside it, rather than spending a new row on the last child.
    if (toggleAfterSummary && collapse && summary?.parentElement===container) summary.after(collapse.button);
    return collapse;
}

/** Shared suite header presentation; all surfaces use one preference.
 *  A single control cycles full -> compact -> line -> full. No tool state or
 *  draft commands are touched, and the same button retains keyboard focus. */
export function bindSuiteHeaderModes(surfaces, {storage=globalThis.localStorage,key='finux.suite.headerMode.v1'}={}) {
    const modes=['full','compact','line'];
    let mode='full';
    try {
        const saved=storage?.getItem(key);
        if(modes.includes(saved))mode=saved;
        else if(storage?.getItem('finux.suite.topCollapsed.v1')==='true'||
                storage?.getItem('finux.landscaper.topCollapsed.v1')==='true')mode='compact';
    }catch{}
    const controls=[];
    for(const {container,keep=[]} of surfaces){
        if(!container)continue;
        container.classList.add('suite-chrome','suite-three-state-header');
        for(const node of keep)node?.classList.add('suite-chrome-keep');
        const button=document.createElement('button');
        button.type='button';button.className='suite-chrome-toggle suite-header-cycle';
        if(!container.id)container.id='suite-header-'+controls.length;
        button.setAttribute('aria-controls',container.id);
        button.innerHTML='<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 10L8 5l5 5"/></svg>';
        container.append(button);
        controls.push({container,button});
        button.onclick=()=>set(modes[(modes.indexOf(mode)+1)%modes.length]);
    }
    function set(value){
        if(!modes.includes(value))return;
        mode=value;
        try{storage?.setItem(key,mode)}catch{}
        for(const {container,button} of controls){
            container.dataset.suiteHeaderMode=mode;
            container.classList.toggle('suite-chrome-collapsed',mode!=='full');
            button.setAttribute('aria-expanded',String(mode!=='line'));
            const next=mode==='full'?'Use compact suite header':mode==='compact'?'Collapse suite header to line':'Expand suite header to full';
            button.title=next;
            button.setAttribute('aria-label',next);
        }
    }
    set(mode);
    return Object.freeze({set,get mode(){return mode},buttons:controls.map(x=>x.button)});
}
