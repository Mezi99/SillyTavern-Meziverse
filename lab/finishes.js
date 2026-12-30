import * as T from '../vendor/three.module.js';

// A shared cutout, drawn once. Fine twigs fill the gaps between leaves.
export function canopy(time) {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 512;
    const g = canvas.getContext('2d');
    let seed = 719;
    const random = () => (seed = Math.imul(seed, 1664525) + 1013904223 >>> 0) / 4294967296;
    g.lineCap = 'round';
    g.strokeStyle = '#514037';
    function branch(x, y, angle, length, depth) {
        const u = x + length * Math.sin(angle), v = y - length * Math.cos(angle);
        g.beginPath();
        g.moveTo(x, y);
        g.lineTo(u, v);
        g.lineWidth = depth * 1.3 + 1;
        g.stroke();
        if (depth) {
            for (const dir of [-1, 0, 1]) {
                branch(u, v, angle + dir * (.48 + random() * .52), length * (.54 + random() * .26), depth - 1);
            }
        } else {
            for (let i = 0; i < 13; i++) {
                const radius = random() * 37, a = random() * Math.PI * 2;
                const value = Math.floor(130 + random() * 125);
                g.fillStyle = 'rgb(' + value + ',' + value + ',' + value + ')';
                g.beginPath();
                g.ellipse(u + Math.cos(a) * radius, v + Math.sin(a) * radius, 4 + random() * 4, 8 + random() * 9, a, 0, Math.PI * 2);
                g.fill();
            }
        }
    }
    for (let i = 0; i < 7; i++) branch(256, 310, (i - 3) * .68, 71, 3);
    const map = new T.CanvasTexture(canvas);
    const material = new T.MeshLambertMaterial({
        map, side: T.DoubleSide, alphaTest: .32, alphaToCoverage: true,
        emissive: 0x251004, emissiveIntensity: .35,
    });
    material.onBeforeCompile = shader => {
        shader.uniforms.time = time;
        shader.vertexShader = 'uniform float time;\n' + shader.vertexShader.replace('#include <begin_vertex>', `
            #include <begin_vertex>
            float phase = instanceMatrix[3].x * .38 + instanceMatrix[3].y * .54;
            transformed.x += .048 * uv.y * sin(time * 1.7 + phase);
            transformed.z += .035 * uv.x * sin(time * 2.3 + phase);
        `);
    };
    return material;
}

// The gallery windows share one view of the opposite block. Reproject against
// a plane across the road so reflections shift as the viewer passes each bay.
export function galleryGlass(night, wet, horizon) {
    const probe = new T.PerspectiveCamera(135, 2, .4, 2700);
    probe.position.set(0, 5, 13);
    probe.lookAt(0, 5, 60);
    probe.updateMatrixWorld();
    const projection = new T.Matrix4().multiplyMatrices(probe.projectionMatrix, probe.matrixWorldInverse);
    const target = new T.WebGLRenderTarget(1024, 512);
    const material = new T.ShaderMaterial({
        transparent: true, depthWrite: false,
        uniforms: {night, wet, horizon, projection: {value: projection}, street: {value: target.texture}},
        vertexShader: `
            varying vec3 pane;
            void main(){
                vec4 p=modelMatrix*instanceMatrix*vec4(position,1.);
                pane=p.xyz;
                gl_Position=projectionMatrix*viewMatrix*p;
            }`,
        fragmentShader: `
            varying vec3 pane;
            uniform sampler2D street;
            uniform mat4 projection;
            uniform float night,wet;
            uniform vec3 horizon;
            void main(){
                vec3 ray=normalize(pane-cameraPosition);
                vec3 ref=reflect(ray,vec3(0.,0.,1.));
                ref.x+=.003*sin(pane.x*5.+pane.y*.74)+wet*.004*sin(pane.x*91.);
                vec4 clip=projection*vec4(pane+ref*28./max(.05,ref.z),1.);
                vec2 uv=clip.xy/clip.w*.5+.5;
                vec3 col=texture2D(street,uv).rgb;
                float edge=max(abs(uv.x-.5),abs(uv.y-.5));
                col=mix(col,horizon,smoothstep(.42,.50,edge));
                float fresnel=pow(1.-abs(ray.z),3.);
                float opacity=.36-.16*night+.54*fresnel+.09*wet;
                gl_FragColor=vec4(col*vec3(.76,.92,1.)+.022,opacity);
                #include <colorspace_fragment>
            }`,
    });
    let dirty = true;
    return {
        material,
        invalidate() { dirty = true; },
        capture(renderer, scene, sky) {
            if (!dirty) return;
            const previousSky = sky.position.clone();
            const previous = renderer.getRenderTarget();
            material.visible = false;
            sky.position.copy(probe.position);
            try {
                renderer.setRenderTarget(target);
                renderer.render(scene, probe);
                dirty = false;
            } finally {
                sky.position.copy(previousSky);
                renderer.setRenderTarget(previous);
                material.visible = true;
            }
        },
    };
}
