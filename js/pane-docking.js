// SPDX-License-Identifier: MIT
import { mountDockZones } from './dock-zones.js';
import { mountMissingPaneWindowshades, shouldShiftBrush } from './editor-pane.js';
const root = document.querySelector('#editorPanels');
const upper = document.querySelector('#toolPanels');
const right = document.querySelector('#itemPanels');
const lower = document.createElement('div');
lower.id = 'lowerLeftPanels';
const lowerRight = document.createElement('div');
lowerRight.id = 'lowerRightPanels';
function makeColumn(top, bottom) {
    const column = document.createElement('div');
    column.className = 'dock-column';
    root.insertBefore(column, top);
    column.append(top, bottom);
}
makeColumn(upper, lower);
makeColumn(right, lowerRight);
const zones = [upper, lower, right, lowerRight];
const names = ['Upper Left', 'Lower Left', 'Upper Right', 'Lower Right'];
const key = 'landscaper.paneDock.v1';
upper.append(document.querySelector('#paintCurveTools'));
lower.append(document.querySelector('#brushControls'));
right.append(document.querySelector('#canvasPanel'));
mountMissingPaneWindowshades(zones.flatMap(zone => [...zone.children]));
mountDockZones(root,zones,names,key,undefined,document.querySelector('#viewport'));

// Presentation-only overflow handling, just like the expandable chat.
// Never change the dock order or persisted placement in response to resizing.
// FUTURE FEATURE (general tile layout): this is the temporary collision-resolution hook, not
// a change to the user's dock. If more panes need responsive displacement, derive the layout from
// observed bounds and the saved dock order, with a scroll fallback when there is no spare lane.
// A temporary shift must disappear when space returns, and must not strand a pending action.
const brush = document.querySelector('#brushControls');
const visible = el => el.getClientRects().length > 0;
const naturalHeight = el => Math.max(el.offsetHeight, el.scrollHeight + el.offsetHeight - el.clientHeight);
function stackHeight(zone, exclude) {
    const panes = [...zone.children].filter(el => el !== exclude && el.matches('[data-dock-pane]') && visible(el));
    return panes.reduce((sum, el) => sum + naturalHeight(el), 0) + Math.max(0, panes.length - 1) * 6;
}
let queued = false;
function queueLayout() {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => {
        queued = false;
        const shifted = lower.classList.contains('brush-shifted');
        const availableHeight = upper.parentElement.clientHeight;
        const upperHeight = stackHeight(upper);
        const lowerOtherHeight = stackHeight(lower, brush);
        const brushWidth = upper.parentElement.clientWidth;
        const centerWidth = root.clientWidth - brushWidth - right.parentElement.clientWidth;
        const fit = shouldShiftBrush({availableHeight, upperHeight: upperHeight + (upperHeight ? 6 : 0),
            lowerOtherHeight: lowerOtherHeight + (lowerOtherHeight ? 6 : 0), brushHeight: naturalHeight(brush),
            centerWidth, brushWidth, docked: brush.parentElement === lower && visible(brush),
            docking: root.classList.contains('docking'), shifted});
        const maxHeight = Math.max(0, availableHeight - 2);
        if (root.style.getPropertyValue('--brush-lane-height') !== maxHeight + 'px')
            root.style.setProperty('--brush-lane-height', maxHeight + 'px');
        if (lower.classList.contains('brush-shifted') !== fit) lower.classList.toggle('brush-shifted', fit);
    });
}
const resize = new ResizeObserver(queueLayout);
resize.observe(root);
for (const zone of zones) {
    resize.observe(zone);
    for (const pane of zone.children) if (pane.matches('[data-dock-pane]')) resize.observe(pane);
}
// Toolbox groups are created after the initial dock pass; mount their
// shades when they enter a docking zone, without resetting any existing pane.
const mutation = new MutationObserver(records => {
    if (records.some(r => r.type === 'childList' && zones.includes(r.target))) {
        const panes = zones.flatMap(zone => [...zone.children]);
        mountMissingPaneWindowshades(panes);
        for (const pane of panes) if (pane.matches('[data-dock-pane]')) resize.observe(pane);
    }
    queueLayout();
});
mutation.observe(root, {subtree:true, childList:true, attributes:true, attributeFilter:['hidden','class']});
queueLayout();
