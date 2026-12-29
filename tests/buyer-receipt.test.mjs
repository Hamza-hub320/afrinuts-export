import test from 'node:test';
import assert from 'node:assert/strict';
import { confirmBuyerReceipt, preferredTrace, buyerDelivery } from '../netlify/functions/_lib/buyerReceipt.ts';
import { balanceDueDays, validBalanceDueDays, balanceDueDate } from '../netlify/functions/_lib/finance.ts';
import { dispatchMoveForBatch, isDispatched, isReceivedAfterDispatch, saleProjection, balanceAgeDays } from '../netlify/functions/_lib/financeProjection.ts';
import { saleListStatePayload } from '../netlify/functions/_lib/traceShipmentState.ts';

function fakeDb(seed) {
  const data = structuredClone(seed);
  const ref = (collection, id) => ({ collection, id });
  const query = (collection, field, value) => ({
    collection, field, value,
    where: (f, op, v) => { assert.ok(['==','in'].includes(op)); return { ...query(collection, f, v), op }; }
  });
  const farm = { collection: name => ({ ...query(name), doc: id => ref(name, id) }) };
  const db = {
    collection: () => ({ doc: () => farm }),
    async runTransaction(fn) {
      const writes = [];
      const tx = {
        async get(q) {
          assert.equal(writes.length, 0, 'all reads precede writes');
          const docs = Object.entries(data[q.collection] || {}).filter(([, d]) => !q.field || (q.op === 'in' ? q.value.includes(d[q.field]) : d[q.field] === q.value))
            .map(([id, d]) => ({ id, ref: ref(q.collection, id), data: () => structuredClone(d) }));
          return { docs, empty: docs.length === 0 };
        },
        update: (r, d) => writes.push(['update', r, d]),
        set: (r, d) => writes.push(['set', r, d]),
        create: (r, d) => writes.push(['create', r, d])
      };
      const result = await fn(tx);
      for (const [kind, r, d] of writes) {
        data[r.collection] ||= {};
        if (kind === 'create') assert.equal(data[r.collection][r.id], undefined);
        data[r.collection][r.id] = { ...data[r.collection][r.id], ...d };
      }
      return result;
    }
  };
  return { db, data };
}
const buyer = { id: 'b', companyName: 'Buyer', allowedBatchIds: ['L1','L2'], allowedMasterBatchIds: ['M'] };
const seed = () => ({
  batch_traceability: { a: { batchNumber:'L1', receivedAt: 12345, receivedBy:'b' }, z: { batchNumber:'L1' }, c: { batchNumber:'L2' } },
  master_traceability: { m: { masterBatchNumber:'M', batchNumbers:['L1','L2'] } },
  sale_offers: { s: { offerId:'s', buyerId:'b', status:'ACCEPTED', batchIds:['L1'], totalFcfa:3000000, invoiceNumber:'INV', isSimulation:true },
    t: { offerId:'t', buyerId:'b', status:'ACCEPTED', batchIds:['L2'], totalFcfa:200, invoiceNumber:'INV2' } },
  location_moves: { a: { batchId:'q1', reason:'Dispatch → out', movedAt:100 }, b: { batchId:'q2', reason:'Dispatch → out', movedAt:100 } },
  rcn_quality_batches: { q1: { batchNumber:'L1' }, q2: { batchNumber:'L2' } }
});
const confirm = (db, b, batch, master) => confirmBuyerReceipt(db,'farm',b,'uid',batch,master,x => x);
test('duplicate traces retain original timestamp and delivery is written once with audit', async () => {
  const {db,data} = fakeDb(seed());
  const first = await confirm(db,buyer,'L1','');
  assert.equal(first.receivedAt,12345);
  assert.equal(data.batch_traceability.z.receivedAt,12345);
  const delivery = data.sale_deliveries['BUYER_DELIVERY-s'];
  assert.equal(delivery.kind,'DELIVERY'); assert.equal(delivery.receivedBy,'b');
  assert.equal(delivery.isSimulation,true);
  assert.equal(data.finance_audit_events['DELIVERY_RECORDED-BUYER_DELIVERY-s'].sourceId,delivery.id);
  assert.deepEqual(await confirm(db,buyer,'L1',''),{receivedAt:12345,unchanged:true,
    traceDefects:{missingTraceBatchNumbers:[]}});
  assert.equal(preferredTrace({id:'z'},{id:'a',receivedAt:12345}).id,'a');
});
test('dispatched assigned lot with trace matched only by qualityBatchId confirms idempotently', async () => {
  const s = seed();
  s.batch_traceability = { mismatched: { qualityBatchId: 42, batchNumber: 'OLD-ALIAS' } };
  s.rcn_quality_batches = { '42': { batchNumber: 'L1' } };
  s.location_moves = { out: { batchId: '42', reason: 'Dispatch → out · 1 of 1', movedAt: 200 } };
  const {db,data} = fakeDb(s);
  const first = await confirm(db,buyer,'L1','');
  assert.ok(first.receivedAt >= 200);
  assert.deepEqual(first.traceDefects, { missingTraceBatchNumbers: [] });
  assert.equal(data.batch_traceability.mismatched.receivedAt, first.receivedAt);
  assert.equal(Object.keys(data.sale_deliveries).length,1);
  assert.equal(Object.keys(data.finance_audit_events).length,1);
  assert.deepEqual(await confirm(db,buyer,'L1',''),{receivedAt:first.receivedAt,unchanged:true,
    traceDefects:{missingTraceBatchNumbers:[]}});
  assert.equal(Object.keys(data.sale_deliveries).length,1);
});
test('dispatched assigned lot without any trace records delivery and reports trace convergence defect', async () => {
  const s = seed();
  s.batch_traceability = {};
  s.rcn_quality_batches = { '42': { batchNumber: 'L1' } };
  s.location_moves = { out: { batchId: '42', reason: 'Dispatch → out', movedAt: 200 } };
  const {db,data} = fakeDb(s);
  const first = await confirm(db,buyer,'L1','');
  assert.ok(first.receivedAt >= 200);
  assert.deepEqual(first.traceDefects, { missingTraceBatchNumbers: ['L1'] });
  assert.equal(Object.keys(data.batch_traceability).length,0);
  assert.equal(Object.keys(data.sale_deliveries).length,1);
  assert.equal(Object.keys(data.finance_audit_events).length,1);
  const repeated = await confirm(db,buyer,'L1','');
  assert.equal(repeated.receivedAt,first.receivedAt);
  assert.equal(repeated.unchanged,true);
  assert.deepEqual(repeated.traceDefects,{missingTraceBatchNumbers:['L1']});
  assert.equal(Object.keys(data.sale_deliveries).length,1);
});
test('unknown or unassigned lots are refused without raw shipment status', async () => {
  const {db,data} = fakeDb({ batch_traceability:{}, rcn_quality_batches:{}, location_moves:{} });
  assert.deepEqual(await confirm(db,buyer,'L1',''),{unknownLot:true});
  assert.deepEqual(await confirm(db,{...buyer,allowedBatchIds:[]},'L1',''),{forbidden:true});
  assert.deepEqual(await confirm(db,buyer,'L1',''),{unknownLot:true});
  assert.equal(data.sale_deliveries,undefined);
});
test('bulk stamps children and master; single then bulk does not duplicate', async () => {
  const {db,data} = fakeDb(seed());
  await confirm(db,buyer,'L1','');
  const result = await confirm(db,buyer,'','M');
  assert.ok(result.receivedAt > 0);
  assert.ok(data.master_traceability.m.receivedAt);
  assert.ok(data.batch_traceability.c.receivedAt);
  assert.equal(Object.keys(data.sale_deliveries).length,2);
  assert.equal((await confirm(db,buyer,'','M')).unchanged,true);
});
test('undispatched receipt is refused without writing any stamp or delivery; unauthorized remains refused', async () => {
  const s=seed(); s.location_moves={};
  const {db,data}=fakeDb(s);
  assert.deepEqual(await confirm(db,{...buyer,allowedBatchIds:[]},'L1',''),{forbidden:true});
  assert.deepEqual(await confirm(db,buyer,'L1',''),{notDispatched:true});
  assert.equal(data.batch_traceability.a.receivedAt,12345);
  assert.equal(data.sale_deliveries,undefined);
});
test('dispatch requires the exact outbound move and every child lot', () => {
  const quality=[{id:'q1',batchNumber:'L1'},{id:'q2',batchNumber:'L2'}];
  const moves=[
    {batchId:'q1',toCode:'DSP-1',reason:'Dispatch → out',movedAt:100},
    {batchId:'q1',toCode:'',reason:'Dispatch → staging',movedAt:200},
    {batchId:'q1',toCode:'',reason:'Dispatch → out via truck',movedAt:300},
  ];
  assert.equal(dispatchMoveForBatch('L1',moves,quality).movedAt,300);
  assert.equal(isDispatched(['L1','L2'],moves,quality),false);
  moves.push({batchId:'q2',toCode:'',reason:'Dispatch → out',movedAt:400});
  assert.equal(isDispatched(['L1','L2'],moves,quality),true);
  assert.equal(isReceivedAfterDispatch(299,300),false);
  assert.equal(isReceivedAfterDispatch(300,300),true);
});
test('stale pre-dispatch receipt is ignored and replaced by a post-dispatch confirmation', async () => {
  const s=seed();
  s.location_moves.a.movedAt=20000;
  const {db,data}=fakeDb(s);
  const first=await confirm(db,buyer,'L1','');
  assert.ok(first.receivedAt>=20000);
  assert.equal(data.batch_traceability.a.receivedAt,first.receivedAt);
  assert.equal(data.batch_traceability.z.receivedAt,first.receivedAt);
  assert.equal(data.sale_deliveries['BUYER_DELIVERY-s'].createdAt,first.receivedAt);
  assert.deepEqual(await confirm(db,buyer,'L1',''),{receivedAt:first.receivedAt,unchanged:true,
    traceDefects:{missingTraceBatchNumbers:[]}});
  assert.equal(Object.keys(data.sale_deliveries).length,1);
});
test('existing app delivery and reversed buyer delivery are not duplicated', () => {
  assert.equal(buyerDelivery({},'s',[{id:'app',kind:'DELIVERY'}],buyer,'uid',12345),null);
  assert.equal(buyerDelivery({},'s',[{id:'BUYER_DELIVERY-s',kind:'DELIVERY'},
    {kind:'DELIVERY_REVERSAL',reversesId:'BUYER_DELIVERY-s'}],buyer,'uid',12345),null);
});
test('delivery drives projection and due date; overdue begins next day and reversal clears it', () => {
  const offer={offerId:'s',totalFcfa:3000000,invoiceNumber:'INV'};
  const batches=[{batchId:'L1'}], moves=[{batchId:'q1',reason:'Dispatch → out',movedAt:100}], quality=[{id:'q1',batchNumber:'L1'}];
  const receipt={id:'r',kind:'RECEIPT',saleId:'s',amountFcfa:1500000};
  const delivery={id:'d',kind:'DELIVERY',saleId:'s',deliveryDate:'2027-01-02'};
  const project=(events,extra={}) => saleProjection({...offer,...extra},batches,events,[],moves,quality);
  const sale=project([receipt,delivery]);
  assert.equal(sale.state,'DELIVERED'); assert.equal(sale.outstanding,1500000); assert.equal(sale.balanceDueDate,'2027-01-07'); assert.equal(sale.balanceDueDays,5);
  assert.equal(balanceAgeDays(sale.outstanding,delivery,sale.balanceDueDate,'2027-01-07'),0);
  assert.equal(balanceAgeDays(sale.outstanding,delivery,sale.balanceDueDate,'2027-01-08'),1);
  assert.equal(project([receipt,delivery],{balanceDueDate:'2027-02-01'}).balanceDueDate,'2027-02-01');
  assert.equal(project([receipt,delivery],{balanceDueDays:2}).balanceDueDate,'2027-01-04');
  assert.equal(project([receipt,delivery],{balanceDueDays:0}).balanceDueDate,'2027-01-02');
  assert.equal(project([receipt]).balanceDueDate,null);
  const reversed=project([receipt,delivery,{kind:'DELIVERY_REVERSAL',saleId:'s',reversesId:'d'}]);
  assert.equal(reversed.balanceDueDate,null); assert.equal(reversed.overdueDays,0);
  assert.equal(project([receipt,delivery,{kind:'DELIVERY_REVERSAL',saleId:'s',reversesId:'d'},
    {...delivery,id:'d2',deliveryDate:'2027-02-10'}]).balanceDueDate,'2027-02-15');
  assert.equal(project([receipt,delivery,{kind:'DELIVERY_REVERSAL',saleId:'s',reversesId:'d'}]).state,'DISPATCHED');
  assert.equal(project([receipt,delivery,{id:'r2',kind:'RECEIPT',saleId:'s',amountFcfa:1500000}]).state,'BALANCE_RECEIVED');
  assert.equal(balanceAgeDays(0,delivery,'2027-01-02','2027-01-03'),0);
});

test('sale list payload carries the accepted-offer projection and delivery timestamps', () => {
  const payload = saleListStatePayload({state:'DELIVERED',expectedUpfront:1000000,received:500000,
    dispatchedAt:100,delivery:{createdAt:{toMillis:()=>200}}}, true);
  assert.deepEqual(payload, {state:'DELIVERED',approved:true,upfrontWaived:false,expectedUpfront:1000000,
    receivedUpfront:500000,dispatchedAt:100,deliveredAt:200});
});

test('balance due days validate strictly and legacy terms use five calendar days', () => {
  for (const value of [undefined,null,-1,366,1.5,'2',NaN,Infinity]) {
    assert.equal(validBalanceDueDays(value),false); assert.equal(balanceDueDays(value),5);
  }
  for (const value of [0,2,365]) {
    assert.equal(validBalanceDueDays(value),true); assert.equal(balanceDueDays(value),value);
  }
  assert.equal(balanceDueDate('2026-12-23',undefined),'2026-12-28');
  assert.equal(balanceDueDate('2028-02-27',2),'2028-02-29');
  assert.equal(balanceDueDate('2026-12-23',5,'2027-01-01'),'2027-01-01');
  assert.equal(balanceDueDate('2026-12-23',5,'2027-02-30'),'2026-12-28');
  assert.equal(balanceDueDate(null,5,'2027-01-01'),null);
});
