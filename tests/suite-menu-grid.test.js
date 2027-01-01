// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import './browser.js';

const { View } = await import('../js/view.js');
const THREE = await import('three');
const { ROOTS, findControl, commandId } = await import('../js/suite-command-menu.js');
const { menuViewport } = await import('../js/menus.js');
const src = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');

function fixture() {
    const v = Object.create(View.prototype);
    v.grid = new THREE.LineSegments(new THREE.BufferGeometry(), v.gridMaterial());
    v.grid.geometry.setAttribute('position', new THREE.Float32BufferAttribute([0,0,0,1,0,0,1,0,0,1,2,0],3));
    return v;
}
test('native default, pre-area settings and detailed canvas window visibility', () => {
    const v=Object.create(View.prototype);
    assert.equal(v.gridMaterial().opacity,.35);
    v.setShowTileGrid(false);
    v.setTileGridAppearance({colour:'#ffcc00',opacity:.2,style:'dashed'});
    assert.equal(v.gridMaterial().type,'LineDashedMaterial');
    assert.equal(v.gridMaterial().color.getHexString(),'ffcc00');
    assert.equal(v.showTileGrid,false);
    const d=fixture();
    d.setShowTileGrid(false);assert.equal(d.grid.visible,false);
    d.setShowTileGrid(true);assert.equal(d.grid.visible,true);
    d.coarse={};d.mesh={visible:false};d.setShowTileGrid(true);assert.equal(d.grid.visible,false);
    d.mesh.visible=true;d.setShowTileGrid(true);assert.equal(d.grid.visible,true);
});
test('actual View prototype disposes replaced materials and updates reused drape-distance buffers', () => {
    const v=fixture(), old=v.grid.material;
    let disposed=0;old.addEventListener('dispose',()=>disposed++);
    v.setTileGridAppearance({colour:'#00c0ff',opacity:.55,style:'dashed'});
    assert.equal(disposed,1);assert.equal(v.grid.material.type,'LineDashedMaterial');
    assert.equal(v.grid.material.color.getHexString(),'00c0ff');assert.equal(v.grid.material.opacity,.55);
    const attr=v.grid.geometry.attributes.lineDistance;
    assert.deepEqual([...attr.array],[0,1,1,3]);
    v.grid.geometry.attributes.position.setXYZ(3,1,3,0);v.updateGridDistances();
    assert.equal(v.grid.geometry.attributes.lineDistance,attr);assert.deepEqual([...attr.array],[0,1,1,4]);
    v.setTileGridAppearance({colour:'#000000',opacity:.1,style:'dotted'});assert.equal(v.grid.material.dashSize,.12);
    v.setTileGridAppearance({colour:'bad',opacity:NaN,style:'unknown'});assert.equal(v.grid.material.type,'LineBasicMaterial');assert.equal(v.grid.material.opacity,.35);
});
test('single native presentation preference and existing control IDs', () => {
    const html=src('index.html'), app=src('js/app.js'), view=src('js/view.js'), menu=src('js/suite-command-menu.js');
    for(const id of ['showNativeGrid','btnNativeGridAppearance','nativeGridOpacity','nativeGridColour','nativeGridStyle'])assert.equal((html.match(new RegExp('id="'+id+'"','g'))??[]).length,1);
    assert.match(app,/store.set\(NATIVE_GRID_KEY, JSON.stringify\(options\)\)/);
    assert.match(app,/applyGrid\(false\)/);
    assert.match(view,/new THREE.LineSegments\(new THREE.BufferGeometry\(\), this.gridMaterial\(\)\)/);
    assert.match(view,/this.grid.visible = !!win && this.showTileGrid !== false/);
    assert.match(view,/if \(this.tileGridStyle && this.tileGridStyle !== 'solid'\) this.updateGridDistances\(\)/);
    assert.match(menu,/toggle\('Grid','#showNativeGrid'/);
    assert.match(menu,/row\('View','Grid appearance…','#btnNativeGridAppearance'/);
});
test('conventional roots, stable command IDs, viewport clamping, disabled and ambiguous commands', () => {
    assert.deepEqual(ROOTS,['File','Edit','View','Tools','Help']);assert.equal(commandId('landscaper',{selector:'#btnOpen'}),'landscaper:#btnOpen:button:');
    assert.deepEqual(menuViewport({left:280,top:450,width:220},320,480),{shift:-186,maxHeight:24});
    const button=(opts={})=>({tagName:'BUTTON',isConnected:true,hidden:false,disabled:false,closest:()=>null,matches:()=>false,getAttribute:()=>null,...opts});
    const root=(...els)=>({querySelectorAll:()=>els});
    const b=button();assert.equal(findControl(root(b),'#x'),b);
    for(const r of [root(),root(b,b),root(button({disabled:true})),root(button({hidden:true})),root(button({isConnected:false})),root(button({tagName:'A'})),root(button({closest:()=>({})})),root(button({getAttribute:()=> 'true'}))])assert.equal(findControl(r,'#x'),null);
    assert.equal(findControl(root(button({tagName:'INPUT',type:'checkbox'})),'#x',{kind:'checkbox'}).tagName,'INPUT');
});
test('mounted scope and existing command identity rechecked; no fabricated GIS editing', () => {
    const menu=src('js/suite-command-menu.js'), suite=src('js/suite.js');
    assert.match(menu,/module\(\)!==id\|\|root\(\)!==scope/);
    assert.match(menu,/findControl\(scope,c.selector,c\)!==original/);
    assert.match(menu,/worldview:\[\]/);
    assert.match(menu,/root:\(\)=>dialog.open\?content.firstElementChild:null/);
    assert.match(suite,/setupMenus\?\.\(\{bar,content,active:controller.active,dialog\}\)/);
    assert.match(src('js/gis-companion.js'),/Synthetic region only · Read-only/);
});
