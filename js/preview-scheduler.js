// SPDX-License-Identifier: MIT
// Yield to normal tasks, not compositor frames. Background tabs otherwise
// throttle every requestAnimationFrame and multiply a small CPU job's latency.
export function yieldPreviewTask() {
 if(typeof globalThis.scheduler?.yield==='function')return globalThis.scheduler.yield();
 return new Promise(resolve=>{
  if(typeof MessageChannel==='function'){
   const channel=new MessageChannel();channel.port1.onmessage=()=>{channel.port1.close();channel.port2.close();resolve()};channel.port2.postMessage(null);
  }else setTimeout(resolve,0);
 });
}
export function previewBudget({now=()=>performance.now(),yieldTask=yieldPreviewTask,budgetMs=8}={}){
 let slice=now();
 return {due:()=>now()-slice>=budgetMs,async yield(){await yieldTask();slice=now()}};
}
