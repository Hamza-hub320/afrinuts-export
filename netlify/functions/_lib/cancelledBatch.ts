/** Pending cancellations are already withdrawn from operational views. */
export function isCancelledBatch(data: any): boolean {
    return data?.batchStatus === 'CANCELLED' || data?.batchStatus === 'CANCEL_PENDING'
        || data?.status === 'CANCELLED';
}
