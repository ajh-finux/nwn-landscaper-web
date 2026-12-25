// SPDX-License-Identifier: MIT
// Drill-down facets use real sourced/draft vocabulary only; missing remains unknown.
import { normalizeTags } from './asset-semantic-metadata.js';
const dimensions={material:'Material family',use:'Construction use',culture:'Culture / ancestry',source:'Source catalog',lineage:'Parent / lineage',version:'Version',classification:'Core / transient'};
const paths={materials:['material','use','culture','source','version'],sources:['source','material','use','culture','version'],lineage:['lineage','version','source','material','use'],classification:['classification','source','material','use','version']};
const unknown='@unreported';
export function facetValues(item,dim,tags){
 if(['material','use','culture'].includes(dim))return normalizeTags(tags)[dim]??[unknown];
 if(dim==='classification')return [item.classification??'unknown'];
 if(dim==='source')return [item.source??unknown];
 if(dim==='version')return [item.facts?.Version??unknown];
 if(dim==='lineage')return [item.facts?.ParentSHA256??unknown];
 return [unknown];
}
export function facetsMatch(item,path,tags){return path.every(({dimension,value})=>facetValues(item,dimension,tags).includes(value))}
export function facetGroups(items,dim,tagFor){const counts=new Map();for(const item of items)for(const v of new Set(facetValues(item,dim,tagFor(item))))counts.set(v,(counts.get(v)??0)+1);return [...counts].sort(([a],[b])=>a===unknown?1:b===unknown?-1:String(a).localeCompare(String(b)))}
const node=(tag,text='')=>{const n=document.createElement(tag);n.textContent=text;return n};
const button=text=>{const n=node('button',text);n.type='button';return n};
const labelValue=(dim,v)=>v===unknown?'Unreported':dim==='lineage'&&/^[0-9a-f]{64}$/.test(v)?v.slice(0,12)+'…':dim==='version'&&/^[0-9a-f]{64}$/.test(v)?v.slice(0,12)+'…':String(v);
export function mountCatalogHierarchy({onChange=()=>{}}={}){
 const root=node('section');root.className='texture-catalog-hierarchy';
 const strategy=node('select');strategy.setAttribute('aria-label','Hierarchy order');for(const [v,l] of [['materials','Material → use → culture'],['sources','Source → material → use'],['lineage','Parent / lineage → version'],['classification','Core / transient → source']])strategy.append(new Option(l,v));
 const label=node('label','Browse by ');label.append(strategy);const crumb=node('nav');crumb.setAttribute('aria-label','Texture catalog hierarchy');const heading=node('h4'),group=node('ul'),summary=node('p');summary.setAttribute('role','status');root.append(label,crumb,heading,group,summary);
 let all=[],path=[],tagFor=()=>({});
 function changed(){draw();onChange(path.slice())}
 function draw(){
  crumb.replaceChildren();const allBtn=button('All assets');allBtn.onclick=()=>{path=[];changed()};crumb.append(allBtn);
  path.forEach(({dimension,value},i)=>{const b=button(labelValue(dimension,value));b.title=String(value);b.onclick=()=>{path=path.slice(0,i+1);changed()};if(i===path.length-1){b.setAttribute('aria-current','location');b.disabled=true}crumb.append(b)});
  const relevant=all.filter(i=>facetsMatch(i,path,tagFor(i)));const dimension=paths[strategy.value][path.length];group.replaceChildren();
  heading.textContent=dimension?dimensions[dimension]:'Leaf assets';summary.textContent=relevant.length+' assets · tags may occur in more than one branch. Unreported denotes no evidence.';
  if(!dimension)return;
  for(const [value,count] of facetGroups(relevant,dimension,tagFor)){const li=node('li'),b=button(labelValue(dimension,value)+' ('+count+')');b.title=String(value);b.onclick=()=>{path.push({dimension,value});changed()};li.append(b);group.append(li)}
 }
 strategy.onchange=()=>{path=[];changed()};
 return {root,update(items,fn){all=items;tagFor=fn;draw()},matches(item){return facetsMatch(item,path,tagFor(item))},reset(){path=[];changed()},chooseLineage(digest){strategy.value='lineage';path=[{dimension:'lineage',value:digest}];changed()}};
}
