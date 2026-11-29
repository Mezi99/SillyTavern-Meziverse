/**
 * The Meziverse tag grammar, read straight from a message's source text.
 *
 * Pure: no DOM, no SillyTavern, no side effects. SillyTavern only ever stores
 * the source (`message.mes`); everything Meziverse shows is derived here, so a
 * swipe, edit or stream frame is correct the moment the text changes.
 *
 * The scanner is deliberately forgiving. Only the catalogue names below are
 * tags, so card-written HTML (`<div>`, `<b>`, `<option>`) passes through
 * untouched. Tags inside fenced or inline code are not tags either; the model
 * is allowed to talk about them.
 */

/* Catalogue names that are always self-closing. */
const SELF = new Set([
    'scene', 'meanwhile', 'filter', 'lie',
    'recap', 'lore', 'hook', 'thread', 'profile', 'shift', 'milestone',
    'standing', 'plan', 'goals',
]);

/* Body tags whose words are prose, so only the wrapper goes. */
const KEEP = new Set(['speech']);

/* Body tags whose words are private: strip wrapper and body together. A
   `music` body is a playback request, not prose - the player reads it. */
const HIDDEN = new Set(['think', 'ledger', 'playerguide', 'directorguide', 'vkit', 'music']);

/* Inline cues that leave a mark in the prose where the tag stood. A
   flashback's body is not prose either: it waits behind its pill, whole,
   for the mindscape. */
const MARKS = new Set(['lie', 'filter', 'flashback']);

const NAMES = new Set([...SELF, ...KEEP, ...HIDDEN, ...MARKS]);

const OPEN = /<([A-Za-z][A-Za-z0-9_-]*)/y;
const IDENT = /[A-Za-z_:][\w:.-]*/y;
const ASSIGN = /([A-Za-z_:][\w:.-]*)\s*=\s*/g;

const parseCache = new WeakMap();

/**
 * Finds every catalogue tag in a raw message.
 *
 * @param {string} mes
 * @returns {Array<{name:string, attrs:Record<string,string>, body:string|null, selfClosing:boolean, closed:boolean, openEnded:boolean, start:number, end:number}>}
 */
export function parseTags(mes) {
    const text = typeof mes === 'string' ? mes : '';
    const inCode = rangeCheck(codeRanges(text));

    const tags = [];
    let cursor = 0;

    while (cursor < text.length) {
        const open = findOpen(text, cursor, inCode);
        if (!open) break;

        const tag = readTag(text, open, inCode);
        tags.push(tag);

        // A half tag ends the message for our purposes. Nothing after it can
        // be trusted until the next frame writes the rest.
        if (!tag.closed) break;
        cursor = Math.max(tag.end, open.index + 1);
    }

    return tags;
}

/** Tags for one message, cached on identity and re-read when `mes` changes. */
export function parseMessage(message) {
    if (!message || typeof message !== 'object') return { mes: '', tags: [] };

    const mes = typeof message.mes === 'string' ? message.mes : '';
    const hit = parseCache.get(message);
    if (hit && hit.mes === mes) return hit;

    const record = { mes, tags: parseTags(mes) };
    parseCache.set(message, record);
    return record;
}

/**
 * The message with every catalogue tag removed.
 *
 * Streaming-safe: an unclosed hidden tag hides its tail; an unclosed
 * `speech` keeps its partial body because those words are prose. The
 * cue marks and a flashback's body go with their tags.
 */
export function stripTags(mes) {
    const text = typeof mes === 'string' ? mes : '';
    const tags = parseTags(text);

    let out = '';
    let cursor = 0;

    for (const tag of tags) {
        if (tag.start < cursor) continue;
        out += text.slice(cursor, tag.start);

        if (HIDDEN.has(tag.name)) {
            if (!tag.closed) {
                cursor = text.length;
                break;
            }
            cursor = tag.end;
            continue;
        }

        if (KEEP.has(tag.name)) {
            out += tag.body ?? '';
            cursor = tag.end;
            continue;
        }

        cursor = tag.end;
        if (!tag.closed) {
            cursor = text.length;
            break;
        }
    }

    out += text.slice(cursor);
    return out;
}

/**
 * The message with every catalogue tag except complete `<scene>` tags removed.
 *
 * The watcher's story excerpt: the scene tags stay in place - they are the
 * location structure the background follows - while everything else goes
 * exactly as `stripTags` drops it, leaving the narration the reading pane
 * shows and nothing else.
 */
export function stripNonSceneTags(mes) {
    const text = typeof mes === 'string' ? mes : '';
    const tags = parseTags(text);

    let out = '';
    let cursor = 0;

    for (const tag of tags) {
        if (tag.start < cursor) continue;
        out += text.slice(cursor, tag.start);

        if (tag.name === 'scene' && tag.closed) {
            out += text.slice(tag.start, tag.end);
            cursor = tag.end;
            continue;
        }

        if (HIDDEN.has(tag.name)) {
            if (!tag.closed) {
                cursor = text.length;
                break;
            }
            cursor = tag.end;
            continue;
        }

        if (KEEP.has(tag.name)) {
            out += tag.body ?? '';
            cursor = tag.end;
            continue;
        }

        cursor = tag.end;
        if (!tag.closed) {
            cursor = text.length;
            break;
        }
    }

    out += text.slice(cursor);
    return out;
}

/** Every complete `<scene>` tag, in the order it appears. */
export function scenesOf(tags) {
    if (!Array.isArray(tags)) return [];
    return tags.filter(tag => tag.name === 'scene' && tag.closed);
}

/** Every complete `<speech>` tag, in the order it appears. */
export function speechesOf(tags) {
    if (!Array.isArray(tags)) return [];
    return tags.filter(tag => tag.name === 'speech' && tag.closed);
}

/**
 * The body of the first `think` block - the reasoning the model wrote
 * in-band, for the reading pane's reasoning block. SillyTavern usually moves
 * this into the message's `extra.reasoning`; when it has not, the words are
 * still in the text and this finds them.
 *
 * Streaming-safe: a complete but unclosed block yields the body written so
 * far (it grows live), and a half-written open tag yields nothing yet - a
 * half tag is never trusted. The body is trimmed at its edges.
 */
export function readInlineThink(mes) {
    const text = typeof mes === 'string' ? mes : '';
    const tag = parseTags(text).find(entry => entry.name === 'think' && !entry.selfClosing);
    if (!tag || !tag.openEnded) return '';
    return typeof tag.body === 'string' ? tag.body.trim() : '';
}

/**
 * Splits a message at complete scene tags, so prose and inline scene rows can
 * be interleaved; at the inline cues (`lie`, `filter`, `flashback`) that leave
 * a mark in the prose; and at complete `meanwhile` tags, which stand as a box
 * of their own between the prose runs. Non-cue tags are stripped exactly as in
 * `stripTags`.
 *
 * A mark goes where its tag stood, at the end of the text before it. A tag
 * that starts its own line moves to the end of the previous paragraph, so a
 * mark never floats alone; its line's whitespace follows it. A box keeps the
 * tag's place between the runs and never joins a paragraph.
 *
 * @param {string} mes
 * @returns {Array<{type:'text', text:string}|{type:'scene', tag:object}|{type:'box', tag:object}|{type:'mark', tag:object}|{type:'speech', tag:object}>}
 */
export function splitCues(mes) {
    const text = typeof mes === 'string' ? mes : '';
    const tags = parseTags(text);

    const cues = [];
    let prose = '';
    let runHasText = false;
    let cursor = 0;

    const flush = () => {
        if (!prose) return;
        cues.push({ type: 'text', text: prose });
        if (prose.trim()) runHasText = true;
        prose = '';
    };

    for (const tag of tags) {
        if (tag.start < cursor) continue;
        prose += text.slice(cursor, tag.start);

        if (tag.name === 'scene' && tag.closed) {
            flush();
            cues.push({ type: 'scene', tag });
            runHasText = false;
            cursor = tag.end;
            continue;
        }

        // A meanwhile box is a block like a scene row: it stands where its
        // tag stood, between the prose runs, and cuts them the same way.
        if (tag.name === 'meanwhile' && tag.closed) {
            flush();
            cues.push({ type: 'box', tag });
            runHasText = false;
            cursor = tag.end;
            continue;
        }

        if (MARKS.has(tag.name)) {
            // A half tag draws nothing at all, and hides its tail.
            if (!tag.closed) {
                cursor = text.length;
                break;
            }

            // The mark moves to the previous paragraph's end when its tag
            // began a line of its own and there is a paragraph to join.
            const spacing = /[ \t\r\n]*$/.exec(prose)[0];
            const head = prose.slice(0, prose.length - spacing.length);
            const attach = spacing.includes('\n') && (runHasText || !!head.trim());

            prose = attach ? head : head + spacing;
            flush();
            cues.push({ type: 'mark', tag });
            prose = attach ? spacing : '';

            cursor = tag.end;
            continue;
        }

        if (HIDDEN.has(tag.name)) {
            if (!tag.closed) {
                cursor = text.length;
                break;
            }
            cursor = tag.end;
            continue;
        }

        // A complete speech tag becomes a cue of its own, standing where it
        // stood inside the prose run: the bubble is inline and never cuts the
        // paragraph. A half tag falls through to the fold below - those words
        // are prose until the tag closes.
        if (tag.name === 'speech' && tag.closed) {
            flush();
            cues.push({ type: 'speech', tag });
            cursor = tag.end;
            continue;
        }

        if (KEEP.has(tag.name)) {
            prose += tag.body ?? '';
            cursor = tag.end;
            continue;
        }

        cursor = tag.end;
        if (!tag.closed) {
            cursor = text.length;
            break;
        }
    }

    prose += text.slice(cursor);
    flush();
    return cues;
}

/* ---------- scanning ---------- */

function findOpen(text, from, inCode) {
    let cursor = from;

    while (cursor < text.length) {
        const at = text.indexOf('<', cursor);
        if (at < 0) return null;

        if (inCode(at)) {
            cursor = at + 1;
            continue;
        }

        OPEN.lastIndex = at;
        const match = OPEN.exec(text);
        if (!match) {
            cursor = at + 1;
            continue;
        }

        const name = match[1].toLowerCase();
        if (!NAMES.has(name)) {
            cursor = at + match[0].length;
            continue;
        }

        return { index: at, name, nameEnd: at + match[0].length };
    }

    return null;
}

function skipSpace(text, from) {
    let cursor = from;
    while (cursor < text.length && /\s/.test(text[cursor])) cursor += 1;
    return cursor;
}

/** The end of an unquoted attribute value: the next assignment, or the tag's
    own close. Spaces belong to the value until a new `name=` begins, so a
    malformed `weather=(Full dark, wind)")` cannot eat the tag after it. */
function unquotedStop(text, from) {
    let cursor = from;
    while (cursor < text.length) {
        const char = text[cursor];
        if (char === '<' || char === '>') return cursor;
        if (!/\s/.test(char)) {
            cursor += 1;
            continue;
        }

        const probe = skipSpace(text, cursor);
        if (probe >= text.length) return text.length;
        if (text[probe] === '>' || (text[probe] === '/' && text[probe + 1] === '>')) return cursor;

        IDENT.lastIndex = probe;
        const next = IDENT.exec(text);
        if (next && next.index === probe) {
            const equals = skipSpace(text, next.index + next[0].length);
            if (text[equals] === '=') return cursor;
        }
        cursor = probe;
    }
    return text.length;
}

function readTag(text, open, inCode) {
    let cursor = open.nameEnd;
    let close = -1;
    let hardEnd = -1;

    while (cursor < text.length) {
        const char = text[cursor];

        // A catalogue tag starting inside this one means the open tag was
        // malformed. Stop before it instead of swallowing the tag after it.
        if (char === '<') {
            const nested = findOpen(text, cursor, inCode);
            if (nested && nested.index === cursor) {
                hardEnd = cursor;
                break;
            }
        }

        if (char === '>' || (char === '/' && text[cursor + 1] === '>')) {
            close = char === '>' ? cursor : cursor + 1;
            break;
        }
        if (/\s/.test(char)) {
            cursor += 1;
            continue;
        }

        IDENT.lastIndex = cursor;
        const name = IDENT.exec(text);
        if (!name || name.index !== cursor) {
            cursor += 1;
            continue;
        }

        let at = skipSpace(text, name.index + name[0].length);
        if (text[at] !== '=') {
            cursor = name.index + name[0].length;
            continue;
        }
        at = skipSpace(text, at + 1);
        if (at >= text.length) {
            cursor = at;
            break;
        }

        if (text[at] === '"' || text[at] === "'") {
            const end = text.indexOf(text[at], at + 1);
            if (end < 0) {
                cursor = text.length;
                break;
            }
            cursor = end + 1;
        } else {
            cursor = unquotedStop(text, at);
        }
    }

    const innerEnd = close >= 0 ? close : hardEnd >= 0 ? hardEnd : text.length;
    const inner = text.slice(open.nameEnd, innerEnd);
    const attrs = parseAttributes(inner);

    const slash = /\/\s*$/.test(inner);
    const selfClosing = SELF.has(open.name) || slash;

    if (hardEnd >= 0 && close < 0) {
        return {
            name: open.name,
            attrs,
            body: null,
            selfClosing,
            closed: selfClosing,
            openEnded: selfClosing,
            start: open.index,
            end: hardEnd,
        };
    }

    if (selfClosing) {
        return {
            name: open.name,
            attrs,
            body: null,
            selfClosing: true,
            closed: close >= 0,
            openEnded: close >= 0,
            start: open.index,
            end: close >= 0 ? close + 1 : text.length,
        };
    }

    if (close < 0) {
        // The open tag itself is half written - its `>` has not arrived yet -
        // so the tail is raw text, not a body.
        return {
            name: open.name,
            attrs,
            body: text.slice(open.nameEnd),
            selfClosing: false,
            closed: false,
            openEnded: false,
            start: open.index,
            end: text.length,
        };
    }

    const bodyStart = close + 1;
    const closing = new RegExp(`<\\s*/\\s*${open.name}\\s*>`, 'ig');
    closing.lastIndex = bodyStart;

    let match;
    while ((match = closing.exec(text))) {
        // A closing tag quoted as an example is not a closing tag.
        if (inCode(match.index)) {
            closing.lastIndex = match.index + 1;
            continue;
        }

        return {
            name: open.name,
            attrs,
            body: text.slice(bodyStart, match.index),
            selfClosing: false,
            closed: true,
            openEnded: true,
            start: open.index,
            end: match.index + match[0].length,
        };
    }

    return {
        name: open.name,
        attrs,
        body: text.slice(bodyStart),
        selfClosing: false,
        closed: false,
        openEnded: true,
        start: open.index,
        end: text.length,
    };
}

function parseAttributes(inner) {
    const attrs = {};
    ASSIGN.lastIndex = 0;

    let match;
    while ((match = ASSIGN.exec(inner))) {
        const name = match[1].toLowerCase();
        const start = ASSIGN.lastIndex;
        let value;

        if (inner[start] === '"' || inner[start] === "'") {
            const quote = inner[start];
            const end = inner.indexOf(quote, start + 1);
            value = end < 0 ? inner.slice(start + 1) : inner.slice(start + 1, end);
            ASSIGN.lastIndex = end < 0 ? inner.length : end + 1;
        } else {
            const end = unquotedStop(inner, start);
            value = inner.slice(start, end)
                .replace(/\s*\/\s*$/, '')
                .replace(/^["']+|["'\s]+$/g, '');
            ASSIGN.lastIndex = end;
        }

        attrs[name] = decodeAttr(value);
    }

    return attrs;
}

/* Attribute values are read verbatim; the handful of HTML entities are
   decoded on the way in and re-encoded on the way out, so a quoted word or
   an ampersand round-trips through a scene edit exactly. */

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", '#34': '"', '#39': "'" };

function decodeAttr(value) {
    return String(value ?? '').replace(/&(amp|lt|gt|quot|apos|#34|#39);/gi, (all, name) => ENTITIES[name.toLowerCase()] ?? all);
}

export function encodeAttrValue(value) {
    return String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/"/g, '&quot;');
}

/**
 * The complete scene tag at one ordinal in a message - the same count the
 * ribbons carry - or null.
 */
export function sceneTagAt(mes, at) {
    const text = typeof mes === 'string' ? mes : '';
    return parseTags(text).filter(tag => tag.name === 'scene' && tag.closed)[Number(at)] ?? null;
}

/**
 * Rewrites one scene tag's attributes in a raw message, leaving every other
 * byte - the prose, the tracker rows, the other tags, the quotes - exactly
 * as it was. `at` is the scene tag's ordinal among the message's complete
 * scene tags; `changes` maps an attribute name to its new value. An
 * attribute the tag never carried is written just before the tag closes.
 *
 * @param {string} mes the raw message text
 * @param {number} at the scene tag's ordinal in that message
 * @param {Record<string, string>} changes attribute name -> new value
 * @param {{expect?:Record<string,string>}} [options] values the tag must
 *   already carry - a row/tag mismatch refuses the edit rather than silently
 *   changing a different tag.
 * @returns {string} the message with only that tag's attributes rewritten
 */
export function editSceneAttrs(mes, at, changes, { expect = null } = {}) {
    const text = typeof mes === 'string' ? mes : '';
    const tag = sceneTagAt(text, at);
    if (!tag) return text;

    const wanted = Object.entries(changes || {});
    if (!wanted.length) return text;

    if (expect && Object.entries(expect).some(([name, value]) =>
        String(tag.attrs[String(name).toLowerCase()] ?? '') !== String(value ?? ''))) {
        return text;
    }

    // a scene is always self-closing here, so the tag is one open span
    let open = text.slice(tag.start, tag.end);

    for (const [name, value] of wanted) {
        const escaped = encodeAttrValue(value);
        const written = new RegExp(`(\\s${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*=\\s*)(?:"[^"]*"|'[^']*')`, 'i');

        open = written.test(open)
            // its value alone is replaced: the name and its spacing stay
            ? open.replace(written, (all, head) => `${head}"${escaped}"`)
            // never carried? written just before the tag closes
            : open.replace(/\s*(\/?)\s*>$/, (all, slash) => ` ${name}="${escaped}"${slash ? ' /' : ''}>`);
    }

    const after = text.slice(0, tag.start) + open + text.slice(tag.end);
    const check = sceneTagAt(after, at);
    if (wanted.some(([name, value]) =>
        !check || String(check.attrs[String(name).toLowerCase()] ?? '') !== String(value ?? ''))) {
        return text;
    }
    return after;
}

/* ---------- code spans ---------- */

/** Keeps the scanner out of fenced blocks and inline code spans. */
function codeRanges(text) {
    const ranges = [];

    let fence = null;
    let lineStart = 0;

    while (lineStart < text.length) {
        const newline = text.indexOf('\n', lineStart);
        const lineEnd = newline < 0 ? text.length : newline;
        const line = text.slice(lineStart, lineEnd);
        const marker = /^ {0,3}(`{3,}|~{3,})/.exec(line);

        if (!fence && marker) {
            fence = { char: marker[1][0], length: marker[1].length, start: lineStart };
        } else if (fence && marker && marker[1][0] === fence.char && marker[1].length >= fence.length) {
            ranges.push([fence.start, newline < 0 ? text.length : newline + 1]);
            fence = null;
        }

        if (newline < 0) break;
        lineStart = newline + 1;
    }

    if (fence) ranges.push([fence.start, text.length]);

    let cursor = 0;
    while (cursor < text.length) {
        if (inside(ranges, cursor)) {
            cursor = nextAfter(ranges, cursor);
            continue;
        }

        if (text[cursor] !== '`') {
            cursor += 1;
            continue;
        }

        let run = 1;
        while (text[cursor + run] === '`') run += 1;

        let probe = cursor + run;
        let found = -1;

        while (probe < text.length) {
            if (inside(ranges, probe)) break;

            if (text[probe] === '`') {
                let length = 1;
                while (text[probe + length] === '`') length += 1;
                if (length === run) {
                    found = probe;
                    break;
                }
                probe += length;
            } else {
                probe += 1;
            }
        }

        if (found < 0) {
            cursor += run;
            continue;
        }

        ranges.push([cursor, found + run]);
        cursor = found + run;
    }

    ranges.sort((a, b) => a[0] - b[0]);
    return ranges;
}

function inside(ranges, position) {
    for (const [start, end] of ranges) {
        if (position < start) return false;
        if (position < end) return true;
    }
    return false;
}

function nextAfter(ranges, position) {
    for (const [, end] of ranges) {
        if (position < end) return end;
    }
    return position + 1;
}

/** A cheap monotonic membership test for positions read left to right. */
function rangeCheck(ranges) {
    let index = 0;
    return position => {
        while (index < ranges.length && ranges[index][1] <= position) index += 1;
        return index < ranges.length
            && ranges[index][0] <= position
            && position < ranges[index][1];
    };
}
