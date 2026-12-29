import test from 'node:test';
import assert from 'node:assert/strict';
import { isConfirmedDispatch, renderDispatchEmail } from '../netlify/functions/_lib/dispatchEmailContent.ts';

test('only confirmed outbound dispatch triggers email', () => {
    for (const reason of ['Dispatch → out', 'Dispatch → out · Supervisor confirmed',
        'Dispatch → out · FIFO override · Supervisor confirmed', 'Dispatch → out · 1 of 5 · 120 bags'])
        assert.equal(isConfirmedDispatch({fromCode:'DSP-C01-01-1',toCode:null,reason}), true, reason);
    for (const move of [
        {fromCode:'FIN-A-01-1',toCode:'DSP-C01-01-1',reason:'Pick'},
        {fromCode:'DSP-C01-01-1',toCode:null,reason:'Approval'},
        {fromCode:'DSP-C01-01-1',toCode:'FIN-A-01-1',reason:'Dispatch → out · Buyer'},
        {fromCode:'DSP-C01-01-1',toCode:null,reason:'Disposal → out'},
        {},
    ]) assert.equal(isConfirmedDispatch(move), false);
});
test('email contains shipment details and escapes values', () => {
    const {html, text, subject} = renderDispatchEmail({contact:'A&B',lot:'98BA51',kg:1072,cartons:48,grade:'Premium',destination:'Abidjan',productType:'RCN',packed:true});
    for (const value of ['Your shipment has been dispatched','98BA51','1,072 kg','48','Premium','Abidjan','A&amp;B','View buyer portal'])
        assert.ok(html.includes(value));
    assert.doesNotMatch(html + text + subject, /assigned/i);
    assert.equal(subject, 'Your shipment has been dispatched');
    assert.match(text, /98BA51/);
    assert.match(text, /portal\?batch=98BA51/);
    assert.doesNotMatch(text, /FCFA|Payment terms/);
    assert.match(html, /Dispatched · on its way to Abidjan/);
    assert.match(html, /email-icons\/fa-truck\.png/);
    assert.doesNotMatch(html, /🚚/);
});

test('dispatch packaging follows lot state in HTML and plain text', () => {
    const base = {contact:'Buyer',lot:'RCN-1',kg:2000,cartons:null,grade:'Premium',destination:'Abidjan',productType:'RCN',packed:false};
    const rcn = renderDispatchEmail(base);
    assert.match(rcn.html, />Bags</);
    assert.match(rcn.text, /Bags: 25/);
    assert.doesNotMatch(rcn.html + rcn.text, /Cartons|assigned/i);
    const recorded = renderDispatchEmail({...base, bagCount:24});
    assert.match(recorded.text, /Bags: 24/);
    const unknown = renderDispatchEmail({...base, kg:2001});
    assert.doesNotMatch(unknown.html + unknown.text, /Bags|Cartons|assigned/i);
    const kernel = renderDispatchEmail({...base, packed:true, cartons:48});
    assert.match(kernel.html, />Cartons</);
    assert.match(kernel.text, /Cartons: 48/);
    assert.doesNotMatch(kernel.html + kernel.text, /Bags|assigned/i);
});
