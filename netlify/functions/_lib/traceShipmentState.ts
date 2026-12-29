export function canReadTraceSaleState(capacity: string | null, viewerUid: string, offer: any): boolean {
    return capacity === 'CEO' || capacity === 'CFO'
        || (capacity === 'COMMERCIAL_DIRECTOR' && offer?.createdBy === viewerUid);
}

export function traceSaleStatePayload(sale: any, input: {
    approved: boolean; approvedAt: number; dispatchedAt: number; receivedAt: number;
    deliveredAt: number; pendingAssignment: boolean; saleOffered: boolean;
}) {
    const state = input.receivedAt > 0 || sale?.state === 'DELIVERED' || sale?.state === 'BALANCE_RECEIVED' ? 'DELIVERED'
        : input.dispatchedAt > 0 ? 'DISPATCHED'
        : input.approved && sale?.waiver ? 'UPFRONT_RECEIVED' : String(sale?.state || 'PENDING');
    const expectedUpfront = Number(sale?.expectedUpfront) || 0;
    return {
        approved: input.approved,
        approvedAt: input.approvedAt,
        invoiceNumber: String(sale?.invoiceNumber || ''),
        state,
        expectedUpfront,
        receivedUpfront: Math.min(Number(sale?.received) || 0, expectedUpfront),
        upfrontWaived: !!sale?.waiver,
        dispatchedAt: input.dispatchedAt,
        receivedAt: input.receivedAt,
        deliveredAt: input.deliveredAt || (state === 'DELIVERED' ? input.receivedAt : 0),
        pendingAssignment: input.pendingAssignment,
        saleOffered: input.saleOffered,
    };
}
