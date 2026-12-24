// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Moss on a dry-stone wall's stones and the soil splashed up its foot, drawn over their texture as the game's shader draws them (the
// engine's shared.rs, patch_moss: the same numbers). The soil: `aSoil`, how much its foot has there and the height (m) over the ground. The moss: as much as `aMoss` says at each corner (0 to 1; less than 0 is rust), laid on by the place in the area, its edge broken up into tufts by the moss's own light and
// dark, the stone beside it damp.

/** The game's moss texture (the engine's wall.rs MOSS). */
export const MOSS_TEXTURE = 'tdm01_moss01';

/** Draws moss texture `moss` and soil on `material` (a textured one), where its mesh's `aMoss` and `aSoil` say. `sizeY`: the area's (m). */
export function mossy(material, moss, sizeY) {
    material.onBeforeCompile = shader => {
        shader.uniforms.uMoss = { value: moss };
        shader.uniforms.uMossY = { value: sizeY };
        shader.vertexShader = shader.vertexShader
            .replace(
                '#include <common>',
                '#include <common>\nattribute float aMoss;\nattribute vec2 aSoil;\nuniform float uMossY;\nvarying float vMoss;\nvarying vec2 vSoil;\nvarying vec3 vMossAt;\nvarying vec3 vMossUp;',
            )
            .replace(
                '#include <begin_vertex>',
                '#include <begin_vertex>\nvMoss = aMoss;\nvSoil = aSoil;\nvMossAt = vec3(position.x, uMossY - position.z, position.y);\nvMossUp = normal.xzy;',
            );
        shader.fragmentShader = shader.fragmentShader
            .replace(
                '#include <common>',
                '#include <common>\nuniform sampler2D uMoss;\nvarying float vMoss;\nvarying vec2 vSoil;\nvarying vec3 vMossAt;\nvarying vec3 vMossUp;\n#define MOSS(m, b) (texture2D(uMoss, vMossAt.yz * m, b).rgb * w.x + texture2D(uMoss, vMossAt.xz * m, b).rgb * w.y + texture2D(uMoss, vMossAt.xy * m, b).rgb * w.z)',
            )
            .replace(
                '#include <map_fragment>',
                `#include <map_fragment>
    float soil = vSoil.x * (1.0 - smoothstep(0.0, 0.14 + 0.34 * vSoil.x, vSoil.y));
    diffuseColor.rgb *= pow(mix(vec3(1.0), vec3(0.52, 0.39, 0.27), clamp(soil, 0.0, 1.0)), vec3(2.2));
    if (vMoss != 0.0) {
        // (weighed as the game does, in the picture's own colours, not the light's)
        const vec3 grey = vec3(0.3, 0.59, 0.11);
        vec3 w = pow(abs(normalize(vMossUp)), vec3(4.0));
        w /= w.x + w.y + w.z;
        vec3 tuft = pow(MOSS(2.2, 0.0), vec3(1.0 / 2.2)), clump = pow(MOSS(0.55, 2.0), vec3(1.0 / 2.2));
        float over = abs(vMoss) * 1.35 - 0.15 - (0.5 + (dot(tuft, grey) - 0.285) * 0.9 + (dot(clump, grey) - 0.285) * 4.5);
        diffuseColor.rgb *= pow(1.0 - 0.35 * smoothstep(-0.25, 0.1, over), 2.2);
        // (a little rust stains what it has run down)
        diffuseColor.rgb *= pow(mix(vec3(1.0), vec3(0.74, 0.53, 0.37), clamp(-1.6 * vMoss, 0.0, 1.0)), vec3(2.2));
        // (less than 0: rust, on an iron fence)
        vec3 grown = vMoss > 0.0 ? tuft * vec3(0.92, 0.98, 0.85) : vec3(0.27, 0.178, 0.118) * (0.45 + 1.9 * dot(tuft, grey));
        diffuseColor.rgb = mix(diffuseColor.rgb, pow(grown, vec3(2.2)), smoothstep(-0.02, 0.14, over));
    }`,
            );
    };
    material.customProgramCacheKey = () => 'mossy';
    return material;
}
