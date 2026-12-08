/**
 * Image preparation for the pictures users hand us: one small, well-behaved
 * file from whatever they picked. Pure browser work - canvas and blob - no
 * SillyTavern, no DOM beyond the canvas itself.
 *
 * The cast strip's portrait upload and the Character Library's portrait
 * upload both ride this. (Expression sprites are never re-encoded - art
 * goes to SillyTavern's sprite folders exactly as the user made it.)
 */

const MAX_EDGE = 1024;
const QUALITY = 0.85;

/** Where a portrait-shaped image keeps its face, as fractions of the image
 * (`fx`, `fy`) plus the zoom (`fs` - the frame shows one `fs`-th of the
 * width). One frame per character covers the portrait and every sprite. */
export const FACE_DEFAULT = { fx: 0.5, fy: 0.27, fs: 2.9 };

/** The frame as the face crop's CSS variables (default frame, default vars). */
export function faceVars(frame = {}) {
    return `--fx:${frame.fx ?? 0.5};--fy:${frame.fy ?? 0.27};--fs:${frame.fs ?? 2.9}`;
}

/**
 * Scales the image down to the cap and encodes it small (WebP where the
 * canvas can). The result is base64 WITHOUT the data-url prefix, the way
 * `uploadImage` wants it.
 *
 * @param {File|Blob} file
 * @returns {Promise<{image:string, format:string}>}
 */
export async function prepareImage(file) {
    const source = await loadImage(file);
    const width = source.width || source.naturalWidth || 0;
    const height = source.height || source.naturalHeight || 0;
    if (!width || !height) throw new Error('the image has no size');

    const scale = Math.min(1, MAX_EDGE / Math.max(width, height));
    const outWidth = Math.max(1, Math.round(width * scale));
    const outHeight = Math.max(1, Math.round(height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = outWidth;
    canvas.height = outHeight;

    const context = canvas.getContext('2d');
    if (!context) throw new Error('the canvas is unavailable');

    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = 'high';
    context.drawImage(source, 0, 0, outWidth, outHeight);
    source.close?.();

    return encode(canvas);
}

/** The canvas as the small base64 package `uploadImage` wants. */
function encode(canvas) {
    const data = canvas.toDataURL('image/webp', QUALITY);
    const match = /^data:image\/([a-z0-9.+-]+);base64,(.+)$/i.exec(data);
    if (!match) throw new Error('the image could not be encoded');

    return {
        image: match[2],
        format: match[1].toLowerCase() === 'jpeg' ? 'jpg' : match[1].toLowerCase(),
    };
}

/**
 * A file's own bytes as the same package - no canvas, no re-encode: the
 * raw drawing a debug period needs stays exactly as the generator left it.
 *
 * @param {Blob} blob
 * @returns {Promise<{image:string, format:string}>}
 */
export async function blobToBase64(blob) {
    const dataUrl = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result ?? ''));
        reader.onerror = () => reject(reader.error || new Error('the file could not be read'));
        reader.readAsDataURL(blob);
    });

    const match = /^data:image\/([a-z0-9.+-]+);base64,(.+)$/i.exec(dataUrl);
    if (!match) throw new Error('the image could not be encoded');
    return {
        image: match[2],
        format: match[1].toLowerCase() === 'jpeg' ? 'jpg' : match[1].toLowerCase(),
    };
}

/**
 * A drawn picture as a portrait, prepared EXACTLY like the library's and
 * the upload's avatars: source aspect kept, longest edge capped, one
 * small WebP - the established convention, so every avatar in the
 * extension is sized alike. On request the cutout runs too: the ground
 * keyed away so the figure stands alone. Everything happens on ONE
 * canvas and the file is encoded once - a lossy round-trip nudges flat
 * areas off the exact key colour and softens the edges the key needs.
 *
 * @param {File|Blob} file
 * @param {{cutout?:boolean, tolerance?:number}} [options]
 *        `cutout` runs the key and the pocket pass; `tolerance` is the
 *        style's own key generosity.
 * @returns {Promise<{image:string, format:string}>}
 */
export async function preparePortrait(file, { cutout = false, tolerance = 75 } = {}) {
    const source = await loadImage(file);
    const width = source.width || source.naturalWidth || 0;
    const height = source.height || source.naturalHeight || 0;
    if (!width || !height) {
        source.close?.();
        throw new Error('the image has no size');
    }

    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) {
        source.close?.();
        throw new Error('the canvas is unavailable');
    }

    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = 'high';

    // The plain preparation, exactly as prepareImage makes it: the whole
    // source, scaled to the cap.
    const scale = Math.min(1, MAX_EDGE / Math.max(width, height));
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    context.drawImage(source, 0, 0, canvas.width, canvas.height);
    source.close?.();

    if (cutout) {
        const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
        keyOutBackdrop(pixels.data, canvas.width, canvas.height, { tolerance });
        clearPockets(pixels.data, canvas.width, canvas.height);
        context.putImageData(pixels, 0, 0);
    }

    return encode(canvas);
}

/**
 * The backdrop's colour as the picture itself tells it: the dominant
 * colour cluster of the picture's own border and the share of the border
 * it covers. A flat backdrop covers nearly all of it; a painted one
 * spreads, and the pocket pass knows the difference. A figure that
 * reaches the border must not tilt the key.
 *
 * @param {Uint8ClampedArray} data RGBA pixels
 * @param {number} width
 * @param {number} height
 * @returns {{r:number, g:number, b:number, share:number}|null}
 */
export function borderKey(data, width, height) {
    const w = Math.max(0, Math.floor(width));
    const h = Math.max(0, Math.floor(height));
    if (!data || w * h === 0 || data.length < w * h * 4) return null;

    const buckets = new Map();
    let total = 0;
    const sample = (x, y) => {
        const at = (y * w + x) * 4;
        const id = ((data[at] >> 5) * 1024) + ((data[at + 1] >> 5) * 32) + (data[at + 2] >> 5);
        const bucket = buckets.get(id) || { n: 0, r: 0, g: 0, b: 0 };
        bucket.n += 1;
        bucket.r += data[at];
        bucket.g += data[at + 1];
        bucket.b += data[at + 2];
        buckets.set(id, bucket);
        total += 1;
    };
    for (let x = 0; x < w; x += 1) {
        sample(x, 0);
        if (h > 1) sample(x, h - 1);
    }
    for (let y = 1; y < h - 1; y += 1) {
        sample(0, y);
        if (w > 1) sample(w - 1, y);
    }

    let best = null;
    let bestId = -1;
    for (const [id, bucket] of buckets.entries()) {
        if (!best || bucket.n > best.n) {
            best = bucket;
            bestId = id;
        }
    }
    if (!best) return null;

    // The top edge tells flat from painted: figures do not reach the sky,
    // so a dominant cluster covering the top row is a real ground, while
    // a painted backdrop spreads its colours everywhere.
    let topTotal = 0;
    let topBest = 0;
    for (let x = 0; x < w; x += 1) {
        const at = x * 4;
        const id = ((data[at] >> 5) * 1024) + ((data[at + 1] >> 5) * 32) + (data[at + 2] >> 5);
        topTotal += 1;
        if (id === bestId) topBest += 1;
    }

    return {
        r: best.r / best.n,
        g: best.g / best.n,
        b: best.b / best.n,
        share: best.n / (total || 1),
        topShare: topBest / (topTotal || 1),
    };
}

/**
 * The cutout's heart - pure pixels in, pixels out (in place). Three rules
 * keep the figure dressed:
 *
 * 1. The fill is TIGHT - it only ever walks through pixels very near the
 *    backdrop's own colour, so a white apron twenty shades away keeps its
 *    cloth however thin the seam between them (the white-kimono rule).
 * 2. The peel cleans the fringe the tight fill left behind, but only
 *    outward from the keyed sea and only a few pixels deep - a painted
 *    vignette goes, a garment never does.
 * 3. A pixel meaningfully darker than the key is an ink line, and neither
 *    the fill nor the peel ever crosses one.
 *
 * The boundary feathers into partial alpha instead of a scissor line -
 * and after all that, only the figure's own island survives: stray brush
 * marks and shadow flecks the style dropped on the backdrop go with it,
 * however dark they came.
 *
 * @param {Uint8ClampedArray} data RGBA pixels, mutated in place
 * @param {number} width
 * @param {number} height
 * @param {{tolerance?:number, tight?:number, peel?:number, feather?:boolean}} [options]
 *        `tight` is the fill's own narrow band; `tolerance` is the fringe
 *        the peel may clear; `peel` is its depth in pixels.
 * @returns {Uint8ClampedArray} the same array, for chaining
 */
export function keyOutBackdrop(data, width, height, { tolerance = 75, tight = 15, peel = 8, feather = true } = {}) {
    const w = Math.max(0, Math.floor(width));
    const h = Math.max(0, Math.floor(height));
    if (!data || w * h === 0 || data.length < w * h * 4) return data;

    // The backdrop's colour: the dominant cluster of the picture's own
    // border (see borderKey) - a figure that reaches the border must not
    // tilt the key.
    const back = borderKey(data, w, h);
    if (!back) return data;
    const br = back.r;
    const bg = back.g;
    const bb = back.b;

    const distance = at => {
        const dr = data[at] - br;
        const dg = data[at + 1] - bg;
        const db = data[at + 2] - bb;
        return Math.sqrt(dr * dr + dg * dg + db * db);
    };

    // The wall rule: a pixel meaningfully darker than the key is ink, and
    // SO IS any pixel sitting on a visible step - light pastel outlines
    // count twice over. Nothing crosses an ink line.
    const keyLuma = 0.2126 * br + 0.7152 * bg + 0.0722 * bb;
    const lumaAt = new Float32Array(w * h);
    for (let i = 0; i < w * h; i += 1) {
        lumaAt[i] = 0.2126 * data[i * 4] + 0.7152 * data[i * 4 + 1] + 0.0722 * data[i * 4 + 2];
    }
    const wall = index => {
        if (keyLuma - lumaAt[index] > 35) return true;
        const x = index % w;
        const y = (index - x) / w;
        const here = lumaAt[index];
        if (x > 0 && Math.abs(here - lumaAt[index - 1]) > 12) return true;
        if (x < w - 1 && Math.abs(here - lumaAt[index + 1]) > 12) return true;
        if (y > 0 && Math.abs(here - lumaAt[index - w]) > 12) return true;
        if (y < h - 1 && Math.abs(here - lumaAt[index + w]) > 12) return true;
        return false;
    };

    // The fill: from every border pixel that reads as backdrop, spread
    // through neighbours that read as backdrop - the TIGHT band only, and
    // 8-connected so a thin diagonal line can never leak a flood.
    const seen = new Uint8Array(w * h);
    const queue = new Int32Array(w * h);
    let head = 0;
    let tail = 0;
    const fillable = index => distance(index * 4) <= tight && !wall(index);
    const around = index => {
        const x = index % w;
        const y = (index - x) / w;
        const list = [];
        for (let dy = -1; dy <= 1; dy += 1) {
            for (let dx = -1; dx <= 1; dx += 1) {
                const nx = x + dx;
                const ny = y + dy;
                if ((dx === 0 && dy === 0) || nx < 0 || nx >= w || ny < 0 || ny >= h) continue;
                list.push(ny * w + nx);
            }
        }
        return list;
    };
    const seed = (x, y) => {
        const index = y * w + x;
        if (seen[index]) return;
        if (!fillable(index)) return;
        seen[index] = 1;
        queue[tail] = index;
        tail += 1;
    };
    // The bottom edge is never a seed: a bust crop cuts THROUGH the
    // figure, and a white apron standing on the bottom row would seed the
    // fill from inside the garment. The sides reach any real background
    // down there.
    for (let x = 0; x < w; x += 1) {
        seed(x, 0);
    }
    for (let y = 1; y < h - 1; y += 1) {
        seed(0, y);
        if (w > 1) seed(w - 1, y);
    }

    while (head < tail) {
        const index = queue[head];
        head += 1;
        data[index * 4 + 3] = 0;

        for (const next of around(index)) {
            if (seen[next]) continue;
            if (!fillable(next)) continue;
            seen[next] = 1;
            queue[tail] = next;
            tail += 1;
        }
    }

    // The seam: a near-key pixel sitting on a visible step is the
    // anti-aliased ramp around an outline - backdrop, not walkway. It goes
    // transparent but never carries the flood: the ramp plugs every leak
    // between line and cloth, and no white rim is left standing.
    head = 0;
    tail = 0;
    const seam = index => distance(index * 4) <= tight && wall(index);
    for (let i = 0; i < w * h; i += 1) {
        if (seen[i] || !seam(i)) continue;
        if (!around(i).some(next => seen[next])) continue;
        seen[i] = 1;
        data[i * 4 + 3] = 0;
        queue[tail] = i;
        tail += 1;
    }
    while (head < tail) {
        const index = queue[head];
        head += 1;
        for (const next of around(index)) {
            if (seen[next] || !seam(next)) continue;
            seen[next] = 1;
            data[next * 4 + 3] = 0;
            queue[tail] = next;
            tail += 1;
        }
    }

    // The peel: the fringe the tight fill left behind - warm or grey
    // backdrop wander - goes too, but only outward from the keyed sea and
    // only a few pixels deep. A garment sits deeper than that.
    const fringe = index => distance(index * 4) <= tolerance && !wall(index);
    let frontier = [];
    for (let i = 0; i < w * h; i += 1) {
        if (seen[i]) frontier.push(i);
    }
    for (let round = 0; round < Math.max(0, Math.floor(peel)) && frontier.length; round += 1) {
        const nextFrontier = [];
        for (const index of frontier) {
            for (const next of around(index)) {
                if (seen[next]) continue;
                if (!fringe(next)) continue;
                seen[next] = 1;
                data[next * 4 + 3] = 0;
                nextFrontier.push(next);
            }
        }
        frontier = nextFrontier;
    }

    if (feather) {
        // The feather: a boundary pixel that is part backdrop, part figure
        // earns partial alpha by how much of the figure is in it. A narrow
        // band - a garment's edge is not an anti-aliased seam.
        const edge = tolerance * 1.4;
        for (let y = 0; y < h; y += 1) {
            for (let x = 0; x < w; x += 1) {
                const index = y * w + x;
                if (!seen[index]) continue;

                const neighbours = [
                    x > 0 ? index - 1 : -1,
                    x < w - 1 ? index + 1 : -1,
                    y > 0 ? index - w : -1,
                    y < h - 1 ? index + w : -1,
                ];
                for (const next of neighbours) {
                    if (next < 0 || seen[next]) continue;
                    const at = next * 4 + 3;
                    if (data[at] === 0) continue;

                    // Only the true seam band earns partial alpha: a
                    // pixel closer than the peel's reach is figure, not
                    // seam, and keeps every bit of its cloth.
                    const d = distance(next * 4);
                    if (d <= tolerance || d >= edge) continue;
                    const alpha = Math.round(255 * (d - tolerance) / Math.max(1, edge - tolerance));
                    if (alpha < data[at]) data[at] = Math.max(0, alpha);
                }
            }
        }
    }

    // The cleanup: label what is left standing and keep only the figure's
    // own island (plus anything nearly as big - a held object, a wide
    // skirt). Small floating marks are backdrop debris: the style dropped
    // them there and the key refused them only for being dark.
    const label = new Int32Array(w * h).fill(-1);
    const sizes = [];
    for (let start = 0; start < w * h; start += 1) {
        if (label[start] >= 0 || data[start * 4 + 3] === 0) continue;

        const id = sizes.length;
        let size = 0;
        head = 0;
        tail = 0;
        label[start] = id;
        queue[tail] = start;
        tail += 1;

        while (head < tail) {
            const index = queue[head];
            head += 1;
            size += 1;

            const x = index % w;
            const y = (index - x) / w;
            for (let dy = -1; dy <= 1; dy += 1) {
                for (let dx = -1; dx <= 1; dx += 1) {
                    const nx = x + dx;
                    const ny = y + dy;
                    if (nx < 0 || nx >= w || ny < 0 || ny >= h) continue;
                    const next = ny * w + nx;
                    if (label[next] >= 0 || data[next * 4 + 3] === 0) continue;
                    label[next] = id;
                    queue[tail] = next;
                    tail += 1;
                }
            }
        }
        sizes.push(size);
    }

    if (sizes.length > 1) {
        const largest = sizes.reduce((a, b) => Math.max(a, b));
        const keep = Math.max(16, largest * 0.02);
        for (let index = 0; index < w * h; index += 1) {
            const id = label[index];
            if (id >= 0 && sizes[id] < keep) data[index * 4 + 3] = 0;
        }
    }

    return data;
}

/**
 * Groundness for the pocket pass. On a CHROMA ground the figure is a mile
 * from the key and hue is the true test: ground keeps the key's hue
 * however its brightness runs - shadowed ground is still ground - while a
 * pale garment of another hue is never ground. On a flat white key there
 * is no hue to trust and only the strictest colour distance counts (a
 * white garment sits AT the key).
 */
export function makeGround(data, key) {
    const kr = key.r;
    const kg = key.g;
    const kb = key.b;
    const kMax = Math.max(kr, kg, kb);
    const kMin = Math.min(kr, kg, kb);
    const kSat = kMax ? (kMax - kMin) / kMax : 0;
    const chromatic = kSat >= 0.08;

    const hueOf = (r, g, b) => {
        const max = Math.max(r, g, b);
        const min = Math.min(r, g, b);
        const d = max - min;
        if (!d) return { hue: 0, sat: 0 };
        let hue;
        if (max === r) hue = ((g - b) / d) % 6;
        else if (max === g) hue = (b - r) / d + 2;
        else hue = (r - g) / d + 4;
        hue *= 60;
        if (hue < 0) hue += 360;
        return { hue, sat: max ? d / max : 0 };
    };
    const keyHue = hueOf(kr, kg, kb).hue;

    return at => {
        const r = data[at];
        const g = data[at + 1];
        const b = data[at + 2];
        const dr = r - kr;
        const dg = g - kg;
        const db = b - kb;
        const d = Math.sqrt(dr * dr + dg * dg + db * db);

        // The pale fringe: so near the key it is the key, whatever its hue
        // says (near-white pixels have no honest hue). Only on a chroma
        // key - on white, a pale garment sits exactly here.
        if (d <= (chromatic ? 15 : 3)) return true;
        if (!chromatic) return false;

        // The shadow family: ground keeps the key's hue family and some
        // saturation however its brightness runs - and no garment of any
        // other hue can join it, however pale.
        const hs = hueOf(r, g, b);
        const gap = Math.abs(hs.hue - keyHue);
        return hs.sat >= 0.06 && Math.min(gap, 360 - gap) <= 40 && d <= 160;
    };
}

/**
 * The pocket pass: the bits of backdrop the border fill could never
 * reach - the gap between arm and torso, a sliver beside the hip - go
 * now. The key observation from real pictures: the generator's ground is
 * recognisably ground (exact at its centre, the same hue through its
 * shadows) and the figure is not. A painted backdrop (a border that
 * spreads across hues) is not ours to key: the pass bows out.
 *
 * @param {Uint8ClampedArray} data RGBA pixels, mutated in place
 * @param {number} width
 * @param {number} height
 * @param {{key?:object, minArea?:number, maxFrac?:number, reach?:number, grow?:number, growTol?:number, flatShare?:number, loose?:number}} [options]
 * @returns {Uint8ClampedArray} the same array, for chaining
 */
export function clearPockets(data, width, height, {
    key = null,
    minArea = 4,
    maxFrac = 0.06,
    reach = 0.16,
    grow = 8,
    growTol = 45,
    flatShare = 0.85,
} = {}) {
    const w = Math.max(0, Math.floor(width));
    const h = Math.max(0, Math.floor(height));
    if (!data || w * h === 0 || data.length < w * h * 4) return data;

    const back = key || borderKey(data, w, h);
    if (!back || (back.topShare ?? back.share) < flatShare) return data;

    const ground = makeGround(data, back);

    const distance = at => {
        const dr = data[at] - back.r;
        const dg = data[at + 1] - back.g;
        const db = data[at + 2] - back.b;
        return Math.sqrt(dr * dr + dg * dg + db * db);
    };

    // How deep each pixel sits: its distance to the nearest patch of open
    // sky, however the figure wraps around it. A pocket is shallow - the
    // arm between it and the sky is thin - and a blouse's white is deep.
    const depth = new Int32Array(w * h).fill(-1);
    const queue = new Int32Array(w * h);
    let head = 0;
    let tail = 0;
    for (let i = 0; i < w * h; i += 1) {
        if (data[i * 4 + 3] === 0) {
            depth[i] = 0;
            queue[tail] = i;
            tail += 1;
        }
    }
    while (head < tail) {
        const index = queue[head];
        head += 1;
        const x = index % w;
        const y = (index - x) / w;
        const neighbours = [
            x > 0 ? index - 1 : -1,
            x < w - 1 ? index + 1 : -1,
            y > 0 ? index - w : -1,
            y < h - 1 ? index + w : -1,
        ];
        for (const next of neighbours) {
            if (next < 0 || depth[next] >= 0) continue;
            depth[next] = depth[index] + 1;
            queue[tail] = next;
            tail += 1;
        }
    }

    // The figure's own area, for the small-island test.
    let figure = 0;
    for (let i = 0; i < w * h; i += 1) {
        if (data[i * 4 + 3] !== 0) figure += 1;
    }

    // Ground islands: label them, 8-connected like a real pocket.
    const label = new Int32Array(w * h).fill(-1);
    const sizes = [];
    const deepest = [];
    for (let start = 0; start < w * h; start += 1) {
        if (label[start] >= 0 || data[start * 4 + 3] === 0 || !ground(start * 4)) continue;

        const id = sizes.length;
        let size = 0;
        let deep = 0;
        head = 0;
        tail = 0;
        label[start] = id;
        queue[tail] = start;
        tail += 1;

        while (head < tail) {
            const index = queue[head];
            head += 1;
            size += 1;
            if (depth[index] > deep) deep = depth[index];

            const x = index % w;
            const y = (index - x) / w;
            for (let dy = -1; dy <= 1; dy += 1) {
                for (let dx = -1; dx <= 1; dx += 1) {
                    const nx = x + dx;
                    const ny = y + dy;
                    if (nx < 0 || nx >= w || ny < 0 || ny >= h) continue;
                    const next = ny * w + nx;
                    if (label[next] >= 0 || data[next * 4 + 3] === 0 || !ground(next * 4)) continue;
                    label[next] = id;
                    queue[tail] = next;
                    tail += 1;
                }
            }
        }
        sizes.push(size);
        deepest.push(deep);
    }

    // The removal: small, shallow, exact-key islands only.
    const remove = new Uint8Array(w * h);
    let marked = 0;
    for (let i = 0; i < w * h; i += 1) {
        const id = label[i];
        if (id < 0) continue;
        if (sizes[id] < minArea || sizes[id] > maxFrac * figure) continue;
        if (deepest[id] > reach * h) continue;
        remove[i] = 1;
        marked += 1;
    }
    if (!marked) return data;

    // The growth: eat the ragged rim too, but only through near-key
    // pixels - an ink line or a shaded sleeve stops the walk.
    let frontier = [];
    for (let i = 0; i < w * h; i += 1) {
        if (remove[i]) frontier.push(i);
    }
    for (let round = 0; round < grow && frontier.length; round += 1) {
        const nextFrontier = [];
        for (const index of frontier) {
            const x = index % w;
            const y = (index - x) / w;
            const neighbours = [
                x > 0 ? index - 1 : -1,
                x < w - 1 ? index + 1 : -1,
                y > 0 ? index - w : -1,
                y < h - 1 ? index + w : -1,
            ];
            for (const next of neighbours) {
                if (next < 0 || remove[next] || data[next * 4 + 3] === 0) continue;
                if (distance(next * 4) > growTol) continue;
                remove[next] = 1;
                nextFrontier.push(next);
            }
        }
        frontier = nextFrontier;
    }

    for (let i = 0; i < w * h; i += 1) {
        if (remove[i]) data[i * 4 + 3] = 0;
    }

    return data;
}

/** The file name an uploaded portrait is stored under. */
export function imageFileName(name, format) {
    const base = String(name)
        .normalize('NFKD')
        .replace(/[^\w-]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 40) || 'portrait';

    return `${base}-${Date.now().toString(36)}.${format}`;
}

/**
 * The sprite pass: one light, alpha-keeping file from the art the user
 * made. The longest edge shrinks to the cap and the canvas encodes WebP -
 * transparency rides along - because a set runs to dozens of files and
 * camera PNGs are heavy. Art is never cropped, only scaled, and a file
 * already small and WebP stays byte-for-byte as it was made.
 *
 * @param {File|Blob} file
 * @returns {Promise<File>}
 */
export async function prepareSprite(file) {
    const source = await loadImage(file);
    const width = source.width || source.naturalWidth || 0;
    const height = source.height || source.naturalHeight || 0;
    if (!width || !height) {
        source.close?.();
        throw new Error('the sprite has no size');
    }

    const scale = Math.min(1, MAX_EDGE / Math.max(width, height));
    if (scale === 1 && file?.type === 'image/webp') {
        source.close?.();
        return file;
    }

    const outWidth = Math.max(1, Math.round(width * scale));
    const outHeight = Math.max(1, Math.round(height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = outWidth;
    canvas.height = outHeight;

    const context = canvas.getContext('2d');
    if (!context) {
        source.close?.();
        throw new Error('the canvas is unavailable');
    }

    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = 'high';
    context.drawImage(source, 0, 0, outWidth, outHeight);
    source.close?.();

    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/webp', QUALITY));
    if (!blob) throw new Error('the sprite could not be encoded');

    return new File([blob], 'sprite.webp', { type: 'image/webp' });
}

/**
 * Where the face sits in an image, guessed from its transparency - no
 * face-detection library (they are weak on illustrated art). The alpha box
 * finds the figure, the narrow rows at its top find the head. A guess is
 * only a starting point: the "Frame the face" tool makes it exact.
 *
 * @param {File|Blob} file
 * @returns {Promise<{fx: number, fy: number, fs: number}>}
 */
export async function guessFaceFrame(file) {
    const source = await loadImage(file);
    const width = source.width || source.naturalWidth || 0;
    const height = source.height || source.naturalHeight || 0;
    if (!width || !height) {
        source.close?.();
        return { ...FACE_DEFAULT };
    }

    // The analysis runs small: one pass over ~200px is plenty for a box.
    const scale = Math.min(1, 200 / Math.max(width, height));
    const w = Math.max(1, Math.round(width * scale));
    const h = Math.max(1, Math.round(height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;

    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) {
        source.close?.();
        return { ...FACE_DEFAULT };
    }

    context.drawImage(source, 0, 0, w, h);
    source.close?.();

    let data;
    try {
        data = context.getImageData(0, 0, w, h).data;
    } catch {
        return { ...FACE_DEFAULT };
    }

    let minX = w;
    let maxX = -1;
    let minY = h;
    let maxY = -1;
    let ink = 0;

    for (let y = 0; y < h; y += 1) {
        for (let x = 0; x < w; x += 1) {
            if (data[(y * w + x) * 4 + 3] <= 16) continue;
            ink += 1;
            if (x < minX) minX = x;
            if (x > maxX) maxX = x;
            if (y < minY) minY = y;
            if (y > maxY) maxY = y;
        }
    }

    // No real transparency (a photo): the house default, not a guess.
    if (maxY < 0 || ink >= w * h * 0.97) return { ...FACE_DEFAULT };

    // The head: the ink width across the top 12% of rows.
    const topRows = Math.max(2, Math.round(h * 0.12));
    let headWidth = 0;
    let headSum = 0;
    for (let y = minY; y < Math.min(minY + topRows, maxY + 1); y += 1) {
        let left = -1;
        let right = -1;
        for (let x = 0; x < w; x += 1) {
            if (data[(y * w + x) * 4 + 3] <= 16) continue;
            if (left < 0) left = x;
            right = x;
        }
        if (right >= left && left >= 0) {
            headWidth = Math.max(headWidth, right - left + 1);
            headSum += (left + right) / 2;
        }
    }
    if (!headWidth) return { ...FACE_DEFAULT };

    const headH = headWidth * 1.25;
    const fx = (headSum / topRows) / w;
    const fy = Math.min(0.95, (minY + headH * 0.7) / h);
    const fs = Math.min(3.2, Math.max(1.4, w / (headWidth * 1.15)));

    return {
        fx: Math.min(0.95, Math.max(0.05, fx)),
        fy: Math.max(0.05, fy),
        fs: Math.round(fs * 100) / 100,
    };
}

function loadImage(file) {
    if (typeof createImageBitmap === 'function') {
        return createImageBitmap(file).catch(() => loadFromElement(file));
    }

    return loadFromElement(file);
}

function loadFromElement(file) {
    return new Promise((resolve, reject) => {
        const image = new Image();
        const url = URL.createObjectURL(file);

        image.addEventListener('load', () => {
            URL.revokeObjectURL(url);
            resolve(image);
        }, { once: true });

        image.addEventListener('error', () => {
            URL.revokeObjectURL(url);
            reject(new Error('the image could not be read'));
        }, { once: true });

        image.src = url;
    });
}
