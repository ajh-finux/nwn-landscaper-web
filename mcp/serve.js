// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The MCP server: the tools (tools.js) over one participant in a live session, its client's to call.

import * as z from 'zod';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { Participant } from './participant.js';
import { Library } from './library.js';
import { TOOLS, callTool } from './tools.js';

/** What the client is told about the server as it connects. */
const INSTRUCTIONS = [
    'You are a participant in a live Landscaper session: people edit the same Neverwinter Nights area in their editors while you',
    'do, and each sees the others’ changes at once. join_area first, or new_area to make one (or',
    'the server joined one for you: session_info says).',
    'Places are metres, x east and y north from the area’s south-west corner. Look before and after you change something',
    '(view_map and look_around are fast; look_in_game is the game’s own drawing and slow). Edits are the editor’s own',
    'commands; undo takes back only yours. Talk to the people through chat_send, and wait_for_chat to hear them.',
    // (and what the first rebuild got wrong: the band past the edge in streaks, seen at once in the game, missed by its views)
    // (what a first run on imported areas got wrong: it edited a map it had only seen as grey, led paths to exits it couldn't
    // see, and smoothed cliffs it took for plain ground)
    'Before your first edit, look at the area and say what is there: look_around from a few places at a person’s eye height',
    '(1.7 m) along its paths and shores, and from higher up for the whole; an imported area’s map in view_map is one grey',
    'texture. Judge what you change as someone walking there sees it, not from above. To rework or modernise an area is to keep',
    'its layout, paths, buildings and transitions and make them better, not to replace them. Paths lead to its transitions',
    '(session_info). An import’s cliffs are its steep ground with the tile’s rocks fixed along them: paint and place around',
    'them, never reshape them unless asked. To rebuild an imported area (a clean slate, asked for by name) is different:',
    'rebuild_brief, clear_for_rebuild, then new landscape in its spirit (its tileset’s look, its kinds of plants and',
    'placeables), with every transition kept on its edge and joined, which check_paths proves. Make one kind of change,',
    'look_around at it, then the next. Paint as ground is: one surface (a meadow, a slope of scree) keeps one texture, any',
    'variation in it a texture of nearly the same colour blended in softly (list_textures gives each one’s colour), never patches',
    'of distinctly different colours, and edges fade over metres (the paint tools do by default). The people may have given the area pictures to build it by: look at references before',
    'you plan, follow its maps and match its looks. Before you call any work done, review_area, look at every picture as someone standing',
    'there and fix what they would object to: your own views judged it good before and missed what a player saw. What you',
    'can’t see or set, say so and ask; don’t guess.',
].join(' ');

/** A server for `engine` (engineAt()'s): `{ server, ctx }`. `name`: how the others see this participant. */
export function makeServer(engine, { name = 'AI', version = '0.1.0' } = {}) {
    const ctx = { engine, p: new Participant(engine, { name }), lib: new Library(engine) };
    const server = new McpServer({ name: 'landscaper', version }, { instructions: INSTRUCTIONS });
    for (const [tool, t] of Object.entries(TOOLS)) {
        server.registerTool(tool, { title: t.title, description: t.description, inputSchema: z.object(t.input).strict() }, args =>
            callTool(ctx, tool, args),
        );
    }
    return { server, ctx };
}
