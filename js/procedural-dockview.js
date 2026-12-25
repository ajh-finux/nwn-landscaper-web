// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

const key = 'finux:procedural:dock-layout:2';

function loadAsset(tag, url) {
    return new Promise((resolve, reject) => {
        const node = document.createElement(tag);
        if (tag === 'link') {
            node.rel = 'stylesheet';
            node.href = url;
        } else node.src = url;
        node.onload = resolve;
        node.onerror = reject;
        document.head.append(node);
    });
}

export async function mountProceduralDock() {
    if (new URLSearchParams(location.search).get('dockview') !== '1' || innerWidth <= 850) return;
    const main = document.querySelector('main');
    const tools = document.getElementById('dockCommands');
    const shell = document.createElement('div');
    shell.id = 'mapDock';
    const panels = {
        map: { title: 'Map', node: document.getElementById('map') },
        layers: { title: 'Layers', node: document.getElementById('mapLayers'), side: 'left', width: 235 },
        inspect: { title: 'Map tools', node: document.getElementById('mapInspect'), side: 'right', width: 290 },
        elevation: { title: 'Elevation', node: document.getElementById('mapElevation'), side: 'right', width: 290 },
    };
    const stash = document.createElement('div');
    stash.hidden = true;
    main.append(shell, stash);
    let api;
    let saveTimer;
    let resetting = false;
    const collapsed = new Set();
    const expandedHeight = new WeakMap();
    function reveal(id) {
        const current = api.getPanel(id);
        if (current) {
            current.api.setActive();
            return current;
        }
        const { title, side, width } = panels[id];
        const map = api.getPanel('map');
        return api.addPanel({
            id, component: id, title,
            minimumWidth: id === 'map' ? 240 : 180,
            ...(map && side ? {
                position: id === 'elevation' && api.getPanel('inspect')
                    ? { direction: 'within', referencePanel: 'inspect' }
                    : { direction: side, referencePanel: 'map' }, initialWidth: width, maximumWidth: 420,
            } : {}),
        });
    }
    function initialLayout() {
        resetting = true;
        api.clear();
        collapsed.clear();
        reveal('map');
        reveal('layers');
        reveal('inspect');
        reveal('elevation');
        reveal('map');
        resetting = false;
    }
    function action(text, label, fn) {
        const b = document.createElement('button');
        b.type = 'button';
        b.textContent = text;
        b.setAttribute('aria-label', label);
        b.addEventListener('click', fn);
        return b;
    }
    function headerActions() {
        const element = document.createElement('div');
        element.className = 'procedural-dock-actions';
        let group;
        let subscription;
        const active = () => group?.activePanel ?? group?.model?.activePanel;
        const sync = () => {
            const panel = active();
            element.hidden = !panel || panel.id === 'map';
            const rolled = panel && collapsed.has(panel.id);
            roll.textContent = rolled ? '▣' : '−';
            roll.setAttribute('aria-expanded', String(!rolled));
            roll.setAttribute('aria-label', rolled ? 'Expand panel' : 'Roll up panel');
        };
        const roll = action('−', 'Roll up panel', () => {
            const panel = active();
            if (!panel || panel.id === 'map') return;
            const rolled = !collapsed.delete(panel.id);
            if (rolled) collapsed.add(panel.id);
            panels[panel.id].node.classList.toggle('procedural-rolled-up', rolled);
            if (group.api.location?.type === 'floating' && group.panels.length === 1) {
                if (rolled) expandedHeight.set(group, group.api.height);
                group.api.setSize({ height: rolled ? 35 : expandedHeight.get(group) ?? 340 });
            }
            sync();
        });
        const float = action('↗', 'Float or redock panel', () => {
            const panel = active();
            const map = api.getPanel('map');
            if (!panel || panel.id === 'map' || !map) return;
            const { side, width } = panels[panel.id];
            if (panel.api.location?.type === 'floating') {
                panel.api.moveTo({ group: map.group, position: side });
                // Moving a floating group can resize its former neighbors. Restore
                // the side widths so a redock gives the map its space back.
                for (const [id, spec] of Object.entries(panels)) {
                    const sidePanel = api.getPanel(id);
                    if (spec.width && sidePanel?.api.location?.type === 'grid')
                        sidePanel.api.setSize({ width: id === panel.id ? width : spec.width });
                }
            } else {
                api.addFloatingGroup(panel, {
                    x: Math.max(0, (shell.clientWidth - 340) / 2), y: 35, width: 340,
                    height: collapsed.has(panel.id) ? 35 : Math.min(440, shell.clientHeight - 55),
                });
            }
        });
        element.append(roll, float);
        for (const event of ['mousedown', 'pointerdown']) element.addEventListener(event, e => e.stopPropagation());
        return {
            element,
            init(params) {
                group = params.group;
                subscription = params.api.onDidActivePanelChange(sync);
                sync();
            },
            dispose() { subscription?.dispose(); },
        };
    }
    try {
        await Promise.all([
            loadAsset('script', './vendor/dockview/dockview.js'),
            loadAsset('link', './vendor/dockview/dockview.css'),
            loadAsset('link', './css/procedural-dockview.css'),
        ]);
        const dockview = globalThis.dockview;
        main.classList.add('procedural-docked');
        document.body.classList.add('procedural-workspace');
        api = dockview.createDockview(shell, {
            theme: dockview.themeAbyss,
            defaultRenderer: 'always',
            floatingGroupBounds: 'boundedWithinViewport',
            createRightHeaderActionComponent: headerActions,
            createComponent({ name }) {
                const { node } = panels[name];
                const element = document.createElement('div');
                element.className = 'procedural-dock-panel';
                return {
                    element,
                    init() {
                        element.append(node);
                        node.classList.toggle('procedural-rolled-up', collapsed.has(name));
                    },
                    dispose() { if (element.contains(node)) stash.append(node); },
                };
            },
        });
        try {
            const saved = JSON.parse(localStorage.getItem(key));
            if (saved) api.fromJSON(saved);
        } catch {
            // A corrupt preference can be replaced by the default layout.
        }
        if (!api.getPanel('map') || !api.getPanel('layers') || !api.getPanel('inspect') || !api.getPanel('elevation')) initialLayout();
        api.onDidLayoutChange(() => {
            if (resetting) return;
            clearTimeout(saveTimer);
            saveTimer = setTimeout(() => {
                try { localStorage.setItem(key, JSON.stringify(api.toJSON())); } catch { /* Storage is optional. */ }
            }, 150);
        });
        document.getElementById('mapTools').hidden = true;
        tools.append(
            action('Map', 'Show map panel', () => reveal('map')),
            action('Layers', 'Show layers panel', () => reveal('layers')),
            action('Map tools', 'Show map tools panel', () => reveal('inspect')),
            action('Elevation', 'Show elevation panel', () => reveal('elevation')),
            action('Reset layout', 'Reset map panel layout', () => {
                clearTimeout(saveTimer);
                try { localStorage.removeItem(key); } catch { /* Storage is optional. */ }
                initialLayout();
            }),
        );
        tools.hidden = false;
    } catch {
        api?.dispose();
        main.classList.remove('procedural-docked');
        document.body.classList.remove('procedural-workspace');
        const normal = document.getElementById('mapTools');
        normal.hidden = false;
        normal.append(panels.elevation.node, panels.inspect.node);
        main.prepend(panels.layers.node, panels.map.node, normal);
        shell.remove();
        stash.remove();
    }
}
