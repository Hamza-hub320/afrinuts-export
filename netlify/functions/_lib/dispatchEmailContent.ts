export function isConfirmedDispatch(m: any): boolean {
    return typeof m?.fromCode === 'string' && m.fromCode.startsWith('DSP-') && !m.toCode
        && typeof m.reason === 'string' && m.reason.startsWith('Dispatch → out · ');
}
const escape = (v: unknown) => String(v ?? '').replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[c] || c));

export function renderDispatchEmail(p: {
    contact: unknown; lot: unknown; kg: number; cartons: unknown; grade: unknown; destination: unknown;
}): string {
    const rows = [
        ['Lot', p.lot], ['Weight', p.kg ? `${p.kg.toLocaleString('en-US')} kg` : null],
        ['Cartons', p.cartons], ['Grade', p.grade], ['Destination', p.destination],
    ].filter(([, value]) => value != null && value !== '');
    return `<div style="font-family:Arial,sans-serif;max-width:560px;margin:auto;color:#26372f">
        <h2 style="color:#0e6b3c">Your shipment has been dispatched</h2>
        <p>Hello ${escape(p.contact)},</p>
        <p>Your shipment has been dispatched and is on its way.</p>
        <table style="width:100%">${rows.map(([label, value]) => `<tr><th style="text-align:left;padding:8px">${escape(label)}</th><td>${escape(value)}</td></tr>`).join('')}</table>
        <p><a href="https://www.afrinutsexport.com/portal" style="background:#0e6b3c;color:white;padding:12px 20px;border-radius:24px;display:inline-block;text-decoration:none">View buyer portal</a></p>
        <p>AfriNuts Export</p></div>`;
}
