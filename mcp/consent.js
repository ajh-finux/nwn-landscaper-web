// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Whether a person in the session's chat has allowed an export, or a new area in the place of the one they are in. An export
// writes into the game's folders, over the last one, and a replaced area is gone from everyone's screen, so an AI's word that
// somebody agreed isn't enough: the server reads the chat itself.

/** How long a yes stands (ms), for the areas it covers: long enough to fix something and export again. */
export const YES_MS = 30 * 60 * 1000;

const NO = /\b(no|nope|not|don['’]?t|do not|never|wait|hold on|stop|later|cancel)\b/i;
const YES = /\b(yes|yep|yeah|yup|ok|okay|sure|go|go ahead|do it|please do)\b/i;
/** What a message says that is about each, asked or not. */
export const EXPORT = /\b(re-?)?exports?\b/i;
export const REPLACE = /\breplace (it|this|the area)\b|\bstart (it |this )?(over|again|afresh)\b/i;
/** A message that is a stop in itself: it takes a yes back without a word about exporting. */
const HALT = /^\W*(no|nope|wait|hold on|stop|cancel)\b/i;
const EVERY = /\b(both|everything|all( of)? (them|the areas|areas)|(every|each) area|(two|three|four|the) areas)\b/i;

const names = (text, area) => new RegExp(`(^|[^a-z0-9_])${area}($|[^a-z0-9_])`, 'i').test(text);

/** What the people have allowed so far, read from the chat as it comes. */
export class Consent {
    /** `about`: EXPORT or REPLACE. */
    constructor(about = EXPORT) {
        this.about = about;
        /** The question that is out, `{ at, areas }`: after it a plain yes or no counts, before it only a message about the matter. */
        this.asked = null;
        /** The last no, `{ by, text }`, until a yes. */
        this.no = null;
        /** Until when (ms) each area may be exported (or replaced); `*`: every area. */
        this.until = new Map();
        this.read = new WeakSet();
    }

    /** Reads what is new in `messages`, the chat, oldest first (`{ by, kind, text, heard, area }`: when it came, ms, and the area
     *  it was said in). `areas`: every area's name, so that one named in a message is known for one. */
    hear(messages, areas = []) {
        for (const m of messages) {
            if (this.read.has(m)) continue;
            this.read.add(m);
            const answers = this.asked && m.heard >= this.asked.at;
            const about = answers || this.about.test(m.text) || (this.until.size && HALT.test(m.text));
            // (a question isn't an answer: "what does the export do?")
            if (m.kind === 'agent' || m.text.includes('?') || !about) continue;
            if (NO.test(m.text)) {
                this.until.clear();
                this.no = { by: m.by, text: m.text };
                // (so that a plain "ok, now" after it counts)
                this.asked ??= { at: m.heard, areas: [m.area] };
            } else if (YES.test(m.text) || this.about.test(m.text)) {
                const named = areas.filter(a => names(m.text, a));
                const covers = EVERY.test(m.text) ? ['*'] : named.length ? named : answers ? this.asked.areas : [m.area];
                for (const a of covers) this.until.set(a, m.heard + YES_MS);
                this.no = null;
                this.asked = null;
            }
        }
    }

    allows(area, now = Date.now()) {
        return Math.max(this.until.get(area) ?? 0, this.until.get('*') ?? 0) > now;
    }
}
