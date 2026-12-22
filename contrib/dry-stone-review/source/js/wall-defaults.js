// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

import { DRY_STONE, dryStoneSettings } from './dry-stone-profile.js';
import { DRY_STONE_SHAPES } from './dry-stone-shapes.js';
import { store } from './dom.js';

const KEY = 'finux.defaults.dry-stone.v1';
const initial = () => ({ shape: 'open-polyline', termination: '', profile: { ...DRY_STONE, cornerRadius: 0 } });

/** Participant-local defaults, not a map edit. Never carry over an attached gate. */
export function wallDefaults(storage = store) {
    const validate = value => {
        if (!value || !DRY_STONE_SHAPES.some(([shape]) => shape === value.shape) || !['', 'wall-taper'].includes(value.termination))
            throw new Error('Invalid wall defaults.');
        const profile = dryStoneSettings(value.profile, 0);
        delete profile.gate;
        delete profile.features;
        return { shape: value.shape, termination: value.termination, profile };
    };
    let value = initial();
    try {
        const stored = storage.get(KEY);
        if (stored) value = validate(JSON.parse(stored));
    } catch { /* corrupt or blocked preference storage: use stock defaults */ }
    function set(next) {
        value = validate(next);
        return storage.set(KEY, JSON.stringify(value));
    }
    return { get: () => structuredClone(value), set, reset: () => set(initial()) };
}
