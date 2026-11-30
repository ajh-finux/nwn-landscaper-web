// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Export to NWN's settings dialog, for the tests: each opening is noted in `opened` (the area) and answered with the next of
// `answers` (null: closed without exporting), else with the area's own settings, as Enter would.

import { settingsOf } from '../../js/exportsettings.js';

/** The areas the dialog opened for, and the answers to give, in order. */
export const dialog = { opened: [], answers: [] };

export function askExportSettings(area) {
    dialog.opened.push(area);
    return Promise.resolve(dialog.answers.length ? dialog.answers.shift() : settingsOf(area));
}
