// SPDX-License-Identifier: MIT
import { mountDockZones } from './dock-zones.js';

/** Presentation-only: keep the map, rail and original panel/control nodes. */
export function mountGISDockZones(main,map,layers,elevation,inspect,issues,oldTools) {
    const workspace=document.createElement('div');
    workspace.id='gisDockWorkspace';
    workspace.className='gis-dock-workspace';
    const names=['Upper Left','Lower Left','Upper Right','Lower Right'];
    const columns=[document.createElement('div'),document.createElement('div')];
    columns.forEach((c,i)=>{c.className='gis-dock-column';c.dataset.side=i?'right':'left'});
    const zones=names.map((name,i)=>{
        const zone=document.createElement('div');
        zone.id=['gisDockUpperLeft','gisDockLowerLeft','gisDockUpperRight','gisDockLowerRight'][i];
        zone.className='gis-dock-zone';
        columns[i>>1].append(zone);return zone;
    });
    main.classList.add('gis-dock-main');
    main.insertBefore(workspace,map);
    workspace.append(columns[0],map,columns[1]);
    zones[0].append(layers);
    zones[2].append(elevation);
    zones[3].append(issues,inspect);
    oldTools.hidden=true;
    mountDockZones(workspace,zones,names,'finux.procedural.dockZones.v1',undefined,workspace,{headerDrag:true});
}
