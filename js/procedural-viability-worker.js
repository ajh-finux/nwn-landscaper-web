// SPDX-License-Identifier: MIT
import { makeViabilityIndex, checkViability } from './procedural-viability.js';
import { changedRouteAreaIds } from './region-loader.js';

function changedIds(a,b) {
    const A=new Map(a.map(r=>[r.id,r])), B=new Map(b.map(r=>[r.id,r]));
    return [...new Set([...A.keys(),...B.keys()])].filter(id=>JSON.stringify(A.get(id))!==JSON.stringify(B.get(id)));
}
let index, baseline;
self.onmessage = ({data}) => {
    try {
        if(data.type==='load') {
            baseline=data.doc;
            index=makeViabilityIndex(baseline);
        } else if(data.type==='check') {
            let areas=data.areas, ids=null;
            if(areas) {
                try {
                    const affected=changedRouteAreaIds(baseline,data.previous,data.routes);
                    areas=[...new Set([...areas,...affected])];
                    ids=changedIds(data.previous,data.routes);
                } catch {
                    // If the canonical corridor helper cannot bound a route,
                    // do not silently retain stale findings.
                    areas=null;
                }
            }
            self.postMessage({revision:data.revision,full:areas===null,groups:checkViability(index,data.grids,data.routes,areas,ids)});
        }
    } catch(error) {
        self.postMessage({revision:data.revision,error:error.message});
    }
};
