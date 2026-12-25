// SPDX-License-Identifier: MIT
// Explicit module revisions are independent of the workspace's save token.
const hex = /^[a-f0-9]{64}$/;
const native = /^[a-z0-9_]{1,16}$/;
export const baseKeys = ['module_id','module_serial','module_sha256','area','area_serial','are_sha256','git_sha256','editable_sha256'];

export function moduleBase(row) {
    if (!row || typeof row.module_id !== 'string' || !native.test(row.area ?? '') ||
        !Number.isSafeInteger(row.module_serial) || row.module_serial < 1 ||
        !Number.isSafeInteger(row.area_serial) || row.area_serial < 1 ||
        !['module_sha256','are_sha256','git_sha256','editable_sha256'].every(k => hex.test(row[k] ?? '')))
        throw new Error('Invalid module revision receipt.');
    return Object.fromEntries(baseKeys.map(k => [k,row[k]]));
}
export function sameModuleBase(a,b) {
    a=moduleBase(a);b=moduleBase(b);
    return baseKeys.every(k=>a[k]===b[k]);
}
export function modulePullLink(row,base) {
    const rev=moduleBase(row),url=new URL('./',base);
    url.search=new URLSearchParams({modulePull:rev.area,moduleSerial:String(rev.module_serial),moduleSha:rev.module_sha256,areaSerial:String(rev.area_serial)});
    return url;
}
export function parseModulePull(params) {
    if (!params.has('modulePull')) return null;
    const area=params.get('modulePull'),module_serial=Number(params.get('moduleSerial')),module_sha256=params.get('moduleSha'),area_serial=Number(params.get('areaSerial'));
    if (!native.test(area ?? '') || !hex.test(module_sha256??'') || !Number.isSafeInteger(module_serial)||module_serial<1 || !Number.isSafeInteger(area_serial)||area_serial<1 ||
        ['modulePull','moduleSerial','moduleSha','areaSerial'].some(k=>params.getAll(k).length!==1))
        throw new Error('Invalid module pull link.');
    return {area,module_serial,module_sha256,area_serial};
}
export async function documentSha(bytes) {
    if (!globalThis.crypto?.subtle) throw new Error('Exact saved-draft verification requires HTTPS or localhost.');
    const b=new Uint8Array(await crypto.subtle.digest('SHA-256',bytes));
    return [...b].map(x=>x.toString(16).padStart(2,'0')).join('');
}
export function reviewedExport(list,area,digest) {
    const matches=(list?.reviewed_exports??[]).filter(row=>row.area===area && row.draft_sha256===digest && typeof row.export_id==='string');
    if(matches.length===0&&list?.automatic_export_registration===true)return 'auto';
    if (matches.length!==1) throw new Error(matches.length?'More than one reviewed native export matches this draft.':'No reviewed native export matches this saved draft. Export and review it first.');
    return matches[0].export_id;
}
export function saveRequest(base,exportId,bytes,requestId) {
    const parts=[];
    for(let i=0;i<bytes.length;i+=8192)parts.push(String.fromCharCode(...bytes.subarray(i,i+8192)));
    return {request_id:requestId,base:moduleBase(base),export_id:exportId,draft_b64:btoa(parts.join(''))};
}

// Native replay has its own command journal. Only explicitly routed terrain
// strokes are enabled in the owner preview; local-only authoring stays locked.
export function nativeTerrainStrokeAllowed({ preview, live, sameArea, owner, viewing, invited, hostCanvas, layerBlocked, tool }) {
    return preview === true && live === true && sameArea === true && owner === true &&
        viewing === false && invited === false && hostCanvas === false && layerBlocked === false &&
        ['raise','lower','smooth','flatten'].includes(tool);
}

// An acknowledged snapshot's identity is part of its reviewed native export.
export function sharedSnapshotProof(expected,headers,document) {
    if(!expected || !native.test(expected.editor_name??'') || typeof expected.session!=='string'|| !expected.session ||
        !Number.isSafeInteger(expected.seq)||expected.seq<1 || typeof expected.version!=='string'||!expected.version ||
        document?.name!==expected.editor_name ||
        headers.get('X-Landscaper-Session')!==expected.session ||
        headers.get('X-Landscaper-Seq')!==String(expected.seq) ||
        headers.get('X-Landscaper-Version')!==expected.version)
        throw new Error('Shared snapshot identity changed. Wait for the acknowledged saved area.');
    return {editor_name:expected.editor_name,session:expected.session,seq:expected.seq,version:expected.version};
}
