// SPDX-License-Identifier: MIT
// Lean contract prototype. Do not wire into Draw or export until native
// rotation sign/pivot and the Finux authored-instance loader are qualified.
import * as dm from './dmath.js';
import { byRef } from './palisade-catalogue.js';

export const LEAN_VERSION_VAR = 'FX_LS_LEAN_V';
export const LEAN_ANGLE_VAR = 'FX_LS_LEAN_MD';
export const LEAN_MAX_DEG = 45;
export const TILT_MAX_DEG = 45;
export const TILT_ANGLE_VAR = 'FX_LS_TILT_MD';
export const LEAN_VARIATION_MAX_DEG = 45;
const fail = (ok, reason) => {
    if (!ok) throw new Error(reason);
};

export function leanSettings(baseDeg = 0, variationDeg = 0) {
    fail(
        Number.isFinite(baseDeg) &&
            Number.isFinite(variationDeg) &&
            variationDeg >= 0 &&
            variationDeg <= LEAN_VARIATION_MAX_DEG &&
            Math.abs(baseDeg) <= LEAN_MAX_DEG,
        'Lean must fit ±45°; angle variation must be 0–45°',
    );
    return { baseDeg, variationDeg };
}

export function leanRange(baseDeg, variationDeg) {
    leanSettings(baseDeg, variationDeg);
    return [Math.max(-LEAN_MAX_DEG, baseDeg - variationDeg), Math.min(LEAN_MAX_DEG, baseDeg + variationDeg)];
}

export function leanWinding(points) {
    fail(
        Array.isArray(points) && points.length >= 3 && points.every(p => Number.isFinite(p.x) && Number.isFinite(p.y)),
        'Valid closed course required',
    );
    const signed = points.reduce((sum, p, i) => {
        const q = points[(i + 1) % points.length];
        return sum + p.x * q.y - p.y * q.x;
    }, 0);
    fail(Math.abs(signed) > 1e-7, 'Closed lean needs nonzero winding');
    return Math.sign(signed);
}

// Separate seed channel; unrelated to existing choice, lowering and spacing.
function leanRandom(seed, i) {
    let x = (seed ^ Math.imul(i + 1, 0x9e3779b1) ^ Math.imul(5, 0x85ebca6b)) >>> 0;
    x = Math.imul(x ^ (x >>> 16), 0x7feb352d);
    x = Math.imul(x ^ (x >>> 15), 0x846ca68b);
    return ((x ^ (x >>> 16)) >>> 0) / 4294967296;
}

// Positive requested degrees mean left (open) or inward (closed). Store
// the resolved local-left angle, independent of absolute spline bearing.
export function leanMilliDegrees(settings, { closed = false, winding = 1, seed = 0, index = 0, gateTerminal = false } = {}) {
    const [min, max] = leanRange(settings.baseDeg, settings.variationDeg);
    fail(!closed || winding === 1 || winding === -1, 'Closed lean requires measured winding');
    fail(
        Number.isInteger(seed) && seed >= 0 && seed <= 0xffffffff && Number.isInteger(index) && index >= 0 && index < 512,
        'Invalid lean seed or stake index',
    );
    if (gateTerminal) return 0;
    const angle = (closed ? winding : 1) * (min + (max - min) * leanRandom(seed, index));
    return Math.round(angle * 1000) || 0;
}

// Model-local NWN coordinates. +X is wall direction, +Y left, +Z up.
// This is the mathematical target pose, not an assertion of native VT sign.
export function tiltMilliDegrees(strength, seed, index) {
    return Math.round(TILT_MAX_DEG * 10 * strength * (2 * leanRandom(seed ^ 0xb12e81f1, index) - 1)) || 0;
}

export function leanLocalPoint([x, y, z], milliDegrees, tilt = 0) {
    const t = (tilt * Math.PI) / 180000;
    const u = dm.cos(t) * x + dm.sin(t) * z;
    const w = -dm.sin(t) * x + dm.cos(t) * z;
    fail(Number.isInteger(milliDegrees) && Math.abs(milliDegrees) <= LEAN_MAX_DEG * 1000, 'Invalid lean millidegrees');
    const a = (milliDegrees * Math.PI) / 180000,
        c = dm.cos(a),
        s = dm.sin(a);
    return [u, c * y + s * w, -s * y + c * w];
}

export function leanVars(milliDegrees, tilt) {
    fail(Number.isInteger(milliDegrees) && Math.abs(milliDegrees) <= LEAN_MAX_DEG * 1000, 'Invalid lean millidegrees');
    return [
        { name: LEAN_VERSION_VAR, type: 'int', value: 1 },
        { name: LEAN_ANGLE_VAR, type: 'string', value: String(milliDegrees) },
        ...(tilt === undefined ? [] : [{ name: TILT_ANGLE_VAR, type: 'string', value: String(tilt) }]),
    ];
}

// Absence is legacy/unmanaged, not a fabricated tilt of zero. The version
// and canonical signed string prevent missing angle data looking like zero.
export function readLeanVars(thing) {
    const vars = thing.vars ?? [];
    const version = vars.filter(v => v.name === LEAN_VERSION_VAR);
    const angle = vars.filter(v => v.name === LEAN_ANGLE_VAR);
    if (!version.length && !angle.length) return null;
    fail(thing.kind === 'placeable' && byRef.has(thing.blueprint ?? thing.resref), 'Lean is supported only for registered palisade stakes');
    fail(
        version.length === 1 &&
            angle.length === 1 &&
            version[0].type === 'int' &&
            version[0].value === 1 &&
            angle[0].type === 'string' &&
            typeof angle[0].value === 'string' &&
            /^-?(?:0|[1-9][0-9]{0,4})$/.test(angle[0].value),
        'Missing, duplicate or malformed authored lean variables',
    );
    const n = Number(angle[0].value);
    fail(Number.isInteger(n) && Math.abs(n) <= LEAN_MAX_DEG * 1000 && String(n) === angle[0].value, 'Invalid authored lean angle');
    return n;
}

// Absolute model-local pose on a Three.js instance, not shared geometry.
// This renders the mathematical target; native visual calibration is pending.
export function readTiltVars(thing) {
    const vars = (thing.vars ?? []).filter(v => v.name === TILT_ANGLE_VAR);
    if (!vars.length) return null;
    const raw = vars[0].value;
    const tilt = Number(raw);
    fail(
        readLeanVars(thing) !== null && vars.length === 1 && vars[0].type === 'string' &&
            typeof raw === 'string' && Number.isInteger(tilt) && String(tilt) === raw && Math.abs(tilt) <= TILT_MAX_DEG * 1000,
        'Missing, duplicate or malformed authored tilt angle',
    );
    return tilt;
}

export function renderLeanPose(instance, thing) {
    let angle = 0,
        tilt = 0,
        error = null;
    try {
        angle = readLeanVars(thing) ?? 0;
        tilt = readTiltVars(thing) ?? 0;
    } catch (err) {
        error = err.message;
    }
    instance.rotation.set(0, thing.bearing ?? 0, 0);
    if (angle) instance.rotateX((-angle * Math.PI) / 180000);
    if (tilt) instance.rotateZ((-tilt * Math.PI) / 180000);
    if (error) instance.userData.leanError = error;
    else delete instance.userData.leanError;
    return { angle, error };
}

export function hasLeanVars(thing) {
    return Array.isArray(thing?.vars) && thing.vars.some(v => v?.name === LEAN_VERSION_VAR || v?.name === LEAN_ANGLE_VAR || v?.name === TILT_ANGLE_VAR);
}
