import { emailCard, emailGreeting, emailHeading, emailNumber, escapeEmail as esc, renderBuyerEmail } from './buyerEmailShell.ts';

export function isConfirmedDispatch(m: any): boolean {
    return typeof m?.fromCode === 'string' && m.fromCode.startsWith('DSP-') && !m.toCode
        && typeof m.reason === 'string' && (m.reason === 'Dispatch → out' || m.reason.startsWith('Dispatch → out · '));
}
export function renderDispatchEmail(p: {
    contact: unknown; lot: unknown; kg: number; cartons: unknown; grade: unknown; destination: unknown;
    productType: unknown; packed: boolean; bagCount?: unknown;
}) {
    const title = 'Your shipment has been dispatched';
    const destination = String(p.destination || '').trim();
    const grade = String(p.grade || '').toLowerCase().replace(/\b\w/g, c => c.toUpperCase());
    const productType = String(p.productType || '').trim().toUpperCase();
    const isKernel = p.packed || productType === 'KERNEL';
    const recordedBags = typeof p.bagCount === 'number' ? p.bagCount
        : typeof p.bagCount === 'string' && /^\d+$/.test(p.bagCount.trim()) ? Number(p.bagCount) : 0;
    const bags = Number.isSafeInteger(recordedBags) && recordedBags > 0 ? recordedBags
        : Number.isFinite(p.kg) && p.kg > 0 && Number.isSafeInteger(p.kg / 80) ? p.kg / 80 : null;
    const rows: [string,string][] = [
        ['Lot', String(p.lot || '—')], ['Weight', p.kg ? emailNumber(p.kg) + ' kg' : '—'],
    ];
    if (isKernel) rows.push(['Cartons', p.cartons == null ? '—' : String(p.cartons)]);
    else if (productType === 'RCN' && bags !== null) rows.push(['Bags', emailNumber(bags)]);
    rows.push(['Grade', grade || '—'], ['Destination', destination || '—']);
    const banner = 'Dispatched · on its way' + (destination ? ' to ' + destination : '');
    const bannerHtml = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 18px;background-color:#E4EDD3;border:1px solid #B9CC8F;border-radius:16px"><tr><td style="padding:16px;color:#3F5A0E;font-size:16px;font-weight:bold;line-height:1.4"><img src="https://www.afrinutsexport.com/email-icons/fa-truck.png" alt="" width="20" height="20" style="display:inline-block;vertical-align:middle;border:0;width:20px;height:20px"> &nbsp;${esc(banner)}</td></tr></table>`;
    const details = emailCard(`<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse">${rows.map(([k,v], i) => `<tr><td valign="top" style="padding:12px 0;font-size:16px;font-weight:bold;color:#211D18;${i < rows.length-1 ? 'border-bottom:1px solid #EFE8DB' : ''}">${k}</td><td align="right" valign="top" style="padding:12px 0 12px 10px;font-size:16px;word-break:break-word;${i === 0 ? 'font-weight:bold;color:#5C7A12;' : 'color:#4A443B;'}${i < rows.length-1 ? 'border-bottom:1px solid #EFE8DB' : ''}">${esc(v)}</td></tr>`).join('')}</table>`);
    return renderBuyerEmail({
        subject: title, preheader: destination ? `Your shipment is on its way to ${destination}.` : 'Your shipment is on its way.',
        bodyHtml: emailHeading(title) + emailGreeting(p.contact, ', your shipment has been dispatched and is on its way.') + bannerHtml + details,
        bodyText: [title, `Hello ${p.contact}, your shipment has been dispatched and is on its way.`, banner, ...rows.map(([k,v]) => k + ': ' + v)].join('\n'),
        button: 'View buyer portal', url: 'https://www.afrinutsexport.com/portal?batch=' + encodeURIComponent(String(p.lot || '')),
    });
}
