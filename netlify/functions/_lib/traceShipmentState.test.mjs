import test from 'node:test';
import assert from 'node:assert/strict';
import { canReadTraceSaleState, canonicalTraceVerificationCode, traceSaleStatePayload } from './traceShipmentState.ts';

test('trace sale status returns approved sale facts and only allowed amounts', () => {
    const payload = traceSaleStatePayload({
        state: 'INVOICED', invoiceNumber: 'INV-6', expectedUpfront: 4500000,
        received: 1000000, totalFcfa: 9000000,
    }, { approved: true, approvedAt: 100, dispatchedAt: 0, receivedAt: 0,
        deliveredAt: 0, pendingAssignment: false, saleOffered: true });
    assert.deepEqual(payload, {
        approved: true, approvedAt: 100, invoiceNumber: 'INV-6', state: 'INVOICED',
        expectedUpfront: 4500000, receivedUpfront: 1000000, upfrontWaived: false,
        dispatchedAt: 0, receivedAt: 0, deliveredAt: 0,
        pendingAssignment: false, saleOffered: true,
    });
    assert.equal('totalFcfa' in payload, false);
});

test('trace state follows dispatch, receipt and waiver before approval waiting states', () => {
    const base = { state: 'UPFRONT_RECEIVED', expectedUpfront: 10, received: 10 };
    const input = { approved: true, approvedAt: 0, dispatchedAt: 0, receivedAt: 0,
        deliveredAt: 0, pendingAssignment: true, saleOffered: true };
    assert.equal(traceSaleStatePayload(base, input).state, 'UPFRONT_RECEIVED');
    assert.equal(traceSaleStatePayload(base, { ...input, dispatchedAt: 20 }).state, 'DISPATCHED');
    assert.equal(traceSaleStatePayload(base, { ...input, dispatchedAt: 20, receivedAt: 30 }).state, 'DELIVERED');
    assert.equal(traceSaleStatePayload({ ...base, state: 'INVOICED', waiver: { reason: 'waived' } },
        { ...input, approved: true }).state, 'UPFRONT_RECEIVED');
});

test('commercial director can read only their own sale state; chief can read any sale', () => {
    const offer = { createdBy: 'manager-a' };
    assert.equal(canReadTraceSaleState('COMMERCIAL_DIRECTOR', 'manager-a', offer), true);
    assert.equal(canReadTraceSaleState('COMMERCIAL_DIRECTOR', 'manager-b', offer), false);
    assert.equal(canReadTraceSaleState('CFO', 'manager-b', offer), true);
    assert.equal(canReadTraceSaleState('CEO', 'manager-b', offer), true);
});

test('canonical trace code prefers a code-bearing record, then earliest minted record', () => {
    const docs = [
        { id: '20', data: { createdAt: 20, verificationCode: 'LATER' } },
        { id: '10', data: { createdAt: 10, verificationCode: 'EARLIER' } },
        { id: '1', data: { createdAt: 1, verificationCode: '', duplicateOfTraceId: null } },
    ];
    assert.equal(canonicalTraceVerificationCode(docs), 'EARLIER');
});

test('canonical trace code ignores marked duplicate documents', () => {
    const docs = [
        { id: '10', data: { createdAt: 1, verificationCode: 'CANONICAL' } },
        { id: '20', data: { createdAt: 2, verificationCode: 'DUPLICATE', duplicateOfTraceId: 10 } },
    ];
    assert.equal(canonicalTraceVerificationCode(docs), 'CANONICAL');
    assert.equal(canonicalTraceVerificationCode([{ id: '1', data: { verificationCode: null } }]), '');
});
