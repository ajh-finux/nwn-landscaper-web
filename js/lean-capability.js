// SPDX-License-Identifier: MIT
import { CEDAR_MAX_PITCH_MD } from './cedar-rail-fence.js';
// Read only an explicit disposable-engine capability, never URL/map/profile
// metadata, participant commands, localStorage or a client query parameter.
let pilot = false;
let nativeCedarPitch = false;
// The user, map and saved commands cannot claim this paired-engine feature.
export function setCedarPitchCapability(status) {
    nativeCedarPitch = status?.game === true && status?.cedarPitchMaxMilliDegrees === CEDAR_MAX_PITCH_MD;
}
export async function initLeanCapability(api) {
    pilot = false;
    try {
        const r = await api('/api/palisade-lean-capability', { cache: 'no-store' });
        if (!r.ok) return;
        const data = await r.json();
        pilot =
            data?.mode === 'disposable-readback-pilot-v1' &&
            data.area === 'leanqa' &&
            data.module === 'leanqa' &&
            data.visualQualified === false;
    } catch {
        /* old/offline engines remain disabled */
    }
}
export function leanTargetOptions(area) {
    return { leanQualified: pilot && area?.name === 'leanqa' && area?.module === 'leanqa', cedarPitchQualified: nativeCedarPitch };
}
