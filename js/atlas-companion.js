// SPDX-License-Identifier: MIT
// The local mashup embeds the same read-only evidence viewer as Builder.
// Sketch proposals are gel overlays only; no map command or save is called.
import { resolveAtlasHandoff } from './atlas-handoff.js';
import { retainedNativeLink } from './retained-native-handoff.js';
import { retainedAtlasSource } from './atlas-handoff.js';
import { openPackage } from './region-loader.js';
export function atlasAdapter({packagePath=()=>'',openGIS,openNative}={}){
  let lastArea=null;
  return {id:'atlas',label:'Atlas Explorer',access:'read-only',objectTypes:['atlas-layer'],
    async open({signal}){
      // Lazy loading isolates companion failures from the editor startup. The engine serves .js as JavaScript.
      const { mountAtlas } = await import('../atlas/atlas-layer-viewer.js');
      const manifestURL=new URL('../atlas/viewer-manifest.json',import.meta.url);
      const response=await fetch(manifestURL,{signal,credentials:'same-origin',redirect:'error',cache:'no-store'});
      if(!response.ok)throw Error('Atlas manifest not installed');
      const data=await response.json();
      for(const l of data.layers)if(l.type==='raster'){
        const url=new URL(l.url,manifestURL);
        if(url.origin!==location.origin || !url.pathname.startsWith(new URL('./images/',manifestURL).pathname))throw Error('Atlas raster outside trusted local registry');
        l.url=url.href;
      }
      const host=document.createElement('section'),style=document.createElement('link');
      style.rel='stylesheet';style.href=new URL('../atlas/atlas-layer-viewer.css',import.meta.url).href;
      const panel=document.createElement('div');
      host.append(style,panel);
      let viewer,previewDoc;
      const getPreviewDoc=()=>previewDoc??=(openPackage(retainedAtlasSource.path,{origin:location.origin,relativeTo:location.href,signal,expectedSha256:retainedAtlasSource.overviewSha256,fetcher:(url,opts)=>fetch(url,{...opts,cache:'no-store'})}).then(r=>r.document));
      // The tool shell mounts the returned HTML after open resolves.
      requestAnimationFrame(()=>{if(signal.aborted)return;viewer=mountAtlas(panel,data,{authoring:true,manifestURL:manifestURL.href,onProposal:()=>{},getPreviewDoc,
        ...(openGIS?{openNative,initialArea:lastArea,onSelectArea:selection=>{lastArea=selection},resolveNative:async selection=>{
          const binding=await resolveAtlasHandoff({manifest:data,frame:selection.frame,selected:selection.areaId,configured:packagePath(),base:location.href,signal});
          if(signal.aborted)throw Error('Atlas selection no longer active');
          return retainedNativeLink(binding,location.href,{sourceTool:'atlas'});
        },onOpenArea:async selection=>{
          const binding=await resolveAtlasHandoff({manifest:data,frame:selection.frame,selected:selection.areaId,configured:packagePath(),base:location.href,signal});
          if(signal.aborted)throw Error('Atlas selection no longer active');
          const opened=await openGIS(binding);
          if(!opened&&!signal.aborted)throw Error('Stayed in Atlas; save or export pending work first');
        }}:{})})});
      signal.addEventListener('abort',()=>viewer?.destroy(),{once:true});
      return host;
    }
  };
}
