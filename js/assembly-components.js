// SPDX-License-Identifier: MIT
// Only installed application code registers handlers. Saved records are JSON data.
export function assemblyRegistry() {
    const handlers = new Map();
    return {
        register(classId, version, describe) {
            const key = JSON.stringify([classId, version]);
            if (handlers.has(key) || typeof describe !== 'function') throw new Error('Invalid class registration');
            handlers.set(key, describe);
        },
        inspect(record) {
            if (record?.envelopeVersion !== 1) return null;
            const handler = handlers.get(JSON.stringify([record?.classId, record?.version]));
            if (!handler || typeof record.id !== 'string' || !record.id) return null;
            return handler(structuredClone(record));
        },
    };
}

// Read-only presentation of the same capability records a placement controller can consume.
export function componentTray(records, registry) {
    const panel = document.createElement('fieldset');
    const title = document.createElement('legend');
    title.textContent = 'Wall assembly';
    panel.append(title);
    const picker = document.createElement('select');
    picker.setAttribute('aria-label', 'Inspect assembly component');
    const info = document.createElement('p');
    const actions = document.createElement('div');
    for (const record of records) picker.append(new Option(record.metadata.label, record.id));
    function inspect() {
        const record = records.find(item => item.id === picker.value);
        const caps = registry.inspect(record);
        actions.replaceChildren();
        if (!caps) { info.textContent = 'Unsupported component class'; return; }
        info.textContent = [record.classId, 'v' + record.version, record.geometry.kind,
            caps.ports.map(p => p.id).join(' / ') + ' snap points'].join(' · ');
        for (const name of [...caps.operations, ...caps.transforms]) {
            const button = document.createElement('button');
            button.type = 'button';
            button.textContent = name;
            button.disabled = true;
            button.title = 'Unavailable in the read-only view';
            actions.append(button);
        }
    }
    panel.append(picker, info, actions);
    picker.addEventListener('change', inspect);
    inspect();
    return panel;
}

// Original Wall Assembly study uses clockwise quarter turns, north at the top.
const directions = ['N','E','S','W'];
export function orientPort(direction, turns) {
    return directions[(directions.indexOf(direction)+turns)%4];
}
const recipes = [
    ['straight','Straight','━',['W','E']], ['corner','Corner','┗',['N','E']],
    ['junction','T-junction','┳',['W','E','S']], ['end','End','╸',['W']],
    ['gate','Gate','◇',['W','E']],
];
export const wallComponents = recipes.map(([type,label,symbol,ports])=>({
    envelopeVersion:1, id:'catalog.wall.'+type, classId:'finux.wall.'+type, version:1,
    metadata:{label,symbol}, geometry:{kind:type, units:'grid-step', origin:[0,0]},
    attachment:{snap:'coincident-port',ports:ports.map(id=>({id,offset:{
        N:[0,-1],E:[1,0],S:[0,1],W:[-1,0],
    }[id]}))}, transforms:['Rotate'],operations:['Place','Connect'],
}));
export function registerWallComponents(registry) {
    for (const record of wallComponents) registry.register(record.classId, record.version, input=>({
        ports:input.attachment.ports, operations:input.operations, transforms:input.transforms,
    }));
}

// Preserve unknown future fields and classes as inert JSON across a read/round trip.
export function readAssemblyRecord(json) { return JSON.parse(json); }
export function writeAssemblyRecord(record) { return JSON.stringify(record); }
