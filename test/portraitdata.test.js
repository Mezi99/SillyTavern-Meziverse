import test from 'node:test';
import assert from 'node:assert/strict';

import {
    DEFAULT_PORTRAIT_PROMPT,
    DEFAULT_PORTRAIT_STYLE,
    PORTRAIT_STYLE_PRESETS,
    PORTRAIT_SYSTEM_PROMPT,
} from '../src/prompts.js';
import {
    buildPortraitRequest,
    buildStoryBlock,
    compilePortraitPrompt,
    parsePortraitReply,
    storyBudget,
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

test('a runaway answer is cut at the last comma near the cap', () => {
    const long = Array.from({ length: 40 }, (_, i) => `phrase number ${i}`).join(', ');
    const answer = parsePortraitReply(long);
    assert.equal(answer.ok, true);
    assert.ok(answer.look.length <= 600, 'the cap holds');
    assert.doesNotMatch(answer.look, /,\s*$/, 'cut at a comma, never mid-phrase');
});

test('an empty answer is refused with a reason', () => {
    assert.equal(parsePortraitReply('').ok, false);
    assert.equal(parsePortraitReply('```').ok, false);
    assert.equal(parsePortraitReply('   \n\n  ').ok, false);
});

test('the style joins as its colon introduces the answer', () => {
    const style = PORTRAIT_STYLE_PRESETS.find(item => item.id === 'linework').text;
    const compiled = compilePortraitPrompt('lean woman, grey coat', style);
    assert.equal(compiled, `${style} lean woman, grey coat`);

    // A description already wearing its style is never dressed twice.
    assert.equal(compilePortraitPrompt(compiled, style), compiled);
});

test('every style preset ends in its colon and the default wears one', () => {
    const ids = PORTRAIT_STYLE_PRESETS.map(item => item.id);
    assert.equal(new Set(ids).size, PORTRAIT_STYLE_PRESETS.length, 'the ids are their own');
    assert.ok(PORTRAIT_STYLE_PRESETS.length >= 10, 'the wardrobe is stocked');

    for (const item of PORTRAIT_STYLE_PRESETS) {
        assert.match(item.text, /Plain flat white background, no shadows, no floor, no props\. Character:$/, `${item.name} keys its backdrop for the cutout`);
    }
    assert.ok(PORTRAIT_STYLE_PRESETS.some(item => item.text === DEFAULT_PORTRAIT_STYLE));
    assert.match(DEFAULT_PORTRAIT_PROMPT, /\{\{subject\}\}/);
    assert.match(DEFAULT_PORTRAIT_PROMPT, /never borrow/);
    assert.match(PORTRAIT_SYSTEM_PROMPT, /image generator/);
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
