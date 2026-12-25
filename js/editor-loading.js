// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

/** Keep the newest load visible when asynchronous area requests complete out of order. */
export function loadingIndicator(panel, label, meter, viewport) {
    let serial = 0;
    function show(message, busy = true) {
        panel.hidden = !message;
        meter.hidden = !busy;
        label.textContent = message;
        viewport.setAttribute('aria-busy', String(busy && !!message));
    }
    return {
        begin(message) {
            const token = ++serial;
            panel.removeAttribute('data-startup');
            show(message);
            return () => {
                if (token === serial) show('', false);
            };
        },
        startupStage(message) {
            if (!serial) show(message);
        },
        finishStartup() {
            if (!serial) show('', false);
        },
        failStartup() {
            if (!serial) show('Landscaper could not start. Reload to try again.', false);
        },
    };
}

// Leave one paint between revealing the indicator and preparing a large map synchronously.
export function nextLoadingPaint() {
    return new Promise(resolve => {
        let frame;
        const fallback = setTimeout(() => {
            cancelAnimationFrame(frame);
            resolve();
        }, 120);
        frame = requestAnimationFrame(() => {
            frame = requestAnimationFrame(() => {
                clearTimeout(fallback);
                resolve();
            });
        });
    });
}

const $ = id => document.getElementById(id);
export const editorLoading = loadingIndicator($('editorLoading'), $('editorLoadingText'), $('editorLoadingMeter'), $('editorPanels'));
