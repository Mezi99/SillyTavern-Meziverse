/**
 * Threads and Last seen: the map's two character views, pure data.
 *
 * Threads follows one named character through the places the scene tags say
 * they appeared in, in story order. Last seen keeps only each character's
 * most recent appearance. Neither is a simulation and neither guesses an
 * alias: names group only by exact folded equality, the same conservative
 * identity rule the rest of the map uses.
 *
 * Pure: atlas in, plain records out. No DOM, no storage, no clock, no random.
 */

import { foldSegment } from './mapdata.js';

/** The exact-match identity of one `present` name. */
export function personKey(name) {
    return foldSegment(String(name ?? '').trim());
}

const nonEmpty = value => (typeof value === 'string' ? value.trim() : '');

function initialOf(name) {
    const text = String(name ?? '').trim();
    return text ? Array.from(text)[0].toUpperCase() : '?';
}

/**
 * Every named character in the atlas, with their appearances in story order.
 *
 * `stops` collapses consecutive scenes at the same place into one run while
 * preserving returns (A → B → A). `visits` records one row per unique place
 * for cards and badges. Names group by folded equality only.
 *
 * @param {object|null} atlas
 * @returns {{ people: object[], byKey: Record<string, object> }}
 */
export function buildThreads(atlas) {
    const observations = Array.isArray(atlas?.observations) ? atlas.observations : [];
    const nodes = atlas?.nodes || {};
    const map = new Map();

    observations.forEach((obs, obsIndex) => {
        const nodeId = obs?.nodeId || '';
        if (!nodeId || !nodes[nodeId]) return;
        const names = Array.isArray(obs.present) ? obs.present : [];
        for (const raw of names) {
            const name = nonEmpty(raw);
            if (!name) continue;
            const key = personKey(name);
            if (!key) continue;
            let person = map.get(key);
            if (!person) {
                person = {
                    key,
                    name,
                    names: new Map(),
                    appearances: [],
                    firstObs: obsIndex,
                    lastObs: obsIndex,
                };
                map.set(key, person);
            }
            person.names.set(name, { count: (person.names.get(name)?.count || 0) + 1, last: obsIndex });
            person.appearances.push({
                obsIndex,
                nodeId,
                date: nonEmpty(obs.date),
                time: nonEmpty(obs.time),
                msgIndex: Number.isInteger(obs.at?.msgIndex) ? obs.at.msgIndex : -1,
            });
            person.lastObs = obsIndex;
        }
    });

    const people = [];
    for (const raw of map.values()) {
        // Display spelling: the most frequent raw form, ties to the latest.
        let bestName = raw.name;
        let bestCount = -1;
        let bestLast = -1;
        for (const [name, info] of raw.names) {
            if (info.count > bestCount || (info.count === bestCount && info.last > bestLast) || (info.count === bestCount && info.last === bestLast && name < bestName)) {
                bestName = name;
                bestCount = info.count;
                bestLast = info.last;
            }
        }

        const stops = [];
        const stopObs = [];
        for (const app of raw.appearances) {
            if (stops[stops.length - 1] === app.nodeId) continue;
            stops.push(app.nodeId);
            stopObs.push(app);
        }

        const visitByNode = new Map();
        stops.forEach((nodeId, index) => {
            let visit = visitByNode.get(nodeId);
            if (!visit) {
                visit = { nodeId, first: index, last: index, count: 0 };
                visitByNode.set(nodeId, visit);
            }
            visit.last = index;
            visit.count += 1;
        });

        const lastStop = stops[stops.length - 1];
        const lastApp = raw.appearances[raw.appearances.length - 1];
        const lastVisit = lastStop ? visitByNode.get(lastStop) : null;
        people.push({
            key: raw.key,
            name: bestName,
            initial: initialOf(bestName),
            firstObs: raw.firstObs,
            lastObs: raw.lastObs,
            appearanceCount: raw.appearances.length,
            stops,
            stopObs,
            visits: [...visitByNode.values()],
            placeCount: visitByNode.size,
            lastNodeId: lastStop || '',
            lastDate: lastApp?.date || '',
            lastTime: lastApp?.time || '',
            lastMsgIndex: lastApp?.msgIndex ?? -1,
            lastVisitCount: lastVisit?.count || 0,
        });
    }

    people.sort((a, b) => b.lastObs - a.lastObs || a.name.localeCompare(b.name));

    const byKey = {};
    for (const person of people) byKey[person.key] = person;
    return { people, byKey };
}

/**
 * Consecutive different-place legs of a thread, in story order.
 * @param {object|null} person
 * @returns {Array<{ from: string, to: string, index: number, total: number }>}
 */
export function threadSegments(person) {
    const stops = person?.stops || [];
    const out = [];
    for (let i = 0; i < stops.length - 1; i += 1) {
        if (stops[i] === stops[i + 1]) continue;
        out.push({ from: stops[i], to: stops[i + 1], index: i, total: stops.length - 1 });
    }
    return out;
}

/**
 * The ordinal chip on a stop: the first visit's number, plus ×count when the
 * place was visited more than once (e.g. a second stop seen twice is `2×2`).
 * @param {object|null} person
 * @param {string} nodeId
 * @returns {string}
 */
export function ordinalLabel(person, nodeId) {
    const visit = (person?.visits || []).find(v => v.nodeId === nodeId);
    if (!visit) return '';
    return `${visit.first + 1}${visit.count > 1 ? `\u00d7${visit.count}` : ''}`;
}

/** How many stops of the thread sit at one place. */
export function stopCount(person, nodeId) {
    const visit = (person?.visits || []).find(v => v.nodeId === nodeId);
    return visit ? visit.count : 0;
}

function plural(n, word) {
    return `${n} ${word}${n === 1 ? '' : 's'}`;
}

/**
 * The chip's summary line. Dates stay exactly as the scene wrote them.
 * @param {object|null} person
 * @param {(nodeId:string)=>string} placeName
 */
export function summaryLine(person, placeName) {
    if (!person) return '';
    const place = placeName(person.lastNodeId) || 'an unknown place';
    if (person.placeCount <= 1) return `1 place \u00b7 seen only at ${place}`;
    const date = person.lastDate ? `, ${person.lastDate}` : '';
    return `${plural(person.placeCount, 'place')} \u00b7 last seen ${place}${date}`;
}

/**
 * The picker row's smaller line: places and last place only.
 * @param {object|null} person
 * @param {(nodeId:string)=>string} placeName
 */
export function metaLine(person, placeName) {
    if (!person) return '';
    const place = placeName(person.lastNodeId) || 'an unknown place';
    if (person.placeCount <= 1) return `1 place \u00b7 only ${place}`;
    return `${plural(person.placeCount, 'place')} \u00b7 last ${place}`;
}

/**
 * Each character's most recent appearance, grouped by the place where it
 * happened. People inside one group are newest-first, and groups carry the
 * newest appearance among their members for a stable order.
 *
 * @param {object|null} atlas
 * @param {{people: object[], byKey: object}} [threads]
 * @returns {{ groups: object[], byNode: Record<string, object> }}
 */
export function buildLastSeen(atlas, threads = null) {
    const data = threads || buildThreads(atlas);
    const byNode = {};
    for (const person of data.people) {
        if (!person.lastNodeId) continue;
        let group = byNode[person.lastNodeId];
        if (!group) {
            group = {
                nodeId: person.lastNodeId,
                people: [],
                lastObs: -1,
            };
            byNode[person.lastNodeId] = group;
        }
        group.people.push({
            key: person.key,
            name: person.name,
            initial: person.initial,
            lastObs: person.lastObs,
            date: person.lastDate,
            time: person.lastTime,
            msgIndex: person.lastMsgIndex,
            placeCount: person.placeCount,
            lastNodeId: person.lastNodeId,
        });
        if (person.lastObs > group.lastObs) group.lastObs = person.lastObs;
    }
    const groups = Object.values(byNode);
    for (const group of groups) group.people.sort((a, b) => b.lastObs - a.lastObs || a.name.localeCompare(b.name));
    groups.sort((a, b) => b.lastObs - a.lastObs || a.nodeId.localeCompare(b.nodeId));
    return { groups, byNode };
}
