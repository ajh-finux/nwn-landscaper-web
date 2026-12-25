// SPDX-License-Identifier: MIT
// The local mashup embeds the same read-only evidence viewer as Builder.
// Sketch proposals are gel overlays only; no map command or save is called.
export function atlasAdapter(){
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
      let viewer;
      // The tool shell mounts the returned HTML after open resolves.
      requestAnimationFrame(()=>{if(signal.aborted)return;viewer=mountAtlas(panel,data,{authoring:true,manifestURL:manifestURL.href,onProposal:()=>{}})});
      signal.addEventListener('abort',()=>viewer?.destroy(),{once:true});
      return host;
    }
  };
}
