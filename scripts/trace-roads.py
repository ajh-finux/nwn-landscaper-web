#!/usr/bin/env python3
# SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
# SPDX-License-Identifier: MIT
"""Offline exact-footprint road adoption. Never writes the input map or imports.

Requires NumPy, Pillow, SciPy and scikit-image. See docs/ROAD-CONVERSION.md.
"""
import argparse
import base64
import hashlib
import json
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage as ndi
from scipy.spatial import cKDTree
from skimage.morphology import skeletonize

SPACING = .625
NEIGHBOURS = [(dy, dx) for dy in (-1, 0, 1) for dx in (-1, 0, 1) if dx or dy]

def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()

def runs(indices, under, owned=None):
    result = []
    for key in sorted(map(int, indices)):
        tail = result[-1] if result else None
        material = int(owned.flat[key]) if owned is not None else None
        if tail and tail[0] + tail[1] == key and (owned is None or tail[3] == material):
            tail[1] += 1
        else:
            result.append([key, 1, under] + ([material] if owned is not None else []))
    return result

def graph(mask):
    """Collapse neighbouring junction pixels, then follow each graph edge once."""
    skeleton = skeletonize(mask)
    pixels = {(int(y), int(x)) for y, x in zip(*np.nonzero(skeleton))}
    def neighbours(p):
        y, x = p
        found = [(y+dy, x+dx) for dy, dx in NEIGHBOURS if (y+dy, x+dx) in pixels]
        # Do not add a diagonal shortcut across an existing orthogonal corner.
        return sorted(q for q in found if q[0] == y or q[1] == x or
                      ((y, q[1]) not in pixels and (q[0], x) not in pixels))
    links = {p: neighbours(p) for p in pixels}
    special = {p for p in pixels if len(links[p]) != 2}
    # Skeleton stair steps can separate one physical junction into tiny cycles.
    # Absorb its immediate neighbours into one node; distant endpoints stay apart.
    junctions = {p for p in pixels if len(links[p]) > 2}
    special |= {q for p in junctions for q in links[p]}
    nodes, membership = [], {}
    while special:
        pending, cluster = [min(special)], []
        special.remove(pending[0])
        while pending:
            p = pending.pop(); cluster.append(p)
            for q in links[p]:
                if q in special:
                    special.remove(q); pending.append(q)
        node = len(nodes)
        for p in cluster: membership[p] = node
        centre = np.mean(cluster, axis=0)
        nodes.append({'pixels': cluster, 'point': centre.tolist()})
    visited, paths = set(), []
    edge = lambda a, b: tuple(sorted((a, b)))
    def walk(start, nxt, origin):
        line, previous, current = [start], start, nxt
        visited.add(edge(start, nxt))
        while current not in membership:
            line.append(current)
            choices = [q for q in links[current] if q != previous]
            if not choices: break
            following = choices[0]; visited.add(edge(current, following))
            previous, current = current, following
            if current == start: break
        line.append(current)
        target = membership.get(current)
        if origin is not None: line[0] = nodes[origin]['point']
        if target is not None: line[-1] = nodes[target]['point']
        if len(line) > 1: paths.append({'from': origin, 'to': target, 'pixels': line})
    for p, node in sorted(membership.items()):
        for q in links[p]:
            if membership.get(q) == node or edge(p, q) in visited: continue
            walk(p, q, node)
    for p in sorted(pixels):
        for q in links[p]:
            if edge(p, q) not in visited and p not in membership: walk(p, q, None)
    return nodes, paths, skeleton

def simplify(points, tolerance=1.0):
    """Ramer–Douglas–Peucker, in grid samples."""
    points = np.asarray(points, float)
    if len(points) < 3: return points
    delta = points[-1] - points[0]
    den = np.dot(delta, delta)
    t = np.clip((points-points[0]) @ delta / den, 0, 1) if den else np.zeros(len(points))
    d = np.linalg.norm(points-(points[0]+t[:, None]*delta), axis=1)
    pivot = int(np.argmax(d))
    if d[pivot] <= tolerance: return points[[0, -1]]
    return np.concatenate([simplify(points[:pivot+1], tolerance)[:-1], simplify(points[pivot:], tolerance)])

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--area', type=Path, required=True)
    parser.add_argument('--import-dir', type=Path, required=True)
    parser.add_argument('--output-dir', type=Path, required=True)
    parser.add_argument('--clean-texture', default='@import:hrafnvik_meadow')
    parser.add_argument('--road-texture', default='@import:hrafnvik_cobble')
    parser.add_argument('--source-textures', nargs='+', default=['tcm02_cobble01','ttr01_road01','ttr01_road02','ttr01_road03'])
    parser.add_argument('--collar', type=float, default=1.25)
    parser.add_argument('--dirt-source-textures', nargs='*', default=['ttr01_dirt03'])
    parser.add_argument('--dirt-texture', default='@import:hrafnvik_road')
    parser.add_argument('--pad-radius', type=float, default=3.125)
    args = parser.parse_args()
    a = json.loads(args.area.read_text()); head = json.loads((args.import_dir/'pick.json').read_text())
    nx, ny = a['tiles']*16+1, a.get('tilesY',a['tiles'])*16+1
    materials = np.frombuffer(base64.b64decode(a['materials']),np.uint8).reshape(ny,nx)
    pick = np.frombuffer((args.import_dir/'pick.bin').read_bytes(),np.uint8).reshape(head['height'],head['width'])
    cobble_native = np.isin(pick,[i+1 for i,n in enumerate(head['names']) if n in args.source_textures])
    dirt_native = np.isin(pick,[i+1 for i,n in enumerate(head['names']) if n in args.dirt_source_textures])
    native = cobble_native | dirt_native
    metres = 10/head['per']
    # A material vertex affects adjacent triangles. Include every native road pixel
    # within the conservative collar so neighbouring imported vertices cannot leak
    # the old baked road into the revealed clean ground.
    pad = int(np.ceil(args.collar/metres))
    near = ndi.maximum_filter(native, size=2*pad+1, mode='constant')
    xs = np.minimum((np.arange(nx)*SPACING/metres).astype(int),head['width']-1)
    ys = np.minimum((np.arange(ny)*SPACING/metres).astype(int),head['height']-1)
    imported = np.array([n.startswith('@import:') and n != args.clean_texture for n in a['palette']])[materials]
    cobble = np.array([n == 'floorCobble' for n in a['palette']])[materials]
    source_road = native[np.ix_(ys,xs)]
    visible = (source_road & imported) | cobble
    dirt_samples = dirt_native[np.ix_(ys,xs)] & imported
    # Broad squares, workyards and building aprons are independent ground patches,
    # not roads. Opening finds broad interiors; the bounded expansion recovers
    # their corners and stops each traced street before the pad boundary.
    radius = int(np.ceil(args.pad_radius/SPACING))
    yy,xx = np.mgrid[-radius:radius+1,-radius:radius+1]
    opened = ndi.binary_opening(visible, structure=xx*xx+yy*yy <= radius*radius)
    protected = visible & (ndi.distance_transform_edt(~opened)*SPACING <= args.pad_radius)
    excluded, excluded_count = ndi.label(protected, structure=np.ones((3,3)))
    pads = []
    for label in range(1,excluded_count+1):
        yy0,xx0 = np.nonzero(excluded == label)
        pads.append({'bounds_metres':[float(xx0.min()*SPACING),float(yy0.min()*SPACING),float(xx0.max()*SPACING),float(yy0.max()*SPACING)],
                     'samples':len(xx0),'area_square_metres':round(len(xx0)*SPACING*SPACING,2)})
    visible &= ~protected
    clean_mask = (near[np.ix_(ys,xs)] | cobble) & ~ndi.binary_dilation(protected,iterations=1)
    clean_index = a['palette'].index(args.clean_texture)
    owned_mask = clean_mask & (imported | cobble)
    # Human curve ownership always wins, including same-colour paint and erased
    # road branches. Rebase their underneath road without adopting their pixels.
    human = np.zeros(materials.size,bool)
    for curve in a.get('paintCurves',[]):
        for start,count,*_ in curve['runs']: human[start:start+count] = True
    owned_mask &= ~human.reshape(materials.shape)
    nodes, paths, skeleton = graph(visible)
    distance = ndi.distance_transform_edt(visible)*SPACING
    paths = [p for p in paths if len(p['pixels']) > 1]
    if not paths: raise ValueError('No roads found')
    # Split only for the editor anchor limit. Explicit zero handles preserve each
    # simplified polyline without overshoot, and are freely draggable afterward.
    pieces = []
    for path in paths:
        points = simplify(path['pixels'])
        # Complete a road that reaches the area border. Thinning may retract a
        # thick endpoint by a few pixels; a later width edit must keep the join.
        for endpoint in [0, -1]:
            y0,x0 = points[endpoint]
            if y0*SPACING <= 2.5 and visible[0,int(round(x0))]: points[endpoint,0] = 0
            elif (ny-1-y0)*SPACING <= 2.5 and visible[-1,int(round(x0))]: points[endpoint,0] = ny-1
            if x0*SPACING <= 2.5 and visible[int(round(y0)),0]: points[endpoint,1] = 0
            elif (nx-1-x0)*SPACING <= 2.5 and visible[int(round(y0)),-1]: points[endpoint,1] = nx-1
        for start in range(0,len(points)-1,47):
            selected = points[start:start+48]
            if len(selected) < 2: continue
            samples = np.asarray(path['pixels'],float)
            y,x = np.rint(samples).astype(int).T
            radius = float(np.clip(np.median(distance[y,x]),.5,25))
            texture = args.dirt_texture if np.count_nonzero(dirt_samples[y,x]) > len(y)/2 else args.road_texture
            pieces.append({**path,'points':selected.tolist(),'radius':round(radius,3),'texture':texture})
    if len(pieces)+len(a.get('paintCurves',[])) > 128: raise ValueError('Too many graph edges; inspect the source mask')
    # Nearest graph centreline partitions the complete footprint exactly once,
    # including junctions and broad public aprons. No imported-road sample is left
    # orphaned underneath the adopted network.
    centres, labels = [], []
    for label,piece in enumerate(pieces):
        centres.extend(piece['pixels']); labels.extend([label]*len(piece['pixels']))
    ys0,xs0 = np.nonzero(owned_mask)
    _, nearest = cKDTree(centres).query(np.column_stack([ys0,xs0]))
    owner = np.asarray(labels)[nearest]
    curves = []
    for label,piece in enumerate(pieces):
        indices = ys0[owner == label]*nx+xs0[owner == label]
        if not len(indices): continue
        curves.append({'id':f'road-adopt-{label:03d}','version':'adopted-'+digest(args.area)[:12],
            'anchors':[{'x':round(x*SPACING,5),'y':round(y*SPACING,5),'incoming':{'x':0,'y':0},'outgoing':{'x':0,'y':0}} for y,x in piece['points']],
            'name':f"{'Dirt' if piece['texture']==args.dirt_texture else 'Cobble'} {label+1} ({piece['points'][0][1]*SPACING:.0f},{piece['points'][0][0]*SPACING:.0f})–({piece['points'][-1][1]*SPACING:.0f},{piece['points'][-1][0]*SPACING:.0f})",
            'radius':piece['radius'],'strength':1,'texture':piece['texture'],
            'runs':runs(indices,clean_index,materials)})
    clean = runs(np.flatnonzero(clean_mask),clean_index)
    command = {'type':'brush','tool':'paint','radius':1,'strength':1,'conversion':{
        'palette':a['palette'],'textures':list(dict.fromkeys(c['texture'] for c in curves)), 'existing':a.get('paintCurves',[]),'clean':clean,'curves':curves}}
    out = args.output_dir; out.mkdir(parents=True,exist_ok=True)
    for name,value in [('command.json',command),('graph.json',{'nodes':nodes,'edges':pieces})]:
        (out/name).write_text(json.dumps(value,separators=(',',':'))+'\n')
    image = np.zeros((ny,nx,3),np.uint8); image[:]=[40,65,40]
    image[clean_mask]=[70,100,65]; image[protected]=[90,90,110]; image[visible]=[180,175,160]; image[skeleton]=[255,80,60]
    image[human.reshape(materials.shape)]=[40,200,90]
    picture = Image.fromarray(image[::-1]).resize((nx*2,ny*2)); draw = ImageDraw.Draw(picture)
    for curve in curves:
        p = curve['anchors'][len(curve['anchors'])//2]
        draw.text((p['x']/SPACING*2,(ny-1-p['y']/SPACING)*2),curve['id'].split('-')[-1],fill='white')
    picture.save(out/'review.png')
    report = {'source':str(args.area),'source_sha256':digest(args.area),'pick_sha256':digest(args.import_dir/'pick.bin'),
        'curves':len(curves),'nodes':len(nodes),'visible_road_samples':int(visible.sum()),'owned_samples':int(owned_mask.sum()),
        'clean_underlay_samples':int(clean_mask.sum()),'preserved_human_curve_samples':int(human.sum()),
        'excluded_ground_patches':pads,'dirt_visible_samples':int((visible & dirt_samples).sum()),
        'routes':[{'id':c['id'],'texture':c['texture'],'radius':c['radius'],'endpoints':[c['anchors'][0],c['anchors'][-1]],'owned_samples':sum(r[1] for r in c['runs'])} for c in curves],
        'initial_material_changes':0,'initial_height_changes':0,'collar_metres':args.collar,
        'warning':'Grey pads are excluded independent ground patches. Native dirt03 paths are provisional; review endpoints and width before live application. Initial materials remain byte-exact.',
        'command_bytes':(out/'command.json').stat().st_size}
    (out/'report.json').write_text(json.dumps(report,indent=2)+'\n'); print(json.dumps(report))

if __name__ == '__main__': main()
