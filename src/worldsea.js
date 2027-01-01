// Sample the terrain on the same grid used by the land mesh. The red
// channel tracks shallows and the green channel fades into uncharted sea.
export function seaMaterial(THREE, data, geometry, waterZ, fog) {
    const { widthSegments: nx, heightSegments: ny } = geometry.parameters;
    const pos = geometry.attributes.position;
    const pixels = new Uint8Array(pos.count * 4);
    for (let i = 0; i < pos.count; i++) {
        const height = pos.getZ(i) - waterZ;
        const distance = data.distanceToSite(data.cx + pos.getX(i), data.cy + pos.getY(i));
        pixels[4 * i] = 255 * Math.max(0, Math.min(1, 1 + height / 23));
        pixels[4 * i + 1] = 255 * Math.min(1, distance / 900);
    }
    const coast = new THREE.DataTexture(pixels, nx + 1, ny + 1);
    coast.minFilter = coast.magFilter = THREE.LinearFilter;
    coast.needsUpdate = true;
    const { palette, atmosphere } = data.world;
    const material = new THREE.ShaderMaterial({
        uniforms: {
            coast: { value: coast },
            center: { value: new THREE.Vector2(data.cx, data.cy) },
            span: { value: new THREE.Vector2(2 * data.halfW, -2 * data.halfH) },
            haze: { value: fog ? 1 : 0 },
            tint: { value: new THREE.Color(palette.water) },
            light: { value: ({ night: 0.19, dawn: 0.68, dusk: 0.48 })[atmosphere.time] ?? 1 },
            clock: { value: 0 },
        },
        vertexShader: `
            varying vec2 point;
            void main() {
                point = (modelMatrix * vec4(position, 1.)).xy;
                gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
            }`,
        fragmentShader: `
            varying vec2 point;
            uniform sampler2D coast;
            uniform vec2 center, span;
            uniform vec3 tint;
            uniform float light, haze, clock;
            float hash(vec2 p) {
                vec3 a = fract(p.xyx * vec3(.1031,.1030,.0973));
                a += dot(a, a.yzx + 33.33);
                return fract((a.x + a.y) * a.z);
            }
            float noise(vec2 p) {
                vec2 i = floor(p), f = fract(p);
                f = f*f*(3.-2.*f);
                return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),
                           mix(hash(i+vec2(0,1)),hash(i+1.),f.x),f.y);
            }
            void main() {
                vec2 uv = (point-center)/span + .5;
                vec2 texel = 1. / vec2(textureSize(coast, 0));
                vec2 field = texture2D(coast, uv*(1.-texel)+.5*texel).rg;
                float beyond = length(max(abs(uv-.5)-.5, 0.)*span);
                vec2 p = point/1070.;
                float mist = .52*noise(p) + .27*noise(p*2.7) + .15*noise(p*6.3) + .06*noise(p*16.);
                float wave = noise(point*vec2(.016,.09)+vec2(clock*.14,clock*.23));
                float shelf = field.x;
                vec3 sea = mix(vec3(.012,.091,.132),tint,.29) * (.78+.52*mist);
                sea = mix(sea, vec3(.053,.32,.334),smoothstep(.0,.82,shelf));
                sea += vec3(.26,.39,.33)*smoothstep(.82,1.,shelf+.09*(wave-.5));
                sea += .046*smoothstep(.78,.97,wave) * (1.-smoothstep(.5,1.8,fwidth(point.y)*.09));
                float cover = smoothstep(.49,1.04,field.y+beyond/900.+(mist-.5)*.54);
                vec3 cloud = mix(vec3(.063,.13,.164),vec3(.24,.34,.38),smoothstep(.16,.88,mist));
                sea = mix(sea,cloud,haze*cover*.85);
                gl_FragColor = vec4(sea * light,1.);
                #include <colorspace_fragment>
            }`,
    });
    material.addEventListener('dispose', () => coast.dispose());
    return material;
}
