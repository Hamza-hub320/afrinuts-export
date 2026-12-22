export const escapeEmail = (value: unknown): string => String(value ?? '').replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[c] || c));

export const emailNumber = (value: number): string => new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 }).format(value);

export interface BuyerEmailBody {
    subject: string;
    preheader: string;
    bodyHtml: string;
    bodyText: string;
    button: string;
    url: string;
    afterButtonHtml?: string;
    afterButtonText?: string;
}

export function renderBuyerEmail(p: BuyerEmailBody): { subject: string; html: string; text: string } {
    const url = escapeEmail(p.url);
    const label = escapeEmail(p.button + ' →');
    const html = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<style>
@media only screen and (max-width:639px) {
  .outer-pad {padding:12px 8px !important}
  .body-pad {padding:24px 20px !important}
  .cta-table {width:100% !important}
  .cta-link {display:block !important}
  .batch-cell {display:block !important;width:auto !important;text-align:left !important;padding:5px 0 !important}
  .batch-head {display:none !important}
  .mobile-label {display:inline !important;max-height:none !important;overflow:visible !important}
}
</style></head>
<body style="margin:0;padding:0;background-color:#F7F3EC;font-family:Arial,Helvetica,sans-serif;color:#211D18">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;mso-hide:all">${escapeEmail(p.preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#F7F3EC"><tr><td align="center" class="outer-pad" style="padding:24px 12px">
<!--[if mso]><table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0"><tr><td><![endif]-->
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:600px;border:1.5px solid #CFC7AE;border-radius:36px;background-color:#F7F3EC;overflow:hidden">
<tr><td align="center" style="padding:32px 20px 26px;background-color:#F7F3EC;border-radius:36px 36px 0 0">
<img src="https://www.afrinutsexport.com/logo-email.png" alt="AfriNuts Export" width="64" height="64" style="display:block;border:0;margin:0 auto 12px">
<div style="font-family:Georgia,'Times New Roman',serif;font-size:34px;line-height:1.15;font-weight:bold;color:#5C7A12">AfriNuts Export</div>
<div style="margin-top:8px;font-size:14px;font-weight:bold;letter-spacing:.32em;color:#E4570B">BUYER PORTAL</div>
</td></tr>
<tr><td class="body-pad" style="padding:36px 40px;background-color:#EDE4D3;background-image:linear-gradient(180deg,#EFE8DB,#EDE4D3)">
${p.bodyHtml}
<table role="presentation" class="cta-table" align="center" cellpadding="0" cellspacing="0" border="0" style="margin:26px auto 0"><tr><td align="center" bgcolor="#6B7F12" style="border-radius:999px;background-color:#6B7F12;background-image:linear-gradient(90deg,#6B7F12,#E4570B)">
<!--[if mso]><v:roundrect xmlns:v="urn:schemas-microsoft-com:vml" xmlns:w="urn:schemas-microsoft-com:office:word" href="${url}" style="height:58px;v-text-anchor:middle;width:240px" arcsize="50%" stroke="f" fillcolor="#6B7F12"><w:anchorlock/><center style="color:#ffffff;font-family:Arial;font-size:17px;font-weight:bold">${label}</center></v:roundrect><![endif]-->
<!--[if !mso]><!--><a class="cta-link" href="${url}" style="display:inline-block;padding:0 28px;line-height:58px;height:58px;color:#ffffff;text-decoration:none;font-size:17px;font-weight:bold;border-radius:999px">${label}</a><!--<![endif]-->
</td></tr></table>
${p.afterButtonHtml || ''}
</td></tr>
<tr><td align="center" style="padding:28px 20px;background-color:#F7F3EC;border-radius:0 0 36px 36px;color:#4A443B;font-size:15px;font-weight:600;line-height:1.6">
AfriNuts Export · Odienné, Côte d’Ivoire<br>
<a href="https://www.afrinutsexport.com" style="color:#5C7A12;font-weight:bold;text-decoration:none">www.afrinutsexport.com</a>
</td></tr></table>
<!--[if mso]></td></tr></table><![endif]-->
</td></tr></table></body></html>`;
    const text = [p.bodyText, p.button + ': ' + p.url, p.afterButtonText, 'AfriNuts Export · Odienné, Côte d’Ivoire', 'www.afrinutsexport.com'].filter(Boolean).join('\n\n');
    return { subject: p.subject, html, text };
}

export const emailHeading = (title: string) => `<h1 style="margin:0 0 16px;font-size:29px;line-height:1.2;font-weight:bold;color:#211D18">${escapeEmail(title)}</h1>`;
export const emailGreeting = (name: unknown, suffix: string) => `<p style="margin:0 0 22px;font-size:16px;line-height:1.55;font-weight:600;color:#4A443B">Hello <strong style="color:#5C7A12;font-weight:bold">${escapeEmail(name)}</strong>${escapeEmail(suffix)}</p>`;
export const emailCard = (content: string) => `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 18px;background-color:#ffffff;border-radius:18px"><tr><td style="padding:20px 22px;border-radius:18px">${content}</td></tr></table>`;
