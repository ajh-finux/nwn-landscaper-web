// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

import * as THREE from 'three';
import { channelRadius, pullEnd } from './reshape.js';

export function reshapeHandle(ctx, send) {
    let drag = null,
        line = null;
    function clear() {
        if (line) {
            ctx.view.scene.remove(line);
            line.geometry.dispose();
            line.material.dispose();
            line = null;
        }
        drag = null;
    }
    function preview(p) {
        const { from, radius, area } = drag;
        drag.to = pullEnd(from, p, radius);
        const { to } = drag;
        const points = [];
        const point = (x, y) => points.push(new THREE.Vector3(x, area.heightAt(x, y) + 0.2, area.sizeY - y));
        for (let i = 0; i < 48; i++) {
            for (const angle of [i, i + 1]) {
                const t = (Math.PI * angle) / 24;
                point(from.x + radius * Math.cos(t), from.y + radius * Math.sin(t));
            }
        }
        point(from.x, from.y);
        point(to.x, to.y);
        for (const { x, y } of [from, to]) {
            point(x - 0.5, y);
            point(x + 0.5, y);
            point(x, y - 0.5);
            point(x, y + 0.5);
        }
        line.geometry.setFromPoints(points);
        line.geometry.computeBoundingSphere();
    }
    return {
        down(p, tool, radius, revision) {
            clear();
            if (tool === 'pullStream') {
                const area = ctx.area(),
                    { i, j } = area.sampleAt(p.x, p.y);
                const body = area.bodyAt(i, j);
                if (!body) throw new Error('Choose flooded ground in the channel');
                radius = channelRadius(body, p, radius);
                if (radius < 1) throw new Error('Pick a handle farther inside this water tile');
            }
            drag = { from: { x: p.x, y: p.y }, area: ctx.area(), tool, radius, revision };
            line = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: 0xffcf67, depthTest: false }));
            line.renderOrder = 4;
            ctx.view.scene.add(line);
            preview(p);
        },
        move(p) {
            if (drag && p) preview(p);
        },
        up() {
            if (!drag) return;
            const { area, from, to, tool, radius, revision } = drag;
            clear();
            if (area === ctx.area() && tool === ctx.tool() && Math.hypot(to.x - from.x, to.y - from.y) > 0.15)
                send({ type: 'brush', tool, from, to, radius, revision });
        },
        clear,
        get active() {
            return !!drag;
        },
    };
}
