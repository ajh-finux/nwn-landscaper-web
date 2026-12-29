// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The report box over the view: what an export or a path check found, or why something failed.

import { $, el } from './dom.js';
import { COUNTED } from './markers.js';
import { clickCount } from './routes.js';
import { context, prepareLink, REPORT_PAGE, remember, sendTeamReport, TEAM_WORDS, teamDraft } from './problem.js';

/** How many of `area`'s objects stand on its band, past its edge: scenery, not objects outside the area. */
export const onBand = area => area?.objects.filter(o => area.beyond(o.x, o.y)).length ?? 0;

/** What the report's buttons do, set by app.js: `useSurfaceRow(row)` makes `row` the area's walked deep water's surface row
 *  (null: the report offers no button). */
export const reportActions = { useSurfaceRow: null };

/** Shows what an export or a path check (`checkOnly`) found in the report box: `r` is the engine's report, `area` the area sent. */
export function showReport(r, checkOnly = false, area = null) {
    const band = onBand(area);
    const failed = r.warnings.filter(w => w.kind === 'failed_route').length;
    const closed = r.warnings.filter(w => w.kind === 'closed_passage').length;
    const winding = r.warnings.filter(w => w.kind === 'expensive_crossing').length;
    const bridges = r.warnings.filter(w => w.kind === 'bridge_not_crossed');
    // (a kind this editor doesn't count yet: listed with the engine's reason)
    const others = r.warnings.filter(w => !COUNTED.includes(w.kind) && w.kind !== 'unwalked_surface');
    // Ground on a surface row the game doesn't walk: one line for each row (its stretches share it), and the routes it stops.
    const unwalked = [...new Map(r.warnings.filter(w => w.kind === 'unwalked_surface').map(w => [w.surface, w])).values()];
    const atUnwalked = r.warnings.filter(w => w.kind === 'failed_route' && w.cause === 'unwalked_surface').length;
    // Routes too long for one click that shorter clicks complete (newer engines): no fault, said apart.
    const long = r.routes.long ?? 0,
        clicks = (r.long_routes ?? []).map(w => w.clicks);
    const level = failed ? 'bad' : r.warnings.length ? 'warn' : 'good';
    const explain = text =>
        el('details', {}, el('summary', { textContent: 'What this means' }), el('p', { className: 'note', textContent: text }));
    const p = (className, text) => el('p', { className, textContent: text });
    $('reportBody').replaceChildren(
        ...[
            el('h3', { textContent: checkOnly ? 'Path check' : `Exported ${r.name}` }),
            el('div', { className: `big ${level}`, textContent: `${r.routes.ok + long} of ${r.routes.total} routes work` }),
            p('', "NWN's pathfinding, simulated on random routes between places your ground joins."),
            ...(long
                ? [
                      p(
                          '',
                          `● ${long} of them ${long > 1 ? 'are' : 'is'} too long for one click: ${clickCount(clicks)} shorter clicks get there.`,
                      ),
                      explain(
                          `NWN's pathfinding gives up when the way is about 20 tiles (200 m) longer than going straight across the tiles between its ends, as from one end of a long descent to the other: a player who clicks that far walks a few metres and stops. Clicking part of the way, or walking with the keys, gets there; the ground is fine. Shorten the way (fewer or shorter halls) only if players should cross it in one click.`,
                      ),
                  ]
                : []),
            ...(failed
                ? [
                      p(
                          'bad',
                          atUnwalked === 0
                              ? `● ${failed} route(s) stop short: red markers, where the walker stops.`
                              : atUnwalked === failed
                                ? `● ${failed} route(s) stop short, all at ground the game doesn't walk: one red marker on each stretch of it.`
                                : `● ${failed} route(s) stop short: ${atUnwalked} at ground the game doesn't walk (one red marker on each stretch of it), the rest at red markers where the walker stops.`,
                      ),
                      explain(
                          `The ground joins the two ends, but NWN's pathfinding finds no way through, so a player clicking past there stops short. NWN only crosses from one 10 m tile to the next at a few fixed points on each tile edge, so the usual causes are a passage the tiles can't use (see closed passages), a steep step between tile heights, or a narrow way along a tile edge or corner. Widen or straighten the way there, soften the slope, or keep openings away from tile edges and corners (every 10 m on the grid).`,
                      ),
                  ]
                : []),
            ...(closed
                ? [
                      p('warn', `● ${closed} passage(s) closed: orange markers.`),
                      explain(
                          `Ground you can walk through, but no NWN tile layout can use it (a gap between obstacles at a tile corner, a strip along a tile edge), so the export made that bit unwalkable. Harmless where nobody needs to pass: a sliver beside a wall, a corner behind rocks. Where players should get through, move or widen the gap, away from tile corners and edges; if it cut a way off, routes through it show as red too.`,
                      ),
                  ]
                : []),
            ...(winding
                ? [
                      p('warn', `● ${winding} tile(s) too winding: orange markers.`),
                      explain(
                          `NWN searches inside each tile with a time limit. Ground that twists within one tile (U-bends, zigzags, many small pockets) can take too long, so creatures there sometimes give up or go the long way. Usually it still works; if creatures misbehave there, straighten or widen the passages in that tile.`,
                      ),
                  ]
                : []),
            ...(bridges.length
                ? [
                      p(
                          'warn',
                          `● ${bridges.length} bridge${bridges.length > 1 ? 's' : ''} creatures can't walk across: orange markers on ${bridges.length > 1 ? 'them' : 'it'}.`,
                      ),
                      explain(bridges[0].why ?? "The game's pathfinding can't walk this bridge from one bank to the other."),
                  ]
                : []),
            ...unwalked.map(w => {
                const use = reportActions.useSurfaceRow;
                const row = (w.rows ?? []).find(x => x.row === w.suggest);
                return el(
                    'p',
                    { className: 'bad' },
                    `● ${w.why}. `,
                    row && use
                        ? el('button', {
                              type: 'button',
                              className: 'use-row',
                              textContent: `Use row ${row.row} (${row.label})`,
                              title: "Sets Export's surface row for walked deep water to this one (Undo takes it back); check paths again to see",
                              onclick: () => use(row.row),
                          })
                        : null,
                );
            }),
            ...others.map(w => p('warn', `● ${w.why ?? String(w.kind).replaceAll('_', ' ')}`)),
            ...(r.missing_models?.length
                ? [
                      p(
                          'warn',
                          `● ${r.missing_models.length} model(s) the engine doesn't have (${r.missing_models.slice(0, 3).join(', ')}${r.missing_models.length > 3 ? ', …' : ''}): their placeables block nothing here${checkOnly ? '' : ' and the baked ones are left out of the tiles'}.`,
                      ),
                  ]
                : []),
            r.warnings.length &&
                !$('btnMarkers').classList.contains('active') &&
                p('note', 'The markers are hidden: Markers in the top bar (M) shows them.'),
            p('', `Walkable ground kept: ${(100 * r.coverage).toFixed(1)}%`),
            groundLine(r.ground, checkOnly),
            settingsLine(r.export_settings),
            ...originalLines(r.original, checkOnly),
            band > 0 &&
                p(
                    '',
                    `${band} object${band === 1 ? '' : 's'} on the band past the edge: scenery the game draws beyond the area (near ones as models, farther ones as pictures), casting shade and never in the way.`,
                ),
            ...(checkOnly
                ? [p('note', 'Nothing was exported: this only checks.')]
                : [
                      ...updated(r.updated, !!r.download),
                      r.added_to_module &&
                          el(
                              'p',
                              {},
                              'Added to module ',
                              el('b', { textContent: r.added_to_module.module }),
                              ` as area ${r.added_to_module.area}: link its entrances to the others there (Entrance tool, Leads to).`,
                          ),
                      r.download
                          ? el(
                                'p',
                                {},
                                'Downloaded ',
                                el('b', { textContent: r.download }),
                                ": its module goes in your NWN user folder's modules folder, its haks in hak (its README says where).",
                            )
                          : el(
                                'p',
                                {},
                                'Ready to play: ',
                                el('b', { textContent: r.name }),
                                ' is in your NWN modules list.',
                                el('br'),
                                el('code', { textContent: r.installed_module || r.module }),
                            ),
                      r.download &&
                          !r.shaders &&
                          p(
                              'warn',
                              "● Made without your game folder: the tiles' shaders are stand-ins, so the area doesn't draw right in the game. Export again to choose it.",
                          ),
                  ]),
        ].filter(Boolean),
    );
    $('report').hidden = false;
}

/** An imported area's original tiles (newer engines' `original`): how many stay the original tileset's own, and why not more. */
export function originalLines(o, checkOnly = false) {
    if (!o) return [];
    const tiles = n => `${n} tile${n === 1 ? '' : 's'}`;
    const lines = [
        el('p', {
            textContent: o.kept
                ? `Original tiles: ${tiles(o.kept)} ${checkOnly ? 'would stay' : 'stay'} ${o.tileset}'s own (as before, nothing in the hak); ${o.rebuilt} rebuilt where you changed them.`
                : `Original tiles: all ${tiles(o.rebuilt)} rebuilt.`,
        }),
    ];
    for (const n of o.notes ?? []) lines.push(el('p', { className: 'note', textContent: n }));
    return lines;
}

/** The report's line on how the ground where textures meet was drawn (newer engines say: `r.ground`), or null. */
export function groundLine(g, checkOnly = false) {
    if (!g?.drawn) return null;
    const tiles = n => `${n} tile${n === 1 ? '' : 's'}`;
    const count = n => (n != null ? ` (${tiles(n)})` : '');
    const how =
        g.drawn === 'blended'
            ? `blended by the game as it draws${count(g.blended_tiles)}`
            : `baked, a picture a tile${count(g.baked_tiles)}`;
    const kept = g.drawn === 'blended' && g.baked_tiles > 0 ? `; ${tiles(g.baked_tiles)} still baked (imported ground or a decal)` : '';
    const size = !checkOnly && g.hak_bytes > 0 ? `. Hak: ${(g.hak_bytes / 1024 / 1024).toFixed(1)} MB` : '';
    const small = g.smaller_download ? '; its pictures encoded for a smaller download' : '';
    return el('p', { textContent: `Ground where textures meet: ${how}${kept}${small}${size} (Export settings).` });
}

/** The report's line on the export settings not already said (newer engines' `export_settings`): those other than the
 *  defaults, and the debugging switches that overrode the area's choices; null when there are none. */
export function settingsLine(s) {
    if (!s) return null;
    const said = [];
    if (s.edge === 'none') said.push('no scenery past the edge');
    if (s.tiles === 'rebuild') said.push('every imported tile rebuilt');
    if (s.picture && s.picture !== 512) said.push(`ground pictures ${s.picture} px`);
    if (s.trees === 'baked') said.push('trees baked');
    const rows = [
        Number.isInteger(s.deep_water_surface) && s.deep_water_surface !== 17 && `surface row ${s.deep_water_surface}`,
        Number.isInteger(s.deep_water_short_surface) && `short swimmers' row ${s.deep_water_short_surface}`,
    ].filter(Boolean);
    const row = rows.length ? ` (${rows.join(', ')})` : '';
    if (s.deep_water === 'walkable') said.push(`deep water walkable${row}`);
    if (s.deep_water === 'swim') said.push(`deep water walked at swim depth${row}`);
    if (s.deep_water === 'dive') said.push(`deep water on a diving floor${row}`);
    if (s.fall_sounds === false) said.push('waterfalls silent');
    if (s.ceiling === false) said.push('no cave ceiling');
    else if (typeof s.ceiling_relief === 'number' && s.ceiling_relief !== 2) said.push(`cave ceiling relief ${s.ceiling_relief} m`);
    if (s.ceiling_textures?.length) said.push(`cave ceiling in ${s.ceiling_textures.join(', ')}`);
    const switches = s.switches?.length ? ` Debugging switches set: ${s.switches.join(', ')}, over the area's choices.` : '';
    if (!said.length && !switches) return null;
    const text = said.length ? `Export settings: ${said.join(', ')}.${switches}` : switches.trim();
    return el('p', { textContent: text });
}

// What happened to a module that was already installed (and maybe built on): its paragraphs.
// `download`: the export is a download (the page in the browser), so no module of the visitor's own was changed on disk.
function updated(u, download = false) {
    if (!u) return [];
    const p = (className, text) => el('p', { className, textContent: text });
    const out = [
        p(
            '',
            `Updated your module: new ground, everything you placed kept (${u.objects} object${u.objects === 1 ? '' : 's'}` +
                (u.ground_known
                    ? `, ${u.moved} moved up or down with the ground).`
                    : `; the last ground wasn't found, so none were raised or lowered).`),
        ),
    ];
    if (u.outside.length) {
        const where = u.outside
            .slice(0, 5)
            .map(o => `${o.tag || '(no tag)'} at ${o.at[0].toFixed(0)}, ${o.at[1].toFixed(0)}`)
            .join('; ');
        out.push(p('warn', `● ${u.outside.length} now outside the area: ${where}${u.outside.length > 5 ? '…' : ''}`));
    }
    if (u.placeables_added || u.placeables_removed)
        out.push(
            p(
                '',
                `Placeables: ${u.placeables_added} added, ${u.placeables_removed} removed; the others moved where you put them, keeping what the toolset gave them.`,
            ),
        );
    if (u.doors_added) out.push(p('', `${u.doors_added} new entrance door(s) added: link their transitions in the toolset.`));
    out.push(
        p(
            '',
            u.atmosphere ? 'Light and fog: set from the editor.' : 'Light and fog: unchanged in the editor, so the module keeps its own.',
        ),
        !download && p('note', 'Close the module in the toolset before exporting, or saving there will overwrite this update.'),
    );
    return out;
}

/** A problem in the report box: `title` says what failed, `msg` why. */
export function showError(msg, title) {
    remember(`${title}: ${msg}`);
    const p = el('p', { className: 'note' });
    p.append(reportLink(p, 'Report this'));
    $('reportBody').replaceChildren(el('h3', { className: 'bad', textContent: title }), el('p', { textContent: msg }), p);
    $('report').hidden = false;
}

/**
 * A link to the report page with a draft (problem.js); on a team server, a click opens the team's report dialog, or, without a
 * reports hub there, puts TEAM_WORDS in `place`.
 */
function reportLink(place, text) {
    const a = el('a', { href: REPORT_PAGE, target: '_blank', rel: 'noopener', textContent: text });
    a.onclick = e => {
        if (prepareLink(a, e)) return;
        if (context.reports) openTeamReport();
        else place.replaceChildren(TEAM_WORDS);
    };
    return a;
}

/** What the team dialog says of where a report goes. */
export const teamNote = project =>
    `Goes to the ${project ?? "server's"} team: it becomes a report you can follow on the website. Others can read the title and ` +
    'what you write; what is under “For the team only” stays with the team.';

/**
 * Report a problem on a team server: the dialog with a fresh draft (problem.js `teamDraft`), editable; Send hands it to the engine
 * and shows the report's number and link, or the engine's words for why it wasn't sent. Resolves once the dialog is open.
 */
export function openTeamReport(draft = teamDraft()) {
    const dlg = $('problemDialog');
    const facts = [
        ['Editor', draft.context.editor],
        ['Engine', draft.context.engine],
        ['Runs as', draft.context.platform],
        ['Area open', draft.context.area_name],
    ].filter(([, v]) => v);
    const errors = draft.context.errors ?? [];
    $('problemNote').textContent = teamNote(context.project);
    $('problemTitle').value = draft.title;
    $('problemText').value = draft.text;
    $('problemFacts').replaceChildren(...facts.map(([k, v]) => el('li', { textContent: `${k}: ${v}` })));
    $('problemErrorsLabel').hidden = !errors.length;
    $('problemErrors').checked = true;
    $('problemErrorsText').textContent = `The last ${errors.length === 1 ? 'error' : `${errors.length} errors`} the editor met`;
    $('problemErrorList').textContent = errors.join('\n');
    $('problemForm').hidden = false;
    $('problemError').hidden = true;
    $('problemSent').hidden = true;
    $('problemSend').hidden = false;
    $('problemSend').disabled = false;
    $('problemCancel').textContent = 'Cancel';
    $('problemSend').onclick = async () => {
        $('problemSend').disabled = true;
        $('problemError').hidden = true;
        const edited = { ...draft, title: $('problemTitle').value, text: $('problemText').value };
        try {
            const sent = await sendTeamReport(edited, $('problemErrors').checked);
            const words = el('span', { textContent: `Sent: report #${sent.id}` });
            $('problemSent').replaceChildren(words);
            if (sent.url) {
                words.textContent += '. ';
                $('problemSent').append(
                    el('a', { href: sent.url, target: '_blank', rel: 'noopener', textContent: 'Follow it on the website' }),
                );
            }
            $('problemSent').hidden = false;
            $('problemForm').hidden = true;
            $('problemSend').hidden = true;
            $('problemCancel').textContent = 'Close';
        } catch (e) {
            $('problemError').textContent = e.message;
            $('problemError').hidden = false;
            $('problemSend').disabled = false;
        }
    };
    dlg.showModal();
    $('problemTitle').focus();
}

/**
 * Wires the report box's close button, and Help > Report a problem…, which on a team server opens the team's report dialog, or
 * says where to report.
 */
export function initReport() {
    $('reportClose').onclick = () => {
        $('report').hidden = true;
    };
    const item = $('helpReport');
    item.onclick = e => {
        if (prepareLink(item, e)) return;
        if (context.reports) return openTeamReport();
        $('reportBody').replaceChildren(el('h3', { textContent: 'Report a problem' }), el('p', { textContent: TEAM_WORDS }));
        $('report').hidden = false;
    };
}
