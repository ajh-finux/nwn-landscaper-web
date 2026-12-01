#!/usr/bin/env node
// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// landscaper-mcp: an AI joins a live Landscaper area through the Model Context Protocol, over standard input and output
// (nwn-landscaper's docs/handbook/mcp.md). Its options, or the environment:
//   --engine URL  (LANDSCAPER_URL)   the engine, default http://127.0.0.1:8765
//   --name NAME   (LANDSCAPER_NAME)  how the others see it, default "AI"
//   --area NAME   (LANDSCAPER_AREA)  an area to join at once
// Standard output is the protocol's: everything else goes to standard error.

import './modules.js';
import { parseArgs } from 'node:util';

const { values } = parseArgs({ options: { engine: { type: 'string' }, name: { type: 'string' }, area: { type: 'string' } } });
const { StdioServerTransport } = await import('@modelcontextprotocol/sdk/server/stdio.js');
const { engineAt, ENGINE_URL } = await import('./engine.js');
const { makeServer } = await import('./serve.js');

const engine = engineAt(values.engine ?? ENGINE_URL);
const { server, ctx } = makeServer(engine, { name: values.name ?? process.env.LANDSCAPER_NAME ?? 'AI' });
const area = values.area ?? process.env.LANDSCAPER_AREA;
if (area) {
    const r = await ctx.p.join(area);
    if (r.error) console.error(`landscaper-mcp: couldn't join ${area}: ${r.error}`);
}
const transport = new StdioServerTransport();
// (Leaving says goodbye to the session at once, rather than after the engine's grace.)
const bye = async () => {
    await ctx.p.leave().catch(() => {});
    process.exit(0);
};
transport.onclose = bye;
process.stdin.on('end', bye);
process.on('SIGINT', bye);
process.on('SIGTERM', bye);
await server.connect(transport);
