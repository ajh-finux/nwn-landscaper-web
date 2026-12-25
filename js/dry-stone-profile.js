// SPDX-License-Identifier: MIT
import { END_POST_CHOICE, planDryStoneTapers, validateDryStoneTerminations } from './dry-stone-tapers.js';
import { dryStoneGateSettings } from './dry-stone-gate-insert.js';
import { attachedWallFeatures, validateWallFeatures } from './dry-stone-features.js';
import { dryStoneFeaturePlacement } from './wall-accessories.js';
import { DRY_STONE_CORNER_RADIUS, dryStoneAngledShape, dryStoneShapeGuide } from './dry-stone-shapes.js';
import { validateDryStoneGuide } from './dry-stone-path.js';
import { degradationAmounts } from './dry-stone-weather.js';
export const DRY_STONE = Object.freeze({ version: 'finux-wall-e04.1', exposedHeightFt: 4, sloppyBuilding: 12, deterioration: 0, seed: 4217, copingStyle: 'broad', degradationModel: 'weather-first', overgrowth: 0, cornerRadius: 0 });
export function dryStoneSettings(input, defaultRadius = DRY_STONE_CORNER_RADIUS) {
    if (!input || typeof input !== 'object' || Array.isArray(input) ||
        Object.keys(input).some(k => !Object.hasOwn(DRY_STONE, k) && !['gate','features','terminations'].includes(k))) throw new Error('Invalid dry-stone settings.');
    const p = { ...DRY_STONE, cornerRadius: defaultRadius, ...(input.deterioration>0 && input.degradationModel===undefined && {degradationModel:'legacy-structure'}), ...input };
    if (!Number.isFinite(p.cornerRadius) || p.cornerRadius < 0) throw new Error('Invalid dry-stone corner radius.');
    if (p.version !== DRY_STONE.version || ![2, 3, 4, 6].includes(p.exposedHeightFt) || ![p.sloppyBuilding, p.deterioration, p.overgrowth].every(n => Number.isFinite(n) && n >= 0 && n <= 100) ||
        !['weather-first','legacy-structure'].includes(p.degradationModel) || !['broad', 'thin-pointed'].includes(p.copingStyle) || !Number.isInteger(p.seed) || p.seed < 0 || p.seed > 4294967295) throw new Error('Invalid dry-stone settings.');
    if (input.gate !== undefined && input.features !== undefined) throw new Error('Use one wall feature representation.');
    if (input.gate !== undefined) p.gate = dryStoneGateSettings(input.gate);
    if (input.features !== undefined) {
        p.features = validateWallFeatures(input.features);
        if(!p.features.length)delete p.features;
    }
    if (input.terminations !== undefined) {
        p.terminations = validateDryStoneTerminations(input.terminations);
        if(!p.terminations.length)delete p.terminations;
    }
    return p;
}
// Add one preview course at the common world origin. Keep opening checks and
// terrain clipping in the actual worker, including the new branch's footprint.
export function appendDryStonePreviewStub(area, request, stub, spacing) {
    const extra=dryStoneRequest(area,stub.anchors,false,stub.profile.dryStone,stub.id,spacing,stub.shapePreset,{compactTaper:!!stub.junctionStubOf});
    const dx=extra.origin[0]-request.origin[0], dy=extra.origin[1]-request.origin[1];
    const move=([x,y])=>[x+dx,y+dy];
    const part={...extra.spec,points:extra.spec.points.map(move),heightAnchor:move(extra.spec.heightAnchor)};
    const a=request.terrain,b=extra.terrain;
    const lowX=Math.min(a.lowX,b.lowX),lowY=Math.min(a.lowY,b.lowY);
    const nx=Math.max(a.lowX+a.nx,b.lowX+b.nx)-lowX,ny=Math.max(a.lowY+a.ny,b.lowY+b.ny)-lowY;
    const values=new Float32Array(nx*ny);
    for(let j=0;j<ny;j++)values.set(area.heights.subarray((j+lowY)*area.nx+lowX,(j+lowY)*area.nx+lowX+nx),j*nx);
    const shifted=(extra.posts??[]).map(post=>({...post,tip:move(post.tip)}));
    return {...request,terrain:{...a,lowX,lowY,nx,ny,values},courses:[...(request.courses??[request.spec]),part],
        ...((request.posts?.length||shifted.length)?{posts:[...(request.posts??[]),...shifted]}:{})};
}
export function dryStoneRequest(area, points, closed, profile, featureId, spacing, shapePreset, {compactTaper=false}={}) {
    if (points.length < (closed ? 3 : 2) || points.length > 20)
        throw new Error(closed ? 'A closed dry-stone wall needs 3–20 points.' : 'An open dry-stone wall needs 2–20 points.');
    const settings = dryStoneSettings(profile);
    const terminalPlan = planDryStoneTapers(points,closed,shapePreset,settings,{compact:compactTaper});
    const insertion = attachedWallFeatures(settings).length ? dryStoneFeaturePlacement(area,{anchors:points,closed,shapePreset,profile:{dryStone:settings}}) : null;
    const guide = insertion ? null : dryStoneShapeGuide(points, closed, shapePreset, settings.cornerRadius);
    const sharp = points.length > 2 && (guide || insertion) && settings.cornerRadius === 0 && dryStoneAngledShape(shapePreset);
    if (sharp && guide) validateDryStoneGuide({ samples: guide.map(([x,y]) => ({x,y})), closed });
    // E04 requires three samples. For an ordinary straight open course,
    // interpolate a midpoint for the solver only; never add a saved anchor.
    if (points.length === 2) {
        const [a,b] = points;
        points = [a,{x:(a.x+b.x)/2,y:(a.y+b.y)/2},b];
    }
    const origin = [points[0].x, points[0].y], pad = 5;
    const boundsPoints = insertion ? [...insertion.path.samples,...insertion.courses.flat()] : guide ? guide.map(([x,y])=>({x,y})) : points;
    const lowX = Math.max(0, Math.floor((Math.min(...boundsPoints.map(p => p.x)) - pad) / spacing));
    const lowY = Math.max(0, Math.floor((Math.min(...boundsPoints.map(p => p.y)) - pad) / spacing));
    const highX = Math.min(area.nx - 1, Math.ceil((Math.max(...boundsPoints.map(p => p.x)) + pad) / spacing));
    const highY = Math.min(area.ny - 1, Math.ceil((Math.max(...boundsPoints.map(p => p.y)) + pad) / spacing));
    const nx = highX - lowX + 1, ny = highY - lowY + 1;
    if (nx < 2 || ny < 2) throw new Error('Dry-stone preview needs surveyed terrain.');
    const values = new Float32Array(nx * ny);
    for (let j = 0; j < ny; j++) values.set(area.heights.subarray((j + lowY) * area.nx + lowX, (j + lowY) * area.nx + lowX + nx), j * nx);
    const terrain = { nx, ny, spacing, lowX, lowY, sizeX: area.sizeX, sizeY: area.sizeY, values };
    const {appearance,structural}=degradationAmounts(settings.deterioration,settings.degradationModel);
    const spec = { schema: 'finux.dry-stone-wall/v1', featureId,
        points: points.map(({x,y}) => [x-origin[0],y-origin[1]]), closed, heightAnchor: [0,0],
        ...(sharp && { sharpJoints: true }),
        followTerrain: true, ...settings, deterioration:structural,
        ...(guide?{pathPoints:guide.map(([x,y])=>[x-origin[0],y-origin[1]])}:{}) };
    const local=p=>[p.x-origin[0],p.y-origin[1]];
    const courses=insertion?.courses.map((path,i)=>{
        const a=path[0],b=path.at(-1),mid=path.length>2?path[Math.floor(path.length/2)]:{x:(a.x+b.x)/2,y:(a.y+b.y)/2};
        const [left]=insertion.courseGates[i];
        return {...spec,featureId:featureId+':part'+i,closed:false,
            heightAnchor:local(left ? path[0] : path.at(-1)),
            points:sharp ? path.map(local) : [local(a),local(mid),local(b)],
            ...(insertion.path.samples.length>2?{pathPoints:path.map(local)}:{})};
    });
    const openings=insertion?.features.map(f=>({centre:local(f.centre),bearing:f.bearing,half:f.clearHalf,back:f.bounds[1],front:f.bounds[3]}));
    const terminals=terminalPlan.map(t=>({...t,tip:[t.tip[0]-origin[0],t.tip[1]-origin[1]]}));
    const tapers=terminals.filter(t=>t.choice!==END_POST_CHOICE), posts=terminals.filter(t=>t.choice===END_POST_CHOICE);
    delete spec.terminations;
    for(const course of courses??[])delete course.terminations;
    return { spec, terrain, origin, appearance, overgrowth:settings.overgrowth/100, ...(tapers.length?{tapers}:{}), ...(posts.length?{posts}:{}), ...(courses?{courses,openings,featureRelief:Math.max(...insertion.features.map(f=>f.relief))}: {}) };
}
