import test from 'node:test';
import assert from 'node:assert/strict';
import { financeCapacity, saleApprovalGate, paymentSummary } from '../netlify/functions/_lib/finance.ts';
test('D12 capacities and separation of duties', () => {
  for (const user of [{role:'CEO'},{role:'OWNER'},{role:'MANAGER',businessRoles:['CFO']}]) {
    assert.equal(saleApprovalGate(user,'a','b').ok,true);
    assert.equal(saleApprovalGate(user,'a','a').ok,false);
  }
  for (const user of [{role:'MANAGER'},{role:'MANAGER',businessRoles:['COMMERCIAL_DIRECTOR']},{role:'MANAGER',businessRoles:['COO']},{role:'CEO',isActive:false}])
    assert.equal(saleApprovalGate(user,'a','b').ok,false);
  assert.equal(financeCapacity({role:'MANAGER',businessRoles:'COMMERCIAL_DIRECTOR,CFO'}),'CFO');
});
test('payment thresholds, reversal and credit', () => {
  const receipt = {id:'r',kind:'RECEIPT',amountFcfa:1000};
  let s = paymentSummary(3400000,undefined,[receipt]);
  assert.equal(s.expectedUpfront,1700000); assert.equal(s.upfrontReceived,false);
  s = paymentSummary(3400000,50,[receipt,{id:'r2',kind:'RECEIPT',amountFcfa:1699000}]);
  assert.equal(s.upfrontReceived,true); assert.equal(s.outstanding,1700000);
  s = paymentSummary(3400000,50,[receipt,{kind:'RECEIPT_REVERSAL',reversesId:'r'}]);
  assert.equal(s.received,0);
  assert.equal(paymentSummary(100,30,[{id:'x',kind:'RECEIPT',amountFcfa:120}]).credit,20);
  assert.equal(paymentSummary(101,50,[]).expectedUpfront,51);
});
