import test from 'node:test';
import assert from 'node:assert/strict';

import {
    buildContextRequest,
    buildStoryBlock,
    storyBudget,
    subjectLore,
} from '../src/storycontext.js';

test('the context comes wrapped first and the question comes last', () => {
    const request = buildContextRequest({
        subject: 'Kika',
        fields: { description: 'A retired boxer.' },
        worldInfo: { after: 'The docks are loud.' },
        story: 'Kika: waves.',
        task: 'Describe the appearance of {{subject}}.',
        systemPrompt: 'You describe how story characters look.',
    });

    assert.equal(request.systemPrompt, 'You describe how story characters look.', 'the caller\'s own system prompt rides along');
    assert.match(request.prompt, /^<context>\n<character_card>\nA retired boxer\.\n<\/character_card>/);
    assert.match(request.prompt, /<lore>\nThe docks are loud\.\n<\/lore>/);
    assert.match(request.prompt, /<chat>\nKika: waves\.\n<\/chat>\n<\/context>/);
    assert.match(request.prompt, /Describe the appearance of Kika\.$/, 'the task closes the request');
    assert.doesNotMatch(request.prompt, /<subject>/, 'the name is asked for once, in the task');
});

test('the same context dresses for any agent - only the instructions change', () => {
    const context = {
        subject: 'Mike',
        fields: { description: 'A story.' },
        subjectLore: [{ title: 'Mike\'s file', content: 'Dark blonde hair.' }],
        worldInfo: {},
        story: 'Mike: waves.',
    };
    const portrait = buildContextRequest({ ...context, task: 'Describe {{subject}} for an image generator.', systemPrompt: 'You describe looks.' });
    const sheet = buildContextRequest({ ...context, task: 'Write {{subject}}\'s profile sheet.', systemPrompt: 'You write profile sheets.' });

    assert.equal(portrait.prompt.split('\n</context>')[0], sheet.prompt.split('\n</context>')[0], 'the context block is the same');
    assert.notEqual(portrait.prompt, sheet.prompt, 'and only the tail differs');
    assert.match(sheet.prompt, /Write Mike's profile sheet\.$/);
});

test('empty blocks are dropped outright', () => {
    const request = buildContextRequest({ subject: 'Kika', task: 'Describe {{subject}}.' });
    assert.doesNotMatch(request.prompt, /character_card/);
    assert.doesNotMatch(request.prompt, /<lore>/);
    assert.doesNotMatch(request.prompt, /<chat>/);

    const card = buildContextRequest({ subject: 'Kika', fields: { personality: 'quiet' }, task: 'X' });
    assert.match(card.prompt, /<character_card>\nquiet\n<\/character_card>/, 'one card field is enough');
});

test('the task names its subject everywhere it stands', () => {
    const request = buildContextRequest({
        subject: 'Kika',
        task: 'Describe {{subject}}. Describe {{ Subject }} only. Never borrow for {{SUBJECT}}.',
    });
    assert.doesNotMatch(request.prompt, /\{\{/);
    assert.equal((request.prompt.match(/Kika/g) || []).length, 3, 'every stand-in becomes the name');

    // A hand-edited task without the macro still asks for the name.
    const bare = buildContextRequest({ subject: 'Kika', task: 'Describe them.' });
    assert.match(bare.prompt, /The character to describe: Kika$/);
});

test('the request carries the subject\'s lore under its own tag', () => {
    const request = buildContextRequest({
        subject: 'Mike',
        fields: { description: 'A story.' },
        subjectLore: [{ title: '<Important Characters> Michael \'Mike\' Johanson', content: '<MIKE>\nDark blonde hair.\n</MIKE>' }],
        story: 'Mike: waves.',
        task: 'Describe {{subject}}.',
    });
    assert.match(request.prompt, /<character_card>\nA story\.\n<\/character_card>\n<character_lore>\n### <Important Characters> Michael 'Mike' Johanson\n<MIKE>\nDark blonde hair\.\n<\/MIKE>\n<\/character_lore>/);

    const bare = buildContextRequest({ subject: 'Mike', subjectLore: [], task: 'X' });
    assert.doesNotMatch(bare.prompt, /character_lore/, 'an empty shelf is dropped like every empty block');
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
