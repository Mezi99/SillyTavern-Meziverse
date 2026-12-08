import test from 'node:test';
import assert from 'node:assert/strict';

import {
    DEFAULT_BG_PROMPT_OFF,
    DEFAULT_BG_PROMPT_ON,
    DEFAULT_BG_TRANSPORT_PROMPT,
    DEFAULT_DJ_PROMPT,
    DEFAULT_PORTRAIT_PROMPT,
    DEFAULT_PORTRAIT_NEGATIVE,
    DEFAULT_PORTRAIT_STYLE,
    PRIOR_DEFAULT_PORTRAIT_PROMPTS,
    PRIOR_DEFAULT_PORTRAIT_NEGATIVE,
    PRIOR_PORTRAIT_STYLE_PRESETS,
    PORTRAIT_STYLE_PRESETS,
} from '../src/prompts.js';
import { castFramedOn, castVisibleOn, dialogueFaceMode, setCastFramed, setCastVisible, settings } from '../src/settings.js';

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

test('the portrait task of any old shape follows the new default; hands are never touched', () => {
    for (const prior of PRIOR_DEFAULT_PORTRAIT_PROMPTS) {
        withStore({ portraitPrompt: prior }, meziverse => {
            assert.equal(settings().portraitPrompt, DEFAULT_PORTRAIT_PROMPT, 'an old default moves forward');
            assert.equal(meziverse.portraitPrompt, DEFAULT_PORTRAIT_PROMPT, 'and the store remembers');
        });
    }

    withStore({ portraitPrompt: 'My own look writer.' }, meziverse => {
        assert.equal(settings().portraitPrompt, 'My own look writer.', 'a written task stays as written');
        assert.equal(meziverse.portraitPrompt, 'My own look writer.');
    });
});

test('the negative grows its crop vocabulary forward; hands are never touched', () => {
    withStore({ portraitNegative: PRIOR_DEFAULT_PORTRAIT_NEGATIVE }, meziverse => {
        assert.equal(settings().portraitNegative, DEFAULT_PORTRAIT_NEGATIVE);
        assert.equal(meziverse.portraitNegative, DEFAULT_PORTRAIT_NEGATIVE);
    });

    withStore({ portraitNegative: 'my own words' }, () => {
        assert.equal(settings().portraitNegative, 'my own words');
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

test('every superseded style wardrobe follows its new text; hands are never touched', () => {
    for (const prior of PRIOR_PORTRAIT_STYLE_PRESETS) {
        const fresh = PORTRAIT_STYLE_PRESETS.find(pick => pick.id === prior.to);
        withStore({ portraitStyle: prior.text }, meziverse => {
            assert.equal(settings().portraitStyle, fresh.text, `${prior.to} carries its past forward`);
            assert.equal(meziverse.portraitStyle, fresh.text);
        });
    }

    withStore({ portraitStyle: 'My own grey backdrop. Character:' }, meziverse => {
        assert.equal(settings().portraitStyle, 'My own grey backdrop. Character:', 'a written style stays as written');
    });
});
