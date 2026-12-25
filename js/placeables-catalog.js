// SPDX-License-Identifier: MIT
// Source discovery and local selection are deliberately separate from asset authority.
export const PAGE_SIZE = 24;
export function inventoryKey(asset) {
    return JSON.stringify([asset.source ?? null, asset.row, asset.model]);
}
export function catalogInventory(rows) {
    const seen = new Set();
    return rows.filter(row => row && typeof row.model === 'string' && row.model && Number.isInteger(row.row))
        .map(row => Object.freeze({row:row.row, model:row.model, source:typeof row.source==='string'?row.source:null,
            name:String(row.name??row.model), label:String(row.label??'')}))
        .filter(row => {const key=inventoryKey(row);if(seen.has(key))return false;seen.add(key);return true;});
}
export function queryInventory(rows,{query='',source='',offset=0,limit=PAGE_SIZE,scope='all',selection=new Map()}={}) {
    const words=query.toLowerCase().trim().split(/[\s_]+/).filter(Boolean);
    const matching=rows.filter(a=>(!source || (a.source??'@unknown')===source)
        && (scope==='all' || selection.get(inventoryKey(a))===scope)
        && words.every(w=>[a.name,a.label,a.model,a.source??''].join(' ').toLowerCase().includes(w)));
    return {total:matching.length,rows:matching.slice(offset,offset+limit)};
}
export function draftManifest(rows,selection) {
    // Not a native package, approval or version pin. A source row is discovery identity only.
    return {schema:'finux.placeables-selection-draft.v1',authority:'local-draft',versionPinned:false,
        assets:rows.filter(a=>selection.has(inventoryKey(a))).map(a=>({...a,decision:selection.get(inventoryKey(a))}))};
}
