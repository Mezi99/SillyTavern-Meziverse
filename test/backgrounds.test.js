import test from 'node:test';
import assert from 'node:assert/strict';

import {
    BG_STORE_VERSION,
    BG_STORY_REPLIES,
    aliasLocation,
    brushTargetIndex,
    buildTransportRequest,
    buildWatcherRequest,
    cleanPlaceText,
    collapseTransports,
    currentRecord,
    decide,
    decideTransport,
    editPointerTake,
    extractRecentPlaces,
    fallbackLocationPrompt,
    fallbackTransportPrompt,
    findRecordByName,
    formatLatestStory,
    groupMessageByScene,
    isOurBackground,
    knownBackgroundsList,
    locationKey,
    lookupRecord,
    lookupTransport,
    normalizeStore,
    noteBaseline,
    parseWatcherReply,
    parkTransport,
    placeLabel,
    placeNamesLikelySame,
    placeShortName,
    planResolution,
    pruneStore,
    recoverCurrentKey,
    recordSrc,
    repaintRecord,
    repaintRecordFor,
    resolveRecordId,
    resolveStampId,
    restorePlan,
    isNoPicture,
    looksLikeChain,
    resolveWatcherClaim,
    sceneUrl,
    setStamp,
    stampOf,
    storeRecord,
    toCssBgUrl,
    transportOf,
} from '../src/backgrounds.js';
import {
    BG_STYLE_PRESETS,
    WATCHER_SCHEMA,
    compileBgPrompt,
    watcherSystemPrompt,
    watcherTransportSystemPrompt,
} from '../src/prompts.js';

test('locationKey folds spelling drift to one key', () => {
    assert.equal(locationKey('The city |  Docks | Pier 9 '), 'the city | docks | pier 9');
    assert.equal(locationKey('the city | Docks | PIER 9'), 'the city | docks | pier 9');
    assert.equal(locationKey(' The   Docks '), 'the docks');
    assert.equal(locationKey('[Metro City | Docks | Pier 9]'), locationKey('Metro City | Docks | Pier 9'), 'the note example\u2019s bracket echo never gets its own key');
    assert.equal(locationKey('Metro City | Docks | [Pier 9]'), locationKey('Metro City | Docks | Pier 9'), 'a bracketed level is the same place');
    assert.equal(locationKey(''), '');
    assert.equal(locationKey(null), '');
});

test('normalizeStore fills the shape and repairs what it can', () => {
    assert.deepEqual(normalizeStore(), {
        version: BG_STORE_VERSION,
        currentKey: null,
        keys: {},
        transports: {},
        records: {},
        nextId: 1,
    });

    const raw = {};
    assert.equal(normalizeStore(raw), raw, 'mutates in place - the store lives on chatMetadata');

    const messy = normalizeStore({
        currentKey: 'The Docks ',
        keys: { 'The Docks': 'bg_7', Elsewhere: 'bg_404', Dangling: 5 },
        records: { bg_7: { id: 'bg_7', path: '/images/docks.png' }, bg_9: 'junk' },
        nextId: 3,
    });
    assert.equal(messy.currentKey, 'the docks');
    assert.deepEqual(Object.keys(messy.keys), ['the docks']);
    assert.deepEqual(Object.keys(messy.records), ['bg_7']);
    assert.equal(messy.nextId, 10, 'ids are never recycled - not even the number of a corrupt record that gets pruned');

    const roomy = normalizeStore({ records: { bg_7: {} }, nextId: 99 });
    assert.equal(roomy.nextId, 99, 'a larger stored nextId is kept');
});

test('normalizeStore keeps a recorded baseline and prunes junk', () => {
    const kept = normalizeStore({ baseline: { lock: 'url("/bg/x.png")', shown: ' url("/bg/y.png") ' } });
    assert.deepEqual(kept.baseline, { lock: 'url("/bg/x.png")', shown: 'url("/bg/y.png")' });

    const empty = normalizeStore({ baseline: { lock: null, shown: '' } });
    assert.deepEqual(empty.baseline, { lock: null, shown: '' }, 'recorded as nothing is not unrecorded');

    for (const junk of ['x', 5, ['a'], { lock: 3, shown: '' }, { lock: null }, null]) {
        assert.equal(normalizeStore({ baseline: junk }).baseline, undefined, `junk baseline pruned: ${JSON.stringify(junk)}`);
    }
});

test('noteBaseline records the takeover once and never rewrites', () => {
    const store = normalizeStore();

    const first = noteBaseline(store, { lock: 'url("/bg/user.png")', shown: 'url("/bg/user.png")' });
    assert.deepEqual(first, { lock: 'url("/bg/user.png")', shown: 'url("/bg/user.png")' });

    const second = noteBaseline(store, { lock: null, shown: 'url("/bg/other.png")' });
    assert.deepEqual(second, first, 'the first takeover wins');
});

test('noteBaseline refuses to invent a baseline behind our own image', () => {
    const store = normalizeStore();
    storeRecord(store, { key: 'Pier 9', place: 'Pier 9', prompt: 'p', path: '/images/pier.png' });

    // Drawn before the baseline bookkeeping existed: the lock is already
    // ours, the pre-chain state is unknowable, so nothing is recorded.
    assert.equal(noteBaseline(store, { lock: toCssBgUrl('/images/pier.png'), shown: '' }), undefined);
    assert.equal(store.baseline, undefined);

    assert.ok(noteBaseline(store, { lock: null, shown: '' }), 'a lockless chat records, even when found empty');
});

test('restorePlan hands back the baseline, unlocks legacy, stands down for the user', () => {
    const ours = toCssBgUrl('/images/pier.png');

    const store = normalizeStore();
    storeRecord(store, { key: 'Pier 9', place: 'Pier 9', prompt: 'p', path: '/images/pier.png' });
    noteBaseline(store, { lock: null, shown: 'url("/bg/global.png")' });

    assert.deepEqual(restorePlan(store, ours), {
        action: 'restore',
        baseline: { lock: null, shown: 'url("/bg/global.png")' },
    });
    assert.deepEqual(restorePlan(store, 'url("/bg/user.png")'), { action: 'none' }, 'the user locked their own: theirs');
    assert.deepEqual(restorePlan(store, null), { action: 'none' }, 'nothing of ours on screen');
    assert.deepEqual(restorePlan(store, '   '), { action: 'none' });

    const legacy = normalizeStore();
    storeRecord(legacy, { key: 'Pier 9', place: 'Pier 9', prompt: 'p', path: '/images/pier.png' });
    assert.deepEqual(restorePlan(legacy, ours), { action: 'unlock' }, 'drawn before baselines existed: SillyTavern unlocks');
    assert.deepEqual(restorePlan(legacy, 'url("/bg/user.png")'), { action: 'none' }, 'even legacy stands down for the user');

    const empty = normalizeStore();
    storeRecord(empty, { key: 'Pier 9', place: 'Pier 9', prompt: 'p', path: '/images/pier.png' });
    noteBaseline(empty, { lock: null, shown: '' });
    assert.deepEqual(restorePlan(empty, ours), { action: 'unlock' },
        'a baseline of nothing to hand back unlocks - never paints a hole');

    assert.equal(isOurBackground(store, ours), true, 'the record path marks the background ours');
    assert.equal(isOurBackground(store, '/images/pier.png'), true, 'the raw path too');
    assert.equal(isOurBackground(store, 'url("/bg/user.png")'), false);
    assert.equal(isOurBackground(normalizeStore(), ours), false, 'an empty store owns nothing');
});

test('storeRecord keeps the newest image per place and rebinds current', () => {
    const store = normalizeStore();

    const first = storeRecord(store, {
        key: 'The city | Docks | Pier 9',
        place: 'Pier 9',
        prompt: 'a wooden pier at dusk',
        path: '/images/pier.png',
    });
    assert.equal(first.id, 'bg_1');
    assert.equal(first.url, 'url("/images/pier.png")');
    assert.equal(store.currentKey, 'the city | docks | pier 9');
    assert.equal(currentRecord(store), first);

    const again = storeRecord(store, {
        key: 'The city | Docks | Pier 9',
        place: 'Pier 9',
        prompt: 'new',
        path: '/images/pier2.png',
    });
    assert.equal(again.id, 'bg_2', 'without overwrite every generation adds a record');
    assert.equal(lookupRecord(store, 'The city | Docks | Pier 9'), again, 'the key follows the newest record');

    const fresh = storeRecord(store, {
        key: 'The city | Docks | Pier 9',
        place: 'Pier 9',
        prompt: 'fresher',
        path: '/images/pier3.png',
        overwrite: true,
    });
    assert.equal(fresh.id, 'bg_2', 'overwrite replaces the record in place');
    assert.equal(store.records.bg_2.prompt, 'fresher');
    assert.equal(store.nextId, 3);

    assert.equal(storeRecord(store, { place: '', path: '' }), null, 'a missing place or path is refused');
});

test('aliasLocation folds a spelling drift onto the matched record', () => {
    const store = normalizeStore();
    const record = storeRecord(store, {
        key: 'The Docks',
        place: 'The Docks',
        prompt: 'rain-slick docks',
        path: '/images/docks.png',
    });

    const aliased = aliasLocation(store, 'The Docks!!', 'bg_1');
    assert.equal(aliased, record);
    assert.equal(store.keys['the docks!!'], 'bg_1');
    assert.equal(store.currentKey, 'the docks!!');

    assert.equal(aliasLocation(store, 'Elsewhere', 'bg_404'), null, 'an unknown id is refused');
});

test('editPointerTake hands an edit the picture of the place it named', () => {
    const store = normalizeStore();
    storeRecord(store, {
        key: "USA | Brooklyn | Tyler's house | Living room",
        place: "USA | Brooklyn | Tyler's house | Living room",
        prompt: 'one',
        path: '/one.png',
    });
    storeRecord(store, {
        key: "USA | Brooklyn | Tyler's house | Living room balcony",
        place: "USA | Brooklyn | Tyler's house | Living room balcony",
        prompt: 'two',
        path: '/two.png',
    });

    // The review folds the living room into the balcony: the edit names the
    // balcony's string and the reply takes that pointer - and the other
    // direction takes the living room's. Whichever name survives, its
    // picture wins.
    assert.equal(editPointerTake(store, "USA | Brooklyn | Tyler's house | Living room balcony", 'bg_1'), 'bg_2');
    assert.equal(editPointerTake(store, "USA | BROOKLYN | tyler's house | living room", 'bg_2'), 'bg_1', 'the identical string takes it, case and all');

    assert.equal(editPointerTake(store, "USA | Brooklyn | Tyler's house | Living room", 'bg_1'), null, 'already wearing its own place\u2019s picture');
    assert.equal(editPointerTake(store, "USA | Brooklyn | Tyler's house | Living room balcony 2", 'bg_1'), null, 'a different name is its own place - the watcher judges');
    assert.equal(editPointerTake(store, "USA | Brooklyn | Tyler's house | Kitchen", 'bg_1'), null, 'a place never drawn has no pointer to take');
    assert.equal(editPointerTake(store, '', 'bg_1'), null, 'a missing place takes nothing');
});

test('storeRecord replaces a place\u2019s record in place - folds included', () => {
    const store = normalizeStore();
    const first = storeRecord(store, { key: 'A', place: 'A', prompt: 'one', path: '/one.png' });

    // The brush on the place: its own record is replaced in place, so every
    // reply at that place repaints together and the pointer never moves.
    const again = storeRecord(store, { key: 'A', place: 'A', prompt: 'two', path: '/two.png', overwrite: true });
    assert.equal(again.id, first.id, 'the place keeps its record and the picture is replaced');
    assert.equal(again.path, '/two.png');

    // A fold: one record registered under two names - the user's own "same
    // as" decision. The brush repaints it in place all the same: one place in
    // two spellings gets one fresh picture, every folded name wearing it.
    aliasLocation(store, 'B', first.id);
    const fresh = storeRecord(store, { key: 'A', place: 'A', prompt: 'three', path: '/three.png', overwrite: true });
    assert.equal(fresh.id, first.id, 'a shared record is repainted in place - the pointer never moves');
    assert.equal(store.records.bg_1.path, '/three.png');
    assert.equal(store.keys[locationKey('B')], first.id, 'the folded name wears the fresh picture too');
});

test('repaintRecord swaps the picture under a record and touches nothing else', () => {
    const store = normalizeStore();
    const record = storeRecord(store, { key: 'A', place: 'A', prompt: 'a pier at dusk', path: '/one.png' });
    aliasLocation(store, 'B', record.id);

    const fresh = repaintRecord(store, 'bg_1', { path: '/two.png' });
    assert.equal(fresh, record);
    assert.equal(record.path, '/two.png');
    assert.equal(record.url, 'url("/two.png")');
    assert.equal(record.prompt, 'a pier at dusk', 'the prompt stays as the library saved it - bare, style-free');
    assert.equal(store.records.bg_1, record, 'the id never moves');
    assert.equal(store.keys[locationKey('A')], 'bg_1', 'the key is untouched');
    assert.equal(store.keys[locationKey('B')], 'bg_1', 'the folded name too');
    assert.equal(store.nextId, 2, 'no record is minted');

    const ride = parkTransport(store, { vehicle: 'CV-7742 Shuttle', place: 'Outer Rim | En Route | CV-7742 Shuttle', prompt: 'interior', path: '/in.png' });
    assert.equal(repaintRecord(store, ride.id, { path: '/in2.png' }).path, '/in2.png', 'a ride interior repaints the same way');
    assert.equal(lookupTransport(store, 'CV-7742 Shuttle')?.id, ride.id, 'the parking lot still points at it');

    assert.equal(repaintRecord(store, 'bg_999', { path: '/x.png' }), null, 'an unknown record is refused');
    assert.equal(repaintRecord(store, 'bg_1', { path: '  ' }), null, 'a missing path is refused');
});

test('collapseTransports reads each variant and writes only that variant', () => {
    const store = normalizeStore();
    const emira = parkTransport(store, { vehicle: "Jin's Lotus Emira", place: "City | En Route | Jin's Lotus Emira", prompt: 'sports car interior', path: '/emira.png', createdAt: 1 });
    const chevy = parkTransport(store, { vehicle: "Mike's Chevy GMT400", place: "City | En Route | Mike's Chevy GMT400", prompt: 'truck interior', path: '/chevy.png', createdAt: 2 });
    const docks = storeRecord(store, { key: 'City | Docks', place: 'City | Docks', prompt: 'wet docks at night', path: '/docks.png' });

    // One reply, two swipes in two different rides: each variant keeps its
    // own interior - the active variant's reading never writes the other.
    const rides = {
        mes: '<scene location="City | En Route | Jin\'s Lotus Emira" /> x',
        swipes: [
            '<scene location="City | En Route | Jin\'s Lotus Emira" /> x',
            '<scene location="City | En Route | Mike\'s Chevy GMT400" /> y',
        ],
        swipe_id: 0,
        swipe_info: [{ extra: {} }, { extra: {} }],
    };
    setStamp(rides, 0, emira.id);
    setStamp(rides, 1, chevy.id);
    collapseTransports(store, [rides]);
    assert.equal(stampOf(rides, 0), emira.id);
    assert.equal(stampOf(rides, 1), chevy.id, 'one variant\u2019s ride never writes another variant\u2019s picture');

    // A variant whose text ends in a place keeps its place picture while its
    // sibling's ride normalizes.
    const mixed = {
        mes: '<scene location="City | En Route | Jin\'s Lotus Emira" /> x',
        swipes: [
            '<scene location="City | En Route | Jin\'s Lotus Emira" /> x',
            '<scene location="City | Docks" /> z',
        ],
        swipe_id: 0,
        swipe_info: [{ extra: {} }, { extra: {} }],
    };
    setStamp(mixed, 0, emira.id);
    setStamp(mixed, 1, docks.id);
    collapseTransports(store, [mixed]);
    assert.equal(stampOf(mixed, 0), emira.id);
    assert.equal(stampOf(mixed, 1), docks.id, 'a place variant is never stomped by its sibling\u2019s ride');
});

test('repaintRecordFor finds the picture in effect, the place, or the parking lot', () => {
    const store = normalizeStore();
    const emira = parkTransport(store, { vehicle: "Jin's Lotus Emira", place: "City | En Route | Jin's Lotus Emira", prompt: 'sports car interior', path: '/emira.png' });
    const docks = storeRecord(store, { key: 'City | Docks', place: 'City | Docks', prompt: 'wet docks at night', path: '/docks.png' });

    // A ride turn with no stamp of its own finds the parking lot - the
    // brush must never stand aside while the lot holds the interior.
    const rideTurn = msg('<scene location="City | En Route | Jin\'s Lotus Emira" /> x');
    assert.equal(repaintRecordFor(store, [rideTurn], 0), emira, 'the lot answers for a ride turn with no stamp');

    // The picture in effect wins: a turn wearing a record repaints that one.
    const carried = msg('<scene location="City | En Route | Jin\'s Lotus Emira" /> x');
    setStamp(carried, 0, docks.id);
    assert.equal(repaintRecordFor(store, [carried], 0), docks, 'the stamp walk-back is the picture in effect');

    // A place turn resolves to its own record.
    const placeTurn = msg('<scene location="City | Docks" /> x');
    assert.equal(repaintRecordFor(store, [placeTurn], 0), docks);

    // Nothing anywhere: no saved prompt, the brush stands aside.
    assert.equal(repaintRecordFor(store, [msg('<scene location="Nowhere | Far" /> x')], 0), null);
    assert.equal(repaintRecordFor(store, [], 0), null);
});

test('resolveRecordId tolerates every way the watcher writes an id', () => {
    const store = normalizeStore();
    storeRecord(store, { key: 'A', place: 'A', prompt: 'p', path: '/a.png' });

    assert.equal(resolveRecordId(store, 'bg_1'), 'bg_1');
    assert.equal(resolveRecordId(store, '1'), 'bg_1');
    assert.equal(resolveRecordId(store, 1), 'bg_1');
    assert.equal(resolveRecordId(store, 'nope'), null);
    assert.equal(resolveRecordId(store, null), null);
});

test('recoverCurrentKey trusts the background SillyTavern restored', () => {
    const store = normalizeStore();
    storeRecord(store, { key: 'The Docks', place: 'The Docks', prompt: 'p', path: '/images/docks.png' });
    storeRecord(store, { key: 'Pier 9', place: 'Pier 9', prompt: 'p', path: '/images/pier.png' });

    assert.equal(recoverCurrentKey(store, 'url("/images/docks.png")'), 'the docks');
    assert.equal(store.currentKey, 'the docks');
    assert.equal(recoverCurrentKey(store, '/images/pier.png'), 'pier 9', 'the raw path matches too');
    assert.equal(recoverCurrentKey(store, 'url("/images/none.png")'), null);
    assert.equal(store.currentKey, null);
    assert.equal(recoverCurrentKey(store, ''), null);
});

test('toCssBgUrl wraps paths the way SillyTavern reads them', () => {
    assert.equal(toCssBgUrl('/images/docks.png'), 'url("/images/docks.png")');
    assert.equal(toCssBgUrl('/images/my pier.png'), 'url("/images/my%20pier.png")');
    assert.equal(toCssBgUrl(''), '');
});

test('recordSrc peels the css wrapper off for an image element', () => {
    assert.equal(recordSrc({ url: 'url("/images/docks.png")', path: '/images/docks.png' }), '/images/docks.png');
    assert.equal(recordSrc({ url: "url('/images/my%20pier.png')" }), '/images/my%20pier.png');
    assert.equal(recordSrc({ url: 'url(/images/docks.png)' }), '/images/docks.png');
    assert.equal(recordSrc({ url: 'url("data:image/png;base64,AAAA")' }), 'data:image/png;base64,AAAA');

    // a watcher's raw url needs no unwrapping
    assert.equal(recordSrc({ url: '/images/docks.png' }), '/images/docks.png');
    assert.equal(recordSrc({ url: 'https://host/p.png' }), 'https://host/p.png');

    // no url at all: the file the wrapper would have been made from
    assert.equal(recordSrc({ path: '/images/my pier.png' }), '/images/my pier.png');
    assert.equal(recordSrc({ url: 'url("")', path: '/images/docks.png' }), '/images/docks.png');
    assert.equal(recordSrc({}), '');
    assert.equal(recordSrc(null), '');
});

test('sceneUrl trusts authored urls and nothing else', () => {
    assert.equal(sceneUrl('url("/images/docks.png")'), 'url("/images/docks.png")');
    assert.equal(sceneUrl("url('/images/docks.png')"), "url('/images/docks.png')");
    assert.equal(sceneUrl('  url(/images/docks.png)  '), 'url(/images/docks.png)');

    assert.equal(sceneUrl('cross-fade(url("/a.png") 98.4%, url("/b.png"))'), null,
        'a computed transition is machine syntax: poison in a custom property');
    assert.equal(sceneUrl('none'), null);
    assert.equal(sceneUrl(''), null);
    assert.equal(sceneUrl(null), null);
});

test('isNoPicture knows the shapes of nothing showing', () => {
    assert.equal(isNoPicture(''), true);
    assert.equal(isNoPicture(null), true);
    assert.equal(isNoPicture('none'), true);
    assert.equal(isNoPicture('NONE'), true);
    assert.equal(isNoPicture('url("backgrounds/__transparent.png")'), true);
    assert.equal(isNoPicture("url('backgrounds/__transparent.png')"), true);
    assert.equal(isNoPicture('url(backgrounds/__transparent.png)'), true);
    assert.equal(isNoPicture('url("/user/images/docks.png")'), false);
    assert.equal(isNoPicture('url("backgrounds/city rain.png")'), false);
    assert.equal(isNoPicture('cross-fade(url("/a.png") 50%, none)'), false);
});

test('sceneUrl with a base speaks absolute urls only', () => {
    const base = 'https://st.test/app/page';
    assert.equal(sceneUrl('url("backgrounds/a.png")', base), 'url("https://st.test/app/backgrounds/a.png")');
    assert.equal(sceneUrl('url(/bg/a.png)', base), 'url("https://st.test/bg/a.png")');
    assert.equal(sceneUrl('url("bg/a b.png")', base), 'url("https://st.test/app/bg/a%20b.png")');
    assert.equal(sceneUrl("url('https://cdn.test/a.png')", base), 'url("https://cdn.test/a.png")');
    assert.equal(sceneUrl('url(data:image/png;base64,xx)', base), 'url(data:image/png;base64,xx)');
    assert.equal(sceneUrl('url("a.png")'), 'url("a.png")');
    assert.equal(sceneUrl('cross-fade(url("/a.png"))', base), null);
    assert.equal(sceneUrl(42), null);
});

test('knownBackgroundsList serves the newest places first, and all of them by default', () => {
    const store = normalizeStore();
    storeRecord(store, { key: 'A', place: 'A', prompt: 'pa', path: '/a.png', createdAt: 1 });
    storeRecord(store, { key: 'B', place: 'B', prompt: 'pb', path: '/b.png', createdAt: 3 });
    storeRecord(store, { key: 'C', place: 'C', prompt: 'pc', path: '/c.png', createdAt: 2 });

    const list = knownBackgroundsList(store, { limit: 2 });
    assert.deepEqual(list.map(entry => entry.place), ['B', 'C']);
    assert.deepEqual(Object.keys(list[0]), ['id', 'place', 'prompt', 'vehicle', 'space']);
    assert.deepEqual(knownBackgroundsList(store).map(entry => entry.place), ['B', 'C', 'A'], 'the default menu is never capped');
});

test('pruneStore retires the fold loser the moment nothing wears it', () => {
    const store = normalizeStore();
    storeRecord(store, { key: 'Living room', place: 'Living room', prompt: 'one', path: '/one.png' });
    storeRecord(store, { key: 'Living room balcony', place: 'Living room balcony', prompt: 'two', path: '/two.png' });

    const reply = { mes: 'x', extra: {} };
    setStamp(reply, 0, 'bg_1');

    // The user folds the living room into the balcony: the reply takes the
    // balcony's pointer and the loser leaves the library at once - its name
    // with it, ids never recycled.
    setStamp(reply, 0, 'bg_2');
    assert.equal(pruneStore(store, [reply]), true);
    assert.equal(store.records.bg_1, undefined, 'the loser is retired');
    assert.equal(store.keys[locationKey('Living room')], undefined, 'and its name with it');
    assert.equal(store.records.bg_2.prompt, 'two', 'the survivor keeps its picture');
    assert.equal(pruneStore(store, [reply]), false, 'nothing left to prune');
});

test('normalizeStore makes the map key the identity', () => {
    const store = normalizeStore({
        records: { bg_5: { id: 'bg_3', place: 'A', prompt: 'p', path: '/a.png' } },
        keys: { a: 'bg_5' },
        nextId: 1,
    });

    assert.equal(store.records.bg_5.id, 'bg_5', 'a hand-edited id follows the map key - stamps and records never desynchronise');
    assert.equal(store.keys.a, 'bg_5');
    assert.equal(store.nextId, 6, 'the counter reads the keys');
});

test('decide turns a resolved place into none, apply, or watch', () => {
    const store = normalizeStore();
    assert.deepEqual(decide(store, ''), { action: 'none', record: null });

    const docks = storeRecord(store, { key: 'The Docks', place: 'The Docks', prompt: 'p', path: '/images/docks.png' });
    assert.deepEqual(decide(store, 'the docks'), { action: 'none', record: docks }, 'already on screen');

    storeRecord(store, { key: 'Pier 9', place: 'Pier 9', prompt: 'p', path: '/images/pier.png' });
    const back = decide(store, 'The Docks');
    assert.equal(back.action, 'apply', 'a place seen before comes back from the cache');
    assert.equal(back.record.path, '/images/docks.png');

    assert.deepEqual(decide(store, 'Somewhere New'), { action: 'watch', record: null }, 'a new place asks the watcher');
});

const msg = mes => ({ mes });

test('groupMessageByScene groups narration under the scene it happens in', () => {
    const groups = groupMessageByScene(
        'Pier approach. <scene date="Tuesday, March 4 · 9:40 PM" location="The city | Docks | Pier 9" weather="Rain" /> Rain hammers the planks. <scene location="The Docks" /> Silence on the boards.',
    );

    assert.deepEqual(groups, [
        { place: '', date: '', time: '', weather: '', text: 'Pier approach.' },
        { place: 'The city | Docks | Pier 9', date: 'Tuesday, March 4', time: '9:40 PM', weather: 'Rain', text: 'Rain hammers the planks.' },
        { place: 'The Docks', date: '', time: '', weather: '', text: 'Silence on the boards.' },
    ]);
});

test('groupMessageByScene strips other tags out of the narration', () => {
    const groups = groupMessageByScene('Walk on. <scene location="A" /> At the pier. <ledger>secret</ledger>');
    assert.deepEqual(groups.map(group => group.text), ['Walk on.', 'At the pier.']);
});

test('extractRecentPlaces walks the latest replies backwards, oldest first', () => {
    const messages = [
        msg('<scene location="The Docks" /> ...'),
        msg('plain text'),
        msg('<scene location="Pier 9" /> ...'),
        msg('<scene location="Pier 9" /> again'),
    ];

    assert.deepEqual(extractRecentPlaces(messages, { limit: 6 }), ['The Docks', 'Pier 9']);
});

test('formatLatestStory groups by scene when tagged and stays raw when not', () => {
    const messages = [msg('Pre. <scene location="A" weather="Rain" /> Post.')];

    assert.equal(formatLatestStory(messages, { tagged: true, count: 2 }), 'Pre.\nSCENE: A [World location: A] (Rain)\nPost.');
    assert.equal(formatLatestStory(messages, { tagged: false, count: 2 }), 'Pre. <scene location="A" weather="Rain" /> Post.');
    assert.equal(formatLatestStory([msg('one'), msg('two')], { tagged: false, count: 1 }), 'two', 'the window is the last count replies');

    const polluted = [msg('<scene date="[Friday]" location="[Metro City | Pier 9]" weather="[Cool]" /> x')];
    assert.equal(
        formatLatestStory(polluted, { tagged: true, count: 1 }),
        'SCENE: Pier 9 [World location: Metro City | Pier 9] (Friday, Cool)\nx',
        'the note example\'s bracket echo never reaches the story blocks');
});

test('buildWatcherRequest serves the store and the story, and knows force', () => {
    const store = normalizeStore();
    const messages = [msg('<scene location="A" /> x')];

    const empty = buildWatcherRequest({ store, messages, tagged: true, count: 2 });
    assert.ok(empty.prompt.includes('<currentBackground>\nnone yet\n</currentBackground>'));
    assert.ok(empty.prompt.includes('<knownBackgrounds>\nKNOWN BACKGROUNDS (IMAGE LIBRARY)\nnone\n</knownBackgrounds>'));
    assert.ok(empty.prompt.includes('<recentPlaces>\nA [World location: A]\n</recentPlaces>'));
    assert.ok(empty.prompt.includes('<latestStory>\n'));
    assert.equal(empty.jsonSchema, WATCHER_SCHEMA);
    assert.equal(empty.systemPrompt, watcherSystemPrompt());

    storeRecord(store, { key: 'A', place: 'A', prompt: 'a pier at dusk', path: '/a.png' });
    const full = buildWatcherRequest({ store, messages, tagged: true, count: 2 });
    assert.ok(full.prompt.includes('<currentBackground>\nid: bg_1, A [World location: A], Description: a pier at dusk\n</currentBackground>'));
    assert.ok(full.prompt.includes('- bg_1: A [World location: A], Description: a pier at dusk (on screen)'), 'the on-screen entry is marked so the model can copy its id');

    assert.ok(watcherSystemPrompt({ force: true }).includes('fresh image'), 'force switches matching off');
});

test('the watcher menu lists the whole library, never a newest few', () => {
    const store = normalizeStore();
    for (let i = 1; i <= 15; i += 1) {
        storeRecord(store, { key: `Place ${i}`, place: `Place ${i}`, prompt: `p${i}`, path: `/${i}.png`, createdAt: i });
    }

    const request = buildWatcherRequest({ store, messages: [msg('<scene location="Place 15" /> x')], tagged: true });
    for (let i = 1; i <= 15; i += 1) {
        assert.ok(request.prompt.includes(`- bg_${i}: Place ${i} `), `bg_${i} is on the menu - a judge that cannot see a picture cannot name it`);
    }
});

test('watcherSystemPrompt keeps the answer format while the core stays tunable', () => {
    assert.ok(watcherSystemPrompt().includes('grouped by scene blocks'), 'the scene-tagged hand leans on the scene structure');
    assert.ok(watcherSystemPrompt({ tagged: false }).includes('no scene markers'), 'the plain-prose hand gets the raw-prose core');

    const custom = watcherSystemPrompt({ core: 'Describe places like a haiku.' });
    assert.ok(custom.startsWith('Describe places like a haiku.'));
    for (const example of [
        '- same:  {"state":"same","knownId":null,"place":"<short name of the current place>","prompt":""}',
        '- known: {"state":"known","knownId":"<id from <knownBackgrounds>, copied exactly, e.g. bg_1>","place":"<short name>","prompt":""}',
        '- new:   {"state":"new","knownId":null,"place":"<short name>","prompt":"<the description>"}',
    ]) {
        assert.ok(custom.includes(example), `the answer format is appended whatever the core says: ${example}`);
        assert.ok(watcherSystemPrompt({ tagged: false }).includes(example), 'the plain-prose hand gets the same protocol');
    }
    assert.ok(custom.includes('The code decides the state from the id, not from your state word.'));

    const forced = watcherSystemPrompt({ force: true, core: 'Describe places like a haiku.' });
    assert.ok(forced.includes('fresh image'), 'force switches matching off');
    assert.ok(forced.includes('The code decides the state from the id'), 'the id rule survives force');
});

test('buildWatcherRequest uses the core and the hand it is given', () => {
    const store = normalizeStore();
    const request = buildWatcherRequest({ store, messages: [msg('<scene location="A" /> x')], systemCore: 'My own rules.' });
    assert.ok(request.systemPrompt.startsWith('My own rules.'));
    assert.ok(request.systemPrompt.includes('- same:  {"state":"same","knownId":null'));
    assert.equal(request.responseLength, undefined, 'no cap: providers that count the prompt against the budget starve the answer');
});

test('buildWatcherRequest reads only the last reply by default', () => {
    const store = normalizeStore();
    const messages = [msg('the pier at dawn'), msg('the warehouse at midnight')];

    const request = buildWatcherRequest({ store, messages, tagged: false });
    assert.equal(BG_STORY_REPLIES, 1);
    assert.ok(request.prompt.includes('<latestStory>\nthe warehouse at midnight'));
    assert.ok(!request.prompt.includes('the pier at dawn'), 'story context is hardcoded to the last reply');
});

test('planResolution runs the free outcomes at any pace and throttles the costly half', () => {
    const record = { id: 'bg_1' };

    // The default pace draws on every AI reply.
    assert.deepEqual(planResolution({ step: null, counter: 0, every: 1 }), { go: 'watch', record: null, counter: 0 });

    // A tagged reply's free outcomes run at once - no call, no image - and
    // still count the reply on the clock.
    assert.deepEqual(planResolution({ step: { action: 'none', record }, counter: 0, every: 5 }), { go: 'unchanged', record, counter: 1 });
    assert.deepEqual(planResolution({ step: { action: 'apply', record }, counter: 2, every: 5 }), { go: 'cached', record, counter: 3 });

    // The watcher and its image wait for the pace; replies between draws
    // keep the picture they carried.
    assert.deepEqual(planResolution({ step: null, counter: 0, every: 3 }), { go: 'keep', record: null, counter: 1 });
    assert.deepEqual(planResolution({ step: null, counter: 1, every: 3 }), { go: 'keep', record: null, counter: 2 });
    assert.deepEqual(planResolution({ step: null, counter: 2, every: 3 }), { go: 'watch', record: null, counter: 0 });
    assert.deepEqual(planResolution({ step: { action: 'watch', record: null }, counter: 2, every: 3 }), { go: 'watch', record: null, counter: 0 });

    // The brush never waits and never counts.
    assert.deepEqual(planResolution({ step: { action: 'none', record }, force: true, counter: 2, every: 3 }), { go: 'watch', record: null, counter: 2 });

    // A missing or broken setting clamps to 1.
    assert.equal(planResolution({ step: null, counter: 4, every: 0 }).go, 'watch');
});

test('parseWatcherReply reads the JSON, the text protocol, or a bare description', () => {
    assert.deepEqual(
        parseWatcherReply('{"state":"same","knownId":null,"place":"Pier 9","prompt":""}'),
        { state: 'same', knownId: null, place: 'Pier 9', prompt: '' },
    );
    assert.deepEqual(
        parseWatcherReply('Here you go:\n```json\n{"state":"known","knownId":3,"place":"Docks","prompt":""}\n```'),
        { state: 'known', knownId: '3', place: 'Docks', prompt: '' },
    );
    assert.deepEqual(
        parseWatcherReply('{"state":"unchanged","knownId":null,"place":"","prompt":""}'),
        { state: 'same', knownId: null, place: '', prompt: '' },
        'the state word is judged by meaning too',
    );
    assert.deepEqual(
        parseWatcherReply('{"state":"known","knownId":null,"place":"Docks","prompt":""}'),
        { state: 'known', knownId: null, place: 'Docks', prompt: '' },
        'a null id still parses - the resolver checks the name instead',
    );

    assert.deepEqual(parseWatcherReply('SAME'), { state: 'same', knownId: null, place: '', prompt: '' });
    assert.deepEqual(parseWatcherReply('KNOWN bg_3'), { state: 'known', knownId: 'bg_3', place: '', prompt: '' });
    assert.deepEqual(
        parseWatcherReply('KNOWN bg_3, the same pier'),
        { state: 'known', knownId: 'bg_3', place: '', prompt: '' },
        'the id capture stops at punctuation - a trailing comma never fails the claim',
    );
    assert.deepEqual(
        parseWatcherReply('KNOWN bg_3 - the one from before'),
        { state: 'known', knownId: 'bg_3', place: '', prompt: '' },
    );
    assert.deepEqual(
        parseWatcherReply('NEW\na pier at dusk, rain hammering the planks'),
        { state: 'new', knownId: null, place: '', prompt: 'a pier at dusk, rain hammering the planks' },
    );

    // Junk dies at the parser - whatever shape it arrives in, it never
    // reaches the image API.
    assert.equal(
        parseWatcherReply('{"state":"new","knownId":null,"place":"Pier 9","prompt":{}}').prompt,
        '',
        'an object is not "[object Object]"',
    );
    assert.equal(
        parseWatcherReply('{"state":"new","knownId":null,"place":"Pier 9","prompt":["a","b"]}').prompt,
        '',
        'an array is not "a,b"',
    );
    assert.equal(
        parseWatcherReply('{"state":"new","knownId":null,"place":"Pier 9","prompt":"I cannot do that"}').prompt,
        '',
        'a two-word refusal is not a description - the JSON branch is policed like the text one',
    );
    assert.equal(
        parseWatcherReply('{"state":"new","knownId":null,"place":{},"prompt":""}').place,
        '',
        'an object is not a place name either',
    );
    assert.equal(
        parseWatcherReply('KNOWN bg_3\nI refuse').prompt,
        '',
        'the force path never paints a refusal either',
    );
    assert.deepEqual(
        parseWatcherReply('NEW\nshort'),
        { state: 'new', knownId: null, place: '', prompt: '' },
        'a short answer earns the forced re-ask and then the template',
    );

    assert.deepEqual(
        parseWatcherReply('a lone pier at dusk, rain'),
        { state: 'new', knownId: null, place: '', prompt: 'a lone pier at dusk, rain' },
        'a bare description counts as new',
    );
    assert.equal(parseWatcherReply(''), null);
    assert.equal(parseWatcherReply('{"state":"???"}'), null, 'an unknown state is not guessed at');

    assert.ok(looksLikeChain('Metro City | Docks | Pier 9'));
    assert.ok(looksLikeChain('Pier 9 [World location: Metro City | Pier 9]'));
    assert.ok(!looksLikeChain('a wet timber pier with brass lamps at dusk'));

    assert.equal(parseWatcherReply('Metro City | Docks | Pier 9'), null, 'a bare location chain is not a picture');
    assert.equal(parseWatcherReply('{"state":"new","knownId":null,"place":"Pier 9","prompt":"a wet pier at'), null, 'a truncated JSON is not a description');
    assert.equal(parseWatcherReply('I cannot help with that.'), null, 'a short refusal is not a description');
    assert.equal(
        parseWatcherReply('{"state":"new","knownId":null,"place":"Pier 9","prompt":"Metro City | Docks | Pier 9"}').prompt,
        '',
        'a chain inside a JSON answer never reaches the image model',
    );
    assert.equal(
        parseWatcherReply('{"state":"new","knownId":null,"place":"Pier 9","prompt":"a wet timber pier at dusk, rain on the planks"}').prompt,
        'a wet timber pier at dusk, rain on the planks',
        'a real prose description is untouched',
    );
});

test('findRecordByName catches spelling drift and keeps the two pools apart', () => {
    const store = normalizeStore();
    const pier = storeRecord(store, { place: 'Metro City | Docks | Pier 9', prompt: 'a pier', path: '/p.png' });
    const ride = parkTransport(store, { vehicle: 'CV-7742 Shuttle', place: 'Space | En Route | CV-7742 Shuttle', prompt: 'a cabin', path: '/s.png' });

    assert.equal(findRecordByName(store, 'Pier No9')?.id, pier.id, 'the old decide matcher folds a spelling drift');
    assert.equal(findRecordByName(store, 'CV-7742 Shuttle', 'transport')?.id, ride.id);
    assert.equal(findRecordByName(store, 'CV-7742 Shuttle'), null, 'a ride never answers for a place');
    assert.equal(findRecordByName(store, 'Never Seen Before'), null);
});

test('resolveWatcherClaim decides from the id, never from the state word', () => {
    const store = normalizeStore();
    const pier = storeRecord(store, { place: 'Pier 9', prompt: 'a pier', path: '/p.png' });
    const rooftop = storeRecord(store, { place: 'Rooftop', prompt: 'a roof', path: '/r.png' });

    assert.deepEqual(
        resolveWatcherClaim({ store, answer: { state: 'known', knownId: '1', place: '', prompt: '' }, target: 'Pier No9', baseline: pier }),
        { action: 'same', id: pier.id, prompt: '', reason: '' },
        'the on-screen id means "same" whatever the model called it',
    );
    assert.deepEqual(
        resolveWatcherClaim({ store, answer: { state: 'same', knownId: 'bg_2', place: '', prompt: '' }, target: 'Rooftop', baseline: pier }),
        { action: 'known', id: rooftop.id, prompt: '', reason: '' },
        'a same claim for a known place that is not on screen must not fold onto the baseline',
    );
    assert.deepEqual(
        resolveWatcherClaim({ store, answer: { state: 'new', knownId: 'bg_2', place: '', prompt: '' }, target: 'Rooftop', baseline: pier }),
        { action: 'known', id: rooftop.id, prompt: '', reason: '' },
        'a copied id wins over a "new" word too',
    );
});

test('a rejected claim is looked up by name, then earns one forced re-ask', () => {
    const store = normalizeStore();
    const pier = storeRecord(store, { place: 'Pier No9', prompt: 'a pier', path: '/p.png' });

    assert.deepEqual(
        resolveWatcherClaim({ store, answer: { state: 'known', knownId: null, place: 'Pier 9', prompt: '' }, target: 'Pier 9' }),
        { action: 'known', id: pier.id, prompt: '', reason: '' },
        'a null id next to a library name reuses the picture, no template',
    );
    assert.deepEqual(
        resolveWatcherClaim({ store, answer: { state: 'same', knownId: null, place: 'Pier 9', prompt: '' }, target: 'Pier 9', baseline: pier }),
        { action: 'same', id: pier.id, prompt: '', reason: '' },
        'the old plain-text SAME still checks its name against the baseline',
    );

    const rejected = resolveWatcherClaim({ store, answer: { state: 'known', knownId: 'bg_99', place: 'Rooftop', prompt: '' }, target: 'Rooftop' });
    assert.equal(rejected.action, 'retry', 'a stale id for an unknown place does not draw a template yet');
    assert.equal(rejected.reason, 'rejected claim');

    const drawn = resolveWatcherClaim({ store, answer: { state: 'known', knownId: 'bg_1', place: 'Pier 9', prompt: 'a wet pier at dusk' }, target: 'Pier 9', force: true });
    assert.deepEqual(drawn, { action: 'draw', id: null, prompt: 'a wet pier at dusk', reason: '' }, 'the forced re-ask paints from the description it finally wrote');
    assert.equal(
        resolveWatcherClaim({ store, answer: { state: 'known', knownId: 'bg_1', place: 'Pier 9', prompt: '' }, target: 'Pier 9', force: true }).action,
        'retry',
        'no description even under force means the template is the last resort',
    );
    assert.ok(watcherSystemPrompt({ force: true }).includes('fresh image'), 'the re-ask carries the force instruction');
    assert.equal(
        resolveWatcherClaim({ store, answer: { state: 'new', knownId: null, place: 'Pier 9', prompt: 'Metro City | Docks | Pier 9' }, target: 'Pier 9' }).action,
        'retry',
        'a chain-shaped prompt is never drawn',
    );
});

test('resolveWatcherClaim keeps a ride out of the location library', () => {
    const store = normalizeStore();
    const pier = storeRecord(store, { place: 'Pier 9', prompt: 'a pier', path: '/p.png' });
    const cabin = parkTransport(store, { vehicle: 'CV-7742 Shuttle', place: 'Space | En Route | CV-7742 Shuttle', prompt: 'a cabin', path: '/s.png' });

    assert.deepEqual(
        resolveWatcherClaim({ store, answer: { state: 'same', knownId: 'bg_2', place: '', prompt: '' }, target: 'CV-7742 Shuttle', kind: 'transport', baseline: pier }),
        { action: 'known', id: cabin.id, prompt: '', reason: '' },
        'this hand never answers "same" - an id is a parked interior',
    );
    assert.equal(
        resolveWatcherClaim({ store, answer: { state: 'known', knownId: pier.id, place: '', prompt: '' }, target: 'CV-9999 Freight', kind: 'transport' }).action,
        'retry',
        'a location record cannot stand in for an unknown ride',
    );
    assert.equal(
        resolveWatcherClaim({ store, answer: { state: 'new', knownId: null, place: '', prompt: 'an empty cabin with blue seats and a dim overhead lamp' }, target: 'CV-7742 Shuttle', kind: 'transport' }).action,
        'draw',
    );
});

test('compileBgPrompt layers the style over the watcher description', () => {
    assert.equal(compileBgPrompt('a pier at dusk', 'anime style'), 'anime style, a pier at dusk');
    assert.equal(compileBgPrompt('a pier at dusk.', ''), 'a pier at dusk');
    assert.equal(compileBgPrompt('', 'anime style'), 'anime style');
    assert.equal(compileBgPrompt('anime style, a pier at dusk', 'anime style'), 'anime style, a pier at dusk', 'the style is never stacked on its own echo');
    assert.equal(compileBgPrompt('Anime Style, a pier', 'anime style'), 'Anime Style, a pier', 'echo matching is case-blind');

    // A "Scene:" prefix introduces the description as its answer - a space,
    // never a comma splice - and the echo guard still stands.
    const linework = BG_STYLE_PRESETS.find(item => item.id === 'linework').text;
    assert.equal(
        compileBgPrompt('a pier at dusk', linework),
        `${linework} a pier at dusk`,
    );
    assert.ok(compileBgPrompt('a pier at dusk', linework).endsWith('melancholic mood. Not glossy, not photorealistic. Scene: a pier at dusk'));
    assert.equal(compileBgPrompt(`${linework} a pier at dusk`, linework), `${linework} a pier at dusk`, 'the prefix is never stacked on its own echo');
});

test('the style presets: Default first, nine named prefixes, every text whole', () => {
    assert.equal(BG_STYLE_PRESETS[0].id, 'default');
    assert.equal(BG_STYLE_PRESETS[0].text, 'Anime visual novel background art, soft cinematic lighting', 'Default is the current free-text style');

    assert.equal(BG_STYLE_PRESETS.length, 10);
    const ids = new Set(BG_STYLE_PRESETS.map(item => item.id));
    const names = new Set(BG_STYLE_PRESETS.map(item => item.name));
    assert.equal(ids.size, BG_STYLE_PRESETS.length, 'ids are unique');
    assert.equal(names.size, BG_STYLE_PRESETS.length, 'names are unique');

    for (const item of BG_STYLE_PRESETS.slice(1)) {
        assert.ok(item.text.startsWith('Empty visual novel background, no people.'), `${item.name} opens with the empty-scene rule`);
        assert.ok(item.text.endsWith('Scene:'), `${item.name} is a prefix: it ends in Scene:`);
        assert.ok(!item.text.includes('\n'), `${item.name} is one line`);
    }
});

test('cleanPlaceText and placeShortName read the location chain', () => {
    assert.equal(cleanPlaceText('[Metro City | Docks | Pier 9]'), 'Metro City | Docks | Pier 9');
    assert.equal(cleanPlaceText('  [Unit 4B - Bedroom]  '), 'Unit 4B - Bedroom');

    assert.equal(placeShortName('Metro City | Downtown District | Fifth Street Walk-Up | Unit 4B - Bedroom'), 'Unit 4B - Bedroom');
    assert.equal(placeShortName('[Metro City | Docks | Pier 9]'), 'Pier 9', 'bracket pollution never rides the short name');
    assert.equal(placeShortName('The docks'), 'The docks', 'a place with no chain is its own short name');
    assert.equal(placeShortName(''), '');

    assert.equal(placeLabel('Metro City | Docks | Pier 9'), 'Pier 9 [World location: Metro City | Docks | Pier 9]');
    assert.equal(placeLabel(''), '', 'no place, no label');

    assert.equal(cleanPlaceText('before </latestStory> after'), 'before after', 'the request\u2019s own block tags are scrubbed from story text');
    assert.equal(cleanPlaceText('<recentPlaces>Metro City | Pier 9</recentPlaces>'), 'Metro City | Pier 9');
});

test('placeNamesLikelySame tells one place under two spellings from two places', () => {
    // The same spot, spelled differently - fold.
    assert.ok(placeNamesLikelySame('Metro City | Docks | Pier 9', 'Metro City | Docks | Pier No9'), 'Pier 9 is Pier No9');
    assert.ok(placeNamesLikelySame('The Docks | Pier Nine', 'Metro City | Docks | Pier 9'), 'numbers may be spelled out');
    assert.ok(placeNamesLikelySame('En Route | CV-7742 Shuttle', 'Docking Bay 7-C | CV-7742 Shuttle'), 'the same shuttle under different chains');
    assert.ok(placeNamesLikelySame('Metro City | Unit 4B - Bedroom', 'Metro City | Unit 4B Bedroom'), 'punctuation is not spelling');
    assert.ok(placeNamesLikelySame('Tyler\u2019s house | Mike\u2019s Room', "Tyler's house | Mikes Room"), 'an apostrophe is spelling, not separation');
    assert.ok(placeNamesLikelySame('The house | The Living Room', 'The house | Living room'), 'a leading article names nothing');

    // Two different spots - never fold, even when they rhyme.
    assert.ok(!placeNamesLikelySame('Transit Hub | Kaffe Station', 'Transit Hub | Landing Pad'), 'a cafe is not a landing pad');
    assert.ok(!placeNamesLikelySame('Lower Maintenance | Corridor C-12', 'Lower Maintenance | Corridor C-9'), 'the number is the place');
    assert.ok(!placeNamesLikelySame('Lower Maintenance | Junction 7-B', 'Lower Maintenance | Corridor C-12'), 'a junction is not a corridor');
    assert.ok(!placeNamesLikelySame('Docks | Pier 9', 'Docks | Pier 12'), 'two piers');
    assert.ok(!placeNamesLikelySame('Docks | Pier Nine', 'Docks | Pier 12'), 'a spelled number decides too');

    // One name CONTAINING another is a different place - the curator's call,
    // never the matcher's.
    assert.ok(!placeNamesLikelySame('The Transit Hub | Kaffe Station', 'Transit Hub | Kaffe-Station Cafe'), 'a naming variant is proposed, never assumed');
    assert.ok(!placeNamesLikelySame('Tyler\u2019s house | Living room', 'Tyler\u2019s house | Living room balcony'), 'the balcony is not the living room');
    assert.ok(!placeNamesLikelySame('Ship | Deck A', 'Ship | Deck B'), 'a letter is identity');
    assert.ok(!placeNamesLikelySame('Keep | North Gate', 'Keep | South Gate'), 'one shared generic word is not a place');
    assert.ok(!placeNamesLikelySame('Lower Maintenance | Corridor C-12', 'Lower Maintenance | Corridor C'), 'a numbered corridor is not its unnumbered name');
    assert.ok(!placeNamesLikelySame('Hotel | Room 4', 'Hotel | Room 4B'), 'the letter after the number is identity');
    assert.ok(!placeNamesLikelySame('Main St | Bar', 'Main St | Barn'), 'a word inside another word is not that place');

    assert.ok(!placeNamesLikelySame('', ''), 'nothing is never something');
});

test('buildWatcherRequest labels the place and never truncates the description', () => {
    const store = normalizeStore();
    const long = 'dim gritty bedroom at night, ' + 'word '.repeat(60) + 'the end of the description';
    storeRecord(store, { key: 'Metro City | Unit 4B - Bedroom', place: '[Metro City | Unit 4B - Bedroom]', prompt: long, path: '/bed.png' });

    const request = buildWatcherRequest({ store, messages: [msg('<scene location="Metro City | Unit 4B - Bedroom" /> x')], tagged: true });
    const line = `- bg_1: Unit 4B - Bedroom [World location: Metro City | Unit 4B - Bedroom], Description: ${long}`;
    assert.ok(request.prompt.includes(line), 'the short name names the picture, the chain is context, the description arrives whole');
    assert.ok(request.prompt.includes(`<currentBackground>\nid: bg_1, Unit 4B - Bedroom [World location: Metro City | Unit 4B - Bedroom], Description: ${long}`));
    assert.ok(!request.prompt.includes('...'), 'nothing is cut');
});

test('fallbackLocationPrompt describes the place plainly when the watcher fails', () => {
    assert.equal(
        fallbackLocationPrompt({ placeFull: 'The Docks', date: 'Tuesday, March 4', time: '9:40 PM', weather: 'Rain' }),
        'Wide establishing shot of an empty The Docks, Rain, night.',
    );
    assert.equal(fallbackLocationPrompt('Pier 9'), 'Wide establishing shot of an empty Pier 9.');
    assert.equal(
        fallbackLocationPrompt({ placeFull: 'Pier 9', time: '09:58', weather: 'Rain' }),
        'Wide establishing shot of an empty Pier 9, Rain, morning light.',
    );

    const chain = fallbackLocationPrompt({ placeFull: 'Corporate Space | Core Systems | New Eden Station | Docking Bay 7-C | CV-7742 Shuttle', time: '09:58', weather: 'Controlled atmosphere, 21\u00b0C' });
    assert.ok(chain.startsWith('Wide establishing shot of an empty CV-7742 Shuttle, in Docking Bay 7-C, New Eden Station, Core Systems'), 'the specific spot first, its world as plain words after it');
    assert.ok(!chain.includes('|'), 'a pipe chain is noise in a picture');
    assert.ok(!chain.includes('detailed environment'), 'no shot-tag list - the fallback reads like a description');
    assert.ok(!chain.includes('2347') && !chain.includes('March'), 'no calendar stamp - the clock becomes a day-part');
    assert.ok(chain.includes('morning light'));
});

/* ---------- per-response stamps ---------- */

test('setStamp writes the variant slot and mirrors only the active variant', () => {
    const message = { extra: {}, swipes: ['a', 'b'], swipe_id: 1, swipe_info: [{ extra: {} }, { extra: {} }] };

    assert.equal(stampOf(message), null, 'nothing stamped yet');

    assert.equal(setStamp(message, 0, 'bg_3'), true);
    assert.equal(stampOf(message, 0), 'bg_3', 'the variant keeps its own stamp');
    assert.equal(stampOf(message), null, 'the active variant is untouched');
    assert.equal(message.extra.meziverse, undefined, 'the mirror follows the active variant only');

    assert.equal(setStamp(message, 1, 'bg_4'), true);
    assert.equal(stampOf(message), 'bg_4', 'the active variant mirrors its stamp');
    assert.equal(stampOf(message, 1), 'bg_4');
    assert.equal(setStamp(message, 1, 'bg_4'), false, 'restamping the same record changes nothing');

    assert.equal(setStamp(message, 1, ''), false, 'an empty stamp is refused');
});

test('setStamp covers replies without swipes', () => {
    const message = { extra: {} };
    assert.equal(setStamp(message, 0, 'bg_2'), true);
    assert.equal(stampOf(message), 'bg_2');
    assert.equal(stampOf(message, 0), 'bg_2', 'the mirror is all there is');
});

test("resolveStampId keeps each reply's own picture and feeds user turns", () => {
    const messages = [
        msg('greeting'),
        { mes: 'reply one', extra: {}, swipes: ['x'], swipe_id: 0, swipe_info: [{ extra: {} }] },
        { mes: 'user turn', extra: {}, is_user: true },
        msg('reply two'),
    ];
    setStamp(messages[1], 0, 'bg_5');
    setStamp(messages[3], 0, 'bg_9');

    assert.deepEqual(resolveStampId(messages, 1), { id: 'bg_5', index: 1 });
    assert.deepEqual(resolveStampId(messages, 2), { id: 'bg_5', index: 1 }, 'a user turn takes the previous reply\'s picture');
    assert.deepEqual(resolveStampId(messages, 3), { id: 'bg_9', index: 3 }, 'a later picture supersedes walking back');
    assert.equal(resolveStampId(messages, 0), null, 'nothing before the first stamp');
});

test('resolveStampId finds the variant a fresh swipe was taken from', () => {
    const message = { mes: 'swipes', extra: {}, swipes: ['a', 'b', 'c'], swipe_id: 2, swipe_info: [{ extra: {} }, { extra: {} }, { extra: {} }] };
    setStamp(message, 0, 'bg_1');

    assert.deepEqual(resolveStampId([message], 0), { id: 'bg_1', index: 0 }, 'an unseen variant inherits the nearest stamped one');

    setStamp(message, 1, 'bg_2');
    assert.deepEqual(resolveStampId([message], 0), { id: 'bg_2', index: 0 }, 'the nearer variant wins');

    setStamp(message, 2, 'bg_3');
    assert.deepEqual(resolveStampId([message], 0), { id: 'bg_3', index: 0 }, 'its own stamp rules');
});

test('brushTargetIndex redraws the response it was clicked on', () => {
    const user = { is_user: true };
    const reply = { is_user: false };
    const messages = [reply, user, reply, user, reply];

    assert.equal(brushTargetIndex(messages, 4), 4, 'the shown reply is the target');
    assert.equal(brushTargetIndex(messages, 3), 2, 'a user turn redraws the nearest reply before it');
    assert.equal(brushTargetIndex(messages, 2), 2, 'never some earlier owner of the picture - the shown reply itself');
    assert.equal(brushTargetIndex(messages, 0), 0);
    assert.equal(brushTargetIndex(messages, 99), 4, 'a shown turn past the end clamps');
    assert.equal(brushTargetIndex(messages, null), 4, 'with no shown turn at all, the chat\u2019s end');
    assert.equal(brushTargetIndex([], 3), 0, 'an empty chat has no target');
});

test('decide carries what the reply already has, by meaning', () => {
    const store = normalizeStore();
    const pier = storeRecord(store, { place: 'The city | Docks | Pier 9', prompt: 'a pier', path: '/b/pier.png' });
    const roof = storeRecord(store, { place: 'Rooftop', prompt: 'a roof', path: '/b/roof.png' });

    assert.equal(decide(store, 'The city | Docks | Pier 9', { baseline: pier }).action, 'none', 'same place as carried: nothing to do');
    assert.equal(decide(store, 'the city | docks | PIER 9', { baseline: pier }).action, 'none', 'spelling drift is still the same picture');
    assert.equal(decide(store, 'Rooftop', { baseline: pier }).action, 'apply', 'a known place brings its cached picture');
    assert.equal(decide(store, 'Somewhere New', { baseline: pier }).action, 'watch', 'anything else goes to the watcher');

    assert.equal(decide(store, 'Rooftop', { baseline: null }).action, 'apply', 'with nothing carried in, a known place still applies');
    assert.equal(decide(store, 'Somewhere New', { baseline: null }).action, 'watch');
    assert.equal(decide(store, '', { baseline: pier }).action, 'none', 'no place known: nothing changes');

    // A record registered under one key but named another still counts as the
    // same picture when the reply carries it.
    const drift = normalizeStore();
    const aliased = storeRecord(drift, { key: 'pier 9', place: 'Pier No9', prompt: 'a pier', path: '/b/pier.png' });
    assert.equal(decide(drift, 'Pier No9', { baseline: aliased }).action, 'none', 'the name the carried picture goes by is a skip too');
});

test("buildWatcherRequest asks about its own reply, not the chat's end", () => {
    const store = normalizeStore();
    const prior = storeRecord(store, { place: 'Pier 9', prompt: 'a pier at dusk', path: '/b/pier.png' });
    const messages = [
        msg('<scene location="Pier 9" /> at the pier'),
        msg('<scene location="Rooftop" /> on the roof'),
        msg('still on the roof'),
    ];

    const request = buildWatcherRequest({ store, messages, at: 1, current: prior });
    assert.ok(request.prompt.includes('<currentBackground>\nid: bg_1, Pier 9 [World location: Pier 9], Description: a pier at dusk'), 'the reply carried its own baseline in');
    assert.ok(request.prompt.includes('SCENE: Rooftop'), 'the story ends at the target reply');
    assert.ok(!request.prompt.includes('still on the roof'), 'later replies are not part of its story');

    const plain = buildWatcherRequest({ store, messages });
    assert.ok(plain.prompt.includes('<currentBackground>\nid: bg_1, Pier 9 [World location: Pier 9], Description: a pier at dusk'), 'with no baseline given, the on-screen record stands in');
});

/* ---------- the parking lot: transport interiors ---------- */

test('transportOf reads the vehicle out of a ride, and only a ride', () => {
    assert.deepEqual(
        transportOf("Corporate Space | Outer Rim | Mara's Rest | En Route | CV-7742 Shuttle"),
        { vehicle: 'CV-7742 Shuttle', key: 'cv-7742 shuttle', space: '', spaceKey: 'cv-7742 shuttle' },
    );
    assert.equal(transportOf('Space | Mars | EN-ROUTE | Jin\u2019s Lotus Emira')?.vehicle, 'Jin\u2019s Lotus Emira', 'the keyword is loose about spelling and case');
    assert.deepEqual(
        transportOf('Space | En Route | CV-7742 Shuttle | Bunk Room'),
        { vehicle: 'CV-7742 Shuttle', key: 'cv-7742 shuttle', space: 'Bunk Room', spaceKey: 'cv-7742 shuttle::bunk room' },
        'a misbehaving chain: the vehicle is the level right after En Route - and the levels after it are spaces aboard',
    );
    assert.deepEqual(
        transportOf('Corporate Space | En Route | CV-7742 Shuttle | Deck 2 | Bunk Room')?.space,
        'Deck 2 | Bunk Room',
        'spaces aboard nest like places do',
    );

    assert.equal(transportOf('Space | Mars | En Route'), null, 'a chain ending at En Route names no vehicle - it stays a place');
    assert.equal(transportOf('Space | Mars | Docking Bay | CV-7742 Shuttle'), null, 'a bare parked chain is a place, not a ride - the docking bay gets its own picture');

    const vehicles = new Set(['cv-7742 shuttle']);
    assert.deepEqual(
        transportOf('Corporate Space | Outer Rim | Docking Bay 7-C | CV-7742 Shuttle | Cockpit', { vehicles }),
        { vehicle: 'CV-7742 Shuttle', key: 'cv-7742 shuttle', space: 'Cockpit', spaceKey: 'cv-7742 shuttle::cockpit' },
        'parked with a space aboard is the SAME room as on the move - for a vehicle this chat knows',
    );
    assert.equal(transportOf('Corporate Space | Outer Rim | Docking Bay 7-C | CV-7742 Shuttle | Cockpit'), null, 'a vehicle the chat has never seen rides nowhere');
    assert.equal(transportOf('Metro City | Grand Ferry | Gift Shop', { vehicles }), null, 'a name alone never proves a vehicle - the map agrees, and consistency beats cleverness');
    assert.equal(transportOf('Metro City | Docks | Pier 9'), null);
    assert.equal(transportOf(''), null);
});

test('the parking lot keeps one interior per vehicle and space, and the brush repaints every ride', () => {
    const store = normalizeStore();
    const bare = { vehicle: 'CV-7742 Shuttle', space: '' };
    const cockpit = { vehicle: 'CV-7742 Shuttle', space: 'Cockpit' };

    const first = parkTransport(store, { vehicle: 'CV-7742 Shuttle', place: "Mara's Rest | En Route | CV-7742 Shuttle", prompt: 'interior one', path: '/one.png' });
    assert.equal(lookupTransport(store, 'CV-7742 Shuttle'), first);
    assert.equal(lookupTransport(store, 'CV-7742 Shuttle', 'Cockpit'), null, 'a cockpit is not the cabin - the bare interior never answers for a space');
    assert.equal(lookupTransport(store, 'Other Shuttle'), null, 'an unparked vehicle has nothing');

    const room = parkTransport(store, { vehicle: 'CV-7742 Shuttle', space: 'Cockpit', prompt: 'cockpit one', path: '/cockpit.png' });
    assert.equal(lookupTransport(store, 'CV-7742 Shuttle', 'Cockpit'), room, 'one record per named space');

    // The brush: the parked record is replaced IN PLACE - one interior per
    // vehicle-and-space, and every ride wearing it repaints together.
    const again = parkTransport(store, { vehicle: 'CV-7742 Shuttle', place: 'Outer Rim | En Route | CV-7742 Shuttle', prompt: 'interior two', path: '/two.png', overwrite: true });
    assert.equal(again.id, first.id, 'the same record, a new interior');
    assert.equal(again.path, '/two.png');
    assert.notEqual(room.id, again.id, 'brushing the cabin leaves the cockpit alone');

    assert.equal(decideTransport(store, bare, { baseline: again }).action, 'none', 'it already shows this vehicle\u2019s interior');
    assert.equal(decideTransport(store, bare, { baseline: null }).action, 'apply');
    assert.equal(decideTransport(store, cockpit, { baseline: room }).action, 'none', 'the cockpit shows its own interior');
    assert.equal(decideTransport(store, cockpit, { baseline: again }).action, 'apply', 'a reply leaving the cabin for the cockpit swaps pictures');
    assert.equal(decideTransport(store, { vehicle: 'Other Shuttle', space: '' }, { baseline: null }).action, 'watch', 'an unparked vehicle asks the watcher - once');
});

test('collapseTransports folds the legacy per-chain interiors into one ride', () => {
    const store = normalizeStore({
        keys: {
            "mara's rest | en route | cv-7742 shuttle": 'bg_1',
            'outer rim | en route | cv-7742 shuttle': 'bg_2',
            'docking bay 7-c': 'bg_3',
        },
        records: {
            bg_1: { id: 'bg_1', place: "Mara's Rest | En Route | CV-7742 Shuttle", prompt: 'a', path: '/a.png', createdAt: 1 },
            bg_2: { id: 'bg_2', place: 'Outer Rim | En Route | CV-7742 Shuttle', prompt: 'b', path: '/b.png', createdAt: 2 },
            bg_3: { id: 'bg_3', place: 'Docking Bay 7-C', prompt: 'c', path: '/c.png', createdAt: 3 },
        },
    });
    const reply = msg('x');
    setStamp(reply, 0, 'bg_1');
    const rideReply = msg('<scene location="Outer Rim | En Route | CV-7742 Shuttle" /> riding');
    setStamp(rideReply, 0, 'bg_3');

    assert.ok(collapseTransports(store, [reply, rideReply]));
    assert.equal(store.transports['cv-7742 shuttle'], 'bg_2', 'the newest interior wins the vehicle');
    assert.equal(store.records.bg_1, undefined, 'the stale interior leaves the library');
    assert.ok(store.records.bg_3, 'a place on the ground is never touched');
    assert.equal(stampOf(reply, 0), 'bg_2', 'stamps follow the winner - one interior wherever it travels');
    assert.equal(stampOf(rideReply, 0), 'bg_2', 'a ride reply wears the parked interior, never a place it passed through');
    assert.deepEqual(Object.keys(store.keys), ['docking bay 7-c'], 'ride chain keys are dropped - the lot owns them now');
});

test('collapseTransports folds per vehicle AND per space', () => {
    const store = normalizeStore({
        records: {
            bg_1: { id: 'bg_1', place: 'Space | En Route | CV-7742 Shuttle | Cockpit', prompt: 'a', path: '/a.png', createdAt: 1 },
            bg_2: { id: 'bg_2', place: 'Outer Rim | En Route | CV-7742 Shuttle | Cockpit', prompt: 'b', path: '/b.png', createdAt: 2 },
            bg_3: { id: 'bg_3', place: 'Outer Rim | En Route | CV-7742 Shuttle | Bunk Room', prompt: 'c', path: '/c.png', createdAt: 3 },
        },
    });
    const roomReply = msg('<scene location="Outer Rim | En Route | CV-7742 Shuttle | Cockpit" /> in the cockpit');
    setStamp(roomReply, 0, 'bg_3');

    assert.ok(collapseTransports(store, [roomReply]));
    assert.equal(store.transports['cv-7742 shuttle::cockpit'], 'bg_2', 'the newest cockpit wins the space');
    assert.equal(store.transports['cv-7742 shuttle::bunk room'], 'bg_3', 'a different space aboard is a different interior');
    assert.equal(store.transports['cv-7742 shuttle'], undefined, 'no bare interior was ever parked');
    assert.equal(store.records.bg_1, undefined, 'the stale cockpit leaves the library');
    assert.equal(stampOf(roomReply, 0), 'bg_2', 'the cockpit reply wears the cockpit interior, never the cabin');
});

test('pruneStore keeps only what the branched chat refers to', () => {
    const store = normalizeStore();
    const kept = storeRecord(store, { key: 'A', place: 'A', prompt: 'a', path: '/a.png' });
    storeRecord(store, { key: 'B', place: 'B', prompt: 'b', path: '/b.png' });
    parkTransport(store, { vehicle: 'Shuttle', prompt: 'i', path: '/i.png' });

    const reply = msg('x');
    setStamp(reply, 0, kept.id);
    const swiped = { mes: 'y', extra: {}, swipes: ['y', 'z'], swipe_id: 1, swipe_info: [{ extra: {} }, { extra: {} }] };
    setStamp(swiped, 0, 'bg_2');

    assert.ok(pruneStore(store, [reply, swiped]), 'the branch-away pictures go');
    assert.deepEqual(Object.keys(store.records).sort(), ['bg_1', 'bg_2'], 'stamps - any variant - keep their records');
    assert.deepEqual(Object.keys(store.keys), ['a', 'b'], 'only the unparked library entry goes');
    assert.deepEqual(Object.keys(store.transports), [], 'the unparked ride goes too');
    assert.equal(pruneStore(store, [reply, swiped]), false, 'nothing left to prune');
});

test('buildTransportRequest asks about one ride against the parking lot alone', () => {
    const store = normalizeStore();
    parkTransport(store, { vehicle: 'CV-7742 Shuttle', place: 'Space | En Route | CV-7742 Shuttle', prompt: 'cramped cabin', path: '/s.png' });
    storeRecord(store, { key: 'Pier 9', place: 'Pier 9', prompt: 'rain-slick pier', path: '/p.png' });

    const request = buildTransportRequest({
        store,
        messages: [msg('<scene location="Space | En Route | CV-7742 Shuttle" /> x')],
        vehicle: 'CV-7742 Shuttle',
        place: 'Space | En Route | CV-7742 Shuttle',
    });
    assert.ok(request.prompt.includes('<transportInterior>\nCV-7742 Shuttle [World location: Space | En Route | CV-7742 Shuttle] - paint its INTERIOR'));
    assert.ok(request.prompt.includes('<parkingLot>\nPARKING LOT (TRANSPORT INTERIORS)\n- bg_1:'), 'the lot is the menu');
    assert.ok(request.prompt.includes('cramped cabin'));
    assert.ok(!request.prompt.includes('rain-slick pier'), 'the location library never appears on a ride');
    assert.ok(request.systemPrompt.includes('INTERIOR'), 'the interior rule rides along - by code');
    assert.ok(request.systemPrompt.includes('- known: {"state":"known","knownId":"<id from <parkingLot>, copied exactly, e.g. bg_1>"'), 'the ride format names the lot as the id menu');
    assert.ok(request.systemPrompt.includes('this hand never answers "same"'), 'a ride is known or new - never "same"');

    parkTransport(store, { vehicle: 'CV-7742 Shuttle', space: 'Cockpit', prompt: 'glowing console', path: '/c.png' });
    const spaced = buildTransportRequest({
        store,
        messages: [msg('<scene location="Space | En Route | CV-7742 Shuttle | Cockpit" /> x')],
        vehicle: 'CV-7742 Shuttle',
        space: 'Cockpit',
        place: 'Space | En Route | CV-7742 Shuttle | Cockpit',
    });
    assert.ok(spaced.prompt.includes('Cockpit [World location: Space | En Route | CV-7742 Shuttle | Cockpit] - paint its Cockpit INTERIOR'), 'the space is the subject');
    assert.ok(spaced.prompt.includes('CV-7742 Shuttle \u00b7 Cockpit, Description: glowing console'), 'the menu names the space aboard');
    assert.ok(spaced.systemPrompt.includes("the vehicle's Cockpit"), 'the interior rule is scoped to the space - by code');
});

test('the location hand\u2019s library never lists a ride', () => {
    const store = normalizeStore();
    parkTransport(store, { vehicle: 'CV-7742 Shuttle', place: 'Space | En Route | CV-7742 Shuttle', prompt: 'cramped cabin', path: '/s.png' });
    storeRecord(store, { key: 'Pier 9', place: 'Pier 9', prompt: 'rain-slick pier', path: '/p.png' });

    const request = buildWatcherRequest({ store, messages: [msg('<scene location="Pier 9" /> x')], tagged: true });
    assert.ok(request.prompt.includes('rain-slick pier'));
    assert.ok(!request.prompt.includes('cramped cabin'), 'a shuttle interior can never answer for a docking bay');
});

test('fallbackTransportPrompt speaks interior when the watcher fails on a ride', () => {
    const line = fallbackTransportPrompt({ placeFull: 'Space | Mars | En Route | CV-7742 Shuttle', time: '21:00', weather: 'Cold' });
    assert.ok(line.startsWith('Wide establishing shot of the empty CV-7742 Shuttle, in En Route, Mars, Space'), 'the interior first - it never changes wherever the vehicle travels');
    assert.ok(!line.includes('|'), 'no pipe chain in a picture');
    assert.ok(!line.includes('detailed environment'), 'a sentence, not a tag list');
    assert.ok(line.includes('night'));
    assert.equal(fallbackTransportPrompt('Pier 9'), 'Wide establishing shot of the empty Pier 9.');

    const room = fallbackTransportPrompt(
        { placeFull: 'Space | Mars | En Route | CV-7742 Shuttle | Cockpit', time: '21:00' },
        { vehicle: 'CV-7742 Shuttle', key: 'cv-7742 shuttle', space: 'Cockpit', spaceKey: 'cv-7742 shuttle::cockpit' },
    );
    assert.ok(room.startsWith('Wide establishing shot of the empty Cockpit of CV-7742 Shuttle'), 'the named space is the subject');
    assert.ok(room.includes('Mars') && room.includes('night'), 'the world and the hour still ride along');
});
