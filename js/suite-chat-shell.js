// SPDX-License-Identifier: MIT
// One suite-owned dock with existing scoped transports. Moving the real nodes
// into/out of the tool dialog preserves listeners, draft, history and state.
export function initSuiteChatShell({dialog, footer, canvas, live, liveOpen}) {
    const host=document.createElement('section');
    host.id='suiteChatHost';
    host.setAttribute('aria-label','Suite chat');
    const info=document.createElement('p');
    info.id='suiteChatInfo';
    info.setAttribute('role','status');
    info.textContent='Suite chat is ready. No shared map session is connected. Direct suite conversations are not available yet.';
    info.hidden=true;
    const marker=document.createComment('suite chat home');
    document.body.insertBefore(marker,canvas);
    const liveOpenHome=document.createComment('map chat opener home');
    liveOpen.before(liveOpenHome);
    const buttons=[footer,dialog.querySelector('.finux-view-bar')].map(container=>{
        const button=document.createElement('button');
        button.type='button'; button.className='suite-chat-entry';
        button.textContent='Chat'; button.setAttribute('aria-label','Suite chat');
        button.setAttribute('aria-controls',host.id);
        container.append(button); return button;
    });
    host.append(info,canvas,live);
    marker.after(host);
    function sync(){
        const available=!canvas.hidden || !live.hidden || !liveOpen.hidden;
        host.dataset.connected=String(available);
        for(const b of buttons){
            b.setAttribute('aria-expanded',String(available || !info.hidden));
            b.title=available?'Open scoped session chat':'Suite chat connection status';
        }
        if(available)info.hidden=true;
    }
    for(const button of buttons)button.onclick=()=>{
        if(!canvas.hidden){
            if(canvas.dataset.collapsed==='true')canvas.querySelector('#canvasChatToggle')?.click();
            canvas.querySelector('#canvasChatText')?.focus(); return;
        }
        if(!liveOpen.hidden)liveOpen.click();
        if(!live.hidden){live.querySelector('#chatInput')?.focus();return;}
        info.hidden=!info.hidden;
        sync();
    };
    const observer=new MutationObserver(sync);
    for(const node of [canvas,live,liveOpen])observer.observe(node,{attributes:true,attributeFilter:['hidden']});
    // Standalone tools live inside a modal: the original body is inert.
    // Relocate the existing instances before entering it, and restore their
    // exact original slots on return. No new controller, poll or connection.
    function setTool(companion){
        const focused=document.activeElement;
        const hadFocus=host.contains(focused)||liveOpen.contains(focused);
        if(companion){
            dialog.append(host);
            host.append(liveOpen);
        }else{
            marker.after(host);
            liveOpenHome.after(liveOpen);
        }
        if(hadFocus&&focused?.isConnected)focused.focus({preventScroll:true});
        sync();
    }
    sync();
    return Object.freeze({setTool});
}
