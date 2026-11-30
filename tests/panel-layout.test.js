// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { selectPointerStyle } from '../js/select-feedback.js';

const source = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const html = source('index.html');
const css = source('css/canvas.css');
const panel = id => html.indexOf(`id="${id}"`);

test('sharing, tool and item panels occupy one map-bounded overlay, outside the chat row', () => {
    const ids = ['viewport', 'editorPanels', 'toolPanels', 'selectionPanel', 'itemPanels', 'inspector', 'paintCurveTools', 'canvasPanel'];
    assert(ids.every(id => panel(id) >= 0));
    assert.deepEqual(
        ids.map(panel),
        ids.map(panel).sort((a, b) => a - b),
    );
    assert(panel('canvasPanel') < html.indexOf('</main>'));
    assert(panel('canvasChat') > html.indexOf('</main>'));
    assert.match(css, /#editorPanels\s*\{[^}]*position:\s*absolute;[^}]*inset:\s*12px;[^}]*display:\s*flex;[^}]*pointer-events:\s*none;/s);
    assert.match(css, /#editorPanels \.side-panel\s*\{[^}]*position:\s*relative;[^}]*max-height:\s*100%;[^}]*pointer-events:\s*auto;/s);
    assert.match(css, /#canvasPanel\s*\{[^}]*max-height:\s*100%;[^}]*overflow:\s*auto;/s);
    assert.doesNotMatch(css, /#canvasPanel\s*\{[^}]*position:\s*fixed/s);
    assert.match(css, /@container \(360px < width <= 740px\)[\s\S]*?grid-template-rows:\s*minmax\(0, 1fr\) minmax\(0, 1fr\);/);
    assert.match(css, /@container \(max-width: 360px\)[\s\S]*?flex-direction:\s*column;[\s\S]*?overflow:\s*auto;/);
    assert.match(source('js/app.js'), /panels: \$\('toolPanels'\)/);
});

test('road actions are first in their own panel and stay independent of Sharing dismissal', () => {
    assert(panel('paintCurveApply') < panel('paintCurveList'));
    assert(panel('paintCurveCancel') < panel('paintCurveList'));
    assert.match(css, /#editorPanels #paintCurveTools \.curve-actions\s*\{[^}]*position:\s*sticky;[^}]*top:\s*0;/s);
    assert(panel('canvasPanelClose') > panel('canvasPanel'));
    const canvas = source('js/shared-canvas.js');
    assert.match(canvas, /\$\('canvasPanelClose'\)\.onclick = \(\) => \{\s*\$\('canvasPanel'\)\.hidden = true;/);
    assert.match(canvas, /if \(shared\.active\) \$\('canvasPanel'\)\.hidden = !\$\('canvasPanel'\)\.hidden;/);
});

test('Select cursor is an arrow except for intentional handle and movement feedback', () => {
    assert.equal(selectPointerStyle(false, false), 'default');
    assert.equal(selectPointerStyle(false, true), 'grab');
    assert.equal(selectPointerStyle(true, false), 'grabbing');
    assert.equal(selectPointerStyle(true, true), 'grabbing');
    assert.match(source('js/strokes.js'), /setCursor\(ctx\.tool\(\) === 'select' \? null : p, radius\)/);
    assert.match(source('js/app.js'), /if \(id === 'select'\) view\.setCursor\(null\)/);
});
