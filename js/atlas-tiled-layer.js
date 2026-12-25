// SPDX-License-Identifier: MIT
// A compact area view is an evidence layer, not a terrain source or edit.
const hash=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const bounds=b=>Array.isArray(b)&&b.length===4&&b.every(Number.isFinite)&&b[0]<b[2]&&b[1]<b[3];
const overlap=(a,b)=>Math.min(a[2],b[2])>Math.max(a[0],b[0])&&Math.min(a[3],b[3])>Math.max(a[1],b[1]);
const check=(ok,m)=>{if(!ok)throw Error(m)};
export function validateTiledLayer(layer){
    check(layer?.type==='raster'&&layer.role==='built'&&hash(layer.sha256)&&bounds(layer.bounds)&&Array.isArray(layer.tiles)&&layer.tiles.length>0&&layer.tiles.length<=256,'Invalid compact area view');
    const seen=new Set();
    for (let i=0;i<layer.tiles.length;i++){
        const tile=layer.tiles[i];
        check(typeof tile.id==='string'&&/^[A-Za-z0-9:_-]{1,128}$/.test(tile.id)&&!seen.has(tile.id)&&typeof tile.areaId==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(tile.areaId)&&bounds(tile.bounds)&&hash(tile.sha256)&&
            Array.isArray(tile.imageSize)&&tile.imageSize.length===2&&tile.imageSize.every(n=>Number.isSafeInteger(n)&&n>0&&n<=1024)&&
            typeof tile.url==='string'&&tile.url.length<=1024,'Invalid compact tile');
        seen.add(tile.id);
        check(tile.bounds[0]>=layer.bounds[0]&&tile.bounds[1]>=layer.bounds[1]&&tile.bounds[2]<=layer.bounds[2]&&tile.bounds[3]<=layer.bounds[3],'Tile outside layer extent');
        check(layer.tiles.slice(0,i).every(prior=>!overlap(prior.bounds,tile.bounds)),'Overlapping compact tiles');
    }
    // Native summaries staged by the guarded compact exporter retain a
    // full-bleed north-up pixel grid. Do not accept correct hashes attached
    // to an arbitrary flipped, shifted, cropped, or swapped tile placement.
    if(layer.evidence?.kind==='native-summary-png'){
        check(layer.evidence.orientation==='north-up'&&typeof layer.areaId==='string'&&
            layer.evidence.imageSha256===layer.sha256&&hash(layer.evidence.registrationSha256)&&
            Array.isArray(layer.imageSize)&&layer.imageSize.length===2&&layer.imageSize.every(n=>Number.isSafeInteger(n)&&n>0),
            'Missing native compact grid registration');
        const [width,height]=layer.imageSize,[west,south,east,north]=layer.bounds;
        const close=(a,b)=>Math.abs(a-b)<1e-7;
        check(layer.tiles.length===Math.ceil(width/512)*Math.ceil(height/512),'Incomplete native compact pixel coverage');
        for(const tile of layer.tiles){
            const match=/^([A-Za-z0-9_-]+):(\d+):(\d+)$/.exec(tile.id);
            check(match&&match[1]===layer.areaId&&tile.areaId===layer.areaId,'Compact tile identity does not match its native area');
            const r=Number(match[2]),c=Number(match[3]),l=c*512,t=r*512,rr=Math.min(width,l+512),bb=Math.min(height,t+512);
            check(l<rr&&t<bb&&tile.imageSize[0]===rr-l&&tile.imageSize[1]===bb-t,'Invalid native compact pixel cell');
            const expected=[west+(east-west)*l/width,south+(north-south)*(height-bb)/height,west+(east-west)*rr/width,south+(north-south)*(height-t)/height];
            check(expected.every((v,j)=>close(v,tile.bounds[j])),'Native compact tile bounds contradict its north-up pixel cell');
        }
    }
    return layer;
}
export function compactTileURL(tile,manifestURL){
    check(/^images\/[A-Za-z0-9._-]+\.png$/.test(tile.url),'Invalid tile registry path');
    const url=new URL(tile.url,manifestURL),base=new URL('./images/',manifestURL);
    check(url.origin===base.origin&&url.pathname.startsWith(base.pathname)&&!url.username&&!url.password&&!url.search&&!url.hash,'Tile is outside same-origin registry');
    return url.href;
}
export function pinnedTileURL(tile, baseURL, prefix){
    const base=new URL(baseURL),u=new URL(tile.url,base);
    check(typeof prefix==='string'&&prefix.startsWith('/')&&prefix.endsWith('/')&&prefix.length>1&&hash(tile.sha256)&&
        u.origin===base.origin&&u.pathname===prefix+'tile-'+tile.sha256+'/'&&!u.username&&!u.password&&!u.hash&&
        u.searchParams.get('v')===tile.sha256&&[...u.searchParams].length===1,'Tile outside authenticated pinned registry');
    return u.href;
}
export async function loadCompactTiles(layer, manifestURL, signal, resolveURL=compactTileURL){
    validateTiledLayer(layer);
    // Initial pilot is compact by design. Larger mosaics must use bounded on-screen LOD/cache, not load the world.
    check(layer.tiles.length<=16,'Compact tile pilot supports at most sixteen visible tiles');
    const loaded=[];
    try{
        for(const t of layer.tiles){
            const r=await fetch(resolveURL(t,manifestURL),{signal,credentials:'same-origin',redirect:'error'});
            check(r.ok&&r.headers.get('content-type')?.startsWith('image/png'),'Compact tile not available');
            const cap=8*1024*1024;check(Number(r.headers.get('content-length'))<=cap&&r.body,'Compact tile exceeds 8 MiB');
            const chunks=[];let total=0;const reader=r.body.getReader();
            try{for(;;){const {value,done}=await reader.read();if(done)break;total+=value.byteLength;check(total<=cap,'Compact tile exceeds 8 MiB');chunks.push(value)}}
            finally{await reader.cancel().catch(()=>{});reader.releaseLock()}
            const bytes=new Uint8Array(total);let pos=0;for(const c of chunks){bytes.set(c,pos);pos+=c.length}
            const digest=[...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(n=>n.toString(16).padStart(2,'0')).join('');
            check(digest===t.sha256,'Compact tile digest mismatch');
            const data=new DataView(bytes.buffer);check(bytes.byteLength>=24&&data.getUint32(0)===0x89504e47&&data.getUint32(4)===0x0d0a1a0a&&data.getUint32(8)===13&&data.getUint32(12)===0x49484452&&data.getUint32(16)===t.imageSize[0]&&data.getUint32(20)===t.imageSize[1],'Compact tile dimensions mismatch');
            const bitmap=await createImageBitmap(new Blob([bytes],{type:'image/png'}));loaded.push({...t,bitmap});check(bitmap.width===t.imageSize[0]&&bitmap.height===t.imageSize[1],'Decoded tile size mismatch');
        }
        return loaded;
    }catch(e){for(const t of loaded)t.bitmap.close();throw e}
}

// A region's compact reference is one logical overlay composed of independently
// pinned area layers. This pilot refuses an over-budget mosaic rather than
// silently dropping later areas; viewport/LOD streaming is a future extension.
export function registeredCompactLayers(manifest,region){
    const frames=manifest?.frames?.filter(f=>f.units==='metres'&&f.regionId===region?.id)??[];
    check(frames.length===1,'No unique matching registered world frame');
    const frame=frames[0],layers=manifest.layers.filter(l=>l.frame===frame.id&&l.role==='built'&&l.tiles);
    check(layers.length>0,'No registered compact area layers');
    const registration=new Map(),owners=new Map(),tiles=[];
    for(const a of region.areaIndex??[]){check(!registration.has(a.areaId),'Ambiguous area registration');registration.set(a.areaId,a)}
    for(const l of layers){
        validateTiledLayer(l);
        if(l.evidence?.kind==='native-summary-png'){
            const a=registration.get(l.areaId);
            check(a&&l.evidence.regionId===region.id&&l.bounds.every((v,j)=>Math.abs(v-[a.placement.x,a.placement.y,a.placement.x+a.width,a.placement.y+a.height][j])<1e-7),'Native compact parent bounds contradict registered full area');
        }
        for(const t of l.tiles){
            const e=registration.get(t.areaId);
            check(e&&e.placement.rotation===0&&t.bounds[0]>=e.placement.x&&t.bounds[1]>=e.placement.y&&t.bounds[2]<=e.placement.x+e.width&&t.bounds[3]<=e.placement.y+e.height,'Compact tile does not match area registration');
            check(!owners.has(t.areaId)||owners.get(t.areaId)===l.id,'Multiple compact revisions registered for the same area');
            check(!tiles.some(prior=>overlap(prior.bounds,t.bounds)),'Overlapping tiles in regional compact overlay');
            owners.set(t.areaId,l.id);tiles.push(t);
            check(tiles.length<=16,'Regional compact pilot supports at most sixteen tiles; select a smaller registered scope');
        }
    }
    return {regionId:frame.regionId,layers};
}
export async function loadRegisteredCompactLayers(manifest,region,manifestURL,signal,resolveURL=compactTileURL){
    const selected=registeredCompactLayers(manifest,region),all=[];
    try{
        for(const l of selected.layers)all.push(...await loadCompactTiles(l,manifestURL,signal,resolveURL));
        return {regionId:selected.regionId,tiles:all};
    }catch(err){for(const t of all)t.bitmap.close();throw err}
}
