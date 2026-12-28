import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
    DEFAULT_BG_PROMPT_OFF,
    DEFAULT_BG_PROMPT_ON,
    DEFAULT_BG_TRANSPORT_PROMPT,
    DEFAULT_DJ_PROMPT,
    DEFAULT_PORTRAIT_PROMPT,
    DEFAULT_PORTRAIT_NEGATIVE,
    DEFAULT_PORTRAIT_STYLE,
    DEFAULT_TAG_RULES,
} from '../src/prompts.js';
import { addMapDioHint, castFramedOn, castVisibleOn, dialogueFaceMode, mapDioHintsSeen, mapGroundChoice, mapMode, mapPromptDepth, mapPromptOn, mapPromptOrder, setCastFramed, setCastVisible, settings, tagRulesText, DEFAULT_MAP_PROMPT_DEPTH, DEFAULT_MAP_PROMPT_ORDER } from '../src/settings.js';
import { DEFAULT_PORTRAIT_FRAME } from '../src/prompts.js';

/** Runs `fn` with a SillyTavern stub carrying the given meziverse settings. */
function withStore(meziverse, fn) {
    const store = { extensionSettings: { meziverse: { ...meziverse } } };
    globalThis.SillyTavern = { getContext: () => store };
    try {
        return fn(store.extensionSettings.meziverse);
    } finally {
        delete globalThis.SillyTavern;
    }
}

test('dialogueFaceMode wears all four wardrobes', () => {
    for (const mode of ['off', 'simple', 'immersiveA', 'immersiveB']) {
        withStore({ avatars: true, dialogueFaces: mode }, () => {
            assert.equal(dialogueFaceMode(), mode);
        });
    }
});

test('a stored immersive migrates to immersiveA, on the read and on the store', () => {
    withStore({ avatars: true, dialogueFaces: 'immersive' }, meziverse => {
        assert.equal(dialogueFaceMode(), 'immersiveA', 'the read lands on the closest layout');
        assert.equal(meziverse.dialogueFaces, 'immersiveA', 'the store is rewritten for good');
        assert.equal(settings().dialogueFaces, 'immersiveA', 'and what settings hands back agrees');
    });
});

test('an unknown wardrobe falls back to simple; avatars off says off whatever it wears', () => {
    withStore({ avatars: true, dialogueFaces: 'cinematic' }, () => {
        assert.equal(dialogueFaceMode(), 'simple');
    });
    withStore({ avatars: false, dialogueFaces: 'immersiveB' }, () => {
        assert.equal(dialogueFaceMode(), 'off');
    });
});

test('hand-edited background cores and style stay theirs; the defaults ride when unset', () => {
    withStore({ bgPromptOn: 'My own rules.', bgStyle: 'my own style' }, meziverse => {
        assert.equal(settings().bgPromptOn, 'My own rules.');
        assert.equal(settings().bgStyle, 'my own style');
        assert.equal(meziverse.bgPromptOn, 'My own rules.');
    });

    withStore({}, () => {
        assert.equal(settings().bgPromptOn, DEFAULT_BG_PROMPT_ON, 'an unset core falls back to the shipped default');
        assert.equal(settings().bgPromptOff, DEFAULT_BG_PROMPT_OFF);
        assert.equal(settings().bgPromptTransport, DEFAULT_BG_TRANSPORT_PROMPT);
        assert.ok(settings().bgNegative.includes('silhouette'), 'the default negative also rules out figures');
        assert.ok(settings().bgNegative.includes('figure'));
    });
});

test('a hand-edited music DJ core stays; the default rides when unset', () => {
    withStore({ musicDjPrompt: 'My own supervisor rules.' }, meziverse => {
        assert.equal(settings().musicDjPrompt, 'My own supervisor rules.');
        assert.equal(meziverse.musicDjPrompt, 'My own supervisor rules.');
    });

    withStore({}, () => {
        assert.equal(settings().musicDjPrompt, DEFAULT_DJ_PROMPT);
        assert.equal(settings().musicBlocked.length, 0);
        assert.equal(settings().musicRegion, null);
    });
});

test('the avatar strip wears a mask: hidden by hand, remembered for good', () => {
    withStore({}, meziverse => {
        assert.equal(castVisibleOn(), true, 'the faces start on screen');

        setCastVisible(false);
        assert.equal(castVisibleOn(), false, 'the mask hides the strip');
        assert.equal(meziverse.castVisible, false, 'and the store remembers');

        setCastVisible(true);
        assert.equal(castVisibleOn(), true, 'the encore puts the faces back');
    });

    withStore({ castVisible: false }, () => {
        assert.equal(castVisibleOn(), false, 'a stored hidden reads hidden');
    });
});

test('the portrait maker wears the shipped wardrobe until told otherwise', () => {
    withStore({}, () => {
        assert.equal(settings().portraitStyle, DEFAULT_PORTRAIT_STYLE);
        assert.equal(settings().portraitNegative, DEFAULT_PORTRAIT_NEGATIVE);
        assert.equal(settings().portraitPrompt, DEFAULT_PORTRAIT_PROMPT);
    });

    withStore({ portraitStyle: 'My own ink.', portraitPrompt: 'My own rules.' }, () => {
        assert.equal(settings().portraitStyle, 'My own ink.');
        assert.equal(settings().portraitPrompt, 'My own rules.');
    });
});

test('a stored task, negative or style is the user\'s own - used as written', () => {
    withStore({ portraitPrompt: 'My own look writer.', portraitNegative: 'my own words', portraitStyle: 'My own grey backdrop. Character:' }, () => {
        assert.equal(settings().portraitPrompt, 'My own look writer.');
        assert.equal(settings().portraitNegative, 'my own words');
        assert.equal(settings().portraitStyle, 'My own grey backdrop. Character:');
    });

    // Even text that LOOKS like an old default is nobody's to rewrite:
    // there is no archive of tuning steps to match against.
    withStore({ portraitNegative: 'text, watermark, logo, signature, frame, border, multiple people, low quality' }, () => {
        assert.equal(settings().portraitNegative, 'text, watermark, logo, signature, frame, border, multiple people, low quality');
    });
});

test('the frame button borders every poster or none, and the choice is saved', () => {
    withStore({}, meziverse => {
        assert.equal(castFramedOn(), false, 'bare art by default');
        setCastFramed(true);
        assert.equal(castFramedOn(), true);
        assert.equal(meziverse.castFramed, true, 'and the store remembers');

        setCastFramed(false);
        assert.equal(castFramedOn(), false);
    });

    withStore({ castFramed: true }, () => {
        assert.equal(castFramedOn(), true, 'a stored frame stands');
    });
});

test('the less tall canvas follows forward to the poster size', () => {
    withStore({ portraitSize: '896x1152' }, meziverse => {
        assert.equal(settings().portraitSize, '768x1280', 'the amputating canvas was undone');
        assert.equal(meziverse.portraitSize, '768x1280');
    });

    withStore({ portraitSize: '1024x1024' }, () => {
        assert.equal(settings().portraitSize, '1024x1024', 'a hand-set size stays');
    });
});

test('the cutout ground colour defaults to charcoal', () => {
    assert.equal(settings().portraitGround, 'dark charcoal gray');
});

test('the top bar version matches the manifest', () => {
    const overlay = readFileSync(new URL('../src/overlay.js', import.meta.url), 'utf8');
    const manifest = JSON.parse(readFileSync(new URL('../manifest.json', import.meta.url), 'utf8'));
    const match = /const VERSION = '([^']+)'/.exec(overlay);
    assert.ok(match, 'the overlay keeps its version constant');
    assert.equal(match[1], manifest.version, 'the top bar speaks the release version');
});

test('the frame words default to the interim crop and are the users to tune', () => {
    assert.equal(settings().portraitFrame, DEFAULT_PORTRAIT_FRAME);
    assert.match(settings().portraitFrame, /bottom edge/, 'bottom-anchored is the interim default');
});

test('LAB-DIORAMA: the old Floorplan switch migrates to the map mode and goes away', () => {
    withStore({ mapPlan: true }, meziverse => {
        assert.equal(mapMode(), 'floorplan');
        assert.equal(settings().mapMode, 'floorplan');
        assert.equal('mapPlan' in meziverse, false, 'the old key is dropped');
    });
    withStore({ mapPlan: false }, meziverse => {
        assert.equal(mapMode(), 'node');
        assert.equal(settings().mapMode, 'node');
        assert.equal('mapPlan' in meziverse, false);
    });
    withStore({}, () => {
        assert.equal(mapMode(), 'node', 'a fresh store starts on Node');
        assert.equal(settings().mapMode, 'node');
    });
    withStore({ mapMode: 'diorama' }, () => {
        assert.equal(mapMode(), 'diorama');
        assert.equal(settings().mapMode, 'diorama');
    });
    withStore({ mapMode: 'nonsense' }, meziverse => {
        assert.equal(mapMode(), 'node');
        assert.equal(meziverse.mapMode, 'node', 'an unknown mode falls back to Node');
    });
});

test('LAB-DIORAMA: the diorama look and ground defaults are tame', () => {
    withStore({}, () => {
        assert.equal(settings().mapDioWalls, 'cutaway');
        assert.equal(settings().mapDioWallpaper, true);
        assert.equal(settings().mapDioTags, true);
        assert.equal(settings().mapTerrainWeather, true);
        assert.equal(mapGroundChoice(), 'auto');
    });
    withStore({ mapGround: 'rain', mapGroundSize: 384 }, () => {
        assert.equal(mapGroundChoice(), 'rain');
    });
    withStore({ mapGround: 'sand', mapGroundSize: 999 }, () => {
        assert.equal(mapGroundChoice(), 'auto', 'an old ground name is rejected');
    });
    withStore({ mapGround: 'custom' }, () => {
        assert.equal(mapGroundChoice(), 'auto', 'an unknown ground reads as Auto');
    });
});

test('maphud: the diorama hint counter starts at zero and only grows', () => {
    withStore({}, meziverse => {
        assert.equal(mapDioHintsSeen(), 0);
        addMapDioHint();
        assert.equal(mapDioHintsSeen(), 1);
        assert.equal(meziverse.mapDioHints, 1, 'the counter is kept in the extension settings');
        addMapDioHint();
        assert.equal(mapDioHintsSeen(), 2);
    });
    withStore({ mapDioHints: 'nonsense' }, () => {
        assert.equal(mapDioHintsSeen(), 0, 'a broken counter reads as zero');
    });
});

test('chat prompt: map data is on by default, rules ride the shipped default, depth/order tune within range', () => {
    withStore({}, () => {
        assert.equal(mapPromptOn(), true, 'Send map data starts on');
        assert.equal(tagRulesText(), DEFAULT_TAG_RULES);
        assert.equal(mapPromptDepth(), DEFAULT_MAP_PROMPT_DEPTH);
        assert.equal(mapPromptOrder(), DEFAULT_MAP_PROMPT_ORDER);
    });
    withStore({ mapPrompt: false, tagRulesText: 'My own rules.', mapPromptDepth: 4, mapPromptOrder: 10 }, () => {
        assert.equal(mapPromptOn(), false, 'the switch can turn map data off');
        assert.equal(tagRulesText(), 'My own rules.', 'dev edits are used as written');
        assert.equal(mapPromptDepth(), 4);
        assert.equal(mapPromptOrder(), 10);
    });
    withStore({ tagRulesText: '   ', mapPromptDepth: 'nonsense', mapPromptOrder: -20 }, () => {
        assert.equal(tagRulesText(), DEFAULT_TAG_RULES, 'blank rules fall back to the shipped default');
        assert.equal(mapPromptDepth(), DEFAULT_MAP_PROMPT_DEPTH);
        assert.equal(mapPromptOrder(), 0, 'order clamps into 0-99');
    });
    withStore({ mapPromptDepth: 500, mapPromptOrder: 500 }, () => {
        assert.equal(mapPromptDepth(), 100, 'depth clamps into 0-100');
        assert.equal(mapPromptOrder(), 99, 'order clamps into 0-99');
    });
});

