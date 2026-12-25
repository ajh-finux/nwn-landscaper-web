// SPDX-License-Identifier: MIT
import { applyLayerOperation, createAuthoringLayers } from './authoring-layers.js';
import { mountLayerPanel } from './layer-panel.js';

const reference='interior-reference', walkmesh='interior-walkmesh', vectors='interior-vectors';
const inspectionLayers=new Set([reference,walkmesh,vectors]);
export function architectLayerState() {
    let state=createAuthoringLayers();
    for (const [id,name,kind,order] of [
        [reference,'Reference image','reference',0],
        [walkmesh,'Native walkmesh','walkmesh',1],
        [vectors,'Walls and openings','vector',2],
    ]) state=applyLayerOperation(state,{type:'add',layer:{id,name,kind,order,locked:true}}).state;
    return state;
}

/** The image record uses shared centre-based registration in metres; SVG is north up. */
export function architectImageBounds({x,y,w,h}) {
    if (![x,y,w,h].every(Number.isFinite) || w<=0 || h<=0 || w>2000 || h>2000 || Math.abs(x)>10000 || Math.abs(y)>10000)
        throw Error('Enter a valid image centre and dimensions in metres.');
    return { x:x-w/2, y:-y-h/2, width:w, height:h };
}

/** Display-only layer operations. No map write, project preference or upload leaves this view. */
export function architectPresentation(state, op) {
    if (op.type!=='update' || !inspectionLayers.has(op.id) || !Object.keys(op.patch).every(k=>k==='opacity'||k==='visible'))
        throw Error('Only visibility and opacity can change in this preview.');
    return applyLayerOperation(state,op).state;
}

export function mountArchitectLayers(host, svg, {engineBitmap} = {}) {
    const doc=host.ownerDocument, el=(name,text,parent=host)=>{
        const node=doc.createElement(name);
        if(text) node.textContent=text;
        parent.append(node);
        return node;
    };
    const floor=svg.querySelector('path');
    const backdrop=doc.createElementNS('http://www.w3.org/2000/svg','image');
    backdrop.setAttribute('preserveAspectRatio','none');
    svg.prepend(backdrop);
    let state=architectLayerState(), activeUrl, destroyed=false, ticket=0;
    const render=()=>{
        const layer=id=>state.layers.find(l=>l.id===id);
        for (const [id,node] of [[reference,backdrop],[walkmesh,floor]]) {
            const l=layer(id);
            node.setAttribute('visibility',l.visible?'visible':'hidden');
            node.setAttribute('opacity',String(l.opacity));
        }
    };
    const place=(item,url)=>{
        const bounds=architectImageBounds(item);
        const unlocked=applyLayerOperation(state,{type:'update',id:reference,patch:{locked:false}}).state;
        const registered=applyLayerOperation(unlocked,{type:'putImage',image:item}).state;
        state=applyLayerOperation(registered,{type:'update',id:reference,patch:{locked:true,visible:true}}).state;
        for(const [k,v] of Object.entries(bounds))backdrop.setAttribute(k,String(v));
        backdrop.setAttribute('href',url);
    };
    if(engineBitmap) {
        place({id:'test-bitmap',layerId:reference,source:{kind:'underlay',name:'Native Landscaper import render'},
            x:engineBitmap.w/2,y:engineBitmap.h/2,w:engineBitmap.w,h:engineBitmap.h,angle:0},engineBitmap.url);
        state=architectPresentation(state,{type:'update',id:walkmesh,patch:{visible:false,opacity:0.35}});
    }
    const panel=mountLayerPanel(host,{getState:()=>state,getActive:()=>null,inspectionLayers,compactRanges:true,
        onOperation:op=>{state=architectPresentation(state,op);render();}});
    const advanced=el('details'), form=el('form',null,advanced);
    const title=doc.createElement('summary');
    title.textContent='Use a different bitmap';
    advanced.prepend(title);
    const fileLabel=el('label','Load a north-up reference bitmap',form);
    const file=el('input',null,fileLabel);
    file.type='file'; file.accept='image/png,image/jpeg,image/webp'; file.required=true;
    const dimension=(name)=>{
        const label=el('label',name,form), input=el('input',null,label);
        input.type='number'; input.min='-10000'; input.max='10000'; input.step='any'; input.required=true;
        return input;
    };
    const x=dimension('Centre east (m)'),y=dimension('Centre north (m)'),width=dimension('Image width (m)');
    width.min='0.01'; width.max='2000';
    const add=el('button','Place reference',form); add.type='submit';
    const info=el('p',engineBitmap ? 'Reference: the engine’s native import image. Preview only; vectors aren’t editable yet.' :
        'Use a north-up bitmap with known centre and width. Preview only; vectors aren’t editable yet.');
    info.setAttribute('role','status');
    form.onsubmit=async event=>{
        event.preventDefault();
        const request=++ticket, selected=file.files[0], cx=x.valueAsNumber,cy=y.valueAsNumber,w=width.valueAsNumber;
        if(!selected || !['image/png','image/jpeg','image/webp'].includes(selected.type) || selected.size>20*1024*1024) {
            info.textContent='Choose a PNG, JPEG, or WebP image up to 20 MB.'; return;
        }
        const url=URL.createObjectURL(selected);
        try {
            const image=new Image(); image.src=url; await image.decode();
            if(destroyed || request!==ticket){URL.revokeObjectURL(url);return;}
            const item={id:'test-bitmap',layerId:reference,source:{kind:'underlay',name:selected.name.slice(0,256)},x:cx,y:cy,w,h:w*image.naturalHeight/image.naturalWidth,angle:0};
            place(item,url);
            if(!activeUrl && !engineBitmap)state=architectPresentation(state,{type:'update',id:walkmesh,patch:{opacity:0.35}});
            if(activeUrl)URL.revokeObjectURL(activeUrl);
            activeUrl=url;
            info.textContent='Reference placed and locked. Visibility and opacity affect only this preview.';
            panel.refresh();render();
        } catch(error) {
            URL.revokeObjectURL(url);
            if(!destroyed && request===ticket)info.textContent=error.message;
        }
    };
    render();
    return {useScene(image){
        if(destroyed || activeUrl) return;
        const {west,south,width:w,height:h}=image.bounds;
        const old=state.layers.find(l=>l.id===reference);
        place({id:'test-bitmap',layerId:reference,source:{kind:'underlay',name:'Landscaper native scene cutaway'},
            x:west+w/2,y:south+h/2,w,h,angle:0},image.url);
        state=architectPresentation(state,{type:'update',id:reference,patch:{visible:old.visible}});
        info.textContent='Reference: Landscaper’s north-up native scene cutaway. Vectors aren’t editable yet.';
        panel.refresh();render();
    },destroy(){
        destroyed=true;ticket++;
        if(activeUrl)URL.revokeObjectURL(activeUrl);
        panel.destroy();
        host.remove();
    }};
}
