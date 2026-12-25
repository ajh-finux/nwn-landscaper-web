// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The live session's chat (share.js): a small panel over the view while the area is shared, its messages as text, an AI's marked
// as one. Closed, the status bar's Chat button opens it again and counts what came meanwhile.

import { $, el } from './dom.js';

/** Messages the panel shows, the newest last. */
const SHOWN = 200;

/** Who sent `m`, as the panel and the status bar name them: an AI (an MCP participant) is marked. */
export const sender = m => (m.kind === 'agent' ? `${m.by} (AI)` : m.by);

/** The panel over `share` (share.js's Share): `heard(messages)` and `changed()` for the session's hooks. */
export function initChat(share) {
    let open = true,
        unread = 0;
    const list = $('chatList'),
        input = $('chatInput');
    const show = () => {
        const on = share.status !== 'off';
        $('chatTitle').textContent = 'Live map chat' + (share.area?.name ? ' · ' + share.area.name : '');
        $('chatPanel').hidden = !on || !open;
        const b = $('chatOpen');
        b.hidden = !on || open;
        b.textContent = unread ? `Chat (${unread})` : 'Chat';
        $('chatSend').disabled = share.status !== 'live';
    };
    const line = m =>
        el(
            'li',
            { className: m.pid === share.pid ? 'mine' : m.kind === 'agent' ? 'agent' : '' },
            el('b', { textContent: m.pid === share.pid ? `${sender(m)} (you)` : sender(m) }),
            el('span', { textContent: m.text }),
        );
    const send = async () => {
        const text = input.value.trim();
        if (!text) return;
        input.disabled = true;
        const r = await share.say(text);
        input.disabled = false;
        if (r.error) $('chatNote').textContent = `Not sent: ${r.error}`;
        else {
            input.value = '';
            $('chatNote').textContent = '';
        }
        input.focus();
    };
    $('chatSend').onclick = send;
    input.addEventListener('keydown', e => {
        if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            send();
        }
    });
    $('chatClose').onclick = () => {
        open = false;
        show();
    };
    $('chatOpen').onclick = () => {
        open = true;
        unread = 0;
        show();
        input.focus();
    };
    return {
        heard(messages) {
            for (const m of messages) list.append(line(m));
            while (list.children.length > SHOWN) list.firstElementChild.remove();
            list.scrollTop = list.scrollHeight;
            if (!open) unread += messages.filter(m => m.pid !== share.pid).length;
            show();
        },
        changed() {
            // (A new session starts with an empty list: the hello brings its history again.)
            if (share.status === 'joining') {
                list.replaceChildren();
                unread = 0;
            }
            show();
        },
    };
}
