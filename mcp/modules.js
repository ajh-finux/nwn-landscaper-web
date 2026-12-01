// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The editor's modules run here as they are, in Node: the packages they import by name (`'simplex-noise'`) resolve through the
// page's own import map (index.html), as in the browser. Import this first, then the editor's modules with import().

import { registerHooks } from 'node:module';
import { readFileSync } from 'node:fs';

const page = new URL('../index.html', import.meta.url);
const { imports } = JSON.parse(readFileSync(page, 'utf8').match(/<script type="importmap">([\s\S]*?)<\/script>/)[1]);

registerHooks({
    resolve(specifier, context, next) {
        const key = Object.keys(imports).find(k => specifier === k || (k.endsWith('/') && specifier.startsWith(k)));
        if (!key) return next(specifier, context);
        return { url: new URL(imports[key] + specifier.slice(key.length), page).href, shortCircuit: true };
    },
});
