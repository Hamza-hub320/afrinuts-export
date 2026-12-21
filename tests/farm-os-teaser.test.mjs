import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = path => readFile(new URL('../' + path, import.meta.url), 'utf8');
const shape = value => Array.isArray(value)
    ? value.map(shape)
    : value && typeof value === 'object'
        ? Object.fromEntries(Object.entries(value).map(([key, item]) => [key, shape(item)]))
        : typeof value;

test('teaser translations have matching keys and card counts', async () => {
    const locales = await Promise.all(['en', 'fr', 'ar'].map(async lang =>
        JSON.parse(await read('src/locales/' + lang + '/farmOsTeaser.json'))));
    for (const locale of locales.slice(1)) assert.deepEqual(shape(locale), shape(locales[0]));
    assert.equal(locales[0].journey.items.length, 5);
    assert.equal(locales[0].outcomes.items.length, 5);
    assert.equal(locales[0].built.cards.length, 3);
});

test('Netlify form is registered in static HTML and posted by the teaser', async () => {
    const html = await read('index.html');
    const page = await read('src/pages/FarmOSTeaser.tsx');
    assert.match(html, /name="farm-os-investor-access" method="POST" data-netlify="true"/);
    for (const field of ['name', 'email', 'company', 'role', 'message']) {
        assert.ok(html.includes('name="' + field + '"'));
    }
    assert.match(page, /fetch\('\/', \{/);
    assert.match(page, /if \(!response\.ok\) throw/);
    assert.match(page, /setStatus\('success'\)/);
});
