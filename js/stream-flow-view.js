// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

import * as THREE from 'three';
import { itemShown } from './layers.js';
import { flowOfStream } from './stream-flow-tool.js';

const COLORS = { water: [0x125a91, 0x41d8f2], lava: [0x8f2012, 0xffaf24], mud: [0x51301c, 0xb88651] };

export class StreamFlowView {
    constructor(scene) {
        this.group = new THREE.Group();
        this.group.name = 'Directional Stream previews';
        this.time = { value: 0 };
        this.draft = null;
        scene.add(this.group);
    }

    setDraft(curve, area) {
        // Only the currently visited area's draft may appear.
        this.draft = curve ? { curve, area } : null;
        this.curves = null;
    }

    frame(area, version, time) {
        this.time.value = time;
        if (this.area === area && this.curves === area?.curves && this.layers === area?.layers && this.version === version) return;
        this.area = area;
        this.curves = area?.curves;
        this.layers = area?.layers;
        this.version = version;
        for (const mesh of this.group.children.slice()) {
            this.group.remove(mesh);
            mesh.geometry.dispose();
            mesh.material.dispose();
        }
        if (!area) return;
        const draft = this.draft?.area === area ? this.draft.curve : null;
        for (const curve of this.curves) {
            if (curve.flow && curve.id !== draft?.id && itemShown(area, 'curve:' + curve.id)) this.draw(area, curve);
        }
        if (draft) this.draw(area, draft);
    }

    draw(area, curve) {
        const result = flowOfStream(area, curve);
        if (!result) return;
        const { plan, nodes, width } = result;
        const [body, streak] = COLORS[plan.material];
        const position = [], uv = [], motion = [];
        const vertex = (x, y, u, v, speed, foam, flat) => {
            x = Math.min(area.sizeX, Math.max(0, x));
            y = Math.min(area.sizeY, Math.max(0, y));
            position.push(x, (flat ?? area.heightAt(x, y)) + 0.14, area.sizeY - y);
            uv.push(u, v);
            motion.push(speed, foam);
        };
        let distance = 0;
        for (const r of [...plan.reaches].sort((a, b) => Number(a.id) - Number(b.id))) {
            const a = nodes[Number(r.from)], b = nodes[Number(r.to)];
            if (r.rate > 0) {
                const dx = (b.y - a.y) / r.length * r.width * 0.38;
                const dy = (a.x - b.x) / r.length * r.width * 0.38;
                // Preview rate throttles the visible motion; an eligible dry reach is not rendered.
                const speed = r.speed * Math.max(0.18, Math.min(1, Math.sqrt(r.rate / r.capacity)));
                const foam = r.state === 'rapids' ? 1 : 0;
                for (const [p, side, at] of [[a, -1, distance], [a, 1, distance], [b, -1, distance + r.length],
                    [b, -1, distance + r.length], [a, 1, distance], [b, 1, distance + r.length]]) {
                    vertex(p.x + dx * side, p.y + dy * side, at, (side + 1) / 2, speed, foam);
                }
            }
            distance += r.length;
        }
        if (position.length) {
            const geometry = new THREE.BufferGeometry();
            geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
            geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
            geometry.setAttribute('motion', new THREE.Float32BufferAttribute(motion, 2));
            const material = new THREE.ShaderMaterial({
                side: THREE.DoubleSide,
                uniforms: { time: this.time, body: { value: new THREE.Color(body) }, streak: { value: new THREE.Color(streak) } },
                vertexShader: `
                    attribute vec2 motion;
                    varying vec2 coord;
                    varying vec2 flow;
                    void main() {
                        coord = uv;
                        flow = motion;
                        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
                    }
                `,
                fragmentShader: `
                    uniform float time;
                    uniform vec3 body, streak;
                    varying vec2 coord, flow;
                    void main() {
                        float p = coord.x - time * flow.x;
                        float a = sin(9.0 * p + 21.0 * coord.y + 1.3 * sin(5.0 * coord.y));
                        float b = sin(3.2 * p - 43.0 * coord.y);
                        vec3 ink = mix(body, streak, 0.18 + 0.52 * smoothstep(0.08, 0.95, a * b));
                        ink = mix(ink, vec3(0.83, 0.96, 1.0), flow.y * smoothstep(0.56, 0.92, a * b));
                        gl_FragColor = vec4(ink, 1.0);
                        #include <colorspace_fragment>
                    }
                `,
            });
            this.group.add(new THREE.Mesh(geometry, material));
        }
        // These are stationary outcome markers, not hydrodynamic surface / volume simulations.
        const sinkMarkers = plan.sinks.filter(s => s.state === 'pool' || s.state === 'captured');
        // Nearby limited reaches may each accumulate discharge; one marker per position.
        for (const s of sinkMarkers) {
            const drain = s.state === 'captured';
            const radius = Math.min(width * (drain ? 0.30 : 0.43), 1.8);
            const geometry = new THREE.CircleGeometry(radius, 22);
            geometry.rotateX(-Math.PI / 2);
            const material = new THREE.MeshBasicMaterial({ color: drain ? 0x211d1b : body, side: THREE.DoubleSide });
            const mesh = new THREE.Mesh(geometry, material);
            mesh.position.set(s.x, s.z + 0.23, area.sizeY - s.y);
            this.group.add(mesh);
            if (drain) {
                const geometry = new THREE.RingGeometry(radius * 0.77, radius, 22);
                geometry.rotateX(-Math.PI / 2);
                const material = new THREE.MeshBasicMaterial({ color: streak, side: THREE.DoubleSide });
                const rim = new THREE.Mesh(geometry, material);
                rim.position.set(s.x, s.z + 0.24, area.sizeY - s.y);
                this.group.add(rim);
            }
        }
    }
}
