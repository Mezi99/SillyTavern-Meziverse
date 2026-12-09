/**
 * The AI cutout: MODNet's soft matte, bundled with the extension.
 *
 * Everything this needs ships in the repo - the model (`models/modnet/`,
 * Apache-2.0) and the runtime (`vendor/`) - so the cutout runs the moment
 * the extension is installed, offline included, and never touches a CDN.
 * MODNet answers a SOFT alpha matte: hair and lace keep their feathered
 * edges, and the charcoal ground the frame asks for leaves any residual
 * ring reading as a natural dark rim.
 *
 * This module is the cutout's only heavy half and it is deliberately
 * tiny: one cached pipeline, one call, and `null` for every failure -
 * the caller decides what ships then, never a throw here.
 */
const VENDOR = new URL('../vendor/', import.meta.url).href;
// A PATH, not a URL: the hub layer treats http(s) strings as remote and
// refuses them under `allowRemoteModels=false` - a plain same-origin path
// is fetched locally, which is exactly the bundled promise.
const MODEL_PATH = decodeURIComponent(new URL('../models/modnet/', import.meta.url).pathname).replace(/\/+$/, '');

let pipeline = null;

/** The bundled pipeline, once. A failure is not cached - it may heal. */
async function loadPipeline() {
    if (!pipeline) {
        pipeline = (async () => {
            const tf = await import(`${VENDOR}transformers.mjs`);
            try {
                // Bundled means bundled: our own files only, no hub, no cache games.
                tf.env.allowLocalModels = true;
                tf.env.allowRemoteModels = false;
                tf.env.useBrowserCache = false;
                tf.env.backends.onnx.wasm.wasmPaths = VENDOR;
                tf.env.backends.onnx.wasm.numThreads = 1;
            } catch { /* older builds read defaults - fine */ }
            return tf.pipeline('background-removal', MODEL_PATH, { device: 'wasm', dtype: 'quantized' });
        })();
        pipeline.catch(() => { pipeline = null; });
    }
    return pipeline;
}

/**
 * The soft matte for one picture: an alpha field (0..1) at the image's own
 * size, figure bright and ground dark. `null` when anything fails - model
 * missing, wasm unavailable, the picture unreadable.
 *
 * @param {Blob} blob the drawn picture
 * @returns {Promise<{alpha:Float32Array, width:number, height:number}|null>}
 */
export async function softMatte(blob) {
    let url = '';
    try {
        const pipe = await loadPipeline();
        url = URL.createObjectURL(blob);
        const result = await pipe(url);
        const field = alphaField(Array.isArray(result) ? result[0] : result);
        if (!field) return null;
        if (cornerFlip(field.alpha, field.width, field.height)) {
            for (let i = 0; i < field.alpha.length; i += 1) field.alpha[i] = 1 - field.alpha[i];
        }
        return field;
    } catch (error) {
        console.warn('[Meziverse] the AI cutout could not run', error);
        return null;
    } finally {
        if (url) URL.revokeObjectURL(url);
    }
}

/**
 * A segmentation answer as one alpha field - the composite pipeline's RGBA
 * (its alpha channel IS the matte), or a plain mask normalised to 0..1.
 * Pure: the tests walk it without any model.
 *
 * @param {{data?:ArrayLike<number>, width?:number, height?:number, channels?:number, mask?:object}|null} item
 * @returns {{alpha:Float32Array, width:number, height:number}|null}
 */
export function alphaField(item) {
    if (!item) return null;
    if (item.mask?.data) return alphaField(item.mask);
    if (!item.data || !item.width || !item.height) return null;
    const { data, width, height } = item;
    const count = width * height;
    if (data.length < count) return null;

    const alpha = new Float32Array(count);
    if (item.channels === 4 && data.length >= count * 4) {
        for (let i = 0; i < count; i += 1) alpha[i] = data[i * 4 + 3] / 255;
        return { alpha, width, height };
    }
    if (item.mask?.data) return alphaField(item.mask);

    let max = 0;
    for (let i = 0; i < count; i += 1) if (data[i] > max) max = data[i];
    const scale = max <= 1.001 ? 1 : 1 / 255;
    for (let i = 0; i < count; i += 1) alpha[i] = data[i] * scale;
    return { alpha, width, height };
}

/**
 * Is the matte speaking backwards? A figure never fills all four corners,
 * so bright corners mean the field marks the GROUND instead. Pure.
 *
 * @param {Float32Array} alpha
 * @param {number} width
 * @param {number} height
 * @param {number} [patch] corner patch edge
 * @returns {boolean}
 */
export function cornerFlip(alpha, width, height, patch = 8) {
    const size = Math.max(2, Math.min(patch, Math.floor(Math.min(width, height) / 8)));
    const mean = (x0, y0) => {
        let sum = 0;
        for (let y = y0; y < y0 + size; y += 1) {
            for (let x = x0; x < x0 + size; x += 1) sum += alpha[y * width + x];
        }
        return sum / (size * size);
    };
    const corners = [
        mean(0, 0),
        mean(width - size, 0),
        mean(0, height - size),
        mean(width - size, height - size),
    ];
    return corners.reduce((a, b) => a + b, 0) / 4 > 0.6;
}
