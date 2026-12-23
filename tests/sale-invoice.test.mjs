import test from 'node:test';
import assert from 'node:assert/strict';
import { legacyInvoice, invoiceSequence, formatInvoice } from '../netlify/functions/_lib/saleInvoice.ts';
import { saleProjection } from '../netlify/functions/_lib/financeProjection.ts';

const offer = { offerId:'sale1', batchIds:['FCD5BA'], buyerName:'Buyer', totalFcfa:3000000, upfrontPercent:50 };
const batches = [{batchId:'FCD5BA',saleWeightKg:2000}];
const legacy = [{batchNumber:'FCD5BA',buyer:'Buyer',invoiceNumber:'INV-2026-0005',createdAt:123}];
test('issued sale invoice takes precedence and counts once', () => {
  const sale = saleProjection({...offer,invoiceNumber:'INV-2026-0006',invoiceAt:456},batches,[],legacy,[],[]);
  assert.equal(sale.invoiceNumber,'INV-2026-0006');
  assert.equal(sale.invoiceAt,456);assert.equal(sale.state,'INVOICED');assert.equal(sale.outstanding,3000000);
});
test('legacy invoice is read without changing the revenue or offer', () => {
  const before = JSON.stringify([offer,legacy]);
  const sale = saleProjection(offer,batches,[],legacy,[],[]);
  assert.equal(sale.invoiceNumber,'INV-2026-0005');assert.equal(sale.state,'INVOICED');
  assert.equal(JSON.stringify([offer,legacy]),before);
  assert.equal(legacyInvoice({...offer,buyerName:'Other'},legacy),'');
});
test('unapproved sale has no invoice and receipts advance an issued sale', () => {
  assert.equal(saleProjection(offer,batches,[],[],[],[]).state,'AGREED');
  const sale = saleProjection({...offer,invoiceNumber:'INV-2026-0006'},batches,
    [{id:'r',saleId:'sale1',kind:'RECEIPT',amountFcfa:1500000}],[],[],[]);
  assert.equal(sale.state,'UPFRONT_RECEIVED');assert.equal(sale.outstanding,1500000);
});
test('sequence seeds from existing numbers in the same year', () => {
  assert.equal(invoiceSequence(['INV-2026-0005','INV-2025-9999','invalid','INV-2026-0012'],'2026'),12);
  assert.equal(formatInvoice('2026',13),'INV-2026-0013');
  assert.throws(()=>formatInvoice('2026',0));
});
