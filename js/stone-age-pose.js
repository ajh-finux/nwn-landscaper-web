// SPDX-License-Identifier: MIT
// Editor pose metadata for installed R03 upright placeables.
const ANGLE = 'FX_LS_STONE_LEAN_MD';
const LIFT = 'FX_LS_STONE_LIFT_MM';
const SCALE = 'FX_LS_STONE_SCALE_PC';
const LINTEL_PITCH = 'FX_LS_LINTEL_PITCH_MD';
const LINTEL_LENGTH = 'FX_LS_LINTEL_X_PM';
const isStone = thing => thing.kind === 'placeable' && /^fx_mn(?:[bol]0[1-3]|s01)$/.test(thing.blueprint ?? thing.resref);

export function stoneScale(value = 1) {
    if (!Number.isFinite(value) || value < 0.5 || value > 2) throw new Error('Stone scale must be 50–200%.');
    return value;
}
export function stoneScaleSettings({ scale, layoutScale = 1, linkScale = false }) {
    const size = stoneScale(scale);
    if (!Number.isFinite(layoutScale) || layoutScale <= 0 || typeof linkScale !== 'boolean')
        throw new Error('Invalid linked stone scale.');
    return {
        ...(size === 1 ? {} : { scale: size }),
        ...(layoutScale === 1 ? {} : { layoutScale }),
        ...(linkScale ? { linkScale } : {}),
    };
}

export function stoneScaleVars(scale) {
    return scale === 1 ? [] : [{ name: SCALE, type: 'int', value: Math.round(100 * stoneScale(scale)) }];
}
export function readStoneScale(thing) {
    if (!isStone(thing)) return 1;
    const vars = (thing.vars ?? []).filter(v => v.name === SCALE);
    const value = vars[0]?.value;
    return vars.length === 1 && vars[0].type === 'int' && Number.isInteger(value) && value >= 50 && value <= 200 ? value / 100 : 1;
}

export function lintelLengthVars(scale) {
    const permille = Math.round(scale * 1000);
    if (permille < 250 || permille > 4000) throw new Error('Resize the outline so the outer lintels fit the available stock.');
    return permille === 1000 ? [] : [{ name: LINTEL_LENGTH, type: 'int', value: permille }];
}

export function readLintelLength(thing) {
    if (thing.kind !== 'placeable' || thing.blueprint !== 'fx_mnl03') return 1;
    const vars = (thing.vars ?? []).filter(v => v.name === LINTEL_LENGTH);
    const value = vars[0]?.value;
    return vars.length === 1 && vars[0].type === 'int' && Number.isInteger(value) && value >= 250 && value <= 4000
        ? value / 1000
        : 1;
}

export function lintelPitchVars(millidegrees) {
    return millidegrees === 0 ? [] : [{ name: LINTEL_PITCH, type: 'int', value: millidegrees }];
}

export function readLintelPitch(thing) {
    if (thing.kind !== 'placeable' || thing.blueprint !== 'fx_mnl03') return 0;
    const vars = (thing.vars ?? []).filter(v => v.name === LINTEL_PITCH);
    const value = vars[0]?.value;
    return vars.length === 1 && vars[0].type === 'int' && Number.isInteger(value) && Math.abs(value) < 90000
        ? value * Math.PI / 180000
        : 0;
}

export function stoneAgeVars(angle, lift) {
    return [
        { name: ANGLE, type: 'int', value: angle },
        { name: LIFT, type: 'int', value: lift },
    ];
}

export function readStoneAgePose(thing) {
    if (!isStone(thing)) return null;
    const value = name => {
        const vars = (thing.vars ?? []).filter(v => v.name === name);
        return vars.length === 1 && vars[0].type === 'int' ? vars[0].value : null;
    };
    const angle = value(ANGLE), lift = value(LIFT);
    if (!Number.isInteger(angle) || angle <= 0 || angle > 90000 ||
        !Number.isInteger(lift) || lift < 0 || lift > 1400) return null;
    return { radians: (angle / 180000) * Math.PI, lift: lift / 1000 };
}
