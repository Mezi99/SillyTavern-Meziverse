import test from 'node:test';
import assert from 'node:assert/strict';

import {
    DEFAULT_PORTRAIT_PROMPT,
    DEFAULT_PORTRAIT_NEGATIVE,
    DEFAULT_PORTRAIT_STYLE,
    DEFAULT_PORTRAIT_FRAME,
    PORTRAIT_STYLE_PRESETS,
    PORTRAIT_SYSTEM_PROMPT,
    portraitCutoutFrame,
} from '../src/prompts.js';
import {
    buildPortraitRequest,
    compilePortraitPrompt,
    nearestListedStyle,
    parsePortraitReply,
    parsePortraitSize,
    portraitGround,
    portraitPhrasing,
    portraitStyleRecord,
} from '../src/portraitdata.js';

test('the portrait\'s request wears the look writer\'s own words', () => {
    const request = buildPortraitRequest({ subject: 'Kika', fields: { description: 'A retired boxer.' }, task: 'Describe {{subject}}.' });
    assert.equal(request.systemPrompt, PORTRAIT_SYSTEM_PROMPT, 'the portrait dresses the shared context with its own system prompt');
    assert.match(request.prompt, /^<context>\n<character_card>\nA retired boxer\.\n<\/character_card>/);
    assert.match(request.prompt, /Describe Kika\.$/, 'and its own task closes the request');
});

test('the answer reader takes the one line through fences, quotes and labels', () => {
    assert.equal(parsePortraitReply('mid-twenties, slender, dark hair').look, 'mid-twenties, slender, dark hair');

    const fenced = parsePortraitReply('```\nmid-twenties, slender, dark hair\n```');
    assert.equal(fenced.look, 'mid-twenties, slender, dark hair');

    const quoted = parsePortraitReply('"mid-twenties, slender, dark hair"');
    assert.equal(quoted.look, 'mid-twenties, slender, dark hair');

    const labelled = parsePortraitReply('Look: mid-twenties, slender, dark hair');
    assert.equal(labelled.look, 'mid-twenties, slender, dark hair');

    const named = parsePortraitReply('Kika: mid-twenties, slender, dark hair');
    assert.equal(named.look, 'mid-twenties, slender, dark hair');

    const wrapped = parsePortraitReply('```\nLook: "mid-twenties,\nslender, dark hair,"\n```');
    assert.equal(wrapped.look, 'mid-twenties, slender, dark hair', 'fences, label, quotes and line joins all shed');
});

test('a runaway answer is cut at a boundary near the cap', () => {
    const phrases = Array.from({ length: 40 }, (_, i) => `phrase number ${i}`).join(', ');
    const answer = parsePortraitReply(phrases);
    assert.equal(answer.ok, true);
    assert.ok(answer.look.length <= 700, 'the cap holds');
    assert.doesNotMatch(answer.look, /,\s*$/, 'a phrase list cuts at a comma, never mid-phrase');

    const prose = Array.from({ length: 12 }, (_, i) => `Sentence number ${i} carries detail about the face and the hair`).join('. ');
    const cut = parsePortraitReply(prose);
    assert.ok(cut.look.length <= 700, 'the cap holds for prose too');
    assert.match(cut.look, /\.$/, 'prose cuts at a sentence end');
});

test('an empty answer is refused with a reason', () => {
    assert.equal(parsePortraitReply('').ok, false);
    assert.equal(parsePortraitReply('```').ok, false);
    assert.equal(parsePortraitReply('   \n\n  ').ok, false);
});

test('the prompt reads style, look, frame - and the frame is last', () => {
    const style = 'Gritty manga ink: sketchy black linework, flat tonal shading.';

    const cutout = compilePortraitPrompt('young woman, long dark hair', style, { cutout: true });
    assert.match(cutout, /^Gritty manga ink: sketchy black linework, flat tonal shading\. Character: young woman, long dark hair\./);
    assert.ok(cutout.endsWith(portraitCutoutFrame('', 'pale mint green')), 'the cutout frame closes the prompt');
    assert.match(cutout, /pale mint green background/);

    const scene = compilePortraitPrompt('young woman, long dark hair', style, {
        cutout: false,
        scene: 'soft grey paper ground.',
    });
    assert.ok(scene.includes(DEFAULT_PORTRAIT_FRAME), 'the scene frame carries the framing');
    assert.ok(scene.endsWith('soft grey paper ground.'), 'the style backdrop closes it instead');
    assert.doesNotMatch(scene, /pure white background/, 'scene mode never demands the key');

    // A line already wearing its style is never dressed twice.
    const twice = compilePortraitPrompt(
        'Gritty manga ink: sketchy black linework, flat tonal shading Character: young woman, long dark hair',
        style,
        { cutout: true },
    );
    assert.equal((twice.match(/Gritty manga ink/g) || []).length, 1, 'the style rides once');
});

test('the ground colour is the caller\'s to choose', () => {
    const style = 'Gritty manga ink: sketchy black linework.';
    const forced = compilePortraitPrompt('young woman, long dark hair', style, {
        cutout: true,
        ground: 'neutral medium gray',
    });
    assert.ok(forced.endsWith(portraitCutoutFrame('', 'neutral medium gray')), 'the override grounds the frame');
    assert.doesNotMatch(forced, /pale mint green/, 'the chroma pick stands down entirely');

    // An empty override keeps the look-aware pick on the throne.
    const auto = compilePortraitPrompt('woman, green eyes', style, { cutout: true, ground: '' });
    assert.ok(auto.endsWith(portraitCutoutFrame('', 'soft magenta')), 'green eyes keep green off the table');
});

test('the framing words are the caller\'s to tune', () => {
    const style = 'Gritty manga ink: sketchy black linework.';
    const interim = compilePortraitPrompt('young woman, dark hair', style, { cutout: true });
    assert.ok(interim.endsWith(portraitCutoutFrame('', 'pale mint green')), 'the default frame (hips, bottom-anchored) closes the prompt');

    const custom = compilePortraitPrompt('young woman, dark hair', style, {
        cutout: true,
        ground: 'dark charcoal gray',
        frame: 'Waist-up portrait, figure standing on the bottom edge.',
    });
    assert.match(custom, /standing on the bottom edge\. Plain flat dark charcoal gray background/, 'a hand-tuned frame closes it instead');
    assert.doesNotMatch(custom, /cropped at the hips/, 'the interim default stood down');

    const scene = compilePortraitPrompt('young woman, dark hair', style, {
        cutout: false,
        scene: 'soft grey paper ground.',
        frame: 'Waist-up portrait, figure standing on the bottom edge.',
    });
    assert.ok(scene.endsWith('Waist-up portrait, figure standing on the bottom edge. soft grey paper ground.'), 'the scene mode wears the same framing words');
});

test('the ground is chosen against the look', () => {
    assert.equal(portraitGround('young woman, white apron dress, pink paw prints'), 'pale mint green', 'white cloth wants a ground it cannot be');
    assert.equal(portraitGround('woman with green eyes, freckles'), 'soft magenta', 'the eyes keep the green off the table');
    assert.equal(portraitGround('man in a purple tunic'), 'pale mint green', 'and the first free ground wins');
    assert.equal(portraitGround('green, pink, blue, orange and purple all over'), 'pure white', 'when every ground is taken, white stands');
});

test('the phrase guard drops below-the-waist phrases and never the line', () => {
    const dressed = 'young woman, long dark hair, dark eyes, pale lavender kimono, calf-length skirt, leather boots, sword at her hip';
    assert.equal(
        portraitPhrasing(dressed),
        'young woman, long dark hair, dark eyes, pale lavender kimono',
        'skirt, boots and the sword bow out; the rest stands',
    );

    const faceOnly = 'oval face, freckled skin, green eyes';
    assert.equal(portraitPhrasing(faceOnly), faceOnly, 'a clean line passes through');

    const allMatch = 'leather boots, sword at her hip, standing';
    assert.equal(portraitPhrasing(allMatch), allMatch, 'when almost nothing would remain, the line is kept whole');
});

test('the look keeps its flavor and the picture sheds it', () => {
    // Free text now: sentences and held objects ride the SAVED look and
    // bow out of the image prompt - a posed arm breaks the bust crop and
    // the tight silhouette the key needs.
    const flavor = 'Tall and lanky with a wide grinning face. Short tousled sandy hair, freckled nose. Wearing a team hoodie with the sleeves pushed up, holding a red plastic cup. Goofy golden-retriever energy.';
    assert.equal(
        portraitPhrasing(flavor),
        'Tall and lanky with a wide grinning face, Short tousled sandy hair, freckled nose, Wearing a team hoodie with the sleeves pushed up, Goofy golden-retriever energy',
        'the cup and its hands bow out; the face, the hair, the hoodie and the energy stay',
    );

    const posed = 'lean, dark hair, dark eyes, black jacket, leaning against a wall with arms crossed, dry wit';
    assert.doesNotMatch(portraitPhrasing(posed), /leaning|arms crossed/, 'pose words are picture-side only');
});

test('the wardrobe is small, plain and keyed - the frame owns the rest', () => {
    const ids = PORTRAIT_STYLE_PRESETS.map(item => item.id);
    assert.equal(new Set(ids).size, PORTRAIT_STYLE_PRESETS.length, 'the ids are their own');
    assert.ok(PORTRAIT_STYLE_PRESETS.length >= 15, 'the wardrobe is stocked');

    for (const item of PORTRAIT_STYLE_PRESETS) {
        assert.ok(item.scene, `${item.name} knows its scene ground`);
        assert.doesNotMatch(item.text, /waist-up|Character:|background|backdrop/i, `${item.name} is medium and palette only`);
        if (item.cutout) {
            assert.ok(item.cutoutTolerance >= 20 && item.cutoutTolerance <= 70, `${item.name} keys at a sane tolerance`);
        } else {
            assert.equal(item.cutoutTolerance, null, `${item.name} never cuts out`);
        }
    }
    assert.ok(PORTRAIT_STYLE_PRESETS.some(item => item.text === DEFAULT_PORTRAIT_STYLE));
    assert.ok(PORTRAIT_STYLE_PRESETS.filter(item => item.cutout).length >= 8, 'the cutout shelf is the bigger half');
    assert.equal(PORTRAIT_STYLE_PRESETS.find(item => item.id === 'watercolor').cutout, false, 'watercolor keeps to the scene shelf');
    assert.equal(PORTRAIT_STYLE_PRESETS.find(item => item.id === 'xianxia').cutout, false, 'and so does the Chinese fairytale');
    assert.equal(PORTRAIT_STYLE_PRESETS.find(item => item.id === 'realistic').cutout, false, 'and the realistic gradient grounds with them');

    assert.match(DEFAULT_PORTRAIT_PROMPT, /\{\{subject\}\}/);
    assert.match(DEFAULT_PORTRAIT_PROMPT, /Describe \{\{subject\}\} only/);
    assert.match(DEFAULT_PORTRAIT_PROMPT, /invent it logically/, 'a minor character is invented logically, never left as a hole');
    assert.match(DEFAULT_PORTRAIT_PROMPT, /assume from <context>/, 'an inexact age is assumed from the story');
    assert.match(DEFAULT_PORTRAIT_PROMPT, /collar to the waist/, 'the crop is the task, not an afterthought');
    assert.match(DEFAULT_PORTRAIT_PROMPT, /Never describe anything below the waist/);
    assert.match(DEFAULT_PORTRAIT_NEGATIVE, /full body/);
    assert.match(DEFAULT_PORTRAIT_NEGATIVE, /wide shot/);
    assert.match(PORTRAIT_SYSTEM_PROMPT, /image generator/);
});

test('the mode keeps its own shelf of styles', () => {
    const linework = PORTRAIT_STYLE_PRESETS.find(item => item.id === 'linework');
    const gothic = PORTRAIT_STYLE_PRESETS.find(item => item.id === 'gothic');

    assert.equal(nearestListedStyle(linework.text, true), linework.text, 'a cutout style stands while the cutout is on');
    assert.equal(nearestListedStyle(gothic.text, false), gothic.text, 'and any style stands in scene mode');
    assert.equal(nearestListedStyle(gothic.text, true), linework.text, 'a scene-only style moves to the head of the cutout shelf');
    assert.equal(nearestListedStyle('My own ink. Character:', true), 'My own ink. Character:', 'a hand-written style is never moved');
});

test('the style record answers for hands with a plain fallback', () => {
    const anime = PORTRAIT_STYLE_PRESETS.find(item => item.id === 'anime');
    assert.equal(portraitStyleRecord(anime.text), anime);

    const custom = portraitStyleRecord('My own ink.');
    assert.equal(custom.scene, '', 'a hand style brings no ground of its own');
    assert.equal(custom.cutoutTolerance, 45);
});

test('the hidden size knob parses WIDTHxHEIGHT and falls back kindly', () => {
    assert.deepEqual(parsePortraitSize('896x1152'), { width: 896, height: 1152 });
    assert.deepEqual(parsePortraitSize('896 x 1152'), { width: 896, height: 1152 });
    assert.deepEqual(parsePortraitSize('896\u00d71152'), { width: 896, height: 1152 });
    assert.deepEqual(parsePortraitSize(undefined), { width: 768, height: 1280 }, 'the poster is the home');
    assert.deepEqual(parsePortraitSize('banana'), { width: 768, height: 1280 });
});
