export function buyerAccountIsDisabled(userDocumentExists: boolean, isActive: unknown): boolean {
    return userDocumentExists && isActive === false;
}

export function buyerOfferRoleIsRefused(role: unknown): boolean {
    return ['OWNER', 'CEO', 'COMPLIANCE_OFFICER', 'MANAGER', 'FIELD_OFFICER', 'WORKER'].includes(String(role || ''));
}

export function buyerOfferEmailMatches(offerEmail: unknown, buyerEmail: unknown): boolean {
    return String(offerEmail || '').trim().toLowerCase() === String(buyerEmail || '').trim().toLowerCase();
}

export function saleOfferResendError(offer: any, capacity: unknown, viewerUid: string, now = Date.now()): string | null {
    if (!offer) return 'offer_not_found';
    if (capacity === 'COMMERCIAL_DIRECTOR' && offer.createdBy !== viewerUid) return 'not_authorized';
    if (offer.status !== 'PENDING') return 'offer_already_decided';
    const lastAttempt = Date.parse(String(offer.lastOfferEmailAt || ''));
    if (Number.isFinite(lastAttempt) && now - lastAttempt < 60_000) return 'resend_too_soon';
    return null;
}
