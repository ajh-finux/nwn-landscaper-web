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
    'do, and each sees the others’ changes at once. join_area first (or the server joined one for you: session_info says).',
    'Places are metres, x east and y north from the area’s south-west corner. Look before and after you change something',
    '(view_map is fast; look_in_game is the game’s own drawing and slow). Edits are the editor’s own commands; undo takes back',
    'only yours. Talk to the people through chat_send, and wait_for_chat to hear them.',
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
