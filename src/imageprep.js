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
 * The poster's own shape as a cover crop - 3:5, the face riding high. For
 * the drawn pictures whose generator answered with some other aspect: the
 * strip covers what it can, but a landscape picture would lose its head.
 *
 * @param {File|Blob} file
 * @returns {Promise<{image:string, format:string}>}
 */
export async function cropToPoster(file) {
    const source = await loadImage(file);
    const width = source.width || source.naturalWidth || 0;
    const height = source.height || source.naturalHeight || 0;
    if (!width || !height) {
        source.close?.();
        throw new Error('the image has no size');
    }

    // Cover: one 3:5 window over the picture, centered on the figure's
    // upper half where faces live (the FACE_DEFAULT's own country).
    const target = 3 / 5;
    let cropWidth = width;
    let cropHeight = width / target;
    if (cropHeight > height) {
        cropHeight = height;
        cropWidth = height * target;
    }
    const sx = (width - cropWidth) / 2;
    const sy = Math.max(0, (height - cropHeight) * 0.22);

    const outHeight = Math.min(MAX_EDGE, Math.round(cropHeight));
    const outWidth = Math.max(1, Math.round(outHeight * target));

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
    context.drawImage(source, sx, sy, cropWidth, cropHeight, 0, 0, outWidth, outHeight);
    source.close?.();

    return encode(canvas);
}

/**
 * A drawn picture as a portrait: the plain preparation when the file is
 * already poster-shaped, the cover crop when the generator answered with
 * some other aspect - and, on request, the cutout: the flat backdrop
 * keyed away so the figure stands alone on the poster.
 *
 * @param {File|Blob} file
 * @param {{cutout?:boolean}} [options]
 * @returns {Promise<{image:string, format:string}>}
 */
export async function preparePortrait(file, { cutout = false } = {}) {
    const source = await loadImage(file);
    const width = source.width || source.naturalWidth || 0;
    const height = source.height || source.naturalHeight || 0;
    source.close?.();
    if (!width || !height) throw new Error('the image has no size');

    const prepared = await (Math.abs(width / height - 3 / 5) <= 0.05 ? prepareImage(file) : cropToPoster(file));
    return cutout ? cutoutBackdrop(prepared) : prepared;
}

/**
 * The cutout pass over a prepared picture: the backdrop becomes
 * transparent and the file keeps its alpha channel.
 *
 * @param {{image:string, format:string}} prepared base64 without the data-url prefix
 * @returns {Promise<{image:string, format:string}>}
 */
export async function cutoutBackdrop(prepared) {
    const binary = atob(prepared.image);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);

    const source = await loadImage(new Blob([bytes], { type: `image/${prepared.format === 'jpg' ? 'jpeg' : prepared.format}` }));
    const width = source.width || source.naturalWidth || 0;
    const height = source.height || source.naturalHeight || 0;

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;

    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) {
        source.close?.();
        throw new Error('the canvas is unavailable');
    }

    context.drawImage(source, 0, 0);
    source.close?.();

    const pixels = context.getImageData(0, 0, width, height);
    keyOutBackdrop(pixels.data, width, height);
    context.putImageData(pixels, 0, 0);

    return encode(canvas);
}

/**
 * The cutout's heart - pure pixels in, pixels out (in place). The rule:
 * only background-colored pixels CONNECTED TO THE BORDER go transparent,
 * so a white kimono behind the figure's outline is the figure's own and
 * stays. A soft band on the boundary turns the anti-aliased edge into
 * partial alpha instead of a scissor line - and after all that, only the
 * figure's own island survives: stray brush marks and shadow flecks the
 * style dropped on the backdrop go with it, however dark they came.
 *
 * @param {Uint8ClampedArray} data RGBA pixels, mutated in place
 * @param {number} width
 * @param {number} height
 * @param {{tolerance?:number, feather?:boolean}} [options]
 *        `tolerance` is a colour distance (Euclidean in RGB) - painterly
 *        whites run warm and grey, so the key leans generous; `feather`
 *        softens the boundary band.
 * @returns {Uint8ClampedArray} the same array, for chaining
 */
export function keyOutBackdrop(data, width, height, { tolerance = 75, feather = true } = {}) {
    const w = Math.max(0, Math.floor(width));
    const h = Math.max(0, Math.floor(height));
    if (!data || w * h === 0 || data.length < w * h * 4) return data;

    // The backdrop's colour: the DOMINANT cluster of the picture's own
    // border - a figure that reaches the border must not tilt the key.
    const buckets = new Map();
    const sample = (x, y) => {
        const at = (y * w + x) * 4;
        const id = ((data[at] >> 5) * 1024) + ((data[at + 1] >> 5) * 32) + (data[at + 2] >> 5);
        const bucket = buckets.get(id) || { n: 0, r: 0, g: 0, b: 0 };
        bucket.n += 1;
        bucket.r += data[at];
        bucket.g += data[at + 1];
        bucket.b += data[at + 2];
        buckets.set(id, bucket);
    };
    for (let x = 0; x < w; x += 1) {
        sample(x, 0);
        if (h > 1) sample(x, h - 1);
    }
    for (let y = 1; y < h - 1; y += 1) {
        sample(0, y);
        if (w > 1) sample(w - 1, y);
    }
    let best = { n: 0, r: 255, g: 255, b: 255 };
    for (const bucket of buckets.values()) {
        if (bucket.n > best.n) best = bucket;
    }
    const br = best.r / (best.n || 1);
    const bg = best.g / (best.n || 1);
    const bb = best.b / (best.n || 1);

    const distance = at => {
        const dr = data[at] - br;
        const dg = data[at + 1] - bg;
        const db = data[at + 2] - bb;
        return Math.sqrt(dr * dr + dg * dg + db * db);
    };

    // The fill: from every border pixel that reads as backdrop, spread
    // through neighbours that read as backdrop. Everything reached goes
    // transparent; everything else is the figure.
    const seen = new Uint8Array(w * h);
    const queue = new Int32Array(w * h);
    let head = 0;
    let tail = 0;
    const seed = (x, y) => {
        const index = y * w + x;
        if (seen[index]) return;
        if (distance(index * 4) > tolerance) return;
        seen[index] = 1;
        queue[tail] = index;
        tail += 1;
    };
    for (let x = 0; x < w; x += 1) {
        seed(x, 0);
        if (h > 1) seed(x, h - 1);
    }
    for (let y = 1; y < h - 1; y += 1) {
        seed(0, y);
        if (w > 1) seed(w - 1, y);
    }

    while (head < tail) {
        const index = queue[head];
        head += 1;
        data[index * 4 + 3] = 0;

        const x = index % w;
        const y = (index - x) / w;
        const neighbours = [
            x > 0 ? index - 1 : -1,
            x < w - 1 ? index + 1 : -1,
            y > 0 ? index - w : -1,
            y < h - 1 ? index + w : -1,
        ];
        for (const next of neighbours) {
            if (next < 0 || seen[next]) continue;
            if (distance(next * 4) > tolerance) continue;
            seen[next] = 1;
            queue[tail] = next;
            tail += 1;
        }
    }

    if (feather) {
        // The feather: a boundary pixel that is part backdrop, part figure
        // earns partial alpha by how much of the figure is in it.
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

                    const d = distance(next * 4);
                    if (d >= tolerance * 2) continue;
                    const alpha = Math.round(255 * (d - tolerance) / tolerance);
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
