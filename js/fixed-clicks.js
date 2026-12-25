// A discrete vertical step uses the existing portable stroke command (4 m/s).
// Pointer events, not rendered frames, count dabs. The expensive edit and
// derived rebuild happen once per burst; an explicit flush handles save/undo.
export const BURST_MS = 350;
const RATE = 4;
const MAX_DT = 0.1;
const MAX_CLICKS = 32;

export function stepPoints(point, distance) {
    if (!Number.isFinite(distance) || distance < 0.05 || distance > 4)
        throw new Error('Step must be between 0.05 and 4 metres.');
    const seconds = distance / RATE;
    const count = Math.ceil(seconds / MAX_DT - 1e-9);
    const dt = seconds / count;
    return Array.from({ length: count }, () => ({
        x: Math.round(point.x * 1000) / 1000,
        y: Math.round(point.y * 1000) / 1000,
        dt,
    }));
}

export class ClickBurst {
    constructor(commit, { set = (f, ms) => setTimeout(f, ms), clear = id => clearTimeout(id) } = {}) {
        this.commit = commit;
        this.set = set;
        this.clear = clear;
        this.batch = null;
        this.timer = null;
    }
    add(area, tool, radius, distance, point) {
        if (!['raise', 'lower'].includes(tool)) throw new Error('Invalid fixed-step tool.');
        if (!Number.isFinite(radius) || radius < .5 || radius > 50) throw new Error('Invalid brush radius.');
        if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) throw new Error('Invalid terrain point.');
        const points = stepPoints(point, distance);
        const old = this.batch;
        if (old && (old.area !== area || old.tool !== tool || old.radius !== radius ||
            old.distance !== distance || old.clicks >= MAX_CLICKS)) this.flush();
        if (!this.batch) this.batch = { area, tool, radius, distance, clicks: 0, points: [] };
        this.batch.points.push(...points);
        this.batch.clicks++;
        this.clear(this.timer);
        this.timer = this.set(() => this.flush(), BURST_MS);
        return this.batch.clicks;
    }
    flush() {
        this.clear(this.timer);
        this.timer = null;
        const b = this.batch;
        this.batch = null;
        if (!b) return null;
        return this.commit(b.area, { type: 'stroke', tool: b.tool, radius: b.radius,
            strength: 1, points: b.points }, b.clicks);
    }
}
