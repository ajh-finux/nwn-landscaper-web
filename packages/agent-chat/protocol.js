// Transport-independent presentation helpers. No app policy or credentials.
export function windowMessages(messages,limit=100){
  if(!Array.isArray(messages)||!Number.isInteger(limit)||limit<1||limit>200)throw Error('Invalid transcript window');
  return messages.slice(-limit);
}
export function sameMessage(a,b){
  return !!a&&!!b&&a.id===b.id&&a.role===b.role&&a.text===b.text&&a.state===b.state&&a.project===b.project&&a.job===b.job&&a.surface===b.surface&&a.error===b.error;
}
// Pure reconciliation plan; stable rows never need replacement.
export function transcriptPlan(previous,incoming,limit=100){
  const next=windowMessages(incoming,limit),old=new Map(previous.map(m=>[m.id,m])),ids=new Set(next.map(m=>m.id));
  if(ids.size!==next.length)throw Error('Duplicate message ID in transcript');
  return {next,remove:previous.filter(m=>!ids.has(m.id)).map(m=>m.id),change:next.filter(m=>!sameMessage(old.get(m.id),m)).map(m=>m.id),reorder:next.some((m,i)=>previous[i]?.id!==m.id)||previous.length!==next.length};
}
