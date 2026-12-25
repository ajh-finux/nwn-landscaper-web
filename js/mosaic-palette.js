// SPDX-License-Identifier: MIT
// Indexed colour classification, finite material swatches and one flat colour
// per actual tessera. Palette values are preview targets, not installed assets.
const dot=(p,q)=>.30*(p[0]-q[0])**2+.59*(p[1]-q[1])**2+.11*(p[2]-q[2])**2;
export const nearestColour=(rgb,palette)=>{let best=0,d=Infinity;for(let i=0;i<palette.length;i++){const s=dot(rgb,palette[i]);if(s<d){d=s;best=i}}return best};
export const toHex=rgb=>'#'+rgb.map(x=>Math.round(x).toString(16).padStart(2,'0')).join('');
export function parsePalette(text){const hex=String(text??'').match(/#[0-9a-f]{6}\b/ig)??[];return [...new Set(hex.map(x=>x.toLowerCase()))].slice(0,128).map(x=>[1,3,5].map(i=>parseInt(x.slice(i,i+2),16)))}
export const DRAFT_PALETTES=Object.freeze({
 elven:'#221716 #473023 #70482f #a16c37 #c9994f #e5b965 #f0d48e #f5e4b1 #2d3d28 #53663b #81854b #a9a26a #402c49 #61445f #866080 #ad8090 #d0977a #925a50 #6f766d #c5b7a0',
 goblin:'#211f1b #38352e #534d3b #696048 #80725a #a18a63 #b9a57b #d0b891 #343c25 #4f532d #6c6936 #80533b #8c7044 #725d5b #504d50 #a89d87'
});
export function sourcePalette(data,w,h,count=48){
 const hist=new Map(),stride=Math.max(1,Math.floor(Math.sqrt(w*h/20000)));
 for(let y=0;y<h;y+=stride)for(let x=0;x<w;x+=stride){const i=(y*w+x)*4;if(data[i+3]<32)continue;const key=(data[i]>>3)*1024+(data[i+1]>>3)*32+(data[i+2]>>3);let a=hist.get(key);if(!a)hist.set(key,a={rgb:[0,0,0],n:0});a.n++;for(let k=0;k<3;k++)a.rgb[k]+=data[i+k]}
 let boxes=[[...hist.values()].map(({rgb,n})=>({rgb:rgb.map(x=>x/n),n}))];if(!boxes[0].length)throw Error('Source has no visible pixels');
 const stats=box=>{let r0=-Infinity,r1=-Infinity,r2=-Infinity,m0=Infinity,m1=Infinity,m2=Infinity,n=0;for(const x of box){const c=x.rgb;if(c[0]>r0)r0=c[0];if(c[1]>r1)r1=c[1];if(c[2]>r2)r2=c[2];if(c[0]<m0)m0=c[0];if(c[1]<m1)m1=c[1];if(c[2]<m2)m2=c[2];n+=x.n}const a=r0-m0,b=r1-m1,c=r2-m2,axis=a>=b&&a>=c?0:b>=c?1:2;return {axis:(a===b||a===c||b===c)?[a,b,c].indexOf(Math.max(a,b,c)):axis,score:Math.max(a,b,c)*Math.sqrt(n)}};
 while(boxes.length<count){let choice=-1,score=-1,axis=0;boxes.forEach((b,i)=>{if(b.length<2)return;const t=stats(b);if(t.score>score){choice=i;score=t.score;axis=t.axis}});if(choice<0)break;const b=boxes[choice].slice().sort((a,z)=>a.rgb[axis]-z.rgb[axis]);const half=b.reduce((s,x)=>s+x.n,0)/2;let sum=0,j=0;while(j<b.length-1&&sum<half)sum+=b[j++].n;j=Math.max(1,Math.min(b.length-1,j));boxes.splice(choice,1,b.slice(0,j),b.slice(j))}
 return boxes.map(b=>{const n=b.reduce((s,x)=>s+x.n,0);return [0,1,2].map(k=>Math.round(b.reduce((s,x)=>s+x.rgb[k]*x.n,0)/n))});
}
export function classifyPixels(data,w,h,palette){
 if(!palette.length||palette.length>128)throw Error('Palette needs 1–128 colours');
 const ids=new Int16Array(w*h);ids.fill(-1);const rgba=new Uint8ClampedArray(w*h*4),memo=new Map();
 for(let i=0;i<ids.length;i++){const k=i*4,a=data[k+3];if(a<16)continue;const key=(data[k]>>2)*4096+(data[k+1]>>2)*64+(data[k+2]>>2);let id=memo.get(key);if(id===undefined){id=nearestColour([data[k],data[k+1],data[k+2]],palette);memo.set(key,id)}ids[i]=id;rgba.set([...palette[id],a],k)}
 return {ids,rgba,palette,w,h};
}
export function cellDominant(map,cell){
 const counts=new Map();for(const [x,y] of cell.samples){const i=Math.floor(x),j=Math.floor(y);if(i<0||j<0||i>=map.w||j>=map.h)continue;const id=map.ids[j*map.w+i];if(id<0)continue;counts.set(id,(counts.get(id)??0)+1)}
 let id=-1,weight=0,total=0;for(const [k,n] of counts){total+=n;if(n>weight){id=k;weight=n}}return {id,heterogeneity:total?1-weight/total:0};
}
