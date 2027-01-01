// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Big, plain toolbar icons (inline SVG, currentColor).

const svg = body =>
    `<svg viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;

export const ICONS = {
    raise: svg(
        '<path d="M4 40 L18 20 L26 30 L32 22 L44 40 Z" fill="currentColor" fill-opacity="0.25"/><path d="M36 16 V4 M30 10 L36 4 L42 10"/>',
    ),
    lower: svg(
        '<path d="M4 18 L16 18 L24 34 L32 18 L44 18 L44 40 L4 40 Z" fill="currentColor" fill-opacity="0.25"/><path d="M24 4 V16 M18 10 L24 16 L30 10"/>',
    ),
    smooth: svg(
        '<path d="M4 30 L10 20 L14 34 L20 16 L24 30" /><path d="M28 26 C32 22 36 22 40 26 C42 28 44 28 46 26" stroke-opacity="0.9"/><path d="M24 26 H28" stroke-dasharray="2 3"/>',
    ),
    flatten: svg(
        '<path d="M4 40 L10 26 L18 26 L30 26 L38 26 L44 40 Z" fill="currentColor" fill-opacity="0.25"/><path d="M8 14 H40 M14 8 L8 14 L14 20 M34 8 L40 14 L34 20"/>',
    ),
    paint: svg(
        '<path d="M30 6 L42 18 L24 36 L12 24 Z" fill="currentColor" fill-opacity="0.25"/><path d="M12 24 C6 30 8 38 4 42 C10 42 18 42 22 36"/><path d="M30 6 L42 18"/>',
    ),
    // A curve through three anchors, a handle on the middle one.
    draw: svg(
        '<path d="M6 38 C14 10 34 38 42 10"/><rect x="3" y="35" width="6" height="6" fill="currentColor"/><rect x="39" y="7" width="6" height="6" fill="currentColor"/><path d="M14 24 H34" stroke="#7fc6ff" stroke-width="2"/><circle cx="14" cy="24" r="2.5" fill="#7fc6ff" stroke="none"/><circle cx="34" cy="24" r="2.5" fill="#7fc6ff" stroke="none"/>',
    ),
    sky: svg(
        '<circle cx="18" cy="16" r="7"/><path d="M18 3 V5 M5 16 H7 M8.8 6.8 L10.2 8.2 M27.2 6.8 L25.8 8.2"/><path d="M14 38 H38 A7 7 0 0 0 36 24.4 A9 9 0 0 0 19 26 A6 6 0 0 0 14 38 Z" fill="currentColor" fill-opacity="0.25"/>',
    ),
    // A lamp's bulb and its rays.
    light: svg(
        '<path d="M24 8 A10 10 0 0 0 17 26 C19 28 19 30 19 32 H29 C29 30 29 28 31 26 A10 10 0 0 0 24 8 Z" fill="currentColor" fill-opacity="0.25"/><path d="M19 37 H29 M21 42 H27 M6 18 H10 M38 18 H42 M10 6 L13 9 M38 6 L35 9"/>',
    ),
    // Two ledges and the drop between them, dark to its bottom.
    chasm: svg(
        '<path d="M4 16 H18 L20 44 H4 Z M44 16 H30 L28 44 H44 Z" fill="currentColor" fill-opacity="0.25"/><path d="M20 22 L28 22 L28 44 L20 44 Z" fill="currentColor" fill-opacity="0.9"/><path d="M4 16 H18 L20 44 M44 16 H30 L28 44"/>',
    ),
    water: svg(
        '<path d="M24 6 C30 15 35 21 35 28 A11 11 0 0 1 13 28 C13 21 18 15 24 6 Z" fill="currentColor" fill-opacity="0.25"/><path d="M4 42 C9 38 13 38 18 42 C23 46 27 46 32 42 C37 38 41 38 46 42"/>',
    ),
    entrance: svg(
        '<path d="M4 42 L10 20 L24 8 L38 20 L44 42 Z" fill="currentColor" fill-opacity="0.25"/><path d="M16 42 V30 A8 8 0 0 1 32 30 V42" fill="currentColor" fill-opacity="0.9"/>',
    ),
    place: svg(
        '<path d="M6 40 C8 30 14 26 20 28 C24 22 34 22 36 30 C42 30 44 36 42 40 Z" fill="currentColor" fill-opacity="0.25"/><path d="M34 6 V18 M28 12 H40"/>',
    ),
    // A drift of particles over a wave of mist.
    ambience: svg(
        '<path d="M4 34 C10 28 16 28 22 34 C28 40 34 40 44 32" /><path d="M4 42 C12 37 18 38 24 41 C30 44 38 43 44 40" stroke-opacity="0.6"/><circle cx="14" cy="16" r="2.5" fill="currentColor"/><circle cx="26" cy="9" r="2" fill="currentColor"/><circle cx="34" cy="20" r="3" fill="currentColor" fill-opacity="0.5"/><circle cx="22" cy="23" r="1.6" fill="currentColor"/><circle cx="40" cy="10" r="1.6" fill="currentColor"/>',
    ),
    scatter: svg(
        '<circle cx="12" cy="30" r="5" fill="currentColor" fill-opacity="0.3"/><circle cx="26" cy="22" r="4" fill="currentColor" fill-opacity="0.3"/><circle cx="36" cy="34" r="6" fill="currentColor" fill-opacity="0.3"/><circle cx="22" cy="38" r="3" fill="currentColor" fill-opacity="0.3"/><path d="M38 6 L42 10 M40 6 V14 M36 10 H44" stroke-width="2"/>',
    ),
    select: svg(
        '<rect x="5" y="5" width="30" height="26" stroke-dasharray="4 4" stroke-width="2.5"/><path d="M24 20 L42 30 L34 32 L39 42 L34 44 L29 34 L24 40 Z" fill="currentColor" fill-opacity="0.35"/>',
    ),
    things: svg(
        '<path d="M24 4 L32 40 H16 Z" fill="currentColor" fill-opacity="0.25"/><circle cx="24" cy="12" r="5" fill="currentColor" fill-opacity="0.5"/><path d="M6 42 H42"/>',
    ),
    check: svg(
        '<path d="M6 36 C14 36 14 22 22 22 S30 10 40 10" stroke-dasharray="4 4"/><circle cx="6" cy="36" r="3" fill="currentColor"/><path d="M34 32 L39 37 L46 28" stroke-width="3.5"/>',
    ),
    dig: svg(
        '<path d="M4 40 V14 H44 V40 Z" fill="currentColor" fill-opacity="0.35"/><path d="M14 40 C14 26 34 26 34 40" fill="#1d2228" stroke="currentColor"/><path d="M30 6 L40 16 M40 6 L36 10"/>',
    ),
    open: svg('<path d="M6 38 V12 H18 L22 16 H40 V22"/><path d="M6 38 L12 22 H44 L38 38 Z" fill="currentColor" fill-opacity="0.25"/>'),
    ramp: svg(
        '<path d="M6 36 H14 V30 H22 V24 H30 V18 H38 V12 H44" stroke-width="3"/><path d="M6 40 H44" stroke-opacity="0.5"/><path d="M8 36 L40 14" stroke="#e0b24a" stroke-width="2.5" stroke-dasharray="3 3"/>',
    ),
    descent: svg(
        '<path d="M6 10 H42 M42 10 V20 M42 20 H6 M6 20 V30 M6 30 H42 M42 30 V40 M42 40 H12" stroke-width="3"/><path d="M40 12 L44 18 M8 22 L4 28" stroke="#e0b24a" stroke-width="2.5"/>',
    ),
    room: svg(
        '<rect x="6" y="10" width="36" height="28" fill="currentColor" fill-opacity="0.35"/><path d="M14 18 H34 V30 H14 Z" fill="#1d2228"/><path d="M24 30 V38" stroke-width="4" stroke="#1d2228"/>',
    ),
    newArea: svg(
        '<rect x="8" y="8" width="32" height="32" rx="3"/><path d="M8 19 H40 M8 30 H40 M19 8 V40 M30 8 V40" stroke-width="1.5" stroke-opacity="0.6"/><circle cx="38" cy="38" r="9" fill="currentColor"/><path d="M38 33 V43 M33 38 H43" stroke="#1d2228" stroke-width="3"/>',
    ),
    undo: svg('<path d="M14 16 H30 A10 10 0 0 1 30 36 H18"/><path d="M20 10 L14 16 L20 22"/>'),
    redo: svg('<path d="M34 16 H18 A10 10 0 0 0 18 36 H30"/><path d="M28 10 L34 16 L28 22"/>'),
    exportNwn: svg('<path d="M8 30 V40 H40 V30"/><path d="M24 6 V30 M16 22 L24 30 L32 22"/>'),
    // A path check's marker: a pin on the ground.
    markers: svg(
        '<path d="M24 40 C18 30 12 25 12 17 A12 12 0 0 1 36 17 C36 25 30 30 24 40 Z" fill="#e0a040" fill-opacity="0.45"/><circle cx="24" cy="17" r="4"/><path d="M10 44 H38"/>',
    ),
    walk: svg(
        '<path d="M4 40 L16 22 L24 32 L32 18 L44 40 Z" fill="currentColor" fill-opacity="0.25"/><path d="M26 30 L32 18 L38 28" stroke="#e0402a" stroke-width="4"/>',
    ),
    // What Draw draws, the gates of a wall, and what is done to one.
    road: svg('<path d="M16.8 7.2 L9.6 40.8 M31.2 7.2 L38.4 40.8 M24 9.6 V14.4 M24 21.6 V26.4 M24 33.6 V38.4"/>'),
    stream: svg('<path d="M12 7.2 C24 16.8 4.8 28.8 19.2 40.8 M28.8 7.2 C40.8 16.8 21.6 28.8 36 40.8"/>'),
    lake: svg('<path d="M6 24 A18 12 0 0 1 42 24 A18 12 0 0 1 6 24 M16.8 22.8 H24 M24 28.8 H31.2"/>'),
    coast: svg(
        '<path d="M7.2 16.8 C16.8 7.2 21.6 24 40.8 12 M7.2 28.8 Q12 24 16.8 28.8 T26.4 28.8 T36 28.8 M12 38.4 Q16.8 33.6 21.6 38.4 T31.2 38.4 T40.8 38.4"/>',
    ),
    cliff: svg('<path d="M7.2 12 H24 L26.4 21.6 L31.2 26.4 V38.4 H40.8 M7.2 38.4 H21.6"/>'),
    forestEdge: svg('<path d="M14.4 7.2 L24 28.8 H4.8 Z M14.4 28.8 V40.8 M33.6 14.4 L42 31.2 H25.2 Z M33.6 31.2 V40.8"/>'),
    waterfall: svg('<path d="M7.2 9.6 H19.2 V31.2 M26.4 9.6 V31.2 M33.6 9.6 V31.2 M9.6 39.6 Q14.4 34.8 19.2 39.6 T28.8 39.6 T38.4 39.6"/>'),
    megalith: svg('<path d="M7.2 9.6 H40.8 V16.8 H7.2 Z M12 16.8 V40.8 H19.2 V16.8 M28.8 16.8 V40.8 H36 V16.8"/>'),
    bridge: svg('<path d="M4.8 19.2 H43.2 M4.8 36 V19.2 M43.2 36 V19.2 M12 36 A12 12 0 0 1 36 36"/>'),
    wall: svg(
        '<path d="M7.2 12 H40.8 V38.4 H7.2 Z M7.2 20.9 H40.8 M7.2 29.5 H40.8 M24 12 V20.9 M14.4 20.9 V29.5 M33.6 20.9 V29.5 M24 29.5 V38.4"/>',
    ),
    gateField: svg('<path d="M7.2 9.6 V40.8 M40.8 9.6 V40.8 M7.2 16.8 H40.8 M7.2 26.4 H40.8 M7.2 36 H40.8 M7.2 36 L40.8 16.8"/>'),
    gateGarden: svg('<path d="M9.6 40.8 V19.2 A14.4 14.4 0 0 1 38.4 19.2 V40.8 Z M19.2 40.8 V7.2 M28.8 40.8 V7.2"/>'),
    gateIron: svg('<path d="M9.6 40.8 V12 M19.2 40.8 V7.2 M28.8 40.8 V7.2 M38.4 40.8 V12 M9.6 19.2 H38.4 M9.6 33.6 H38.4"/>'),
    gateStockade: svg(
        '<path d="M8.4 40.8 V15.6 L12 9.6 L15.6 15.6 V40.8 M20.4 40.8 V15.6 L24 9.6 L27.6 15.6 V40.8 M32.4 40.8 V15.6 L36 9.6 L39.6 15.6 V40.8 M8.4 30 H39.6"/>',
    ),
    gateGap: svg('<path d="M4.8 16.8 H14.4 V38.4 M43.2 16.8 H33.6 V38.4 M4.8 26.4 H14.4 M33.6 26.4 H43.2"/>'),
    swap: svg('<path d="M9.6 16.8 H36 L28.8 9.6 M38.4 31.2 H12 L19.2 38.4"/>'),
    bin: svg('<path d="M9.6 14.4 H38.4 M19.2 14.4 V9.6 H28.8 V14.4 M14.4 14.4 L16.8 40.8 H31.2 L33.6 14.4"/>'),
    // How Paint paints, and where its textures come from.
    brush: svg(
        '<path d="M40.8 7.2 L21.6 26.4 M21.6 26.4 Q12 24 12 33.6 Q12 38.4 7.2 40.8 Q24 43.2 26.4 31.2 Z M21.6 26.4 L26.4 31.2 L40.8 7.2"/>',
    ),
    shape: svg('<path d="M9.6 19.2 L24 7.2 L40.8 19.2 L33.6 38.4 H14.4 Z"/>'),
    oneTexture: svg('<path d="M9.6 9.6 H38.4 V38.4 H9.6 Z"/>'),
    mixTextures: svg(
        '<path d="M9.6 9.6 H38.4 V38.4 H9.6 Z M24 9.6 V38.4 M9.6 24 H38.4 M9.6 16.8 L16.8 9.6 M24 31.2 L31.2 24 M24 38.4 L38.4 24"/>',
    ),
    // What the brush grows (Paint's ground cover).
    noCover: svg('<path d="M4 38 H44"/>'),
    pebbles: svg('<path d="M4 38 C5 30 18 28 21 38 Z M25 38 C26 26 41 26 43 38 Z M17 27 C18 22 26 22 27 27 Z"/>'),
    grassBlades: svg(
        '<path d="M4 38 H44 M24 38 C24 28 22 18 16 10 M24 38 C24 26 28 18 34 14 M20 38 C19 30 14 24 8 22 M29 38 C30 32 35 27 41 26"/>',
    ),
    weeds: svg('<path d="M4 38 H44 M24 38 C14 36 8 30 7 22 C16 23 23 29 24 38 C25 29 32 23 41 22 C40 30 34 36 24 38 M24 38 V12"/>'),
    flowers: svg(
        '<path d="M4 38 H44 M24 38 V22 M24 32 C28 32 31 30 32 27"/><circle cx="24" cy="14" r="3"/><path d="M24 11 V5 M27 14 H33 M24 17 V22 M21 14 H15 M26.5 11.5 L30 8 M21.5 11.5 L18 8 M21.5 16.5 L18 20 M26.5 16.5 L30 20"/>',
    ),
    dandelions: svg(
        '<path d="M4 38 H44 M24 38 V17 M24 38 L12 34 L15 32 L9 29 M24 38 L36 34 L33 32 L39 29"/><circle cx="24" cy="11" r="5"/><path d="M24 2 V5 M31 4 L29 6.5 M33 11 H30 M17 4 L19 6.5 M15 11 H18"/>',
    ),
    mixedCover: svg(
        '<path d="M4 38 H44 M14 38 C14 30 12 24 7 19 M14 38 C14 30 17 25 21 23 M33 38 V24"/><circle cx="33" cy="17" r="6"/><path d="M20 38 C21 32 28 32 29 38"/>',
    ),
    dropper: svg(
        '<path d="M9.6 38.4 L12 31.2 L26.4 16.8 L31.2 21.6 L16.8 36 Z M24 14.4 L33.6 24 M28.8 16.8 L36 9.6 L38.4 12 L31.2 19.2"/>',
    ),
    dropperMix: svg(
        '<path d="M9.6 28.8 L12 21.6 L24 9.6 L28.8 14.4 L16.8 26.4 Z M21.6 7.2 L31.2 16.8 M26.4 33.6 H33.6 V40.8 H26.4 Z M33.6 26.4 H40.8 V33.6 H33.6 Z"/>',
    ),
    addOwn: svg(
        '<path d="M38.4 24 V38.4 H9.6 V9.6 H24 M9.6 33.6 L19.2 24 L26.4 31.2 L31.2 26.4 L38.4 33.6 M34.8 7.2 V19.2 M28.8 13.2 H40.8"/>',
    ),
    addPack: svg('<path d="M9.6 14.4 H38.4 V38.4 H9.6 Z M9.6 14.4 L14.4 7.2 H33.6 L38.4 14.4 M24 20.4 V32.4 M18 26.4 H30"/>'),
};
