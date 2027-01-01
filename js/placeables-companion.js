// SPDX-License-Identifier: MIT
import { api, failure } from './api.js';
import { watchDraftExit } from './draft-exit.js';
import { localAssetTags,writeAssetTags,parseAssetQuery,matchesAssetTags,mountTagEditor,queryURL } from './asset-semantic-metadata.js';
import { bindChromeCollapse } from './suite-chrome.js';
import { inventoryKey, catalogInventory, queryInventory, draftManifest, PAGE_SIZE } from './placeables-catalog.js';

const el=(tag,cls='',label='')=>{const n=document.createElement(tag);n.className=cls;n.textContent=label;return n;};
const field=(label,node)=>{const l=el('label','pc-field',label);l.append(node);return l;};
const button=(text,fn)=>{const b=el('button','',text);b.type='button';b.onclick=fn;return b;};

export function placeablesAdapter({models}) {
    // Lives for this editor session only. It never changes the authority or the map.
    const decisions=new Map();let tags=localAssetTags();const tagKey=a=>'placeable:'+inventoryKey(a);let exported;
    const signature=()=>JSON.stringify([[...decisions].sort(([a],[b])=>a.localeCompare(b)),Object.entries(tags).filter(([k])=>k.startsWith('placeable:')).sort(([a],[b])=>a.localeCompare(b))]);exported=signature();
    return {id:'placeables',label:'NWN Placeables Browser',access:'read-only',objectTypes:[],
        async open({signal}) {
            tags=localAssetTags();
            watchDraftExit({label:'Placeables shortlist not exported',signal,dirty:()=>signature()!==exported});
            const host=el('section','pc-catalog');
            const css=el('link');css.rel='stylesheet';css.href=new URL('../css/placeables-catalog.css',import.meta.url).href;
            host.append(css);
            const shell=el('div','pc-shell'), controls=el('aside','pc-controls'), main=el('main','pc-main'), right=el('aside','pc-inspector');
            host.append(shell);shell.append(controls,main,right);
            controls.append(el('h2','','Placeables'));
            const q=el('input');q.type='search';q.placeholder='Name or culture:hill-dwarf material:slate';if(new URLSearchParams(location.search).get('finuxCatalog')==='placeable')q.value=new URLSearchParams(location.search).get('query')??'';q.setAttribute('aria-label','Search placeables');
            const source=el('select'), scope=el('select');scope.append(new Option('All discovered','all'),new Option('Shortlisted','include'),new Option('Excluded','exclude'));
            source.append(new Option('All source packs',''));
            const liveLink=el('a','','Live guide query');liveLink.href=queryURL('placeable',q.value);controls.append(field('Search',q),field('Source pack',source),field('Draft view',scope),liveLink);
            const draftInfo=el('p','pc-status');controls.append(draftInfo);
            const download=button('Export selection JSON',()=>{
                const blob=new Blob([JSON.stringify({...draftManifest(rows,decisions),semanticMetadataDraft:rows.filter(a=>tags[tagKey(a)]).map(a=>({source:a.source,row:a.row,model:a.model,draftTags:tags[tagKey(a)]}))},null,2)+'\n'],{type:'application/json'});
                const url=URL.createObjectURL(blob), a=el('a');a.href=url;a.download='placeables-selection-draft.json';a.click();exported=signature();setTimeout(()=>URL.revokeObjectURL(url),1000);
            });
            const reset=button('Clear draft',()=>{decisions.clear();for(const k of Object.keys(tags))if(k.startsWith('placeable:'))delete tags[k];writeAssetTags(tags,'placeable:');exported=signature();render();});
            download.dataset.suiteMenuControl='placeables-export';reset.dataset.suiteMenuControl='placeables-reset';controls.append(download,reset,el('p','pc-muted','Selection draft only. Source packs and map remain unchanged.'));
            const proposal=el('section','pc-proposal');proposal.append(el('strong','','Proposed management'),el('p','','Stage imported packs · approve reviewed assets · pin content versions · export approved subset. Requires catalog authority; not available in this review.'));
            controls.append(proposal);
            const detailTitle=el('h2','','Asset details'),details=el('section','pc-details');right.append(detailTitle,details);
            const status=el('p','pc-status','Loading registered catalog…'), grid=el('div','pc-grid'), paging=el('div','pc-paging');
            main.append(status,grid,paging);
            const prev=button('Previous',()=>{offset=Math.max(0,offset-PAGE_SIZE);render();});
            const next=button('Next',()=>{offset+=PAGE_SIZE;render();});prev.dataset.suiteMenuControl='placeables-prev';next.dataset.suiteMenuControl='placeables-next';paging.append(prev,next);
            let rows=[],offset=0,selected=null,seq=0,observer=null;
            function preview(img,asset,wanted) {
                if (!asset.source || !models()) {img.alt='Preview unavailable';return;}
                models().thumbnail(asset.model,wanted).then(url=>{if(wanted()){if(url && !models().missing?.has(asset.model))img.src=url;else img.alt='Preview unavailable';}}).catch(()=>{if(wanted())img.alt='Preview unavailable';});
            }
            function inspect(asset) {
                selected=asset;details.replaceChildren();
                if(!asset){details.append(el('p','pc-muted','Select a catalog entry.'));return;}
                const pic=el('img','pc-large-preview');pic.alt='Loading actual model preview';
                if(asset.source){details.append(pic);preview(pic,asset,()=>!signal.aborted&&selected===asset);}
                else details.append(el('p','pc-muted','Model source unresolved; no preview available.'));
                details.append(el('h3','',asset.name));
                const list=el('dl','pc-metadata');
                for(const [k,v] of Object.entries({'Model resref':asset.model,'Appearance row':asset.row,'Label':asset.label,'Source pack':asset.source??'Unresolved','Content version':'Not reported by engine','Approval':'Not reported by engine'}))list.append(el('dt','',k),el('dd','',String(v)));
                details.append(list,mountTagEditor({draft:tags[tagKey(asset)],save:value=>{if(Object.keys(value).length)tags[tagKey(asset)]=value;else delete tags[tagKey(asset)];writeAssetTags(tags,'placeable:');render()}}));
                const state=decisions.get(inventoryKey(asset));details.append(el('p','pc-status',state==='include'?'Shortlisted in draft':state==='exclude'?'Excluded in draft':'Not selected'));
                const actions=el('div','pc-actions');details.append(actions);
                const choose=d=>{if(d)decisions.set(inventoryKey(asset),d);else decisions.delete(inventoryKey(asset));render();};
                const add=button('Shortlist',()=>choose('include'));add.disabled=!asset.source||state==='include';
                const exclude=button('Exclude',()=>choose('exclude'));exclude.disabled=state==='exclude';
                const clear=button('Clear',()=>choose(null));clear.disabled=!state;
                add.dataset.suiteMenuControl='placeables-shortlist';exclude.dataset.suiteMenuControl='placeables-exclude';clear.dataset.suiteMenuControl='placeables-clear';actions.append(add,exclude,clear);
            }
            function render() {
                if(signal.aborted)return;
                const token=++seq;observer?.disconnect();grid.replaceChildren();
                const parsed=parseAssetQuery(q.value);liveLink.href=queryURL('placeable',q.value);const semanticRows=rows.filter(a=>matchesAssetTags(tags[tagKey(a)]??{},parsed));
                const opts={query:parsed.text,source:source.value,scope:scope.value,selection:decisions};
                let found=queryInventory(semanticRows,{...opts,offset});
                if(offset>=found.total&&offset){offset=Math.max(0,Math.floor((found.total-1)/PAGE_SIZE)*PAGE_SIZE);found=queryInventory(semanticRows,{...opts,offset});}
                status.textContent=found.total?(`${found.total.toLocaleString()} appearance rows · ${offset+1}–${offset+found.rows.length}`):'No matching appearance rows.';
                prev.disabled=!offset;next.disabled=offset+PAGE_SIZE>=found.total;
                const kept=rows.filter(a=>decisions.has(inventoryKey(a))||tags[tagKey(a)]).length;
                draftInfo.textContent=`${kept} draft decisions (this session)`;download.disabled=!kept;reset.disabled=!kept;
                const previews=new Map();
                if(globalThis.IntersectionObserver)observer=new IntersectionObserver(entries=>{for(const e of entries)if(e.isIntersecting){const a=previews.get(e.target);observer.unobserve(e.target);preview(e.target,a,()=>!signal.aborted&&token===seq&&e.target.isConnected);}}, {root:main,rootMargin:'80px'});
                for(const a of found.rows) {
                    const b=button('',()=>{inspect(a);for(const peer of grid.children)peer.classList.toggle('pc-selected',peer===b);});
                    b.className='pc-card';if(selected===a)b.classList.add('pc-selected');
                    const thumb=el('img','pc-thumb');thumb.alt=a.source?'Loading model preview':'Source unresolved';
                    const d=decisions.get(inventoryKey(a));b.append(thumb,el('strong','',a.name),el('small','',a.model+' · '+(a.source??'Unresolved')),el('small','pc-decision',d??''));
                    grid.append(b);
                    if(a.source){if(observer){previews.set(thumb,a);observer.observe(thumb);}else preview(thumb,a,()=>!signal.aborted&&token===seq);}
                }
                inspect(selected);
            }
            const changed=()=>{offset=0;render();};q.oninput=changed;source.onchange=changed;scope.onchange=changed;
            bindChromeCollapse(controls,{label:'catalog filters',key:'finux.placeables.filters.v1',edgeHost:shell,edge:'start'});
            bindChromeCollapse(right,{label:'asset details',key:'finux.placeables.details.v1',edgeHost:shell,edge:'end'});
            signal.addEventListener('abort',()=>{observer?.disconnect();seq++;},{once:true});
            try {
                const r=await api('/api/placeables',{signal,cache:'no-store'});
                if(!r.ok)throw Error(await failure(r));
                rows=catalogInventory((await r.json()).placeables??[]);
                if(signal.aborted)return host;
                if(!rows.length)throw Error('No appearance rows returned by engine.');
                const counts=new Map();for(const a of rows){const k=a.source??'@unknown';counts.set(k,(counts.get(k)??0)+1);}
                for(const [k,n] of [...counts].sort(([a],[b])=>a.localeCompare(b)))source.append(new Option(`${k==='@unknown'?'Unresolved':k} (${n})`,k));
                // Waiting until installed by shell prevents disconnected thumbnails being skipped.
                requestAnimationFrame(()=>render());
            } catch(error) {if(!signal.aborted)status.textContent='Catalog unavailable: '+String(error.message??error);}
            return host;
        }};
}
