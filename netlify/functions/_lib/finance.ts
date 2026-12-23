export type FinanceProfile = { role?: string; businessRoles?: unknown; isActive?: boolean };
export function businessRoles(value: unknown): string[] {
    const items = Array.isArray(value) ? value : typeof value === 'string' ? value.split(',') : [];
    return items.filter((x): x is string => typeof x === 'string').map(x => x.trim().toUpperCase());
}
export function financeCapacity(user: FinanceProfile | null | undefined): 'CEO' | 'CFO' | 'COMMERCIAL_DIRECTOR' | null {
    if (!user || user.isActive === false) return null;
    if (user.role === 'CEO' || user.role === 'OWNER') return 'CEO';
    if (user.role !== 'MANAGER') return null;
    const roles = businessRoles(user.businessRoles);
    if (roles.includes('CFO')) return 'CFO';
    return roles.includes('COMMERCIAL_DIRECTOR') ? 'COMMERCIAL_DIRECTOR' : null;
}
export function saleApprovalGate(user: FinanceProfile | null | undefined, actor: string, requester?: string) {
    if (!requester || actor === requester) return { ok: false, reason: 'cannot_approve_own_request' };
    const capacity = financeCapacity(user);
    if (capacity !== 'CEO' && capacity !== 'CFO') return { ok: false, reason: 'Only the CFO or the CEO can approve this sale' };
    return { ok: true, capacity };
}
export function wholeFcfa(value: number): number {
    if (!Number.isFinite(value) || value < 0 || value > Number.MAX_SAFE_INTEGER) throw new Error('invalid_money');
    return Math.floor(value + 0.5);
}
export function upfrontPercent(value: unknown): number {
    return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 100 ? value : 50;
}
export function validBalanceDueDays(value: unknown): value is number {
    return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 365;
}
export function balanceDueDays(value: unknown): number {
    return validBalanceDueDays(value) ? value : 5;
}
export function validCalendarDate(value: unknown): value is string {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const date = new Date(value + 'T00:00:00Z');
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}
export function balanceDueDate(deliveryDate: unknown, days: unknown, explicitDate?: unknown): string | null {
    if (!validCalendarDate(deliveryDate)) return null;
    if (validCalendarDate(explicitDate)) return explicitDate;
    const date = new Date(deliveryDate + 'T00:00:00Z');
    date.setUTCDate(date.getUTCDate() + balanceDueDays(days));
    return date.toISOString().slice(0, 10);
}
export function paymentSummary(total: number, percent: unknown, events: any[], waiver?: any) {
    const totalFcfa = wholeFcfa(total);
    const percentValue = upfrontPercent(percent);
    const expectedUpfront = Number((BigInt(totalFcfa) * BigInt(percentValue) + 50n) / 100n);
    const reversed = new Set(events.filter(e => e.kind === 'RECEIPT_REVERSAL').map(e => e.reversesId));
    const receipts = events.filter(e => e.kind === 'RECEIPT' && !reversed.has(e.id));
    const received = receipts.reduce((sum, e) => sum + wholeFcfa(Number(e.amountFcfa)), 0);
    if (!Number.isSafeInteger(received)) throw new Error('invalid_money');
    return { totalFcfa, upfrontPercent: percentValue, expectedUpfront, expectedBalance: totalFcfa - expectedUpfront,
        received, outstanding: Math.max(0, totalFcfa - received), credit: Math.max(0, received - totalFcfa),
        upfrontReceived: received >= expectedUpfront, partial: received > 0 && received < totalFcfa,
        receipts: receipts.map(e => ({ id: e.id, amountFcfa: e.amountFcfa, bankReference: e.bankReference, valueDate: e.valueDate })),
        waiver: waiver ? { reason: waiver.reason, actorName: waiver.actorName, createdAt: waiver.createdAt } : null };
}
