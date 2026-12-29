// SPDX-License-Identifier: MIT
// Presentation-only library: commands and document visibility belong to the
// containing editor. No pane operation changes a draft or invokes Apply.
export const dockZoneNames = Object.freeze(['Upper Left','Lower Left','Upper Right','Lower Right']);
const shades = new WeakMap();
const actions = new WeakMap();

export function bindPaneShade(pane,button,{initial=false,key,storage=globalThis.localStorage,label='pane',render,onChange}={}) {
    let collapsed=Boolean(initial);
    try { if(key && storage?.getItem(key)!=null) collapsed=storage.getItem(key)==='true'; } catch {}
    function set(value) {
        collapsed=Boolean(value);
        render?.(collapsed);
        button.setAttribute('aria-expanded',String(!collapsed));
        button.title=(collapsed?'Expand ':'Collapse ')+label;
        button.setAttribute('aria-label',button.title);
        try { if(key) storage?.setItem(key,String(collapsed)); } catch {}
        onChange?.(collapsed);
    }
    button.onclick=()=>{if(!collapsed&&actions.get(pane)?.beforeClose?.()===false)return;set(!collapsed);};
    const control=Object.freeze({set,button,get collapsed(){return collapsed;}});
    shades.set(pane,control);
    set(collapsed);
    return control;
}

export function paneHeading(pane,title) {
    let header=pane.querySelector(':scope > .pane-heading, :scope > .shared-panel-heading');
    if(header) return header;
    header=document.createElement('div');header.className='pane-heading';
    const heading=pane.querySelector(':scope > h2, :scope > h3, :scope > h4');
    if(heading) {heading.before(header);header.append(heading);}
    else {const h=document.createElement('h3');h.textContent=title;header.append(h);pane.prepend(header);}
    const close=pane.querySelector(':scope > .panel-close');
    if(close) header.append(close);
    return header;
}

export function bindPresentationShade(pane,{label,key,header=paneHeading(pane,label)}={}) {
    const existing=shades.get(pane);
    if(existing) return existing;
    const button=document.createElement('button');button.type='button';
    button.className='suite-chrome-toggle';
    button.setAttribute('aria-controls',pane.id);
    const close=header.querySelector('.panel-close,.pane-close-icon,#canvasPanelClose');
    header.insertBefore(button,close||null);
    pane.classList.add('suite-chrome');header.classList.add('suite-chrome-keep');
    return bindPaneShade(pane,button,{label,key,render:collapsed=>{
        pane.classList.toggle('suite-chrome-collapsed',collapsed);
        button.textContent=collapsed?'⌄':'⌃';
    }});
}

// Dock visibility is independent of native/editor-owned .hidden state.
// Closed views stay mounted so no inputs/history are reconstructed.
export function setPaneClosed(pane,closed) {
    pane.toggleAttribute('data-suite-pane-closed',Boolean(closed));
}
export const paneIsOpen=pane=>!!pane&&!pane.hidden&&!pane.hasAttribute('data-suite-pane-closed');
export function requestPaneClose(pane){if(actions.get(pane)?.beforeClose?.()===false)return false;setPaneClosed(pane,true);return true;}
export function togglePane(pane,opts={}){if(paneIsOpen(pane)){requestPaneClose(pane);return paneIsOpen(pane);}return revealPane(pane,opts);}
export function revealPane(pane,{focus=true}={}) {
    const control=actions.get(pane);
    if(pane.hidden && control?.reopen) control.reopen();
    if(pane.hidden) return false;
    setPaneClosed(pane,false);
    const shade=shades.get(pane);
    if(shade) shade.set(false);
    else {
        const button=pane.querySelector(':scope > .pane-heading .pane-windowshade[aria-expanded="false"]');
        button?.click();
    }
    if(focus) {
        pane.querySelector('.dock-grip,.suite-chrome-toggle,.pane-windowshade')?.focus({preventScroll:true});
        pane.scrollIntoView({block:'nearest',inline:'nearest'});
    }
    return true;
}

export function mountDockPaneActions(pane,header,label,{reopen,menuButton,signal,beforeClose}={}) {
    if(actions.has(pane)) return actions.get(pane);
    const existingClose=header.querySelector('.panel-close,.pane-close-icon,#canvasPanelClose,[data-suite-pane-close]');
    // Existing close buttons can carry editor-specific meaning (deactivate
    // selection/tool, etc.). Keep those handlers; do not impersonate them.
    const close=existingClose||document.createElement('button');
    if(!existingClose) {
        close.type='button';close.className='suite-pane-close';close.textContent='×';
        close.title='Close '+label;close.setAttribute('aria-label',close.title);
        close.dataset.suitePaneClose='';
        header.append(close);
        close.onclick=()=>{if(requestPaneClose(pane))menuButton?.focus({preventScroll:true});};
    }
    const observer=new MutationObserver(records=>{
        if(records.some(r=>r.attributeName==='hidden')&&!pane.hidden) setPaneClosed(pane,false);
    });
    observer.observe(pane,{attributes:true,attributeFilter:['hidden']});
    signal?.addEventListener('abort',()=>{observer.disconnect();if(!existingClose)close.remove();actions.delete(pane);},{once:true});
    const record={pane,label,reopen,close,beforeClose};
    actions.set(pane,record);return record;
}

export function createPaneMenu(root,signal,{toggle=false}={}) {
    const menu=document.createElement('details');menu.className='suite-pane-menu';
    const summary=document.createElement('summary');summary.textContent='Panels';summary.setAttribute('aria-label','Panels');
    const list=document.createElement('div');list.className='suite-pane-menu-list';menu.append(summary,list);
    root.append(menu);
    const entries=new Map();
    const update=()=>{
        for(const [record,button] of entries) {
            const {pane,label,reopen}=record;
            button.disabled=pane.hidden&&!reopen;
            const closed=pane.hidden||pane.hasAttribute('data-suite-pane-closed');
            button.textContent=(closed?'Show ':toggle?'Hide ':'Focus ')+label;
            if(toggle){button.setAttribute('aria-pressed',String(!closed));button.setAttribute('aria-controls',pane.id);}
            button.title=button.disabled?'Available when its editor tool is active':button.textContent;
        }
    };
    const register=record=>{
        if(entries.has(record)) return;
        const button=document.createElement('button');button.type='button';
        button.onclick=()=>{if(toggle){togglePane(record.pane,{focus:false});menu.open=false;}else if(revealPane(record.pane))menu.open=false;};
        list.append(button);entries.set(record,button);
        update();
        const observer=new MutationObserver(update);
        observer.observe(record.pane,{attributes:true,attributeFilter:['hidden','data-suite-pane-closed']});
        signal?.addEventListener('abort',()=>observer.disconnect(),{once:true});
    };
    menu.addEventListener('toggle',update);
    return {register,summary,destroy:()=>menu.remove()};
}

export function createDockColumns(prefix,{columnClass='suite-dock-column',zoneClass='suite-dock-zone',ids}={}) {
    const columns=['left','right'].map(side=>{
        const column=document.createElement('div');column.className=columnClass;column.dataset.side=side;return column;
    });
    const zones=dockZoneNames.map((name,i)=>{
        const zone=document.createElement('div');zone.id=ids?.[i]??prefix+'-'+i;zone.className=zoneClass;columns[i>>1].append(zone);return zone;
    });
    return {columns,zones,names:dockZoneNames};
}
