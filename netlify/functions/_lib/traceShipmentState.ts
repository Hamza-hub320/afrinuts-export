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

export function canonicalTraceVerificationCode(docs: any[]): string {
    const active = (Array.isArray(docs) ? docs : [])
        .map((doc: any) => ({
            id: String(doc?.id || ''),
            data: typeof doc?.data === 'function' ? (doc.data() || {}) : (doc?.data || doc || {}),
        }))
        .filter((doc: any) => doc.data?.duplicateOfTraceId == null);
    active.sort((a: any, b: any) => {
        const aCode = typeof a.data?.verificationCode === 'string' && a.data.verificationCode.trim() !== '';
        const bCode = typeof b.data?.verificationCode === 'string' && b.data.verificationCode.trim() !== '';
        if (aCode !== bCode) return aCode ? -1 : 1;
        const aCreated = Number(a.data?.createdAt) || Number.MAX_SAFE_INTEGER;
        const bCreated = Number(b.data?.createdAt) || Number.MAX_SAFE_INTEGER;
        return aCreated - bCreated || a.id.localeCompare(b.id);
    });
    const code = active.find((doc: any) => typeof doc.data?.verificationCode === 'string'
        && doc.data.verificationCode.trim() !== '')?.data?.verificationCode;
    return typeof code === 'string' ? code.trim() : '';
}

export function saleListStatePayload(sale: any, approved: boolean) {
    const stamp = (value: any): number => {
        if (typeof value?.toMillis === 'function') return Number(value.toMillis()) || 0;
        if (typeof value?.toDate === 'function') return Number(value.toDate()?.getTime()) || 0;
        if (typeof value === 'number') return Number.isFinite(value) && value > 0 ? value : 0;
        const numeric = Number(value);
        if (Number.isFinite(numeric) && numeric > 0) return numeric;
        const parsed = Date.parse(String(value ?? ''));
        return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
    };
    const delivery = sale?.delivery || null;
    const expectedUpfront = Number(sale?.expectedUpfront) || 0;
    return {
        state: String(sale?.state || 'PENDING'),
        approved: !!approved,
        upfrontWaived: !!sale?.waiver,
        expectedUpfront,
        receivedUpfront: Math.min(Number(sale?.received) || 0, expectedUpfront),
        dispatchedAt: stamp(sale?.dispatchedAt),
        deliveredAt: stamp(delivery?.createdAt || delivery?.receivedAt || delivery?.deliveryDate),
    };
}
