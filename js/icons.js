// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Big, plain toolbar icons (inline SVG, currentColor).

const svg = body =>
    `<svg viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;

export const ICONS = {
    // Suite view identities use the same currentColor stroke vocabulary as
    // the editor rails. They describe an app, not an in-tool action.
    'suite-landscaper': svg('<path d="M3 36L16 14l10 12 6-8 13 18M5 42h38M12 36q10-5 19-2l8 2"/>'),
    'suite-atlas': svg('<path d="M4 10l13-5 14 5 13-5v33l-13 5-14-5-13 5zM17 5v33M31 10v33M8 30l7-9 10 5 10-10 5 4"/>'),
    'suite-worldview': svg('<rect x="5" y="5" width="38" height="38" rx="2"/><path d="M5 18h38M5 31h38M18 5v38M31 5v38" stroke-opacity=".45"/><path d="M9 35C12 9 34 39 39 11"/><circle cx="9" cy="35" r="3" fill="currentColor"/><circle cx="39" cy="11" r="3" fill="currentColor"/>'),
    'suite-texture-foundry': svg('<rect x="5" y="5" width="38" height="38" rx="2"/><path d="M5 24h38M24 5v38M8 8l13 13M27 27l13 13M27 21l13-13M8 40l13-13" stroke-width="2.5"/>'),
    'draw-road': svg('<path d="M9 43 C9 28 37 30 37 5 M19 43 C19 32 45 30 45 5 M14 43 C14 30 41 30 41 5" stroke-dasharray="4 3"/>'),
    'draw-stream': svg('<path d="M6 9 C42 0 4 34 42 39 M6 18 C30 8 10 42 42 46"/>'),
    'draw-forest': svg('<path d="M12 4 L3 24 H9 L3 34 H21 L15 24 H21 Z M32 12 L23 30 H28 L23 40 H41 L36 30 H41 Z M12 34 V44 M32 40 V46"/>'),
    'draw-cliff': svg('<path d="M3 10 H44 M9 10 V24 L17 29 V44 M24 10 V20 L32 25 V44 M39 10 V32 L44 36"/>'),
    'draw-barrier': svg(
        '<path d="M8 24 H40 M8 34 H40" stroke-width="2.5"/>' +
            '<path d="M4 42 V16 L7 9 L10 16 V42 Z M15 42 V16 L18 9 L21 16 V42 Z M27 42 V16 L30 9 L33 16 V42 Z M38 42 V16 L41 9 L44 16 V42 Z" fill="currentColor" stroke="none"/>',
    ),
    'barrier-picket': svg(
        '<path d="M8 38 V18 Q8 14 11 14 Q14 14 14 18 V38 M20 38 V16 Q20 12 23 12 Q26 12 26 16 V38 M32 38 V19 Q32 15 35 15 Q38 15 38 19 V38"/>' +
            '<path d="M6 27 L17 24 L28 27 L41 24 M6 31 L17 28 L28 31 L41 28" stroke-width="2"/>',
    ),
    'barrier-palisade': svg(
        '<path d="M5 41 V14 L9 6 L13 14 V41 Z M15 41 V11 L19 3 L23 11 V41 Z M25 41 V13 L29 5 L33 13 V41 Z M35 41 V16 L39 8 L43 16 V41 Z" fill="currentColor" stroke="none"/>',
    ),
    'barrier-fence': svg(
        '<path d="M7 40 V9 M41 40 V9" stroke-width="4"/><path d="M7 16 H41 M7 25 H41 M7 34 H41"/>',
    ),
    'barrier-wattle': svg('<path d="M7 42V8 M16 39V17 M24 39V13 M32 39V17 M41 42V8 M7 20Q12 16 16 20T24 20T32 20T41 20 M7 27Q12 31 16 27T24 27T32 27T41 27 M7 34Q12 30 16 34T24 34T32 34T41 34"/>'),
    'barrier-wall': svg(
        '<path d="M5 10 H43 V39 H5 Z M5 20 H43 M5 30 H43 M17 10 V20 M31 10 V20 M12 20 V30 M26 20 V30 M37 20 V30 M19 30 V39 M33 30 V39"/>',
    ),
    'wall-end-post': svg('<path d="M5 19h23v21H5z M5 29h23 M29 10h13v30H29z M27 6h17v5H27z M29 21h13 M29 31h13"/>'),
    'wall-corner-90': svg('<path d="M8 39V9h30 M8 31h9V18h21"/>'),
    'wall-corner-45': svg('<path d="M8 36l16-16h16 M14 42l14-14h12"/>'),
    'wall-taper': svg('<path d="M5 37V12h13v7h9v7h8v6h8v5z M5 24h20 M16 24v13 M26 31v6"/>'),
    'wall-squeeze': svg('<path d="M4 9h13v8H4z M31 26h13v8H31z M4 22h13v8H4z M31 13h13v8H31z M24 5v36m-5-6 5 6 5-6"/>'),
    'wall-ladder': svg('<path d="M9 42 17 8m22 34L31 8 M17 10h14 M15 19h18 M13 28h22 M11 37h26"/>'),
    'wall-steps': svg('<path d="M4 39h8v-8h7v-8h10v8h7v8h8 M20 19v-8h8v8 M4 43h40"/>'),
    'wall-gate-wood': svg('<path d="M6 42V8 M42 42V8 M7 14h34v21H7z M9 34l29-19 M9 24h30"/>'),
    'wall-gate-picket': svg('<path d="M5 42V8 M43 42V8 M12 36V15l3-4 3 4v21 M22 36V15l3-4 3 4v21 M32 36V15l3-4 3 4v21 M6 21h36 M6 32h36"/>'),
    'wall-gate-iron': svg('<path d="M4 8h7v34H4z M37 8h7v34h-7z M11 18h26 M11 34h26 M17 12v26 M24 12v26 M31 12v26"/>'),
    'wall-gate-arch-wood': svg('<path d="M6 43V22a18 18 0 0136 0v21 M12 43V22a12 12 0 0124 0v21z M12 40l24-19 M24 12v30"/>'),
    'wall-gate-arch-iron': svg('<path d="M6 43V22a18 18 0 0136 0v21 M12 43V22a12 12 0 0124 0v21z M19 44V13 M24 44V10 M29 44V13 M12 34h24"/>'),
    'wall-open-arch': svg('<path d="M6 43V22a18 18 0 0136 0v21h-6V22a12 12 0 00-24 0v21z M6 26h6 M36 26h6 M9 12l5 4 M39 12l-5 4"/>'),
    'draw-lake': svg(
        '<path d="M3 27 C2 22 8 18 15 17 C23 16 23 12 31 13 C36 14 37 18 41 19 C47 21 47 27 41 31 C37 34 30 33 24 35 C16 38 13 34 8 33 C5 32 4 30 3 27 Z" fill="currentColor" fill-opacity=".2"/>' +
            '<path d="M12 26 Q17 23 23 25 T36 23 M20 30 Q24 28 29 29"/>',
    ),
    'draw-megalith': svg(
        '<path d="M9 16 H17 L18 42 H9 Z M31 16 H39 V42 H30 Z M5 7 L42 6 L43 16 H5 Z" fill="currentColor" fill-opacity=".4"/>',
    ),
    'draw-shape': svg(
        '<path d="M8 12 L33 5 L43 32 L19 43 Z" fill="currentColor" fill-opacity=".2"/><circle cx="8" cy="12" r="3"/><circle cx="33" cy="5" r="3"/><circle cx="43" cy="32" r="3"/><circle cx="19" cy="43" r="3"/>',
    ),
    select: svg('<path d="M10 5 L10 36 L19 28 L27 43 L34 39 L26 25 L38 24 Z" fill="currentColor" fill-opacity="0.25"/>'),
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
};
