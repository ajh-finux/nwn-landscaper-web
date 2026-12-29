// SPDX-License-Identifier: MIT
import { mountDockZones } from './dock-zones.js';
import { createDockColumns } from './suite-pane.js';

/** Presentation-only: keep the map, rail and original panel/control nodes. */
export function mountGISDockZones(main,map,layers,elevation,inspect,issues,oldTools,reopen,beforeClose) {
    const workspace=document.createElement('div');
    workspace.id='gisDockWorkspace';
    workspace.className='gis-dock-workspace';
    const {columns,zones,names}=createDockColumns('gisDock',{columnClass:'gis-dock-column',zoneClass:'gis-dock-zone',
        ids:['gisDockUpperLeft','gisDockLowerLeft','gisDockUpperRight','gisDockLowerRight']});
    main.classList.add('gis-dock-main');
    main.insertBefore(workspace,map);
    workspace.append(columns[0],map,columns[1]);
    zones[0].append(layers);
    zones[2].append(elevation);
    zones[1].append(issues);
    zones[3].append(inspect);
    oldTools.hidden=true;
    mountDockZones(workspace,zones,names,'finux.procedural.dockZones.v1',undefined,workspace,{headerDrag:true,toggleMenu:true,resize:{defaultWidth:350,breakpoint:1100},beforeClose,reopen:{gisLayersPane:reopen}});
}
