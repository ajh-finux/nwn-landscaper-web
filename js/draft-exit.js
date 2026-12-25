// SPDX-License-Identifier: MIT
// Browser close/reload can only show the native Stay/Leave prompt. Never attempt
// to save/export from beforeunload. Tool switches can show a separate choice.
export function watchDraftExit({label, dirty, signal, scope='tool', target=window}) {
    const risk = () => { try { return dirty() ? label : null; } catch { return label; } };
    const before = e => { if (risk()) { e.preventDefault(); e.returnValue = ''; } };
    const collect = e => { if (e.detail?.scope === scope) { const value=risk(); if(value) e.detail.labels.push(value); } };
    target.addEventListener('beforeunload',before,{signal});
    target.addEventListener('finux-draft-exit-check',collect,{signal});
    return risk;
}
export function draftExitLabels(target,scope='tool') {
    const detail={scope,labels:[]};
    target.dispatchEvent(new target.CustomEvent('finux-draft-exit-check',{detail}));
    return detail.labels;
}
// Unique per object, serial-matched receipt; an edit during export cannot clear
// newer work. Ordinary autosave is not an export.
export function createDraftRevisions(){
    const states=new Map();let seq=0;
    const key=object=>object?.name ? JSON.stringify([object.name,object.created??null]) : object;
    return {
        edit(object){if(object)states.set(key(object),++seq);},
        receipt(object){return states.get(key(object))??0;},
        exported(object,receipt){if((states.get(key(object))??0)!==receipt)return false;states.delete(key(object));return true;},
        dirty(){return states.size>0;},
    };
}
