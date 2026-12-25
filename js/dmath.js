// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-FileCopyrightText: Copyright (C) 1993 by Sun Microsystems, Inc. All rights reserved.
// SPDX-License-Identifier: MIT AND LicenseRef-fdlibm

/**
 * Maths every browser works out the same, to the last bit. An edit is applied in each editor of a live session
 * (docs/DESIGN-shared-editing.md in nwn-landscaper), so what it computes must not depend on the browser: JavaScript leaves
 * Math.sin, cos, atan, atan2, exp, log, pow and hypot (and `**`) to each engine, which may differ in the last bit, while
 * + - * /, Math.sqrt, Math.round and the like are exact. These use only the exact ones, after fdlibm 5.3 (Sun Microsystems:
 * "Permission to use, copy, modify, and distribute this software is freely granted, provided that this notice is
 * preserved."), to within a unit or two in the last place of the true value. tests/dmath.test.js checks them against Math,
 * and that the code an edit runs uses no other.
 */

const f64 = new Float64Array(1);
const u32 = new Uint32Array(f64.buffer);
const LE = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1;
const HI = LE ? 1 : 0,
    LO = LE ? 0 : 1;
/** The high 32 bits of `x`. */
function high(x) {
    f64[0] = x;
    return u32[HI] | 0;
}
/** `x` with its low 32 bits cleared. */
function cutLow(x) {
    f64[0] = x;
    u32[LO] = 0;
    return f64[0];
}

// __kernel_sin and __kernel_cos: sin and cos on [-pi/4, pi/4].
const S1 = -0.16666666666666632,
    S2 = 0.00833333333332249,
    S3 = -0.0001984126982985795,
    S4 = 0.0000027557313707070068,
    S5 = -2.5050760253406863e-8,
    S6 = 1.58969099521155e-10;
function kSin(x, y, iy) {
    const z = x * x,
        v = z * x,
        r = S2 + z * (S3 + z * (S4 + z * (S5 + z * S6)));
    if (iy === 0) return x + v * (S1 + z * r);
    return x - (z * (0.5 * y - v * r) - y - v * S1);
}
const C1 = 0.0416666666666666,
    C2 = -0.001388888888887411,
    C3 = 0.00002480158728947673,
    C4 = -2.7557314351390663e-7,
    C5 = 2.087572321298175e-9,
    C6 = -1.1359647557788195e-11;
function kCos(x, y) {
    const ix = high(x) & 0x7fffffff;
    const z = x * x;
    const r = z * (C1 + z * (C2 + z * (C3 + z * (C4 + z * (C5 + z * C6)))));
    if (ix < 0x3fd33333) return 1 - (0.5 * z - (z * r - x * y));
    const qx = ix > 0x3fe90000 ? 0.28125 : cutLow(Math.abs(x) / 4);
    const hz = 0.5 * z - qx,
        a = 1 - qx;
    return a - (hz - (z * r - x * y));
}

// __ieee754_rem_pio2, by Cody and Waite with pi/2 in three parts: x = n * pi/2 + (y0 + y1). fdlibm keeps this for |x| up to
// 2^19 pi/2 and a table of 2/pi's bits past it; past it here the same three parts are used, still the same in every browser
// though less close (no angle an edit takes comes near).
const INV_PIO2 = 0.6366197723675814,
    PIO2_1 = 1.5707963267341256,
    PIO2_1T = 6.077100506506192e-11,
    PIO2_2 = 6.077100506303966e-11,
    PIO2_2T = 2.0222662487959506e-21,
    PIO2_3 = 2.0222662487111665e-21,
    PIO2_3T = 8.4784276603689e-32;
const y = [0, 0];
function remPio2(x) {
    const hx = high(x),
        ix = hx & 0x7fffffff;
    const t = Math.abs(x);
    const fn = Math.floor(t * INV_PIO2 + 0.5);
    let r = t - fn * PIO2_1,
        w = fn * PIO2_1T;
    const j = ix >>> 20;
    y[0] = r - w;
    let i = j - ((high(y[0]) >>> 20) & 0x7ff);
    if (i > 16) {
        let t2 = r;
        w = fn * PIO2_2;
        r = t2 - w;
        w = fn * PIO2_2T - (t2 - r - w);
        y[0] = r - w;
        i = j - ((high(y[0]) >>> 20) & 0x7ff);
        if (i > 49) {
            t2 = r;
            w = fn * PIO2_3;
            r = t2 - w;
            w = fn * PIO2_3T - (t2 - r - w);
            y[0] = r - w;
        }
    }
    y[1] = r - y[0] - w;
    if (hx < 0) {
        y[0] = -y[0];
        y[1] = -y[1];
        return -fn | 0;
    }
    return fn | 0;
}

/** sin(x), the same in every browser. */
export function sin(x) {
    const ix = high(x) & 0x7fffffff;
    if (ix <= 0x3fe921fb) return ix < 0x3e400000 ? x : kSin(x, 0, 0);
    if (ix >= 0x7ff00000) return NaN;
    const n = remPio2(x);
    switch (n & 3) {
        case 0:
            return kSin(y[0], y[1], 1);
        case 1:
            return kCos(y[0], y[1]);
        case 2:
            return -kSin(y[0], y[1], 1);
        default:
            return -kCos(y[0], y[1]);
    }
}

/** cos(x), the same in every browser. */
export function cos(x) {
    const ix = high(x) & 0x7fffffff;
    if (ix <= 0x3fe921fb) return ix < 0x3e400000 ? 1 : kCos(x, 0);
    if (ix >= 0x7ff00000) return NaN;
    const n = remPio2(x);
    switch (n & 3) {
        case 0:
            return kCos(y[0], y[1]);
        case 1:
            return -kSin(y[0], y[1], 1);
        case 2:
            return -kCos(y[0], y[1]);
        default:
            return kSin(y[0], y[1], 1);
    }
}

// s_atan.c
const ATANHI = [0.4636476090008061, 0.7853981633974483, 0.982793723247329, 1.5707963267948966];
const ATANLO = [2.2698777452961687e-17, 3.061616997868383e-17, 1.3903311031230998e-17, 6.123233995736766e-17];
const AT = [
    0.3333333333333293, -0.19999999999876483, 0.14285714272503466, -0.11111110405462356, 0.09090887133436507, -0.0769187620504483,
    0.06661073137387531, -0.058335701337905735, 0.049768779946159324, -0.036531572744216916, 0.016285820115365782,
];

/** atan(x), the same in every browser. */
export function atan(x) {
    const hx = high(x),
        ix = hx & 0x7fffffff;
    if (ix >= 0x44100000) {
        if (Number.isNaN(x)) return NaN;
        return hx > 0 ? ATANHI[3] + ATANLO[3] : -ATANHI[3] - ATANLO[3];
    }
    let id;
    if (ix < 0x3fdc0000) {
        if (ix < 0x3e200000) return x;
        id = -1;
    } else {
        x = Math.abs(x);
        if (ix < 0x3ff30000) {
            if (ix < 0x3fe60000) {
                id = 0;
                x = (2 * x - 1) / (2 + x);
            } else {
                id = 1;
                x = (x - 1) / (x + 1);
            }
        } else if (ix < 0x40038000) {
            id = 2;
            x = (x - 1.5) / (1 + 1.5 * x);
        } else {
            id = 3;
            x = -1 / x;
        }
    }
    const z = x * x,
        w = z * z;
    const s1 = z * (AT[0] + w * (AT[2] + w * (AT[4] + w * (AT[6] + w * (AT[8] + w * AT[10])))));
    const s2 = w * (AT[1] + w * (AT[3] + w * (AT[5] + w * (AT[7] + w * AT[9]))));
    if (id < 0) return x - x * (s1 + s2);
    const r = ATANHI[id] - (x * (s1 + s2) - ATANLO[id] - x);
    return hx < 0 ? -r : r;
}

// e_atan2.c
const PI = Math.PI,
    PI_O_2 = Math.PI / 2,
    PI_O_4 = 0.7853981633974483,
    PI_LO = 1.2246467991473532e-16;

/** atan2(y, x), the same in every browser. */
export function atan2(yv, x) {
    if (Number.isNaN(x) || Number.isNaN(yv)) return NaN;
    if (x === 1) return atan(yv);
    const neg = 1 / x < 0 || x < 0,
        down = yv < 0 || (yv === 0 && 1 / yv < 0);
    const m = (down ? 1 : 0) | (neg ? 2 : 0);
    if (yv === 0) {
        if (m === 0 || m === 1) return yv;
        return m === 2 ? PI : -PI;
    }
    if (x === 0) return down ? -PI_O_2 : PI_O_2;
    if (!Number.isFinite(x)) {
        if (Number.isFinite(yv)) return [0, -0, PI, -PI][m];
        return [PI_O_4, -PI_O_4, 3 * PI_O_4, -3 * PI_O_4][m];
    }
    if (!Number.isFinite(yv)) return down ? -PI_O_2 : PI_O_2;
    const k = ((high(yv) & 0x7fffffff) - (high(x) & 0x7fffffff)) >> 20;
    let z;
    if (k > 60) z = PI_O_2 + 0.5 * PI_LO;
    else if (neg && k < -60) z = 0;
    else z = atan(Math.abs(yv / x));
    switch (m) {
        case 0:
            return z;
        case 1:
            return -z;
        case 2:
            return PI - (z - PI_LO);
        default:
            return z - PI_LO - PI;
    }
}

// e_exp.c
const LN2HI = 0.6931471803691238,
    LN2LO = 1.9082149292705877e-10,
    INVLN2 = Math.LOG2E,
    P1 = 0.16666666666666602,
    P2 = -0.0027777777777015593,
    P3 = 0.00006613756321437934,
    P4 = -0.0000016533902205465252,
    P5 = 4.1381367970572385e-8;
/** 2^k exactly, for an integer k from -1074 to 1023. */
function pow2(k) {
    if (k < -1022) return pow2(k + 54) * 5.551115123125783e-17;
    f64[0] = 0;
    u32[HI] = (k + 1023) << 20;
    return f64[0];
}

/** e^x, the same in every browser. */
export function exp(x) {
    if (Number.isNaN(x)) return NaN;
    if (x > 709.782712893384) return Infinity;
    if (x < -745.1332191019411) return 0;
    const ax = Math.abs(x);
    let hi = 0,
        lo = 0,
        k = 0;
    if (ax > 0.5 * Math.LN2) {
        k = ax < 1.5 * Math.LN2 ? (x < 0 ? -1 : 1) : Math.trunc(INVLN2 * x + (x < 0 ? -0.5 : 0.5));
        hi = x - k * LN2HI;
        lo = k * LN2LO;
        x = hi - lo;
    } else if (ax < 3.725290298461914e-9) {
        return 1 + x;
    }
    const t = x * x;
    const c = x - t * (P1 + t * (P2 + t * (P3 + t * (P4 + t * P5))));
    if (k === 0) return 1 - ((x * c) / (c - 2) - x);
    const v = 1 - (lo - (x * c) / (2 - c) - hi);
    if (k > 1023) return v * 2 * pow2(k - 1);
    return k >= -1021 ? v * pow2(k) : v * pow2(k + 1000) * pow2(-1000);
}

// e_log.c
const LG1 = 0.6666666666666735,
    LG2 = 0.3999999999940942,
    LG3 = 0.2857142874366239,
    LG4 = 0.22222198432149784,
    LG5 = 0.1818357216161805,
    LG6 = 0.15313837699209373,
    LG7 = 0.14798198605116586;

/** The natural logarithm of x, the same in every browser. */
export function log(x) {
    if (Number.isNaN(x) || x < 0) return NaN;
    if (x === 0) return -Infinity;
    if (x === Infinity) return x;
    let k = 0;
    if (x < 2.2250738585072014e-308) {
        k -= 54;
        x *= 18014398509481984;
    }
    let hx = high(x);
    k += (hx >> 20) - 1023;
    hx &= 0x000fffff;
    const i = (hx + 0x95f64) & 0x100000;
    f64[0] = x;
    u32[HI] = hx | (i ^ 0x3ff00000);
    x = f64[0];
    k += i >> 20;
    const f = x - 1;
    const dk = k;
    if ((0x000fffff & (2 + hx)) < 3) {
        if (f === 0) return k === 0 ? 0 : dk * LN2HI + dk * LN2LO;
        const R = f * f * (0.5 - 0.3333333333333333 * f);
        return k === 0 ? f - R : dk * LN2HI - (R - dk * LN2LO - f);
    }
    const s = f / (2 + f),
        z = s * s,
        w = z * z;
    let ii = hx - 0x6147a;
    const t1 = w * (LG2 + w * (LG4 + w * LG6)),
        t2 = z * (LG1 + w * (LG3 + w * (LG5 + w * LG7)));
    const jj = 0x6b851 - hx;
    ii |= jj;
    const R = t2 + t1;
    if (ii > 0) {
        const hfsq = 0.5 * f * f;
        return k === 0 ? f - (hfsq - s * (hfsq + R)) : dk * LN2HI - (hfsq - (s * (hfsq + R) + dk * LN2LO) - f);
    }
    return k === 0 ? f - s * (f - R) : dk * LN2HI - (s * (f - R) - dk * LN2LO - f);
}

/** x², exact in every browser (as any + - * / is). */
export const sq = x => x * x;

/** x^p for x >= 0, the same in every browser: exact for p = 0, 1, 2, 3 and 4, else e^(p ln x). */
export function pow(x, p) {
    if (p === 2) return x * x;
    if (p === 1) return x;
    if (p === 0) return 1;
    if (p === 3) return x * x * x;
    if (p === 4) return x * x * (x * x);
    if (x === 0) return p > 0 ? 0 : Infinity;
    if (!(x > 0)) return NaN;
    return exp(p * log(x));
}

/** sqrt(x² + y² + z²), the same in every browser (Math.hypot isn't). */
export function hypot(x, yv, z = 0) {
    return Math.sqrt(x * x + yv * yv + z * z);
}

/** Geometry uses bounded angles. Use the same argument reduction as sin and cos. */
export function tan(x) {
    return sin(x) / cos(x);
}

/** Factoring 1 - x² preserves precision near straight and folded joints. */
export function acos(x) {
    return atan2(Math.sqrt((1 - x) * (1 + x)), x);
}
