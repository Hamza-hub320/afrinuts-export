// Maps a traceability's stored Documents to the buyer-facing set.
// Stored shape: qualityCertificate (lab cert, upload only), packingList,
// commercialInvoice, phytoSanitary, billOfLading, insuranceCertificate,
// additionalDocs (string[]). The generated Certificate of Origin is NOT a field:
// since app commit 2a0dc79 it lives in additionalDocs; before that it was
// mis-filed into qualityCertificate.

function cleanFileName(value: string): string {
    let s = value || '';
    const q = s.search(/[?&]/);
    if (q >= 0) s = s.slice(0, q);
    try { s = decodeURIComponent(s); } catch { /* keep raw */ }
    const slash = s.lastIndexOf('/');
    if (slash >= 0) s = s.slice(slash + 1);
    return s.replace(/_/g, ' ');
}

export function findAdditionalDocument(docs: any, prefix: string): string | null {
    const list = Array.isArray(docs?.additionalDocs) ? docs.additionalDocs : [];
    for (const url of list) {
        if (typeof url !== 'string') continue;
        if (cleanFileName(url).startsWith(prefix)) return url;
    }
    return null;
}

export function buyerDocuments(docs: any): Record<string, string | null> {
    const qualityCert = typeof docs?.qualityCertificate === 'string'
        ? docs.qualityCertificate : null;
    return {
        coo: findAdditionalDocument(docs, 'Certificate of Origin')
            || (qualityCert && cleanFileName(qualityCert).startsWith('Certificate of Origin')
                ? qualityCert : null)
            || docs?.certificateOfOrigin || docs?.coo || null,
        phyto: docs?.phytoSanitary || docs?.phytosanitary || docs?.phyto || null,
        billOfLading: docs?.billOfLading || null,
        packingList: docs?.packingList || null,
        invoice: docs?.commercialInvoice || docs?.invoice || null,
        insurance: docs?.insuranceCertificate || docs?.insurance || null,
        compliancePack: null,
    };
}
