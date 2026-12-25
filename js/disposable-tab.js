// Consent applies only to this browser history entry. Never store it in an area,
// account preference, or shared canvas. Ordinary saves and recovery stay intact.
const key = 'landscaperDisposableTab';

export function initDisposableTab(input, label, win = window) {
    const doc = win.document;
    const title = doc.title;
    const reload = win.performance.getEntriesByType('navigation')[0]?.type === 'reload';

    function render() {
        const disposable = input.checked && !input.disabled;
        doc.title = disposable ? `[Disposable] ${title}` : title;
        label.title = input.disabled
            ? 'Leave the shared canvas before marking this tab disposable.'
            : 'This tab may be closed or reloaded without preserving pending edits. Saved maps are not deleted.';
        input.setAttribute('aria-description', label.title);
        const state = win.history.state;
        if (Boolean(state?.[key]) !== disposable) {
            win.history.replaceState({ ...state, [key]: disposable }, '');
        }
    }

    input.checked = reload && win.history.state?.[key] === true;
    input.addEventListener('change', render);
    render();

    return {
        setShared(active) {
            if (active) input.checked = false;
            input.disabled = active;
            render();
        },
    };
}
