import { emailCard, emailGreeting, emailHeading, emailNumber, escapeEmail as esc, renderBuyerEmail } from './buyerEmailShell.ts';

export interface SaleEmailBatch {
    batchId: string;
    qualityGrade?: string | null;
    korGPerKg?: number | null;
    saleWeightKg: number;
    packed?: boolean;
    productType?: string | null;
}

export function checkedOfferTotal(batches: SaleEmailBatch[], price: number, totalWeight: number, total: number): number {
    const sum = batches.reduce((n, b) => n + Number(b.saleWeightKg), 0);
    if (![sum, price, totalWeight, total].every(Number.isFinite) || price <= 0 || sum <= 0
        || Math.abs(sum - totalWeight) > 0.000001 || Math.abs(price * sum - total) > 0.000001)
        throw new Error('offer_total_mismatch');
    return price * sum;
}

export function renderSaleOfferEmail(p: {
    buyerName: string; batches: SaleEmailBatch[]; pricePerKgFcfa: number;
    totalWeightKg: number; totalFcfa: number; paymentTerms: string; url: string;
}) {
    const total = checkedOfferTotal(p.batches, p.pricePerKgFcfa, p.totalWeightKg, p.totalFcfa);
    const rows = p.batches.map(b => {
        const type = b.packed || b.productType?.toUpperCase() === 'KERNEL' ? 'Kernel' : 'RCN';
        const cell = (label: string, value: string, extra = '') => `<td class="batch-cell" valign="top" style="padding:12px 4px;border-bottom:1px solid #EFE8DB;font-size:14px;line-height:1.45;color:#211D18;word-break:break-word;${extra}"><span class="mobile-label" style="display:none;max-height:0;overflow:hidden;mso-hide:all;font-weight:bold">${label}: </span>${value}</td>`;
        return '<tr>' + cell('Batch', `<strong style="color:#5C7A12;word-break:break-all">${esc(b.batchId)}</strong><br><span style="display:inline-block;margin-top:5px;padding:3px 10px;background-color:#E4EDD3;color:#3F5A0E;border-radius:999px;font-weight:bold;font-size:12px">${type}</span>`)
            + cell('Grade', esc(b.qualityGrade || '—')) + cell('KOR', b.korGPerKg == null ? '—' : esc(b.korGPerKg) + ' g/kg')
            + cell('Weight', emailNumber(b.saleWeightKg) + ' kg') + '</tr>';
    }).join('');
    const header = ['Batch','Grade','KOR','Weight'].map((v,i) => `<th align="left" width="${[42,20,16,22][i]}%" style="padding:0 4px 10px;color:#4A443B;font-size:13px">${v}</th>`).join('');
    const table = emailCard(`<table width="100%" cellpadding="0" cellspacing="0" border="0" style="table-layout:fixed;border-collapse:collapse"><tr class="batch-head">${header}</tr>${rows}</table>`);
    const terms = [
        ['Agreed price', emailNumber(p.pricePerKgFcfa) + ' FCFA/kg'],
        ['Total weight', emailNumber(p.totalWeightKg) + ' kg'],
        ['Derived total', emailNumber(total) + ' FCFA'],
        ['Payment terms', p.paymentTerms],
    ];
    const termsHtml = emailCard(terms.map(([k,v]) => `<p style="margin:0 0 9px;font-size:16px;line-height:1.5;color:#211D18">${esc(k)}: <strong>${esc(v)}</strong></p>`).join(''));
    const title = 'Sale offer from AfriNuts Export';
    const expiry = 'This secure link is one-time use and expires in 1 hour.';
    return renderBuyerEmail({
        subject: title, preheader: 'Review the agreed batches and terms — secure link expires in 1 hour.',
        bodyHtml: emailHeading(title) + emailGreeting(p.buyerName, ', please review the agreed batches and terms below.') + table + termsHtml,
        bodyText: [title, `Hello ${p.buyerName}, please review the agreed batches and terms below.`,
            ...p.batches.map(b => `${b.batchId} · ${b.packed || b.productType?.toUpperCase() === 'KERNEL' ? 'Kernel' : 'RCN'} · ${b.qualityGrade || '—'} · ${b.korGPerKg == null ? '—' : b.korGPerKg + ' g/kg'} · ${emailNumber(b.saleWeightKg)} kg`),
            ...terms.map(([k,v]) => k + ': ' + v)].join('\n'),
        button: 'Review your offer', url: p.url,
        afterButtonHtml: `<p style="margin:20px 0 0;text-align:center;color:#4A443B;font-size:13px;line-height:1.5">${expiry}</p>`,
        afterButtonText: expiry,
    });
}
