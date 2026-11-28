// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

// Participant UI policy only: map patches and undo never pass through this controller.
export function validCamera(camera) {
    return (
        camera &&
        ['position', 'target'].every(
            k => Array.isArray(camera[k]) && camera[k].length === 3 && camera[k].every(n => Number.isFinite(n) && Math.abs(n) <= 4000),
        )
    );
}
export class ParticipantView {
    constructor(self = '', area = '') {
        this.self = self;
        this.area = area;
        this.target = null;
        this.cameras = new Map();
    }
    reset(self, area) {
        this.self = self;
        this.area = area;
        this.target = null;
        this.cameras.clear();
    }
    setArea(area) {
        if (this.area !== area) {
            this.area = area;
            this.cameras.clear();
        }
    }
    localInput() {
        this.target = null;
    }
    remember(who, camera, seq = 0) {
        if (!who || !validCamera(camera)) return;
        const previous = this.cameras.get(who);
        if (previous && previous.seq > seq) return;
        this.cameras.set(who, { camera: structuredClone(camera), seq });
    }
    observe(input, result) {
        if (['camera', 'focus'].includes(input.command?.type)) this.remember(input.contributor, result.camera, input.seq || 0);
    }
    history(events) {
        let start = 0;
        for (let i = 0; i < events.length; i++) if (events[i].patch?.replacement) start = i + 1;
        for (const event of events.slice(start))
            this.observe({ seq: event.seq, command: event.command, contributor: event.receipt.contributor }, event.receipt.result || {});
    }
    people(people) {
        for (const p of people) if (p.presence?.viewArea === this.area) this.remember(p.id, p.presence.view, p.presence.viewSeq || 0);
        if (this.target && !people.some(p => p.id === this.target && p.connected !== false)) this.target = null;
    }
    follow(who) {
        this.target = who && who !== this.self ? who : null;
        return this.current();
    }
    current() {
        return this.target ? this.cameras.get(this.target)?.camera || null : null;
    }
    receive(input, result) {
        this.observe(input, result);
        if (input.contributor === this.self) {
            if (input.command?.type === 'focus' && validCamera(result.camera)) {
                this.localInput();
                return result.camera;
            }
            return null; // Delayed echoes must never rewind our newer camera.
        }
        return input.contributor === this.target && ['camera', 'focus'].includes(input.command?.type) ? this.current() : null;
    }
}
