export function canReadProcessingQueue(role: unknown, businessRoles: unknown = []): boolean {
    if (typeof role !== 'string') return false;
    if (role === 'SUPERVISOR') {
        const roles = Array.isArray(businessRoles) ? businessRoles : typeof businessRoles === 'string' ? businessRoles.split(',') : [];
        const normalized = roles.filter((value): value is string => typeof value === 'string')
            .map(value => value.trim().toUpperCase().replace(/[ -]+/g, '_'));
        return normalized.includes('NDC_SUPERVISOR') && !normalized.includes('FIELD_SUPERVISOR');
    }
    return ['OWNER', 'CEO', 'MANAGER'].includes(role);
}

export function processingQueueStatus(offers: any[], masters: any[], traces: any[], parseChildren: (raw: any) => string[]) {
    const active = new Set<string>();
    const received: Record<string, boolean> = Object.create(null);
    const excluded = new Set(['REJECTED', 'CANCELLED', 'CANCELED', 'EXPIRED']);
    for (const offer of offers) {
        if (excluded.has(String(offer?.status ?? '').trim().toUpperCase())) continue;
        if (Array.isArray(offer?.batchIds)) for (const id of offer.batchIds)
            if (typeof id === 'string' && id.trim()) active.add(id.trim());
    }
    for (const trace of traces) {
        if (typeof trace?.batchNumber === 'string' && trace.batchNumber)
            received[trace.batchNumber] = Boolean(received[trace.batchNumber] || Number(trace.receivedAt ?? 0) > 0);
    }
    for (const master of masters) {
        for (const id of parseChildren(master?.batchNumbers)) {
            if (typeof id !== 'string' || !id) continue;
            received[id] = Boolean(received[id] || Number(master.receivedAt ?? 0) > 0);
            if (active.has(String(master.masterBatchNumber ?? ''))) active.add(id);
        }
    }
    return { activeOfferBatchIds: [...active], receivedByBatchNumber: received };
}
