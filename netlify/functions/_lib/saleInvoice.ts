export function legacyInvoice(offer: any, revenues: any[]): string {
    const ids = Array.isArray(offer.batchIds) ? offer.batchIds : [];
    const buyer = String(offer.buyerName || '').trim().toLowerCase();
    return String(revenues.find(r => ids.includes(r.batchNumber) && buyer &&
        String(r.buyer || '').trim().toLowerCase() === buyer && r.invoiceNumber)?.invoiceNumber || '').trim();
}
export function invoiceSequence(numbers: unknown[], year: string): number {
    const pattern = new RegExp('^INV-' + year + '-(\\d+)$');
    return numbers.reduce<number>((max, n) => {
        const match = String(n || '').match(pattern);
        const value = match ? Number(match[1]) : 0;
        return Number.isSafeInteger(value) ? Math.max(max, value) : max;
    }, 0);
}
export function formatInvoice(year: string, sequence: number): string {
    if (!Number.isSafeInteger(sequence) || sequence < 1) throw new Error('invalid_invoice_sequence');
    return 'INV-' + year + '-' + String(sequence).padStart(4, '0');
}
