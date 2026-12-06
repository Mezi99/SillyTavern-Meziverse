import test from 'node:test';
import assert from 'node:assert/strict';

import {
    DEFAULT_PORTRAIT_PROMPT,
    DEFAULT_PORTRAIT_STYLE,
    PORTRAIT_STYLE_PRESETS,
} from '../src/prompts.js';
import {
    buildPortraitRequest,
    buildStoryBlock,
    compilePortraitPrompt,
    parsePortraitReply,
    storyBudget,
} from '../src/portraitdata.js';

test('the request speaks in named blocks and leaves empty ones out', () => {
    const request = buildPortraitRequest({
        subject: 'Mike',
        fields: { description: 'A retired boxer.' },
        worldInfo: { after: 'The docks are loud.' },
        story: 'Mike: waves.',
        systemPrompt: 'Rules.',
    });

    assert.equal(request.systemPrompt, 'Rules.');
    assert.match(request.prompt, /^<subject>\nMike - the one to draw\./);
    assert.match(request.prompt, /<charDescription>\nA retired boxer\.\n<\/charDescription>/);
    assert.match(request.prompt, /<worldInfoAfter>\nThe docks are loud\.\n<\/worldInfoAfter>/);
    assert.match(request.prompt, /<story>\nMike: waves\.\n<\/story>/);
    assert.doesNotMatch(request.prompt, /charPersonality/);
    assert.doesNotMatch(request.prompt, /worldInfoBefore/);
    assert.doesNotMatch(request.prompt, /scenario/);
});

test('the subject note knows when the card describes them directly', () => {
    const direct = buildPortraitRequest({ subject: 'Mara', subjectIsCard: true });
    assert.match(direct.prompt, /The card describes them directly\./);
    assert.doesNotMatch(direct.prompt, /story shows how they look/);

    const stranger = buildPortraitRequest({ subject: 'Mike' });
    assert.match(stranger.prompt, /the story shows how they look\./);
    assert.match(stranger.prompt, /The person the user plays is never the subject\./);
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

test('the answer reader takes JSON through fences and prose', () => {
    const plain = parsePortraitReply('{"look": "Tall, red hair.", "prompt": "tall woman, red hair"}');
    assert.equal(plain.ok, true);
    assert.equal(plain.look, 'Tall, red hair.');
    assert.equal(plain.prompt, 'tall woman, red hair');

    const dressed = parsePortraitReply([
        'Sure! Here is the portrait data you asked for:',
        '```json',
        '{"look": "Short and broad.", "prompt": "short broad man, scar"}',
        '```',
        'Let me know if you need anything else.',
    ].join('\n'));
    assert.equal(dressed.ok, true);
    assert.equal(dressed.look, 'Short and broad.');
});

test('braces inside string values do not end the object early', () => {
    const answer = parsePortraitReply('{"look": "Wears a {brace} pendant.", "prompt": "woman, {brace} pendant"}');
    assert.equal(answer.ok, true);
    assert.equal(answer.look, 'Wears a {brace} pendant.');
});

test('a look is kept as prose, never as a picture', () => {
    const answer = parsePortraitReply('{"look": "A young woman with green eyes.", "prompt": "young woman, green eyes"}');
    assert.equal(answer.ok, true);
    assert.doesNotMatch(answer.look, /draw|portrait|image|picture/i);
});

test('thin answers are refused with a reason', () => {
    assert.equal(parsePortraitReply('').ok, false);
    assert.equal(parsePortraitReply('Once upon a time...').ok, false);
    assert.equal(parsePortraitReply('{"prompt": "only a prompt"}').ok, false);
    assert.equal(parsePortraitReply('{"look": ""}').ok, false);
    assert.equal(parsePortraitReply('{"look": "x", "prompt": ""}').ok, false);
    assert.equal(parsePortraitReply('{"look": "x", "prompt": ').ok, false);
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
        assert.match(item.text, /Character:$/, `${item.name} introduces its answer`);
    }
    assert.ok(PORTRAIT_STYLE_PRESETS.some(item => item.text === DEFAULT_PORTRAIT_STYLE));
    assert.match(DEFAULT_PORTRAIT_PROMPT, /"look"/);
    assert.match(DEFAULT_PORTRAIT_PROMPT, /"prompt"/);
});

test('the story budget carries as much story as the connection can hold', () => {
    assert.equal(storyBudget(undefined), 16000, 'a floor for the quiet connection');
    assert.equal(storyBudget(8192), 24576, 'grows with the context');
    assert.equal(storyBudget(1000000), 60000, 'and never runs away');
});
