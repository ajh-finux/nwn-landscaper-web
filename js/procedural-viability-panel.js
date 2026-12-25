// SPDX-License-Identifier: MIT
import { makeViabilityRevision } from './procedural-viability.js';

const rank={warning:0,unknown:1};
const keyOf=(key,issue)=>JSON.stringify([key,issue.code,issue.routeId,issue.featureId,issue.issueId]);
export function updateIssueCache(cache,{full,groups}) {
    if(full) cache.clear();
    for(const [key,value] of groups) cache.set(key,value);
}

export function viabilityReviewKey(doc,workspace) {
    if (!doc?.region || !workspace) return null;
    const region=doc.region;
    return 'finux:viability-review:1:'+JSON.stringify([
        workspace, region.id, Object.entries(region.sourceHashes??{}).sort(([a],[b])=>a.localeCompare(b)),
        region.areaIndex.map(e=>[e.areaId,e.resref,e.placement.x,e.placement.y,e.placement.z,e.placement.rotation,e.width,e.height,e.availability])
            .sort(([a],[b])=>a.localeCompare(b)),
    ]);
}
export function makeIssueReview(storage) {
    let key=null, skipped=new Set();
    function save() {
        try {
            if (!key) return;
            if (skipped.size) storage.setItem(key,JSON.stringify([...skipped]));
            else storage.removeItem(key);
        } catch { /* The current tab keeps working without storage. */ }
    }
    return {
        load(nextKey) {
            key=nextKey;
            skipped=new Set();
            if (!key) return;
            try {
                const value=JSON.parse(storage.getItem(key)??'[]');
                if (Array.isArray(value)) skipped=new Set(value.filter(id=>typeof id==='string'));
            } catch { /* Ignore corrupt or unavailable storage. */ }
        },
        skipped(key) { return skipped.has(key); },
        skip(key) { skipped.add(key); save(); },
        resume(key) { if (skipped.delete(key)) save(); },
        reconcile(keys) {
            const active=new Set(keys);
            let changed=false;
            for(const key of skipped) if(!active.has(key)) {skipped.delete(key);changed=true;}
            if(changed) save();
        },
        visible(issues,filter) { return issues.filter(f=>skipped.has(f.key)===(filter==='skipped')); },
    };
}
export function mountViability({focus,showFix,canApply,applyFix,manual,showUphill=()=>{}}) {
    const el=id=>document.getElementById(id);
    const summary=el('viabilityStatus'), list=el('viabilityIssues'), position=el('viabilityPosition');
    const guidance=el('viabilityGuidance'), next=el('viabilityNext'), previous=el('viabilityPrevious');
    const previewButton=el('viabilityPreview'), apply=el('viabilityApply'), manualButton=el('viabilityManual');
    const check=el('viabilityCheck'), skip=el('viabilitySkip'), openFilter=el('viabilityFilterOpen');
    const skippedFilter=el('viabilityFilterSkipped'), empty=el('viabilityEmpty');
    const review=makeIssueReview({
        getItem:key=>localStorage.getItem(key),setItem:(key,value)=>localStorage.setItem(key,value),
        removeItem:key=>localStorage.removeItem(key),
    });
    let filter='open', visible=[];
    let baseline,routes=[],acceptedRoutes=[],grids=new Map(), worker=null, timer, full=true, okay=false;
    let changed=new Set(), cache=new Map(), selected=null, preview=null, findings=[];
    let desiredIndex=null;
    const revision=makeViabilityRevision();

    function clearPreview() {
        if(preview) showFix(null);
        preview=null;
    }
    function countSummary() {
        if(!okay) return;
        const warnings=findings.filter(f=>f.severity==='warning').length;
        const unknown=findings.length-warnings, count=review.visible(findings,'skipped').length;
        summary.textContent='Regional geometry viability · '+warnings+' warning(s) · '+unknown+' unable to assess'
            +(count?' · '+count+' skipped, still unresolved':'');
    }
    function draw() {
        const current=visible.find(f=>f.key===selected), i=visible.indexOf(current);
        const n=visible.length;
        position.textContent=i<0?n+' issue(s)':(i+1)+' of '+n;
        previous.disabled=!n;
        next.disabled=!n;
        skip.disabled=!current||filter!=='open';
        skip.hidden=filter!=='open';
        openFilter.setAttribute('aria-pressed',String(filter==='open'));
        skippedFilter.setAttribute('aria-pressed',String(filter==='skipped'));
        openFilter.textContent='Open ('+review.visible(findings,'open').length+')';
        skippedFilter.textContent='Skipped ('+review.visible(findings,'skipped').length+')';
        countSummary();
        empty.hidden=!!n;
        empty.textContent=filter==='skipped'?'No skipped issues.':(findings.length?'All remaining issues are in Skipped.':'No open issues.');
        for(const [index,button] of [...list.querySelectorAll('button')].entries()) {
            button.setAttribute('aria-current',String(index===i));
        }
        guidance.textContent=current
            ? current.advice + (current.areaIds.length?' Affected areas: '+current.areaIds.join(', ')+'.':'')
                + (preview?.key===selected?' Preview only: no changes until Apply.':'')
            : '';
        previewButton.hidden=filter==='skipped'||!current?.fix;
        previewButton.disabled=!okay||!current||!canApply(current.fix);
        apply.hidden=!preview;
        apply.disabled=!okay||preview?.revision!==revision.current||!canApply(current?.fix);
        manualButton.hidden=filter==='skipped'||!current;
    }
    function render({reconcile=false,zoom=false}={}) {
        const before=visible.findIndex(f=>f.key===selected);
        findings=[...cache].flatMap(([k,v])=>v.map(f=>({...f,key:keyOf(k,f)})))
            .sort((a,b)=>rank[a.severity]-rank[b.severity]||a.key.localeCompare(b.key));
        if(reconcile) review.reconcile(findings.map(f=>f.key));
        visible=review.visible(findings,filter);
        if(!visible.some(f=>f.key===selected)) {
            const index=desiredIndex??before;
            selected=visible[Math.max(0,Math.min(visible.length-1,index))]?.key??null;
        }
        const advance=desiredIndex!==null;
        desiredIndex=null;
        const fragment=document.createDocumentFragment();
        for(const issue of visible) {
            const li=document.createElement('li'), button=document.createElement('button');
            button.type='button';
            button.textContent=(issue.severity==='unknown'?'Unable to assess':'Warning')+' · '+issue.text;
            if(filter==='skipped') button.title='Select to resume review';
            button.onclick=()=>choose(issue);
            li.append(button);
            fragment.append(li);
        }
        list.replaceChildren(fragment);
        draw();
        focus(visible.find(f=>f.key===selected)??null,advance||zoom);
    }
    function choose(issue) {
        clearPreview();
        selected=issue.key;
        if(filter==='skipped') {
            review.resume(issue.key);
            filter='open';
            render({zoom:true});
        } else {
            draw();
            focus(issue);
        }
        list.querySelector('button[aria-current=true]')?.scrollIntoView({block:'nearest'});
    }
    function setFilter(nextFilter) {
        if (filter===nextFilter) return;
        clearPreview();
        selected=null;
        filter=nextFilter;
        render();
    }
    openFilter.onclick=()=>setFilter('open');
    skippedFilter.onclick=()=>setFilter('skipped');
    skip.onclick=()=>{
        const i=visible.findIndex(f=>f.key===selected);
        if(i<0||filter!=='open') return;
        clearPreview();
        review.skip(selected);
        selected=visible[i+1]?.key??(i>0?visible[0].key:null);
        render({zoom:true});
    };
    function navigate(step) {
        const n=visible.length, i=visible.findIndex(f=>f.key===selected);
        if(!n) return;
        choose(visible[(i+step+n)%n]);
    }
    previous.onclick=()=>navigate(-1);
    next.onclick=()=>navigate(1);
    previewButton.onclick=()=>{
        const issue=findings.find(f=>f.key===selected);
        if(!okay||!issue?.fix||!canApply(issue.fix)) return;
        preview={revision:revision.current,key:issue.key};
        showFix(issue.fix);
        draw();
    };
    apply.onclick=()=>{
        const issue=findings.find(f=>f.key===selected);
        if(!okay||!issue?.fix||preview?.key!==selected||preview.revision!==revision.current||!canApply(issue.fix)) return;
        desiredIndex=visible.indexOf(issue);
        clearPreview();
        if(!applyFix(issue.fix)) {
            desiredIndex=null;
            summary.textContent='The recommendation is no longer safe to apply; recheck.';
        }
        draw();
    };
    manualButton.onclick=()=>{
        const issue=findings.find(f=>f.key===selected);
        if(!issue)return;
        clearPreview();
        draw();
        manual(issue);
    };
    function request() {
        if(!worker||!baseline)return;
        const id=revision.started();
        const wantFull=full;
        worker.postMessage({type:'check',revision:id,grids,routes,
            areas:wantFull?null:[...changed],previous:wantFull?null:acceptedRoutes});
    }
    function invalidate(now=false) {
        revision.invalidate();
        okay=false;
        showUphill([]);
        clearPreview();
        summary.textContent='Regional geometry viability · checking…';
        draw();
        clearTimeout(timer);
        if(now) request();
        else timer=setTimeout(request,180);
    }
    check.onclick=()=>{full=true;invalidate(true);};
    return {
        load(doc,current,workspace) {
            clearTimeout(timer);
            worker?.terminate();
            worker=null;
            baseline=doc?.region?doc:null;
            filter='open';
            review.load(viabilityReviewKey(baseline,workspace));
            routes=current??[];
            acceptedRoutes=routes;
            grids=new Map();
            okay=false;full=true;selected=null;desiredIndex=null;
            revision.invalidate();
            cache.clear();changed.clear();
            showUphill([]);
            clearPreview();
            render();
            check.disabled=!baseline;
            summary.textContent=baseline?'Regional geometry viability · waiting for check':'No regional map loaded';
            if(!baseline)return;
            try {
                const currentWorker=new Worker(new URL('./procedural-viability-worker.js',import.meta.url),{type:'module'});
                worker=currentWorker;
                worker.onmessage=({data})=>{
                    if(currentWorker!==worker || !revision.accept(data.revision)) return;
                    if(data.error) {
                        summary.textContent='Unable to assess regional geometry · '+data.error;
                        okay=false;
                        draw();
                        return;
                    }
                    updateIssueCache(cache,data);
                    full=false;changed.clear();acceptedRoutes=routes;okay=true;
                    render({reconcile:true});
                    showUphill(findings.filter(f=>f.uphillReaches||f.dividePoint||f.waterConflict));
                };
                worker.onerror=()=>{if(currentWorker===worker){okay=false;summary.textContent='Unable to assess regional geometry · checker unavailable';draw();}};
                worker.postMessage({type:'load',doc:baseline});
                invalidate();
            } catch {summary.textContent='Unable to assess regional geometry · checker unavailable';}
        },
        routesChanged(next) {
            if(!baseline)return;
            routes=next;
            invalidate();
        },
        elevationChanged(detail) {
            if(!baseline||!(detail?.grids instanceof Map)||!Array.isArray(detail.areaIds)) return;
            grids=detail.grids;
            detail.areaIds.forEach(id=>changed.add(id));
            invalidate();
        }
    };
}
