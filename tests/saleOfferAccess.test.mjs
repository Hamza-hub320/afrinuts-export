import test from 'node:test';
import assert from 'node:assert/strict';
import { buyerAccountIsDisabled, buyerOfferEmailMatches, buyerOfferRoleIsRefused, saleOfferResendError } from '../netlify/functions/_lib/saleOfferAccess.ts';
import { saleOfferNextStep } from '../src/utils/portalFinanceCards.ts';

test('buyers without staff user docs remain eligible; explicitly inactive users stay disabled', () => {
    assert.equal(buyerAccountIsDisabled(false, undefined), false);
    assert.equal(buyerAccountIsDisabled(true, true), false);
    assert.equal(buyerAccountIsDisabled(true, false), true);
});

test('staff stay blocked and offer email ownership remains case insensitive', () => {
    for (const role of ['OWNER', 'CEO', 'COMPLIANCE_OFFICER', 'MANAGER', 'FIELD_OFFICER', 'WORKER'])
        assert.equal(buyerOfferRoleIsRefused(role), true, role);
    assert.equal(buyerOfferRoleIsRefused(undefined), false);
    assert.equal(buyerOfferEmailMatches('Buyer@Example.com', 'buyer@example.com'), true);
    assert.equal(buyerOfferEmailMatches('buyer@example.com', 'other@example.com'), false);
});

test('resend only allows pending visible offers and enforces the 60 second cooldown', () => {
    const now = Date.parse('2026-12-29T12:00:00.000Z');
    const ownPending = { status: 'PENDING', createdBy: 'cd1', lastOfferEmailAt: '2026-12-29T11:59:30.000Z' };
    assert.equal(saleOfferResendError(null, 'CEO', 'ceo', now), 'offer_not_found');
    assert.equal(saleOfferResendError({ ...ownPending, status: 'ACCEPTED' }, 'CEO', 'ceo', now), 'offer_already_decided');
    assert.equal(saleOfferResendError(ownPending, 'COMMERCIAL_DIRECTOR', 'cd2', now), 'not_authorized');
    assert.equal(saleOfferResendError(ownPending, 'COMMERCIAL_DIRECTOR', 'cd1', now), 'resend_too_soon');
    assert.equal(saleOfferResendError({ ...ownPending, lastOfferEmailAt: '2026-12-29T11:58:59.000Z' }, 'COMMERCIAL_DIRECTOR', 'cd1', now), null);
    assert.equal(saleOfferResendError(ownPending, 'CFO', 'cfo', now), 'resend_too_soon');
});

test('pending offer card distinguishes successful, failed and unrecorded email results', () => {
    const sent = saleOfferNextStep({ status: 'PENDING', lastOfferEmailOk: true, lastOfferEmailAt: new Date().toISOString() }, []);
    assert.match(sent.text, /^Waiting on buyer · offer link sent just now$/);
    assert.equal(saleOfferNextStep({ status: 'PENDING', lastOfferEmailOk: false, lastOfferEmailError: 'email_bounced' }, []).text,
        'Waiting on buyer · offer email failed (address bounced) — resend the offer');
    for (const code of ['no_api_key', 'secure_link_failed', 'resend_503'])
        assert.equal(saleOfferNextStep({ status: 'PENDING', lastOfferEmailOk: false, lastOfferEmailError: code }, []).text,
            'Waiting on buyer · offer email failed (sending failed) — resend the offer');
    assert.equal(saleOfferNextStep({ status: 'PENDING', createdAt: new Date().toISOString() }, []).text,
        'Waiting on buyer · email delivery not recorded — resend if the buyer has no link');
});
