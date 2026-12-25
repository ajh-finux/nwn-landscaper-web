// SPDX-License-Identifier: MIT
import { api, failure } from './api.js';
import { Area } from './area.js';
import { guest } from './guest.js';
import { shared } from './canvas-state.js';

export const ARCHITECT_ORIGIN = Object.freeze({kind:'new',from:'architect-authored-v1'});
// The existing engine /api/save contract limits area names to nine characters.
export const newArchitectName = () => 'ar_' +
    (crypto.getRandomValues(new Uint32Array(1))[0] % (36 ** 6)).toString(36).padStart(6,'0');
const architectName = name => /^ar_[0-9a-z]{6}$/.test(name);
export const isArchitectSave = row => row?.kind==='interior' && architectName(row.name) &&
    row.origin?.kind===ARCHITECT_ORIGIN.kind && row.origin?.from===ARCHITECT_ORIGIN.from;

export function architectSnapshot(area) {
    if(area.kind!=='interior' || area.tiles!==4 || area.tilesY!==4 || !area.created)
        throw Error('This is not an authored Architect floor.');
    const raw=area.toJSON({exactObjects:true});
    const name=architectName(raw.name)?raw.name:newArchitectName();
    return {...raw,name,module:name,origin:ARCHITECT_ORIGIN};
}

export function architectStore(signal, request=api) {
    async function requireOK(response) {
        if(!response.ok) {
            if(response.status===409)throw Error('This floor changed elsewhere, or its name is already taken. Your edits are still open.');
            throw Error(await failure(response));
        }
        return response;
    }
    async function get(route) {
        return requireOK(await request(route,{signal,cache:'no-store'}));
    }
    return {
        async list() {
            const data=await (await get('/api/areas')).json();
            return (data.areas??[]).filter(isArchitectSave);
        },
        async open(name) {
            if(!architectName(name))throw Error('Choose an Architect save.');
            const response=await get('/api/area?'+new URLSearchParams({name}));
            const version=response.headers.get('X-Landscaper-Version'), raw=await response.json();
            if(!version || !isArchitectSave(raw) || raw.name!==name || raw.tiles!==4 ||
               (raw.tilesY??raw.tiles)!==4 || !raw.created)throw Error('That floor is not an editable Architect save.');
            return {area:Area.fromJSON(raw),version};
        },
        async save(raw,version) {
            if(guest.owner || shared.active)throw Error('Save Architect floors from your own workspace outside a live shared session.');
            if(!isArchitectSave(raw) || !raw.created)throw Error('Only an authored Architect floor can be saved here.');
            const q=new URLSearchParams({name:raw.name});
            if(version)q.set('base',version);else q.set('new','1');
            const response=await requireOK(await request('/api/save?'+q,{
                method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(raw),signal,
            }));
            const answer=await response.json();
            if(!answer.version)throw Error('The engine did not acknowledge a revision. Reopen the saved floor to check it.');
            return answer.version;
        },
    };
}
