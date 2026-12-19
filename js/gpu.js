// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Which graphics the 3D view draws with: a line in Help, and once a notice over the view when it is drawn by the processor
// (software rendering), which is slow and loads the CPU. A builder whose system monitor shows no GPU use can check here: the
// drawing runs in the browser's or WebView2's own GPU process, not in the app's program.

import { $, store } from './dom.js';
import { IN_APP } from './desktop.js';
import { systemName } from './problem.js';

/** The renderer whose notice was closed (store): not shown again for it. */
const CLOSED_KEY = 'landscaper.softwareGpuClosed';

/** The renderer a WebGL context names: the graphics card's own name where the browser gives it, else its generic one. */
export function rendererOf(gl) {
    const d = gl.getExtension('WEBGL_debug_renderer_info');
    return String((d && gl.getParameter(d.UNMASKED_RENDERER_WEBGL)) || gl.getParameter(gl.RENDERER) || '');
}

/** Whether a renderer string names software rendering: SwiftShader, WARP (Microsoft Basic Render Driver), llvmpipe and the
 *  like. */
export const isSoftware = name => /swiftshader|llvmpipe|softpipe|lavapipe|basic render|\bwarp\b|software/i.test(name ?? '');

/** A renderer string shorter: Chromium's `ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 (0x00002504) Direct3D11 vs_5_0 ps_5_0, D3D11)`
 *  as `NVIDIA GeForce RTX 3060, Direct3D11`; anything else as it is. */
export function shortName(name) {
    const angle = String(name ?? '').match(/^ANGLE \((.*)\)$/);
    if (!angle) return String(name ?? '');
    const parts = angle[1].split(', ');
    const device = (parts[1] ?? parts[0])
        .replace(/\s*\(0x[0-9a-f]+\)/gi, '')
        .replace(/\s+vs_\S+\s+ps_\S+/, '')
        .trim();
    const api = device.match(/\s(Direct3D\S*|OpenGL.*|Vulkan.*|Metal.*)$/);
    return api ? `${device.slice(0, api.index)}, ${api[1]}` : device;
}

/** What to do about software rendering, for the app (`app`) or a browser on `system` (systemName). */
export function softwareAdvice(app, system) {
    // (Windows picks the chip per program, and WebView2 draws in a program of its own.)
    const who = app ? 'NWN Landscaper and Microsoft Edge WebView2 (msedgewebview2.exe)' : 'your browser';
    const steps = [
        ...(app ? [] : ["Turn on hardware acceleration in your browser's settings and restart it."]),
        'Update your graphics drivers from the maker of your graphics card (NVIDIA, AMD or Intel).',
    ];
    if (system === 'Windows')
        steps.push(
            `On a laptop with two graphics chips: Windows Settings › System › Display › Graphics, add ${who}, set ${app ? 'both' : 'it'} to High performance and restart ${app ? 'the app' : 'it'}.`,
        );
    return `The 3D view is drawn by the processor, not the graphics card, so it is slow and keeps the CPU busy. ${steps.join(' ')}`;
}

/** Fills Help's graphics line from the view's `renderer` (a THREE.WebGLRenderer), and shows the notice when it draws in
 *  software and the notice wasn't closed for this renderer. */
export function initGraphics(renderer, { app = IN_APP, ua = globalThis.navigator?.userAgent ?? '' } = {}) {
    let name = '';
    try {
        name = rendererOf(renderer.getContext());
    } catch {
        return;
    }
    if (!name) return;
    const soft = isSoftware(name);
    const line = $('helpGpu');
    line.textContent = `3D view: ${shortName(name)}${soft ? ' (software: slow)' : ''}`;
    line.title = `${name}. The drawing runs in ${app ? "WebView2's" : "the browser's"} own GPU process, so a monitor watching only ${app ? "the app's program" : 'the page'} shows little GPU use.`;
    line.classList.toggle('warn', soft);
    line.hidden = false;
    if (!soft || store.get(CLOSED_KEY) === name) return;
    $('softGpuText').textContent = softwareAdvice(app, systemName(ua));
    $('softGpu').hidden = false;
    $('softGpuClose').onclick = () => {
        $('softGpu').hidden = true;
        store.set(CLOSED_KEY, name);
    };
}
