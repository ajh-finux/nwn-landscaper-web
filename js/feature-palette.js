// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

import { el } from './dom.js';

/** A tool supplies its catalogue, placement policy and model preview. Hover never arms a feature. */
export function featurePalette({ root, popup, entries, setIcon, activate, preview, delay = 2000 }) {
    const buttons = new Map();
    let timer = null, generation = 0;
    function hide() {
        generation++;
        clearTimeout(timer);
        timer = null;
        popup.hidden = true;
        popup.replaceChildren();
    }
    function hover(entry, button) {
        hide();
        const request = generation;
        const wanted = () => generation === request && button.isConnected && !!button.getClientRects().length;
        timer = setTimeout(async () => {
            if (generation !== request || root.hidden || button.disabled || !button.isConnected || !button.getClientRects().length) return;
            const image = el('img', { alt: entry.label, hidden: true, className: 'feature-preview-image' });
            const state = el('p', { textContent: 'Loading actual model preview…', className: 'note' });
            popup.replaceChildren(el('strong', { textContent: entry.label }), image, state,
                el('p', { textContent: entry.note, className: 'note' }),
                el('p', { textContent: entry.instruction, className: 'note' }));
            popup.hidden = false;
            const rect = button.getBoundingClientRect();
            popup.style.left = Math.max(8, Math.min(rect.left - popup.offsetWidth - 10, window.innerWidth - popup.offsetWidth - 8)) + 'px';
            popup.style.top = Math.max(8, Math.min(rect.top, window.innerHeight - popup.offsetHeight - 8)) + 'px';
            try {
                if (entry.generated) { state.textContent = 'Preview is generated on the selected wall.'; return; }
                const url = await preview(entry, () => wanted() && !popup.hidden);
                if (generation !== request || popup.hidden) return;
                if (!wanted()) { hide(); return; }
                if (url) {
                    image.src = url;
                    image.hidden = false;
                    state.hidden = true;
                } else state.textContent = 'Exact model preview unavailable.';
                popup.style.top = Math.max(8, Math.min(rect.top, window.innerHeight - popup.offsetHeight - 8)) + 'px';
            } catch {
                if (generation === request && !popup.hidden) state.textContent = 'Exact model preview unavailable.';
            }
        }, delay);
    }
    for (const entry of entries) {
        const glyph = el('span', { className: 'icon' });
        glyph.setAttribute('aria-hidden', 'true');
        if (entry.icon) setIcon(glyph, entry.icon);
        else glyph.textContent = 'T';
        const button = el('button', { type: 'button', className: 'feature-button', title: entry.label }, glyph,
            el('span', { textContent: entry.shortLabel ?? entry.label }));
        button.dataset.feature = entry.id;
        button.setAttribute('aria-label', entry.label);
        button.setAttribute('aria-pressed', 'false');
        button.onpointerenter = button.onfocus = () => hover(entry, button);
        button.onpointerleave = button.onblur = hide;
        button.onclick = () => { hide(); return activate(entry); };
        buttons.set(entry.id, button);
    }
    root.replaceChildren(...buttons.values());
    // A windowshade or a scroll must not leave a detached hover card over the viewport.
    root.closest('.side-panel')?.addEventListener('click', e => { if (!root.contains(e.target)) hide(); });
    document.addEventListener('scroll', hide, true);
    window.addEventListener('resize', hide);
    return { hide, sync({ armed = '', attached = '', preferred = '', disabled = false } = {}) {
        for (const [id, button] of buttons) {
            button.disabled = disabled;
            button.classList.toggle('armed', id === armed);
            button.classList.toggle('attached', Array.isArray(attached)?attached.includes(id):id===attached);
            button.classList.toggle('preferred', id === preferred);
            button.setAttribute('aria-pressed', String(id === armed));
        }
        if (disabled) hide();
    } };
}
