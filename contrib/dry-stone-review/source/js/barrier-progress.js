// SPDX-License-Identifier: MIT

// Give the browser a paint between changing the status and entering a
// synchronous fit or document mutation. Hidden documents must not stall.
export function beforeBarrierWork() {
    if (typeof requestAnimationFrame !== 'function' || document.hidden) return;
    return new Promise(resolve => {
        let first, second;
        const finish = () => {
            clearTimeout(timeout);
            if (typeof cancelAnimationFrame === 'function') {
                cancelAnimationFrame(first);
                cancelAnimationFrame(second);
            }
            document.removeEventListener('visibilitychange', changed);
            resolve();
        };
        const changed = () => { if (document.hidden) finish(); };
        document.addEventListener('visibilitychange', changed);
        // A WebGL preview can make even a visible tab miss animation frames.
        // Yield for a paint when available, but never make a save depend on it.
        const timeout = setTimeout(finish, 250);
        first = requestAnimationFrame(() => { second = requestAnimationFrame(finish); });
    });
}

export function barrierProgress(container, bar, message) {
    let current = null;
    const clear = () => {
        current = null;
        container.hidden = true;
        bar.hidden = true;
        bar.removeAttribute('value');
        message.textContent = '';
    };
    function begin() {
        const ticket = {};
        current = ticket;
        let done = 0, total = 0, counted = false;
        const whenCurrent = change => { if (current === ticket) change(); };
        return {
            phase(text) {
                whenCurrent(() => {
                    container.hidden = false;
                    bar.hidden = false;
                    bar.removeAttribute('value');
                    message.textContent = text;
                    counted = false;
                });
            },
            units(count) {
                whenCurrent(() => {
                    if (!Number.isInteger(count) || count < 1) return;
                    total = count;
                    done = 0;
                    counted = true;
                    bar.max = count;
                    bar.value = 0;
                    message.textContent = 'Checked 0 of ' + total + ' required models.';
                });
            },
            checked() {
                whenCurrent(() => {
                    if (!counted || done >= total) return;
                    bar.value = ++done;
                    message.textContent = 'Checked ' + done + ' of ' + total + ' required models.';
                });
            },
            fail(text) {
                whenCurrent(() => {
                    current = null;
                    container.hidden = false;
                    bar.hidden = true;
                    bar.removeAttribute('value');
                    message.textContent = 'Could not confirm the barrier edit. ' + text + ' Your draft is still here.';
                });
            },
            clear() { whenCurrent(clear); },
        };
    }
    clear();
    return { begin, clear };
}
