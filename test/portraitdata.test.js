import test from 'node:test';
import assert from 'node:assert/strict';

import {
    DEFAULT_PORTRAIT_PROMPT,
    DEFAULT_PORTRAIT_NEGATIVE,
    DEFAULT_PORTRAIT_STYLE,
    PORTRAIT_FRAME_SCENE,
    PORTRAIT_STYLE_PRESETS,
    PORTRAIT_SYSTEM_PROMPT,
    portraitCutoutFrame,
} from '../src/prompts.js';
import {
    buildPortraitRequest,
    buildStoryBlock,
    compilePortraitPrompt,
    nearestListedStyle,
    parsePortraitReply,
    parsePortraitSize,
    portraitGround,
    portraitPhrasing,
    portraitStyleRecord,
    storyBudget,
    subjectLore,
} from '../src/portraitdata.js';

test('the context comes wrapped first and the question comes last', () => {
    const request = buildPortraitRequest({
        subject: 'Kika',
        fields: { description: 'A retired boxer.' },
        worldInfo: { after: 'The docks are loud.' },
        story: 'Kika: waves.',
        task: 'Describe the appearance of {{subject}}.',
    });

    assert.equal(request.systemPrompt, PORTRAIT_SYSTEM_PROMPT);
    assert.match(request.prompt, /^<context>\n<character_card>\nA retired boxer\.\n<\/character_card>/);
    assert.match(request.prompt, /<lore>\nThe docks are loud\.\n<\/lore>/);
    assert.match(request.prompt, /<chat>\nKika: waves\.\n<\/chat>\n<\/context>/);
    assert.match(request.prompt, /Describe the appearance of Kika\.$/, 'the task closes the request');
    assert.doesNotMatch(request.prompt, /<subject>/, 'the name is asked for once, in the task');
});

test('empty blocks are dropped outright', () => {
    const request = buildPortraitRequest({ subject: 'Kika', task: 'Describe {{subject}}.' });
    assert.doesNotMatch(request.prompt, /character_card/);
    assert.doesNotMatch(request.prompt, /<lore>/);
    assert.doesNotMatch(request.prompt, /<chat>/);

    const card = buildPortraitRequest({ subject: 'Kika', fields: { personality: 'quiet' }, task: 'X' });
    assert.match(card.prompt, /<character_card>\nquiet\n<\/character_card>/, 'one card field is enough');
});

test('the task names its subject everywhere it stands', () => {
    const request = buildPortraitRequest({
        subject: 'Kika',
        task: 'Describe {{subject}}. Describe {{ Subject }} only. Never borrow for {{SUBJECT}}.',
    });
    assert.doesNotMatch(request.prompt, /\{\{/);
    assert.equal((request.prompt.match(/Kika/g) || []).length, 3, 'every stand-in becomes the name');

    // A hand-edited task without the macro still asks for the name.
    const bare = buildPortraitRequest({ subject: 'Kika', task: 'Describe them.' });
    assert.match(bare.prompt, /The character to describe: Kika$/);
});

test('the subject lore finds what the keyword scan would miss', () => {
    const book = [
        { comment: '<Important Characters> Michael \'Mike\' Johanson', key: ['mike', 'mike johanson', 'best friend'], keysecondary: [], content: 'Dark blonde hair, intense hazel eyes, a trimmed beard.', order: 95 },
        { comment: '<Important Characters> Elijah \'Eli\' Jameson', key: ['eli', 'elijah'], keysecondary: [], content: 'A pretty baby face, striking blue eyes, chestnut hair.', order: 90 },
        { comment: '<Important Characters> Secondary Characters', key: ['anna', 'luke', 'cheerleader'], keysecondary: [], content: 'Luke Adams: lanky, tall with blue hair and brown eyes. Megan Reeves: brown hair in a messy bun, glasses.', order: 40 },
        { comment: '<Locations> Key Locations', key: ['locker room', 'cafe'], keysecondary: [], content: 'Mike\'s bedroom is messier, filled with bike parts.', order: 30 },
        { comment: '<Metadata> Placement and Tone', key: ['world', 'setting'], keysecondary: [], content: 'Modern, gritty New York City.', order: 300 },
    ];

    const forMike = subjectLore('Mike', book);
    assert.equal(forMike[0].title, '<Important Characters> Michael \'Mike\' Johanson', 'the keyed entry comes first');
    assert.ok(forMike.some(entry => entry.title === '<Locations> Key Locations'), 'a written-about entry follows');
    assert.ok(!forMike.some(entry => entry.title === '<Metadata> Placement and Tone'), 'an entry saying nothing of the subject stays out');

    const forMegan = subjectLore('Megan', book);
    assert.deepEqual(forMegan.map(entry => entry.title), ['<Important Characters> Secondary Characters'], 'a name inside an entry\'s content is enough');

    const forEli = subjectLore('eli', book);
    assert.equal(forEli[0].title, '<Important Characters> Elijah \'Eli\' Jameson', 'the name is matched whole and case-folded');
});

test('the subject answers to every name it has', () => {
    const book = [{ comment: 'Mike\'s file', key: ['mike'], content: 'Nothing else.' }];
    assert.equal(subjectLore('Michael \'Mike\' Johanson', book)[0].title, 'Mike\'s file', 'a quoted nickname is an alias');
    assert.equal(subjectLore('mike johanson', book)[0].title, 'Mike\'s file', 'and so is each word of the name');

    const near = [{ comment: 'Random', key: [], content: 'An elimination round and a banana.' }];
    assert.deepEqual(subjectLore('Eli', near), [], 'a name is a whole word, never a fragment');
});

test('the subject\'s own entries never give up their seat', () => {
    const keyed = { comment: 'The subject', key: ['kika'], content: 'x'.repeat(4000), order: 1 };
    const written = Array.from({ length: 10 }, (_, i) => ({ comment: `Side ${i}`, key: [], content: 'kika walked by. ' + 'y'.repeat(900), order: i }));
    const kept = subjectLore('Kika', [...written, keyed], { budget: 8000 });

    assert.equal(kept[0].title, 'The subject', 'the keyed entry is first and kept whole');
    assert.equal(kept.length, 5, 'the written-about extras fill what the budget allows');
    assert.ok(kept.slice(1).every(entry => entry.title.startsWith('Side ')), 'and they are the ones cut when it runs out');
});

test('a switched-off entry joins only when nothing live is the subject\'s own', () => {
    const draft = { comment: 'Tyler Carter', key: ['tyler'], content: 'Tall, lanky, always grinning.', order: 40, disabled: true };
    const shared = { comment: 'Secondary Characters', key: ['anna'], content: 'Tyler drifts through the party.', order: 40 };

    // Nothing live claims Tyler: the draft file is better than no file.
    assert.equal(subjectLore('Tyler', [draft, shared])[0].title, 'Tyler Carter', 'the draft covers him');

    const live = { comment: 'Tyler Carter', key: ['tyler'], content: 'Tall, lanky, sandy hair.', order: 50 };
    const both = subjectLore('Tyler', [draft, live]);
    assert.equal(both.length, 1, 'the draft never shadows the live file');
    assert.equal(both[0].title, 'Tyler Carter');
    assert.equal(both[0].content, 'Tall, lanky, sandy hair.');
});

test('the request carries the subject\'s lore under its own tag', () => {
    const request = buildPortraitRequest({
        subject: 'Mike',
        fields: { description: 'A story.' },
        subjectLore: [{ title: '<Important Characters> Michael \'Mike\' Johanson', content: '<MIKE>\nDark blonde hair.\n</MIKE>' }],
        story: 'Mike: waves.',
        task: 'Describe {{subject}}.',
    });
    assert.match(request.prompt, /<character_card>\nA story\.\n<\/character_card>\n<character_lore>\n### <Important Characters> Michael 'Mike' Johanson\n<MIKE>\nDark blonde hair\.\n<\/MIKE>\n<\/character_lore>/);

    const bare = buildPortraitRequest({ subject: 'Mike', subjectLore: [], task: 'X' });
    assert.doesNotMatch(bare.prompt, /character_lore/, 'an empty shelf is dropped like every empty block');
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
    assert.ok(cutout.endsWith(portraitCutoutFrame('pale mint green')), 'the cutout frame closes the prompt');
    assert.match(cutout, /pale mint green background/);

    const scene = compilePortraitPrompt('young woman, long dark hair', style, {
        cutout: false,
        scene: 'soft grey paper ground.',
    });
    assert.ok(scene.includes(PORTRAIT_FRAME_SCENE), 'the scene frame carries the framing');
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
    assert.match(DEFAULT_PORTRAIT_PROMPT, /skip it/, 'an uninformed slot is skipped, never a bare comma');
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

test('the story block keeps whole turns and drops the oldest under budget', async () => {
    const messages = [
        { name: 'Mara', mes: 'Mara steps in.' },
        { name: 'You', mes: 'Hello there.', is_user: true },
        { is_system: true, mes: 'hidden scaffolding' },
        { name: 'Mara', mes: 'Mara waves, her green eyes bright.' },
    ];

    const whole = await buildStoryBlock(messages, { budget: 10000 });
    assert.equal(whole, [
        'Mara: Mara steps in.',
        'You: Hello there.',
        'Mara: Mara waves, her green eyes bright.',
    ].join('\n\n'), 'the system turn never rides along');

    const trimmed = await buildStoryBlock(messages, { budget: 60 });
    assert.match(trimmed, /Mara waves/, 'the newest turn always speaks');
    assert.doesNotMatch(trimmed, /steps in/, 'the oldest turns bow out whole');

    const cleaned = await buildStoryBlock([{ name: 'A', mes: 'raw' }], {
        budget: 1000,
        clean: async text => text.toUpperCase(),
    });
    assert.equal(cleaned, 'A: RAW', 'the chat cleaner runs per turn');
});

test('the story budget carries as much story as the connection can hold', () => {
    assert.equal(storyBudget(undefined), 16000, 'a floor for the quiet connection');
    assert.equal(storyBudget(8192), 24576, 'grows with the context');
    assert.equal(storyBudget(1000000), 60000, 'and never runs away');
});

test('the hidden size knob parses WIDTHxHEIGHT and falls back kindly', () => {
    assert.deepEqual(parsePortraitSize('896x1152'), { width: 896, height: 1152 });
    assert.deepEqual(parsePortraitSize('896 x 1152'), { width: 896, height: 1152 });
    assert.deepEqual(parsePortraitSize('896\u00d71152'), { width: 896, height: 1152 });
    assert.deepEqual(parsePortraitSize(undefined), { width: 768, height: 1280 }, 'the poster is the home');
    assert.deepEqual(parsePortraitSize('banana'), { width: 768, height: 1280 });
});
