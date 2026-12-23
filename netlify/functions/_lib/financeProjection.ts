import { paymentSummary, balanceDueDays, balanceDueDate as deriveBalanceDueDate, validCalendarDate } from './finance.ts';
import { legacyInvoice } from './saleInvoice.ts';

export function isSimulation(record: any): boolean {
    return record?.isSimulation === true || record?.simulation === true ||
        String(record?.environment || '').toUpperCase() === 'SIMULATION' ||
        /^SIM(?:\s|[-_]|$)/i.test(String(record?.buyerName || ''));
}
export function isDispatched(batchIds: string[], moves: any[], quality: any[]): boolean {
    return batchIds.length > 0 && batchIds.every(id => {
        const q = quality.find(x => x.batchNumber === id);
        return q && moves.some(m => String(m.batchId) === String(q.id) &&
            !m.toCode && String(m.reason || '').startsWith('Dispatch → out'));
    });
}

// Overdue begins on the calendar day after the agreed due date.
export function balanceAgeDays(outstanding: number, delivery: any, due: unknown, today = new Date().toISOString().slice(0, 10)): number {
    if (outstanding <= 0 || !delivery || typeof due !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(due)) return 0;
    const days = (Date.parse(today + 'T00:00:00Z') - Date.parse(due + 'T00:00:00Z')) / 86400000;
    return Number.isFinite(days) ? Math.max(0, Math.floor(days)) : 0;
}
export function saleProjection(offer: any, batches: any[], records: any[], revenues: any[], moves: any[], quality: any[]) {
    const id = offer.offerId;
    const events = records.filter(e => e.saleId === id);
    const waiver = events.find(e => e.kind === 'WAIVER');
    const total = Number(offer.totalFcfa ?? Number(offer.pricePerKgFcfa || 0) * batches.reduce((s,b) => s + Number(b.saleWeightKg || 0),0));
    const money = paymentSummary(total, offer.upfrontPercent, events, waiver);
    const invoiceNumber = String(offer.invoiceNumber || '').trim() || legacyInvoice({ ...offer, batchIds: batches.map(b => b.batchId) }, revenues);
    const legacy = invoiceNumber && !offer.invoiceNumber ? revenues.find(r => r.invoiceNumber === invoiceNumber) : undefined;
    const invoice = !!invoiceNumber;
    const batchKeys = new Set(quality.filter(q => batches.some(b => b.batchId === q.batchNumber)).map(q => String(q.id)));
    const dispatch = moves.filter(m => batchKeys.has(String(m.batchId)) && !m.toCode &&
        String(m.reason || '').startsWith('Dispatch → out')).sort((a,b) => b.movedAt - a.movedAt)[0];
    // A multi-lot offer is dispatched only after every batch has an outbound confirmation.
    const dispatched = isDispatched(batches.map(b => b.batchId), moves, quality);
    const reversedDeliveries = new Set(events.filter(e => e.kind === 'DELIVERY_REVERSAL').map(e => e.reversesId));
    const delivery = events.find(e => e.kind === 'DELIVERY' && !reversedDeliveries.has(e.id));
    const dueDays = balanceDueDays(offer.balanceDueDays);
    const agreedBalanceDueDate = validCalendarDate(offer.balanceDueDate) ? offer.balanceDueDate : null;
    const balanceDueDate = deriveBalanceDueDate(delivery?.deliveryDate, dueDays, agreedBalanceDueDate);
    const state = invoice && money.totalFcfa > 0 && money.outstanding === 0 ? 'BALANCE_RECEIVED' :
        dispatched && delivery ? 'DELIVERED' : dispatched ? 'DISPATCHED' :
        money.upfrontReceived && invoice ? 'UPFRONT_RECEIVED' : invoice ? 'INVOICED' : 'AGREED';
    return { ...offer, ...money, batches, invoiceNumber, invoiceAt: offer.invoiceAt || legacy?.createdAt || 0,
        dispatchedAt: dispatched ? dispatch?.movedAt || 0 : 0, delivery: delivery || null,
        balanceDueDays: dueDays, agreedBalanceDueDate, balanceDueDate, overdueDays: balanceAgeDays(money.outstanding, delivery, balanceDueDate),
        state, isSimulation: isSimulation(offer), events };
}

export async function readFinanceData(db: any, farmId: string) {
    const farm = db.collection('farms').doc(farmId);
    const names = ['payment_receipts','gate_waivers','sale_deliveries','finance_audit_events'];
    const [receipts, waivers, deliveries, audit, revenues, moves, quality] = await Promise.all([
        ...names.map(n => farm.collection(n).get()),
        farm.collection('revenues').get(), farm.collection('location_moves').get(), Promise.all([
            farm.collection('rcn_quality_batches').get(), farm.collection('kernel_quality_batches').get()
        ])
    ]);
    const unpack = (s: any) => s.docs.map((d: any) => ({ ...d.data(), id: d.id }));
    return { records: [...unpack(receipts), ...unpack(waivers), ...unpack(deliveries)], audit: unpack(audit),
        revenues: unpack(revenues), moves: unpack(moves), quality: quality.flatMap(unpack) };
}
