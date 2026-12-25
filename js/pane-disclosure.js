// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

/** The common inner-windowshade contract. The owner supplies its own
 * presentation adapter; this controller never edits children or draft data. */
export function bindPaneDisclosure(button, { open = true, label = 'pane', apply, hidesFocus = () => false }) {
    let expanded = Boolean(open);
    function set(value) {
        expanded = Boolean(value);
        const active = button.ownerDocument?.activeElement ?? globalThis.document?.activeElement;
        // A programmatic collapse cannot strand keyboard focus in hidden content.
        if (!expanded && active && active !== button && hidesFocus(active)) button.focus?.({ preventScroll: true });
        apply(expanded);
        button.setAttribute('aria-expanded', String(expanded));
        button.title = (expanded ? 'Collapse ' : 'Expand ') + label;
        button.setAttribute('aria-label', button.title);
    }
    button.onclick = () => set(!expanded);
    set(expanded);
    return Object.freeze({ set });
}
