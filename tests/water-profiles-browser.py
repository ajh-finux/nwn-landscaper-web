# SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
# SPDX-License-Identifier: MIT
"""Optional real-DOM regression: python3 tests/water-profiles-browser.py.

Uses Chromium, the committed HTML, native editor modules and a disposable flat
Area. A Playwright route serves only static repository files; no server,
production map, live collaboration or WebGL renderer is involved.
"""

import os
import re
import shutil
from pathlib import Path
from urllib.parse import unquote, urlsplit

from playwright.sync_api import sync_playwright

root = Path(__file__).resolve().parents[1]
origin = "http://localhost:48173"
html = (root / "index.html").read_text(encoding="utf-8")
html = re.sub(r'<script type="module" src="[^"]+"></script>', "", html)

# Keep the actual import map and DOM, but do not run app/start or contact an
# engine. Use the actual paintCurveEditor, Area and CanvasDocument.
setup = """async () => {
    const THREE = await import('three');
    const { Area } = await import('/js/area.js');
    const { CanvasDocument } = await import('/js/canvas-document.js');
    const { paintCurveEditor } = await import('/js/paint-curve-editor.js');
    const { defaultDrawProfile } = await import('/js/draw-tools.js');
    const a = Area.create('water-profile-browser', 4, 'flat');
    const doc = new CanvasDocument(a);
    const scene = new THREE.Scene();
    const camera = new THREE.OrthographicCamera(-20, 20, 20, -20, 0.1, 120);
    camera.position.set(20, 50, 20);
    camera.up.set(0, 0, -1);
    camera.lookAt(20, 0, 20);
    camera.updateMatrixWorld();
    const canvas = document.createElement('canvas');
    canvas.style.cssText = 'position:fixed;left:0;top:0;width:400px;height:400px';
    document.body.append(canvas);
    const slider = () => {
        const e = document.createElement('input');
        e.value = '1';
        e.oninput = () => {};
        return e;
    };
    let tool = 'select', drawKind = null, texture = 'cobble', mask = null;
    const editor = paintCurveEditor({
        area: () => a,
        tool: () => tool,
        drawKind: () => drawKind,
        selectTool: value => { tool = value; },
        onDrawExit: () => { drawKind = null; tool = 'select'; },
        readOnly: () => false,
        connected: () => true,
        picking: () => false,
        sizeIn: slider(),
        strengthIn: slider(),
        paintTexture: () => texture,
        selectTexture: value => { texture = value; },
        library: { catalog: [{ id: 'cobble', name: 'Cobble' }] },
        view: {
            scene, camera, renderer: { domElement: canvas },
            setCurveFillPreview: samples => { mask = new Set(samples); },
            clearCurveFillPreview: () => { mask = null; },
        },
    }, async command => doc.apply(command));
    const index = (x, y) => {
        const { i, j } = a.sampleAt(x, y);
        return j * a.nx + i;
    };
    canvas.addEventListener('pointerdown', e => {
        const r = canvas.getBoundingClientRect();
        editor.down(e, { x: (e.clientX-r.left)/10, y: 40-(e.clientY-r.top)/10 });
    });
    canvas.addEventListener('pointerup', () => editor.release());
    window.fixture = {
        begin(kind, saved) {
            drawKind = kind;
            tool = 'paint';
            if (saved) return editor.editDesign(saved.id, saved.profile);
            editor.startDesign(kind, 'water', defaultDrawProfile(kind));
            return true;
        },
        point(x,y) {
            const r = canvas.getBoundingClientRect();
            for (const type of ['pointerdown','pointerup']) {
                canvas.dispatchEvent(new PointerEvent(type, {
                    pointerId: 1, button: 0, buttons: type === 'pointerdown' ? 1 : 0,
                    clientX: r.left+x*10, clientY: r.top+(40-y)*10, bubbles: true,
                }));
            }
        },
        snapshot: () => JSON.stringify(a.toJSON({ exactObjects:true })),
        undoCount: () => a.undoStack.length,
        exited: () => drawKind === null && tool === 'select',
        last: () => a.paintCurves.at(-1),
        height: (x,y) => a.heights[index(x,y)],
        maskHas: (x,y) => mask?.has(index(x,y)) ?? false,
    };
}"""


def serve(route):
    url = urlsplit(route.request.url)
    if f"{url.scheme}://{url.netloc}" != origin:
        route.abort()
        return
    if url.path == "/":
        route.fulfill(body=html, content_type="text/html")
        return
    path = (root / unquote(url.path).lstrip("/")).resolve()
    if not path.is_relative_to(root) or not path.is_file():
        route.abort()
        return
    if path.suffix == ".js":
        route.fulfill(path=str(path), content_type="text/javascript")
    else:
        route.fulfill(path=str(path))


def change(page, control, value):
    # Exercise real DOM change handlers, not direct calls into generation.
    page.locator("#" + control).evaluate(
        "(e, value) => { e.value = value; e.dispatchEvent(new Event('change', {bubbles:true})); }",
        str(value),
    )


def action(page, control):
    page.locator("#" + control).evaluate("e => e.click()")
    page.wait_for_function("fixture.exited()")


def points(page, *coords):
    for x, y in coords:
        page.evaluate("([x,y]) => fixture.point(x,y)", [x, y])


def section(page):
    return page.locator("#drawDepthLine").get_attribute("d")


with sync_playwright() as playwright:
    executable = os.environ.get("CHROMIUM") or shutil.which("chromium") or shutil.which("google-chrome")
    browser = playwright.chromium.launch(executable_path=executable)
    page = browser.new_page(viewport={"width": 1600, "height": 900})
    page.route("**/*", serve)
    page.goto(origin + "/")
    page.evaluate(setup)

    initial = page.evaluate("fixture.snapshot()")
    assert page.evaluate("fixture.begin('lake')")
    change(page, "paintCurveKind", "rectangle")
    points(page, (5, 5), (20, 20))
    bell = section(page)
    assert bell
    change(page, "drawDepthPreset", "steep-bank-v1")
    assert section(page) != bell
    change(page, "drawDepthPreset", "capped-bell-v1")
    assert page.locator("#drawCapDepthField").is_visible()
    change(page, "drawCapDepth", 0.5)
    assert section(page) != bell
    assert page.evaluate("fixture.snapshot()") == initial
    action(page, "paintCurveApply")
    lake = page.evaluate("fixture.last()")
    assert lake["profile"]["depthPreset"] == "capped-bell-v1"
    assert lake["profile"]["capDepth"] == 0.5
    assert page.evaluate("fixture.height(12.5,12.5)") == 4.5
    assert page.evaluate("fixture.undoCount()") == 1

    built = page.evaluate("fixture.snapshot()")
    assert page.evaluate("saved => fixture.begin('lake', saved)", lake)
    assert page.locator("#drawDepthPreset").input_value() == "capped-bell-v1"
    change(page, "drawDepthPreset", "bell-v1")
    action(page, "paintCurveCancel")
    assert page.evaluate("fixture.snapshot()") == built
    assert page.evaluate("fixture.undoCount()") == 1

    def draw_coast():
        assert page.evaluate("fixture.begin('coastline')")
        change(page, "drawWidth", 5)
        change(page, "drawBankWidth", 2)
        change(page, "drawMaterial", "cobble")
        points(page, (30, 25), (30, 35))

    draw_coast()
    change(page, "drawSeaSide", "left")
    assert page.evaluate("fixture.maskHas(27.5,30) && !fixture.maskHas(32.5,30)")
    left = section(page)
    change(page, "drawSeaSide", "right")
    assert section(page) != left
    assert page.evaluate("fixture.maskHas(32.5,30) && !fixture.maskHas(27.5,30)")
    assert page.evaluate("fixture.snapshot()") == built
    action(page, "paintCurveCancel")
    assert page.evaluate("fixture.snapshot()") == built
    assert page.evaluate("fixture.undoCount()") == 1

    draw_coast()
    assert page.locator("#drawSeaSide").input_value() == "right"
    action(page, "paintCurveApply")
    coast = page.evaluate("fixture.last()")
    assert coast["featureKind"] == "coastline"
    assert coast["profile"]["seaSide"] == "right"
    assert page.evaluate("fixture.height(27.5,30)") == 5
    assert page.evaluate("fixture.height(35,30)") == 3
    assert page.evaluate("fixture.undoCount()") == 2
    print("PASS real DOM lake profile, Apply/reopen/Cancel, coastline side preview and Apply")
    browser.close()
