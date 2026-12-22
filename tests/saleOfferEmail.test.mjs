import test from 'node:test';
import assert from 'node:assert/strict';
import { checkedOfferTotal, renderSaleOfferEmail } from '../netlify/functions/_lib/saleOfferEmailContent.ts';

const batches = [
    {batchId:'AFN-INDP-CONV-261221-98BA51', packed:true, productType:'RCN', qualityGrade:'PREMIUM', korGPerKg:278, saleWeightKg:1072},
    {batchId:'RAW-2', packed:false, productType:'RCN', qualityGrade:'PREMIUM', korGPerKg:280, saleWeightKg:928},
];
test('two-batch offer has correct types, totals and a plain text link', () => {
    const m = renderSaleOfferEmail({buyerName:'SIM Buyer', batches, pricePerKgFcfa:4500, totalWeightKg:2000,
        totalFcfa:9000000, paymentTerms:'50% upfront', url:'https://example.test/offer?a=1&b=2'});
    assert.equal(m.subject, 'Sale offer from AfriNuts Export');
    for (const value of ['Kernel','RCN','AFN-INDP-CONV-261221-98BA51','1,072 kg','928 kg','9,000,000 FCFA','4,500 FCFA/kg'])
        assert.ok(m.html.includes(value) && m.text.includes(value), value);
    assert.match(m.text, /https:\/\/example.test\/offer\?a=1&b=2/);
    assert.match(m.html, /a=1&amp;b=2/);
    assert.match(m.text, /This secure link is one-time use and expires in 1 hour\./);
});
test('mismatched totals block rendering and sending', () => {
    assert.throws(() => checkedOfferTotal(batches, 4500, 2000, 1), /offer_total_mismatch/);
    assert.throws(() => checkedOfferTotal(batches, 4500, 1072, 4824000), /offer_total_mismatch/);
});
