export type PortalTone = 'grey' | 'amber' | 'teal' | 'blue' | 'green' | 'red' | 'solidGreen';
export function financeTone(sale: any): PortalTone {
    if (sale.state === 'RECONCILED') return 'solidGreen';
    if (Number(sale.overdueDays || 0) > 0) return 'red';
    if (sale.state === 'AGREED') return 'grey';
    if (sale.state === 'INVOICED') return 'amber';
    if (sale.state === 'UPFRONT_RECEIVED') return 'teal';
    if (sale.state === 'DISPATCHED') return 'blue';
    return 'green';
}
export function financeStateLabel(sale: any): string {
    if (sale.state === 'RECONCILED') return '✓ Reconciled';
    if (Number(sale.overdueDays || 0) > 0) return 'Delivered · overdue';
    if (sale.state === 'AGREED') return 'Agreed';
    if (sale.state === 'INVOICED') return 'Invoiced · upfront pending';
    if (sale.state === 'UPFRONT_RECEIVED') return 'Upfront received';
    if (sale.state === 'DISPATCHED') return 'Dispatched';
    if (sale.state === 'DELIVERED') return 'Delivered';
    if (sale.state === 'BALANCE_RECEIVED') return 'Balance received';
    return String(sale.state || 'Agreed').replaceAll('_', ' ');
}
export function financeWaiting(sale: any): boolean {
    return sale.state === 'INVOICED' && Number(sale.received || 0) < Number(sale.expectedUpfront || 0);
}
export function financeFilter(sales: any[], filter: string): any[] {
    return sales.filter(sale => filter === 'All' ||
        (filter === 'Waiting' && financeWaiting(sale)) ||
        (filter === 'Overdue' && Number(sale.overdueDays || 0) > 0) ||
        (filter === 'Closed' && sale.state === 'RECONCILED'));
}
export function sortFinanceSales(sales: any[]): any[] {
    const due = (sale: any) => {
        const date = Date.parse(sale.balanceDueDate || '');
        return Number.isFinite(date) ? date : Number.MAX_SAFE_INTEGER;
    };
    return [...sales].sort((a, b) => {
        const ao = Number(a.overdueDays || 0), bo = Number(b.overdueDays || 0);
        if (ao !== bo) return bo - ao;
        const aw = financeWaiting(a), bw = financeWaiting(b);
        if (aw !== bw) return aw ? -1 : 1;
        const ac = a.state === 'RECONCILED', bc = b.state === 'RECONCILED';
        if (ac !== bc) return ac ? 1 : -1;
        return due(a) - due(b);
    });
}
export function shortLotId(id: unknown): string {
    const value = String(id || '').trim();
    if (!value) return '';
    if (/^LOT-CONV-/i.test(value)) return value;
    const suffix = value.split('-').filter(Boolean).at(-1) || value;
    return `LOT-CONV-${suffix}`;
}
export function saleOfferNextStep(offer: any, audits: any[]): { text: string; kind: 'pending'|'accepted'|'rejected' } {
    const relative = (value: unknown) => {
        const date = new Date(value as any).getTime();
        if (!Number.isFinite(date)) return 'recently';
        const hours = Math.max(0, Math.floor((Date.now() - date) / 3600000));
        if (hours < 1) return 'just now';
        if (hours < 24) return `${hours}h ago`;
        const days = Math.floor(hours / 24);
        return `${days}d ago`;
    };
    if (offer.status === 'REJECTED') return { text: `Buyer declined the offer · ${relative(offer.decidedAt || offer.updatedAt || offer.createdAt)}`, kind: 'rejected' };
    if (offer.status === 'ACCEPTED') {
        const approved = audits.find(a => a.saleId === offer.offerId && a.kind === 'SALE_APPROVED');
        if (approved || offer.invoiceNumber) return {
            text: `Approved by ${approved?.actorName || offer.invoiceIssuedByName || 'CFO/CEO'} · invoice issued`, kind: 'accepted'
        };
        return { text: `Buyer accepted ${relative(offer.decidedAt || offer.updatedAt || offer.createdAt)} · awaiting CFO/CEO approval`, kind: 'accepted' };
    }
    if (offer.lastOfferEmailOk === true) return { text: `Waiting on buyer · offer link sent ${relative(offer.lastOfferEmailAt)}`, kind: 'pending' };
    if (offer.lastOfferEmailOk === false) {
        const code = String(offer.lastOfferEmailError || '');
        const reason = code === 'email_bounced' ? 'address bounced' :
            ['no_api_key', 'secure_link_failed'].includes(code) || code.startsWith('resend_') ? 'sending failed' : 'sending failed';
        return { text: `Waiting on buyer · offer email failed (${reason}) — resend the offer`, kind: 'pending' };
    }
    return { text: 'Waiting on buyer · email delivery not recorded — resend if the buyer has no link', kind: 'pending' };
}
export function auditLabel(kind: unknown): string {
    const labels: Record<string, string> = {
        RECEIPT_RECORDED: 'Receipt recorded', RECEIPT: 'Receipt recorded',
        RECEIPT_REVERSED: 'Receipt reversed', RECEIPT_REVERSAL: 'Receipt reversed',
        DELIVERY_RECORDED: 'Delivery recorded', DELIVERY_REVERSED: 'Delivery reversed',
        DELIVERY_REVERSAL: 'Delivery reversed', DISPATCH_BLOCKED: 'Dispatch blocked — upfront not recorded',
        SALE_APPROVED: 'Sale approved', SALE_REJECTED: 'Sale rejected',
        INVOICE_ISSUED: 'Invoice issued', WAIVER: 'Gate waiver recorded',
        WAIVER_RECORDED: 'Gate waiver recorded', WRITE_OFF: 'Write-off recorded',
    };
    const key = String(kind || '');
    return labels[key] || key.toLowerCase().replaceAll('_', ' ').replace(/^./, c => c.toUpperCase());
}
export function auditFilter(events: any[], filter: string): any[] {
    return events.filter(event => filter === 'All' ||
        (filter === 'Receipts' && ['RECEIPT','RECEIPT_RECORDED'].includes(event.kind)) ||
        (filter === 'Waivers' && ['WAIVER','WAIVER_RECORDED'].includes(event.kind)) ||
        (filter === 'Reversals' && String(event.kind || '').includes('REVERS')));
}
