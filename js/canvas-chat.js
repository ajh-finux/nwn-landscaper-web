// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

import { mountDock, mountTranscript } from '../packages/agent-chat/dock.js';
import { windowMessages } from '../packages/agent-chat/protocol.js';
import { $, store } from './dom.js';

const LIMIT = 100;
const DISCONNECTED = 'Disconnected — messages are not being sent. Your draft is kept.';

// The relay returns its complete retained window. Convert only presentation
// fields; the package uses string IDs for scroll anchors and compares its
// role/project/state fields for changed rows. No transport or map policy here.
export function canvasChatMessages(messages) {
    const unique = new Map();
    for (const m of windowMessages(messages, LIMIT)) {
        if (!Number.isSafeInteger(m?.id) || m.id <= 0 || !Number.isFinite(m.sent_at)) continue;
        const at = new Date(m.sent_at * 1000);
        if (!Number.isFinite(at.getTime()) || typeof m.text !== 'string' || typeof m.name !== 'string') continue;
        unique.set(String(m.id), { id: String(m.id), role: m.kind, project: m.name, state: String(m.sent_at), text: m.text });
    }
    return [...unique.values()];
}

function renderMessage(m) {
    const row = document.createElement('p'),
        time = document.createElement('time'),
        name = document.createElement('strong'),
        text = document.createElement('span');
    row.className = 'canvas-chat-message';
    const at = new Date(Number(m.state) * 1000);
    time.dateTime = at.toISOString();
    time.textContent = at.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    name.textContent = '<' + m.project + '>';
    text.textContent = m.text;
    row.append(time, name, text);
    return row;
}

/** App adapter: the shared canvas owns authorization, the relay, and polling.
 * The package owns dock presentation and transcript reconciliation. Retain
 * draft and retry state only in this tab; the sole persisted preference is height. */
export function initCanvasChat({ allowed, sendMessage, poll, random = () => crypto.randomUUID() }) {
    const root = $('canvasChat'),
        hint = $('canvasChatHint'),
        log = $('canvasChatLog'),
        form = $('canvasChatForm'),
        input = $('canvasChatText'),
        send = $('canvasChatSend'),
        agent = $('canvasChatAgent'),
        status = $('canvasChatStatus');
    let height = Number(store.get('landscaper.chat.height')) || 220,
        dock = null,
        transcript = null,
        session = null,
        generation = 0,
        chatLast = 0,
        chatUnread = 0,
        chatSending = false,
        chatRetry = null,
        openedFrame = null,
        expanded = true;
    const canSend = () => session !== null && !root.hidden && !!allowed();
    const syncSend = () => {
        const disabled = chatSending || !canSend();
        if (send.disabled !== disabled) send.disabled = disabled;
    };
    function updateHint() {
        const text = (chatUnread ? chatUnread + ' new · ' : '') + 'Last 100 messages · shared canvas session only' + (session ? ' · '+String(session).slice(0,12) : '') + ' · not current tool';
        if (hint.textContent !== text) hint.textContent = text;
    }
    function opened() {
        chatUnread = 0;
        updateHint();
        // Mark the reopened viewport as bottom-following even if a paint is
        // queued after this callback (opened() alone defers when pending).
        log.scrollTop = log.scrollHeight;
        // The package may already have a paint queued. Open after that frame
        // so a previously hidden log follows the latest message as before.
        if (openedFrame === null) {
            openedFrame = requestAnimationFrame(() => {
                openedFrame = null;
                if (dock?.expanded && !root.hidden) transcript?.opened();
            });
        }
    }
    // The shared dock reserves a fixed bottom overlay. Landscaper instead owns
    // a real grid row above its status bar, with its original 160px/map-space
    // limits. Keep the package's control creation/collapse, but let the host
    // calculate grid geometry (including the grip's actual accessible value).
    const maxHeight = () => Math.max(160, innerHeight - 240);
    function layoutGrid() {
        if (!dock) return;
        height = Math.min(maxHeight(), Math.max(160, height));
        document.body.style.setProperty('--canvas-chat-height', (dock.expanded ? height : 44) + 'px');
        const grip = root.children[0];
        grip.setAttribute('aria-valuemin', '160');
        grip.setAttribute('aria-valuemax', String(maxHeight()));
        grip.setAttribute('aria-valuenow', String(dock.expanded ? Math.round(height) : 44));
    }
    function resizeGrid(value) {
        height = value;
        layoutGrid();
        store.set('landscaper.chat.height', String(height));
    }
    function ensureDock() {
        if (dock) return;
        root.replaceChildren();
        dock = mountDock(root, {
            title: 'Shared canvas chat',
            status: hint,
            initialHeight: 220,
            preferences: {
                get: key => (key === 'height' ? store.get('landscaper.chat.height') : String(expanded)),
                set: (key, value) => {
                    if (key === 'height') store.set('landscaper.chat.height', value);
                    else if (key === 'expanded') expanded = value === 'true';
                },
            },
            onOpen: opened,
        });
        // The pinned package exposes body but not the control handles. Retain
        // the existing editor's stable accessibility IDs on the generated nodes.
        const grip = root.children[0],
            toggle = root.children[1].children[2];
        grip.id = 'canvasChatResize';
        grip.title = 'Drag to resize chat, or use Up/Down, Home and End';
        toggle.id = 'canvasChatToggle';
        toggle.setAttribute('aria-controls', 'canvasChatBody');
        dock.body.id = 'canvasChatBody';
        dock.body.append(log, form, agent, status);

        // The pinned package handles its overlay geometry internally. These
        // host grip handlers preserve the existing map row's relative drag,
        // keyboard Home/End and 20px arrow steps without changing package bytes.
        const packageToggle = toggle.onclick;
        toggle.onclick = () => {
            packageToggle();
            layoutGrid();
        };
        let drag = null;
        grip.onpointerdown = e => {
            if (e.button !== 0 || !dock.expanded) return;
            e.preventDefault();
            drag = { id: e.pointerId, y: e.clientY, height };
            grip.setPointerCapture(e.pointerId);
            grip.onpointermove = move => {
                if (drag?.id === move.pointerId) resizeGrid(drag.height + drag.y - move.clientY);
            };
        };
        grip.onpointerup =
            grip.onpointercancel =
            grip.onlostpointercapture =
                () => {
                    drag = null;
                    grip.onpointermove = null;
                };
        grip.onkeydown = e => {
            if (!dock.expanded || !['Home', 'End', 'ArrowUp', 'ArrowDown'].includes(e.key)) return;
            e.preventDefault();
            e.stopPropagation();
            resizeGrid(e.key === 'Home' ? 160 : e.key === 'End' ? maxHeight() : height + (e.key === 'ArrowUp' ? 20 : -20));
        };
        // Registered after mountDock, so its resize layout runs first.
        window.addEventListener('resize', layoutGrid);
        layoutGrid();
    }
    function resetTranscript() {
        if (openedFrame !== null) cancelAnimationFrame(openedFrame);
        openedFrame = null;
        transcript?.destroy();
        transcript = null;
        log.replaceChildren();
        chatLast = chatUnread = 0;
        updateHint();
    }
    function show(nextSession) {
        ensureDock();
        if (session !== nextSession || !transcript) {
            // Retain the unsent textarea across in-tab session changes, but
            // never reuse an operation ID or a queued row in another session.
            generation++;
            chatSending = false;
            chatRetry = null;
            session = nextSession;
            resetTranscript();
            transcript = mountTranscript(log, { renderMessage, limit: LIMIT });
            agent.textContent = 'AI bridge not connected';
            agent.dataset.state = 'offline';
            status.textContent = '';
        }
        root.hidden = false;
        document.body.classList.toggle('canvas-chat-open', true);
        dock.layout();
        layoutGrid();
        syncSend();
    }
    function hide() {
        generation++;
        session = null;
        chatSending = false;
        chatRetry = null;
        root.hidden = true;
        document.body.classList.toggle('canvas-chat-open', false);
        resetTranscript();
        syncSend();
    }
    function render(messages) {
        if (!transcript || root.hidden) return;
        const rows = canvasChatMessages(messages);
        for (const row of rows) {
            const id = Number(row.id);
            if (id <= chatLast) continue;
            chatLast = id;
            if (!dock.expanded) chatUnread++;
        }
        transcript.render(rows, messages.length);
        updateHint();
    }
    function update(state, expectedSession = session) {
        if (session !== expectedSession || session === null || root.hidden) return;
        render(state.chat || []);
        const assistant = state.assistant,
            available = assistant && Date.now() / 1000 - assistant.updated_at < 12;
        const agentText = available ? 'AI ' + assistant.state + ': ' + assistant.detail : 'AI bridge not connected';
        const agentState = available ? assistant.state : 'offline';
        if (agent.textContent !== agentText) agent.textContent = agentText;
        if (agent.dataset.state !== agentState) agent.dataset.state = agentState;
        if (status.textContent.startsWith('Disconnected') && canSend()) status.textContent = '';
        syncSend();
    }
    function disconnected() {
        send.disabled = true;
        status.textContent = DISCONNECTED;
    }
    form.onsubmit = async e => {
        e.preventDefault();
        if (chatSending || !canSend()) return;
        const text = input.value.trim();
        if (!text) return;
        if (!chatRetry || chatRetry.text !== text) chatRetry = { text, op: random() };
        const mine = generation;
        chatSending = true;
        syncSend();
        status.textContent = 'Sending…';
        try {
            await sendMessage(chatRetry);
            if (mine !== generation) return;
            await poll();
            if (mine !== generation) return;
            if (input.value.trim() === text) input.value = '';
            chatRetry = null;
            status.textContent = canSend() ? '' : DISCONNECTED;
        } catch (err) {
            if (mine === generation)
                status.textContent = 'Send failed — ' + err.message + '. Your draft is kept; Send retries the same message.';
        } finally {
            if (mine === generation) {
                chatSending = false;
                syncSend();
            }
        }
    };
    input.addEventListener('keydown', e => {
        // Draft editing, including Ctrl+Z, never belongs to the map.
        e.stopPropagation();
        if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
            e.preventDefault();
            form.requestSubmit();
        }
    });
    // Grip and other buttons also own their keyboard input. The canvas's
    // capturing handler separately excludes this subtree.
    root.addEventListener('keydown', e => e.stopPropagation());
    syncSend();
    return { show, hide, update, disconnected, metrics: () => transcript?.metrics() ?? { renderBatches: 0, domMessages: 0 } };
}
