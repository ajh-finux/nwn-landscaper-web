// SPDX-License-Identifier: MIT
// Shared Architect primitive geometry; source coordinates are east/up/south.
import * as THREE from 'three';

export function meshShape(g) {
    const [x,h,z]=g.half;
    if(g.kind==='sphere')return new THREE.SphereGeometry(x,32,16);
    if(g.kind==='cone'||g.kind==='cylinder')
        return new THREE.CylinderGeometry(g.kind==='cone'?0:x,x,2*h,32);
    if(g.kind==='prism'){
        const v=[[-x,-h,-z],[x,-h,-z],[0,h,-z],[-x,-h,z],[x,-h,z],[0,h,z]];
        const ids=[0,2,1,3,4,5,0,1,4,0,4,3,0,3,5,0,5,2,1,2,5,1,5,4];
        const a=new THREE.BufferGeometry();
        a.setAttribute('position',new THREE.Float32BufferAttribute(ids.flatMap(i=>v[i]),3));
        a.computeVertexNormals();return a;
    }
    if(g.kind==='wedge'||g.kind==='pyramid'){
        const v=g.kind==='wedge'?
            [[-x,-h,-z],[x,-h,-z],[x,-h,z],[-x,-h,z],[-x,h,z],[x,h,z]]:
            [[-x,-h,-z],[x,-h,-z],[x,-h,z],[-x,-h,z],[0,h,0]];
        const ids=g.kind==='wedge'?[0,1,2,0,2,3,0,3,4,1,5,2,3,2,5,3,5,4,0,4,5,0,5,1]:
            [0,1,2,0,2,3,0,4,1,1,4,2,2,4,3,3,4,0];
        const a=new THREE.BufferGeometry();
        a.setAttribute('position',new THREE.Float32BufferAttribute(ids.flatMap(i=>v[i]),3));
        a.computeVertexNormals();return a;
    }
    return new THREE.BoxGeometry(2*x,2*h,2*z);
}
