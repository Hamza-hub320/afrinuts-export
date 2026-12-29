import test from 'node:test';
import assert from 'node:assert/strict';
import { buyerPortalErrorMessage } from '../src/services/buyerPortalErrors.ts';

test('buyer receipt errors use plain copy and never expose backend codes', () => {
    assert.equal(buyerPortalErrorMessage(new Error('not_dispatched'), 'Could not confirm receipt.'),
        'This shipment has not been dispatched yet.');
    assert.equal(buyerPortalErrorMessage(new Error('not_authorized'), 'Could not confirm receipt.'),
        'This shipment is not assigned to your account.');
    assert.equal(buyerPortalErrorMessage(new Error('shipment_not_found'), 'Could not confirm receipt.'),
        'We could not find this shipment. Refresh your list and try again.');
    assert.equal(buyerPortalErrorMessage(new Error('internal_failure'), 'Could not confirm receipt. Please try again.'),
        'Could not confirm receipt. Please try again.');
    assert.equal(buyerPortalErrorMessage(new Error('Receipt was sent, but refresh is pending.'), 'fallback'),
        'Receipt was sent, but refresh is pending.');
});
