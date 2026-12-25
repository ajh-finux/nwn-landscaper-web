import {transcriptPlan} from './protocol.mjs';
const el=(tag,text,attrs={})=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;for(const [k,v] of Object.entries(attrs))n.setAttribute(k,v);return n};
const safe=(fn,fallback)=>{try{return fn()}catch{return fallback}};
export function mountDock(root,{title='Agent chat',status,preferences,initialHeight=340,onOpen=()=>{}}={}){
  root.classList.add('agent-chat-dock');root.setAttribute('aria-label',title);
  const grip=el('div',undefined,{class:'agent-chat-grip',role:'separator',tabindex:'0','aria-label':'Resize agent chat','aria-orientation':'horizontal'});
  const bar=el('div',undefined,{class:'agent-chat-bar'}),toggle=el('button','Open chat',{type:'button'}),body=el('div',undefined,{class:'agent-chat-body'});
  const headerTitle=el('strong',title);bar.append(headerTitle,status,toggle);root.append(grip,bar,body);document.body.classList.add('agent-chat-host');
  let expanded=safe(()=>preferences.get('expanded')==='true',false),height=Number(safe(()=>preferences.get('height'),null))||initialHeight;
  const set=(k,v)=>safe(()=>preferences.set(k,String(v)));
  function layout(){
    const max=Math.max(140,Math.min(innerHeight*.75,innerHeight-60));
    const h=expanded?Math.min(max,Math.max(180,height)):44;
    document.body.style.setProperty('--agent-chat-height',h+'px');root.dataset.collapsed=String(!expanded);body.hidden=!expanded;
    toggle.textContent=expanded?'Collapse':'Open chat';toggle.setAttribute('aria-expanded',String(expanded));
    grip.setAttribute('aria-valuemin','140');grip.setAttribute('aria-valuemax',String(Math.round(max)));grip.setAttribute('aria-valuenow',String(Math.round(h)));
  }
  function open(value=true){expanded=value;set('expanded',value);layout();if(value)onOpen()}
  toggle.onclick=()=>open(!expanded);
  function resize(y){height=Math.max(180,Math.round(innerHeight-y));set('height',height);layout()}
  grip.onpointerdown=e=>{grip.setPointerCapture(e.pointerId);grip.onpointermove=m=>resize(m.clientY);grip.onpointerup=grip.onpointercancel=()=>{grip.onpointermove=null}};
  grip.onkeydown=e=>{if(e.key==='ArrowUp'||e.key==='ArrowDown'){e.preventDefault();resize(innerHeight-root.getBoundingClientRect().height+(e.key==='ArrowUp'?-24:24))}};
  window.addEventListener('resize',layout);layout();
  return {body,open,layout,get expanded(){return expanded},destroy(){window.removeEventListener('resize',layout);root.replaceChildren();document.body.classList.remove('agent-chat-host');document.body.style.removeProperty('--agent-chat-height')}};
}
// Reconcile only changed keyed rows, never replace the host page or composer.
export function mountTranscript(container,{renderMessage,limit=100,scrollPreferences}={}){
  const list=el('div',undefined,{class:'agent-chat-rows'}),count=el('p','',{class:'agent-chat-count'});container.append(count,list);
  let previous=[],nodes=new Map(),frame=null,pending=null,renderBatches=0,restored=false,scrollFrame=null;
  const readAnchor=()=>safe(()=>JSON.parse(scrollPreferences?.get('scroll')||'null'),null);
  const anchor=()=>{const top=container.getBoundingClientRect().top;const item=[...list.children].find(n=>n.getBoundingClientRect().bottom>top);return item?{id:item.dataset.messageId,offset:item.getBoundingClientRect().top-top}:null};
  const atBottom=()=>container.scrollHeight-container.scrollTop-container.clientHeight<32;
  function restore(a){const n=a&&nodes.get(a.id);if(n){container.scrollTop+=n.getBoundingClientRect().top-container.getBoundingClientRect().top-a.offset;return true}return false}
  function saveScroll(){if(!container.getClientRects().length)return;const value=atBottom()?{bottom:true}:anchor();if(value)safe(()=>scrollPreferences?.set('scroll',JSON.stringify(value)))}
  const scroll=()=>{if(scrollFrame!==null)return;scrollFrame=requestAnimationFrame(()=>{scrollFrame=null;saveScroll()})};container.addEventListener('scroll',scroll,{passive:true});
  function paint(){
    frame=null;const {messages,total}=pending;pending=null;
    const plan=transcriptPlan(previous,messages,limit);
    const label=total>plan.next.length?'Showing latest '+plan.next.length+' of '+total+' retained messages.':'';
    const labelChanged=count.textContent!==label;
    if(!plan.change.length&&!plan.remove.length&&!plan.reorder&&!labelChanged)return;
    const visible=container.getClientRects().length>0&&container.clientHeight>0;
    const bottom=atBottom(),oldAnchor=anchor(),oldTop=container.scrollTop;
    count.textContent=label;count.hidden=!label;
    for(const id of plan.remove){nodes.get(id)?.remove();nodes.delete(id)}
    const change=new Set(plan.change);
    for(const [i,m] of plan.next.entries()){
      let n=nodes.get(m.id);
      if(change.has(m.id)){const fresh=renderMessage(m);fresh.dataset.messageId=m.id;if(n)n.replaceWith(fresh);nodes.set(m.id,fresh);n=fresh}
      if(list.children[i]!==n)list.insertBefore(n,list.children[i]||null);
    }
    previous=plan.next;renderBatches++;
    if(visible){
      const saved=!restored?readAnchor():null;restored=true;
      if(saved?.bottom||(!saved&&bottom))container.scrollTop=container.scrollHeight;
      else if(!restore(saved||oldAnchor))container.scrollTop=oldTop;
    }
  }
  function render(messages,total=messages.length){pending={messages:messages.slice(-limit),total};if(frame===null)frame=requestAnimationFrame(paint)}
  function opened(){if(frame!==null)return;const saved=readAnchor();if(saved?.bottom||!saved)container.scrollTop=container.scrollHeight;else restore(saved);restored=true}
  return {render,opened,metrics:()=>({renderBatches,domMessages:list.childElementCount}),destroy(){if(frame!==null)cancelAnimationFrame(frame);if(scrollFrame!==null)cancelAnimationFrame(scrollFrame);container.removeEventListener('scroll',scroll)}};
}
