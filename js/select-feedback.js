// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

/** Select has an ordinary arrow except over a curve handle or during movement. */
export function selectPointerStyle(moving, handle) {
    return moving ? 'grabbing' : handle ? 'grab' : 'default';
}
