// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Whether a person in the session's chat has allowed an export. An export writes into the game's folders, over the last one, so
// an AI's word that somebody agreed isn't enough: the server reads the chat itself.

/** How long a yes stands (ms): an old one was about another state of the area. */
export const YES_MS = 15 * 60 * 1000;

const NO = /\b(no|nope|not|don['’]?t|do not|never|wait|hold on|stop|later|cancel)\b/i;
const YES = /\b(yes|yep|yeah|yup|ok|okay|sure|go|go ahead|do it|please do|export)\b/i;
const EXPORT = /\bexport\b/i;

/**
 * What the people last said about exporting: `{ said: 'yes' | 'no', by, text }`, or null when nothing. `messages`: the chat,
 * oldest first (`{ by, kind, text, heard }`, `heard` when it came, ms). `askedAt`: when the export was last asked about in chat,
 * or null: before that only a message that itself asks for an export counts, after it a plain yes or no does too. Messages up to
 * `usedAt` (the last export) and older than YES_MS are spent.
 */
export function answerTo(messages, { askedAt = null, usedAt = 0, now = Date.now() } = {}) {
    for (const m of [...messages].reverse()) {
        if (m.kind === 'agent' || m.heard <= usedAt || now - m.heard > YES_MS) continue;
        const asked = askedAt !== null && m.heard >= askedAt;
        // (a question isn't an answer: "what does the export do?")
        if (m.text.includes('?') || !(asked || EXPORT.test(m.text))) continue;
        if (NO.test(m.text)) return { said: 'no', by: m.by, text: m.text };
        if (YES.test(m.text)) return { said: 'yes', by: m.by, text: m.text };
    }
    return null;
}
