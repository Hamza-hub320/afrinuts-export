import React, { useEffect, useState } from 'react';
import { FaArrowRight, FaShip } from 'react-icons/fa';
import { GlassCard } from '@/components/buyer/GlassCard';
import ConfirmDialog from '@/components/ConfirmDialog';
import { JourneyRoute } from '@/components/buyer/JourneyRoute';
import { buildBulkRouteSteps } from '@/components/buyer/buildBulkRouteSteps';
import { getBuyerPortalData } from '@/services/api';
import { buyerPortalErrorMessage } from '@/services/buyerPortalErrors';
import type { MasterBatch, MyBatch, MyBatchesResponse } from '@/pages/BuyerPortal/BuyerDashboard';

interface ShipmentJourneyProps {
    master: MasterBatch;
    batches: MyBatch[];
    onReceiptConfirmed: () => Promise<MyBatchesResponse>;
}

function eventTime(value: number | string | null | undefined): number {
    if (value == null || value === '') return 0;
    const numeric = typeof value === 'number' ? value : Number(value);
    if (Number.isFinite(numeric) && numeric > 0) return numeric;
    const parsed = new Date(value).getTime();
    return Number.isFinite(parsed) ? parsed : 0;
}

function formatDate(value: number | string | null | undefined): string {
    const time = eventTime(value);
    return time > 0 ? new Date(time).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '—';
}


export const ShipmentJourney: React.FC<ShipmentJourneyProps> = ({ master, batches, onReceiptConfirmed }) => {
    const [receivedAt, setReceivedAt] = useState<number | null>(master.receivedAt || null);
    const [savingReceipt, setSavingReceipt] = useState(false);
    const [receiptMessage, setReceiptMessage] = useState('');
    const [receiptConfirmationOpen, setReceiptConfirmationOpen] = useState(false);

    useEffect(() => setReceivedAt(master.receivedAt || null), [master.masterBatchNumber, master.receivedAt]);

    const departureTime = eventTime(master.exportDate);
    const departed = departureTime > 0;
    const receiptTime = eventTime(receivedAt);
    const received = receiptTime > 0;
    const steps = buildBulkRouteSteps({ ...master, receivedAt: receivedAt || master.receivedAt }, batches);
    const bulkSubtitle = [
        master.shipmentName,
        `${master.totalBatches} batches`,
        `${((master.totalWeightKg || 0) / 1000).toFixed(1)}T`,
        master.destination,
    ].filter(Boolean).join(' · ');

    const confirmReceipt = async () => {
        setSavingReceipt(true);
        setReceiptMessage('');
        try {
            const result = await getBuyerPortalData('confirmReceipt', { masterBatchNumber: master.masterBatchNumber });
            const stamp = eventTime(result.receivedAt);
            if (stamp <= 0) throw new Error('Receipt confirmation was not returned.');
            setReceivedAt(stamp);
            const refreshed = await onReceiptConfirmed();
            const persisted = refreshed.masters?.find(item => item.masterBatchNumber === master.masterBatchNumber)
                || (refreshed.masterBatch?.masterBatchNumber === master.masterBatchNumber ? refreshed.masterBatch : null);
            const persistedAt = eventTime(persisted?.receivedAt);
            if (persistedAt <= 0) throw new Error('Receipt was sent, but the server refresh did not confirm it. Refresh and check again.');
            setReceivedAt(persistedAt);
            setReceiptMessage('Receipt confirmed.');
        } catch (error) {
            setReceiptMessage(buyerPortalErrorMessage(error, 'Could not confirm receipt. Please try again.'));
        } finally {
            setSavingReceipt(false);
        }
    };



    return (
        <div className="space-y-4">
            <ConfirmDialog
                isOpen={receiptConfirmationOpen}
                title="Confirm receipt"
                message="Are you sure you want to confirm receipt of this shipment? This cannot be undone."
                confirmLabel="Confirm receipt"
                onCancel={() => setReceiptConfirmationOpen(false)}
                onConfirm={() => {
                    setReceiptConfirmationOpen(false);
                    void confirmReceipt();
                }}
            />
            <GlassCard icon={FaShip} title={master.shipmentName || master.masterBatchNumber} subtitle={`${master.masterBatchNumber} · ${batches.length} ${batches.length === 1 ? 'batch' : 'batches'}`}>
                <div className="flex flex-wrap gap-x-5 gap-y-2 text-sm text-gray-600">
                    <span>Destination: {master.destination || '—'}</span>
                    <span>Export date: {departed ? formatDate(departureTime) : 'Not departed'}</span>
                </div>
            </GlassCard>

            <JourneyRoute
                steps={steps}
                title="Bulk Journey"
                subtitle={bulkSubtitle}
                arrivalAction={departed && !received && (
                    <div className="mt-2">
                        <button type="button" onClick={() => setReceiptConfirmationOpen(true)} disabled={savingReceipt} className="inline-flex items-center gap-2 rounded-lg bg-primary px-3 py-2 text-xs font-semibold text-white hover:bg-primary/90 disabled:opacity-60">
                            {savingReceipt ? 'Confirming…' : 'Confirm receipt'} <FaArrowRight />
                        </button>
                        {receiptMessage && <p role="status" className="mt-1 text-[10px] text-gray-600">{receiptMessage}</p>}
                    </div>
                )}
            />
        </div>
    );
};
