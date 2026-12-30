import * as T from '../vendor/three.module.js';

const loader = new T.TextureLoader();
function texture(name, channel) {
    const url = new URL(`./textures/${name}_${channel}.webp`, import.meta.url);
    const map = loader.load(url.href);
    if (channel === 'Color') map.colorSpace = T.SRGBColorSpace;
    map.wrapS = map.wrapT = T.RepeatWrapping;
    map.anisotropy = 4;
    return map;
}

function material(name, relief, metal = false) {
    return new T.MeshStandardMaterial({
        map: texture(name, 'Color'),
        normalMap: texture(name, 'NormalGL'),
        normalScale: new T.Vector2(relief, relief),
        roughnessMap: texture(name, 'Roughness'),
        metalnessMap: metal ? texture(name, 'Metalness') : null,
        metalness: metal ? .62 : 0,
    });
}

// Box instances share a metre-based projection across adjacent surfaces.
function tiled(surface, metres, joints = false) {
    surface.customProgramCacheKey = () => 'tile-' + metres + '-' + joints;
    surface.onBeforeCompile = shader => {
        shader.vertexShader = shader.vertexShader.replace('#include <uv_vertex>', `
            #include <uv_vertex>
            vec3 p = (instanceMatrix * vec4(position, 1.)).xyz;
            vec2 tileUV = abs(normal.y) > .5 ? p.xz : vec2(abs(normal.x) > .5 ? p.z : p.x, p.y);
            vMapUv = tileUV / ${metres.toFixed(2)};
            vNormalMapUv = vRoughnessMapUv = vMapUv;
            #ifdef USE_METALNESSMAP
                vMetalnessMapUv = vMapUv;
            #endif
        `);
        if (joints) shader.fragmentShader = shader.fragmentShader.replace('#include <map_fragment>', `
            #include <map_fragment>
            vec2 joint = abs(fract(vMapUv * 4. + .5) - .5);
            float aa = max(.001, length(fwidth(vMapUv)) * 2.);
            diffuseColor.rgb *= mix(.5, 1., smoothstep(.003-aa, .003+aa, min(joint.x, joint.y)));
        `);
    };
    return surface;
}

export const asphalt = material('street_asphalt', .55);
export const sidewalk = tiled(material('sidewalk_concrete', .6), 6, true);
export const masonryWall = tiled(material('wall_brick', .85), 3.2);
export const steel = tiled(material('metal_rusty_paint', .55, true), 2);
