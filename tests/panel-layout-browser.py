# SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
# SPDX-License-Identifier: MIT
"""Optional rendered regression: python3 tests/panel-layout-browser.py.
Requires Python Playwright and Chromium (CHROMIUM may name its executable).
Loads the committed markup and styles without starting the editor or engine.
"""

import os
import re
import shutil
from pathlib import Path

from playwright.sync_api import sync_playwright

root = Path(__file__).resolve().parents[1]
html = (root / "index.html").read_text(encoding="utf-8")
html = re.sub(r"<script\b[^>]*>[\s\S]*?</script>", "", html, flags=re.I)
html = re.sub(r'<meta http-equiv="Content-Security-Policy"[^>]*>', "", html)
html = re.sub(
    r'<link rel="stylesheet" href="([^"]+)">',
    lambda m: "<style>" + (root / m[1]).read_text(encoding="utf-8") + "</style>",
    html,
)

# Never start the application, submit edits or load any engine resources.
configure = """({left, item, chat, status}) => {
    for (const id of ['selectionPanel', 'palette', 'thingsPanel', 'inspector',
        'paintCurveTools', 'canvasPanel', 'canvasChat']) {
        document.getElementById(id).hidden = ![left, item, 'canvasPanel', 'canvasChat'].includes(id);
    }
    document.body.classList.add('canvas-chat-open');
    document.body.style.setProperty('--canvas-chat-height', chat + 'px');
    document.getElementById('canvasStatus').textContent = status;
    document.getElementById('canvasPeople').textContent = '● Builder\\n● Guest';
    document.querySelector('#canvasPanel details').open = true;
    document.getElementById('selectionShape').value = 'lines';
    document.getElementById('paintCurveWidth').value = '7.5';
}"""
rects = """ids => Object.fromEntries(ids.map(id => {
    const {x, y, width, height} = document.getElementById(id).getBoundingClientRect();
    return [id, {x, y, width, height}];
}))"""
reachable = """id => {
    const e = document.getElementById(id);
    e.scrollIntoView({block: 'nearest', inline: 'nearest'});
    const r = e.getBoundingClientRect(), v = document.getElementById('viewport').getBoundingClientRect();
    const x = r.left + r.width / 2, y = r.top + r.height / 2;
    return r.width > 0 && r.height > 0 && x >= v.left && x < v.right &&
        y >= v.top && y < v.bottom && e.contains(document.elementFromPoint(x, y));
}"""


def overlap(a, b):
    return (
        min(a["x"] + a["width"], b["x"] + b["width"]) - max(a["x"], b["x"]) > 1
        and min(a["y"] + a["height"], b["y"] + b["height"]) - max(a["y"], b["y"]) > 1
    )


def check(page, width, height, chat, left, item, status):
    page.set_viewport_size({"width": width, "height": height})
    page.set_content(html)
    page.evaluate(configure, dict(left=left, item=item, chat=chat, status=status))
    ids = [left, item, "canvasPanel", "canvasChat"]
    boxes = page.evaluate(rects, ids)
    for i, a in enumerate(ids):
        for b in ids[i + 1:]:
            assert not overlap(boxes[a], boxes[b]), (width, height, a, b, boxes)
    viewport = page.locator("#viewport").bounding_box()
    assert viewport["width"] <= width, viewport
    if item == "paintCurveTools":
        # Both commands must be hit-testable, even at maximum chat height.
        for control in ["paintCurveApply", "paintCurveCancel", "paintCurveWidth", "canvasPanelClose",
                        "paintCurveApply", "paintCurveCancel"]:
            assert page.evaluate(reachable, control), (width, height, chat, control)
        page.evaluate("document.getElementById('canvasPanel').hidden = true")
        assert page.evaluate(reachable, "paintCurveApply")
        assert page.locator("#paintCurveWidth").input_value() == "7.5"
        assert page.locator("#selectionShape").input_value() == "lines"
        page.evaluate("document.getElementById('canvasPanel').hidden = false")
        assert page.evaluate(reachable, "paintCurveCancel")
    else:
        assert page.evaluate(reachable, "inspectorClose")
        assert page.evaluate(reachable, "canvasPanelClose")
    print(f"PASS {width}x{height}, chat {chat}, {left}/{item}, {status}")


with sync_playwright() as playwright:
    executable = os.environ.get("CHROMIUM") or shutil.which("chromium") or shutil.which("google-chrome")
    browser = playwright.chromium.launch(executable_path=executable)
    page = browser.new_page()
    for width, height, chat in [(1600, 900, 220), (1024, 768, 528), (760, 520, 280),
                                (520, 500, 260), (390, 500, 260)]:
        for status in ["Hosting map · revision 4", "Connected map · revision 4"]:
            check(page, width, height, chat, "selectionPanel", "paintCurveTools", status)
    check(page, 760, 520, 280, "palette", "paintCurveTools", "Hosting map")
    check(page, 760, 520, 280, "thingsPanel", "inspector", "Connected map")
    browser.close()
