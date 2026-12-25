// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

/** Dismissing options changes only their visibility, not the tool or selection. */
export function selectionPanel(panel, close, reopen) {
    let dismissed = false,
        available = false;
    function sync(on = available) {
        available = on;
        panel.hidden = !available || dismissed;
        reopen.hidden = !available || !dismissed;
    }
    close.onclick = () => {
        dismissed = true;
        sync();
        if (available) reopen.focus();
    };
    reopen.onclick = () => {
        dismissed = false;
        sync();
        if (available) close.focus();
    };
    return { sync, show() { dismissed = false; sync(); } };
}
