// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Moss on a dry-stone wall's stones, drawn over their texture as the game's shader draws it (the engine's shared.rs, patch_moss:
// the same numbers): as much as `aMoss` says at each corner (0 to 1), laid on by the place in the area, its edge broken up into tufts by the moss's own light and
// dark, the stone beside it damp.

/** The game's moss texture (the engine's wall.rs MOSS). */
export const MOSS_TEXTURE = 'tdm01_moss01';

/** Draws moss texture `moss` on `material` (a textured one), where its mesh's `aMoss` says. `sizeY`: the area's (m). */
export function mossy(material, moss, sizeY) {
    material.onBeforeCompile = shader => {
        shader.uniforms.uMoss = { value: moss };
        shader.uniforms.uMossY = { value: sizeY };
        shader.vertexShader = shader.vertexShader
            .replace(
                '#include <common>',
                '#include <common>\nattribute float aMoss;\nuniform float uMossY;\nvarying float vMoss;\nvarying vec3 vMossAt;\nvarying vec3 vMossUp;',
            )
            .replace(
                '#include <begin_vertex>',
                '#include <begin_vertex>\nvMoss = aMoss;\nvMossAt = vec3(position.x, uMossY - position.z, position.y);\nvMossUp = normal.xzy;',
            );
        shader.fragmentShader = shader.fragmentShader
            .replace(
                '#include <common>',
                '#include <common>\nuniform sampler2D uMoss;\nvarying float vMoss;\nvarying vec3 vMossAt;\nvarying vec3 vMossUp;\n#define MOSS(m, b) (texture2D(uMoss, vMossAt.yz * m, b).rgb * w.x + texture2D(uMoss, vMossAt.xz * m, b).rgb * w.y + texture2D(uMoss, vMossAt.xy * m, b).rgb * w.z)',
            )
            .replace(
                '#include <map_fragment>',
                `#include <map_fragment>
    if (vMoss > 0.0) {
        // (weighed as the game does, in the picture's own colours, not the light's)
        const vec3 grey = vec3(0.3, 0.59, 0.11);
        vec3 w = pow(abs(normalize(vMossUp)), vec3(4.0));
        w /= w.x + w.y + w.z;
        vec3 tuft = pow(MOSS(2.2, 0.0), vec3(1.0 / 2.2)), clump = pow(MOSS(0.55, 2.0), vec3(1.0 / 2.2));
        float over = vMoss * 1.35 - 0.15 - (0.5 + (dot(tuft, grey) - 0.285) * 0.9 + (dot(clump, grey) - 0.285) * 4.5);
        diffuseColor.rgb *= pow(1.0 - 0.35 * smoothstep(-0.25, 0.1, over), 2.2);
        diffuseColor.rgb = mix(diffuseColor.rgb, pow(tuft * vec3(0.92, 0.98, 0.85), vec3(2.2)), smoothstep(-0.02, 0.14, over));
    }`,
            );
    };
    material.customProgramCacheKey = () => 'mossy';
    return material;
}
