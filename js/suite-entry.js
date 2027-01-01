// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

import { initSuite, suiteRegistry } from './suite.js';
import { atlasAdapter } from './atlas-companion.js';
import { gisAdapter } from './gis-companion.js';
import { architectAdapter } from './architect-companion.js';
import { libraryAdapter } from './library-companion.js';
import { foundryAdapter } from './foundry-companion.js';

export function initWorldBuilder(menu, dialog, busy, setupMenus) {
    const registry = suiteRegistry([atlasAdapter, gisAdapter, architectAdapter, libraryAdapter, foundryAdapter]);
    initSuite(menu, dialog, registry, busy, setupMenus);
}
