// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Which graphics the 3D view draws with (gpu.js): software rendering is told apart from a graphics card, and its advice fits
// the app or the browser.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import './browser.js';

const { rendererOf, isSoftware, shortName, softwareAdvice } = await import('../js/gpu.js');

test('software renderers are told apart from graphics cards', () => {
    for (const soft of [
        'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)',
        'ANGLE (Microsoft, Microsoft Basic Render Driver (0x0000008C) Direct3D11 vs_5_0 ps_5_0, D3D11)',
        'ANGLE (Mesa, llvmpipe (LLVM 17.0.6, 256 bits), OpenGL 4.5)',
        'Microsoft WARP',
        'Apple Software Renderer',
    ])
        assert.ok(isSoftware(soft), soft);
    for (const card of [
        'ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 (0x00002504) Direct3D11 vs_5_0 ps_5_0, D3D11)',
        'ANGLE (Intel, Intel(R) UHD Graphics 620 (0x00005917) Direct3D11 vs_5_0 ps_5_0, D3D11)',
        'ANGLE (Apple, ANGLE Metal Renderer: Apple M2, Unspecified Version)',
        'Mesa Intel(R) Xe Graphics (TGL GT2)',
        '',
    ])
        assert.ok(!isSoftware(card), card);
});

test("Chromium's ANGLE names read as the card and its API", () => {
    assert.equal(
        shortName('ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 (0x00002504) Direct3D11 vs_5_0 ps_5_0, D3D11)'),
        'NVIDIA GeForce RTX 3060, Direct3D11',
    );
    assert.equal(
        shortName('ANGLE (Microsoft, Microsoft Basic Render Driver (0x0000008C) Direct3D11 vs_5_0 ps_5_0, D3D11)'),
        'Microsoft Basic Render Driver, Direct3D11',
    );
    assert.equal(shortName('Mesa Intel(R) Xe Graphics (TGL GT2)'), 'Mesa Intel(R) Xe Graphics (TGL GT2)');
});

test('the advice names the app or the browser, and Windows Graphics settings only on Windows', () => {
    const app = softwareAdvice(true, 'Windows');
    assert.match(app, /add NWN Landscaper and Microsoft Edge WebView2 \(msedgewebview2\.exe\), set both to High performance/);
    assert.doesNotMatch(app, /hardware acceleration/);
    const browser = softwareAdvice(false, 'Windows');
    assert.match(browser, /hardware acceleration/);
    assert.match(browser, /add your browser/);
    assert.doesNotMatch(softwareAdvice(false, 'Linux'), /Windows Settings/);
});

test("the renderer is the card's own name, else the context's generic one", () => {
    const gl = (ext, generic) => ({
        RENDERER: 1,
        getExtension: () => (ext ? { UNMASKED_RENDERER_WEBGL: 2 } : null),
        getParameter: p => (p === 2 ? ext : generic),
    });
    assert.equal(rendererOf(gl('NVIDIA GeForce', 'WebKit WebGL')), 'NVIDIA GeForce');
    assert.equal(rendererOf(gl(null, 'WebKit WebGL')), 'WebKit WebGL');
});
