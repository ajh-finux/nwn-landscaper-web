// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

// Ephemeral Finux Draw drafts over upstream waterfall records. The metadata
// relay remains the sole authority for lip geometry and allocated identities.
import { defaultDrawProfile } from './draw-tools.js';
import { prepareWaterfall, waterfallVersion } from './shared-waterfalls.js';

export const waterfallIdentity = id => typeof id === 'string' && /^waterfall:[1-9][0-9]*$/.test(id);
export function waterfallCommand(profile, anchors, revision, identity = null, expected = null, remove = false) {
    if (identity !== null && !waterfallIdentity(identity)) throw new Error('Invalid saved waterfall identity.');
    if (remove && identity === null) throw new Error('Choose a saved waterfall.');
    const saved = identity !== null;
    const waterfall = {
        action: remove ? 'remove' : saved ? 'update' : 'create',
        ...(saved && { id: Number(identity.slice(10)), expected }),
    };
    if (!remove) {
        Object.assign(waterfall, {
            height: profile.fallHeight,
            sound: profile.fallSound,
            anchors: anchors.map(p => ({
                x: p.x, y: p.y,
                ...(p.incoming != null && { in: { x: p.incoming.x, y: p.incoming.y } }),
                ...(p.outgoing != null && { out: { x: p.outgoing.x, y: p.outgoing.y } }),
            })),
        });
    }
    return { type: 'properties', revision, waterfall };
}

export function waterfallDraftRecord(area, identity) {
    if (!waterfallIdentity(identity)) return null;
    const matches = area.curves.filter(c => c.id === Number(identity.slice(10)));
    if (matches.length !== 1 || matches[0].featureKind !== 'waterfall') return null;
    const c = matches[0], version = waterfallVersion(c);
    try {
        // Reuse the relay's saved-record validation without mutating anything.
        prepareWaterfall(area, waterfallCommand(null, null, 0, identity, version, true));
    } catch {
        return null;
    }
    return {
        id: identity,
        version,
        name: 'Waterfall ' + c.id,
        featureKind: 'waterfall',
        profile: { ...defaultDrawProfile('waterfall'), fallHeight: c.height ?? 0, fallSound: c.sound !== false },
        anchors: c.anchors.map(p => ({
            x: p.x, y: p.y,
            ...(p.in != null && { incoming: { ...p.in } }),
            ...(p.out != null && { outgoing: { ...p.out } }),
        })),
    };
}

export const waterfallDraftRecords = area => area.curves
    .filter(c => c.featureKind === 'waterfall')
    .map(c => waterfallDraftRecord(area, 'waterfall:' + c.id))
    .filter(Boolean);
