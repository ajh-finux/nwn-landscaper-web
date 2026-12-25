// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Shared tool identity, label, default binding and help. No sculpting or renderer imports.
export const TOOLS = {
    raise: { label: 'Raise', key: '1', hint: 'Build up the ground' },
    lower: { label: 'Lower', key: '2', hint: 'Dig down' },
    smooth: { label: 'Smooth', key: '3', hint: 'Soften bumps and edges' },
    flatten: { label: 'Flatten', key: '4', hint: 'Level to the height where you first click' },
    paint: { label: 'Paint', key: '5', hint: 'Paint the ground with a texture' },
    water: {
        label: 'Water',
        key: '6',
        hint: 'Click in a hollow and drag up to fill it; drag on water to change its level; Shift-click water to drain it',
    },
    chasm: {
        label: 'Chasm',
        key: 'c',
        hint: 'Open a bottomless chasm under the brush: nobody can walk into it or across it. Shift-drag fills it in again',
    },
    entrance: {
        label: 'Entrance',
        key: '7',
        hint: 'Click a slope to carve a cave entrance (a door to link in the toolset); brush size is its width; Shift-click one to remove it',
    },
    light: {
        label: 'Light',
        key: 'b',
        hint: "Paint each tile's two lights (a broad wash: a tile is 10 m); Shift-drag turns them off",
    },
    place: { label: 'Place', key: '8', hint: 'Place rocks, trees and other placeables, baked into the terrain' },
    scatter: { label: 'Scatter', key: '9', hint: 'Paint rocks, trees and bushes; Shift-drag to erase' },
    ambience: {
        label: 'Ambience',
        key: 'a',
        hint: 'Particles baked into the tiles (mist, spray, fireflies, leaves...): Fill proposes them, drag adds the chosen kind, Shift-drag clears it',
    },
    select: {
        label: 'Select',
        key: 'v',
        hint: 'Drag a box, circle or lasso round objects to move, turn or delete them together; Lines picks a Draw curve or water',
    },
    things: {
        label: 'Things',
        key: 't',
        hint: 'Place creatures, waypoints, triggers and transitions, sounds, encounters, stores, items, doors and placeables',
    },
    dig: {
        label: 'Dig',
        key: '0',
        hint: "Dig cave passages and chambers out of the rock, down to the floor (or the level where you start). At least 3 m radius: narrower passages defeat NWN's pathfinding",
    },
    ramp: {
        label: 'Ramp',
        key: 'p',
        hint: 'Drag from one level to another to lay a ramp (or stairs) between them; the brush size is half its width. It rises to where you let go, or by the amount you set',
    },
    descent: {
        label: 'Descent',
        key: 'd',
        hint: 'Drag a box in a cave or interior: it is filled with halls, one a floor lower than the last, joined by ramps at alternating ends (a switchback descent)',
    },
    room: {
        label: 'Room',
        key: 'r',
        hint: 'Drag a rectangle to cut out a room (snapped to 1.25 m, at least 5 m a side); overlapping rooms join',
    },
};

