// SPDX-License-Identifier: MIT
import { routeProfile, PROFILE_TRACES, profilePath, nearestProfileStation } from './regional-route-profile.js';
const ns='http://www.w3.org/2000/svg';
const svg=(name,attrs,text)=>{const node=document.createElementNS(ns,name);for(const [k,v] of Object.entries(attrs))node.setAttribute(k,v);if(text!==undefined)node.textContent=text;return node;};
const finite=Number.isFinite, fmt=n=>finite(n)?n.toFixed(2):'—';
const left=38,right=267,top=12,bottom=122;
const shortLabels={sourceGround:'Source terrain',designGround:'Draft ground',alignment:'Authored route Z',bed:'Generated bed',
    water:'Route-owned water',nativeWalk:'Native walk surface',bridgeDeck:'Bridge deck'};
function missingReason(reason){
    if(/datum/i.test(reason))return 'Unknown datum';
    if(/shared-edge/i.test(reason))return 'Seam conflict';
    if(/outside/i.test(reason))return 'Outside coverage';
    if(/No loaded|No covered/i.test(reason))return 'No grid sample';
    return '—';
}
const html=(name,cls,text)=>{const el=document.createElement(name);if(cls)el.className=cls;if(text!==undefined)el.textContent=text;return el;};
function provenance(container,record,count,total){
    const full=record.source??record.reason;
    const hashes=[...new Set(full.match(/[a-f0-9]{64}/g)??[])];
    const short=full.replace(/[a-f0-9]{64}/g,h=>h.slice(0,12)+'…');
    container.replaceChildren(html('p','',short),html('p','',count+'/'+total+' stations have a measured or declared value for this trace.'));
    if(hashes.length){
        const details=html('details','');details.append(html('summary','','Full source SHA-256'));
        for(const h of hashes)details.append(html('code','',h));
        container.append(details);
    }
}
export function mountRouteProfile({host,context,onStation}){
    const select=host.querySelector('select'),plot=host.querySelector('svg'),slider=host.querySelector('input'),
        legend=host.querySelector('[data-profile-legend]'),basis=host.querySelector('[data-profile-basis]'),
        output=host.querySelector('output'),table=host.querySelector('[data-profile-values]'),method=host.querySelector('[data-profile-method]');
    let current=null,selection='',lastEditorSelection,activeIndex=-1,indicator=null,lastKey=null,rows=new Map();
    function activate(i){
        if(!current||i<0||i>=current.samples.length)return;
        activeIndex=i;
        const s=current.samples[i];
        slider.value=String(i);
        slider.setAttribute('aria-valuetext',fmt(s.station)+' metres');
        output.replaceChildren(html('span','',fmt(s.station)+' m along route'),
            html('span','', 'East '+fmt(s.x)+' m · North '+fmt(s.y)+' m'),
            html('span','', 'Source slope '+(finite(s.slope)?fmt(s.slope)+'% (preceding '+fmt(current.step)+' m)':'not available')));
        if(indicator){
            const x=left+(right-left)*s.station/current.length;
            indicator.setAttribute('x1',x);indicator.setAttribute('x2',x);
        }
        for(const [key,label,colour] of PROFILE_TRACES){
            const v=s.values[key],count=current.counts[key];let row=rows.get(key);
            if(!row){
                const details=html('details','profile-value');details.dataset.trace=key;
                const summary=html('summary',''),dot=html('i','profile-dot'),name=html('span','profile-value-name',shortLabels[key]),
                    value=html('span','profile-value-number'),info=html('div','profile-provenance');
                dot.setAttribute('aria-hidden','true');summary.append(dot,name,value);details.append(summary,info);table.append(details);
                row={details,dot,name,value,info};rows.set(key,row);
                const showEvidence=()=>{if(current&&activeIndex>=0)
                    provenance(info,current.samples[activeIndex].values[key],current.counts[key],current.samples.length);};
                summary.addEventListener('click',()=>{if(!details.open)showEvidence();});
                details.addEventListener('toggle',()=>{if(details.open&&!info.childElementCount)showEvidence();});
            }
            row.dot.style.background=count?colour:'transparent';
            row.name.title=label;
            row.value.textContent=finite(v.value)?fmt(v.value)+' m':missingReason(v.reason);
            if(!finite(v.value))row.value.title=v.reason;else row.value.removeAttribute('title');
            if(row.details.open)provenance(row.info,v,count,current.samples.length);
        }
        onStation(s);
    }
    function clear(message){
        current=null;activeIndex=-1;indicator=null;lastKey=null;
        plot.replaceChildren();legend.textContent='';basis.textContent=message;output.textContent='';
        slider.disabled=true;table.replaceChildren();rows.clear();method.textContent='';onStation(null);
    }
    function render(profile){
        current=profile;
        const values=profile.samples.flatMap(s=>PROFILE_TRACES.map(([k])=>s.values[k].value)).filter(finite);
        const lo=values.length?Math.min(...values):0,hi=values.length?Math.max(...values):1;
        const pad=Math.max((hi-lo)*.08,.1),min=lo-pad,max=hi+pad;
        const x=d=>left+(right-left)*d/profile.length,y=z=>bottom-(bottom-top)*(z-min)/(max-min);
        plot.replaceChildren(svg('title',{},'Route elevation by horizontal distance'));
        for(let i=0;i<=3;i++){
            const z=min+(max-min)*i/3,p=y(z),d=profile.length*i/3,q=x(d);
            plot.append(svg('line',{x1:left,y1:p,x2:right,y2:p,stroke:'#718087','stroke-opacity':'.4'}),
                svg('text',{x:left-4,y:p+3,'text-anchor':'end',fill:'currentColor','font-size':'11'},fmt(z)),
                svg('text',{x:q,y:bottom+12,'text-anchor':i===0?'start':i===3?'end':'middle',fill:'currentColor','font-size':'11'},fmt(d)));
        }
        plot.append(svg('text',{x:(left+right)/2,y:153,'text-anchor':'middle',fill:'currentColor','font-size':'11'},'Horizontal distance (m)'));
        profile.counts={};
        for(const [key,label,colour] of PROFILE_TRACES){
            const count=profile.samples.filter(s=>finite(s.values[key].value)).length;profile.counts[key]=count;
            if(count){
                const path=profilePath(profile.samples,key,x,y);
                plot.append(svg('path',{d:path,stroke:colour,'stroke-width':2,fill:'none','stroke-linejoin':'round'}));
                // One isolated sample would be invisible as a move-only path.
                for(let i=0;i<profile.samples.length;i++){
                    const s=profile.samples[i],a=profile.samples[i-1],b=profile.samples[i+1];
                    if(finite(s.values[key].value)&&!finite(a?.values[key].value)&&!finite(b?.values[key].value))
                        plot.append(svg('circle',{cx:x(s.station),cy:y(s.values[key].value),r:2,fill:colour}));
                }
            }
        }
        legend.textContent=Object.values(profile.counts).filter(Boolean).length+' of 7 traces available · '+profile.samples.length+' stations';
        indicator=svg('line',{x1:left,y1:top,x2:left,y2:bottom,stroke:'#fff','stroke-width':1,'stroke-dasharray':'3 2'});
        plot.append(indicator);
        slider.max=String(profile.samples.length-1);slider.disabled=false;
        activate(Math.min(profile.samples.length-1,Math.max(activeIndex,0)));
    }
    function refresh(force=false){
        if(!host.open){onStation(null);return;}
        const c=context(),routes=c?.routes?.filter(r=>['road','river','stream'].includes(r.kind))??[];
        if(!c?.source?.region||!routes.length){select.replaceChildren(new Option('No eligible regional road or stream',''));clear('Open a regional map with road or stream geometry.');return;}
        const selected=c.selected;
        if(selected!==lastEditorSelection&&routes.some(r=>r.id===selected))selection=selected;
        lastEditorSelection=selected;
        if(!routes.some(r=>r.id===selection))selection=routes[0].id;
        if(select.options.length!==routes.length||routes.some((r,i)=>select.options[i]?.value!==r.id)){
            select.replaceChildren(...routes.map(r=>new Option(r.kind+' · '+r.id,r.id)));
        }
        select.value=selection;
        const route=routes.find(r=>r.id===selection);
        // Refresh only on known model transitions; no sampling during pan or pointer tracking.
        if(!force&&lastKey?.route===route&&lastKey?.current===c.current&&lastKey?.source===c.source&&lastKey?.grids===c.grids)return;
        lastKey={route,current:c.current,source:c.source,grids:c.grids};
        try{
            const p=routeProfile({route,source:c.source,current:c.current,grids:c.grids,draft:c.draft,generated:c.generated});
            basis.textContent='Read-only · elevation (m) · '+fmt(p.step)+' m stations';
            method.textContent=(c.source.region.name??c.source.region.id)+' recorded regional vertical frame: grid elevation plus area vertical offset. Source grid spacing and source hashes under each trace. Unknowns are gaps, not zero. Native walk surface and deck require separate independent measurements. Graph or slider highlights the station; map hover selects a nearby station.';
            render(p);
        }catch(error){clear('Profile unavailable: '+error.message);}
    }
    select.addEventListener('change',()=>{selection=select.value;activeIndex=-1;refresh(true);});
    host.addEventListener('toggle',()=>{if(host.open)refresh(true);else onStation(null);});
    slider.addEventListener('input',()=>activate(Number(slider.value)));
    plot.addEventListener('pointermove',event=>{
        if(!current)return;
        const pt=plot.createSVGPoint();pt.x=event.clientX;pt.y=event.clientY;
        const matrix=plot.getScreenCTM();if(!matrix)return;const x=pt.matrixTransform(matrix.inverse()).x;
        const i=Math.round(Math.max(0,Math.min(1,(x-left)/(right-left)))*(current.samples.length-1));if(i!==activeIndex)activate(i);
    });
    return {refresh,close(){host.open=false;clear('Open a regional map to inspect a route.');},mapHover(x,y,scale){
        if(!host.open||!current)return;
        const hit=nearestProfileStation(current,x,y);
        if(hit.index>=0&&hit.distance<=Math.max(10/scale,current.step/2))if(hit.index!==activeIndex)activate(hit.index);
    }};
}
