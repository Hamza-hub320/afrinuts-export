const receiptMessages: Record<string, string> = {
    not_dispatched: 'This shipment has not been dispatched yet.',
    not_authorized: 'This shipment is not assigned to your account.',
    shipment_not_found: 'We could not find this shipment. Refresh your list and try again.',
    batch_not_shipped: 'We could not find this shipment. Refresh your list and try again.',
};

export function buyerPortalErrorMessage(error: unknown, fallback: string): string {
    const message = error instanceof Error ? error.message : String(error ?? '');
    if (receiptMessages[message]) return receiptMessages[message];
    // Preserve UI-authored sentences while hiding backend status tokens and raw HTTP errors.
    if (message.includes(' ') && !/^Request failed:\s*\d+$/i.test(message)) return message;
    return fallback;
}
