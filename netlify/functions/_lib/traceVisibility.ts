export function isLiveTraceRecord(record: any): boolean {
    return record?.duplicateOfTraceId == null
        && !['CANCELLED', 'CANCEL_PENDING'].includes(String(record?.status || '').toUpperCase())
        && !['CANCELLED', 'CANCEL_PENDING'].includes(String(record?.batchStatus || '').toUpperCase());
}

export function selectLiveBatchDetails(details: any[]): any[] {
    const ids = new Set<string>();
    const numbers = new Set<string>();
    return details.filter(d => {
        if (!d || !isLiveTraceRecord(d.batchData)) return false;
        const id = String(d.batchData.id ?? '');
        const number = String(d.batchData.batchNumber || '').trim().toUpperCase();
        if ((id && ids.has(id)) || (number && numbers.has(number))) return false;
        if (id) ids.add(id);
        if (number) numbers.add(number);
        return true;
    });
}
