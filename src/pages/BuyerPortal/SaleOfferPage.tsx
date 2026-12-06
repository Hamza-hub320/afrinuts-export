import React, { useCallback, useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { FaBox, FaCheckCircle, FaFileInvoiceDollar, FaTimesCircle } from 'react-icons/fa';
import ConfirmDialog from '@/components/ConfirmDialog';
import { GlassCard } from '@/components/buyer/GlassCard';
import { getBuyerPortalData } from '@/services/api';

interface SaleOfferBatch {
    batchId: string;
    qualityGrade: string | null;
    korGPerKg: number | null;
    moistureContent: number | null;
    nutCount: number | null;
    weightKg: number;
}

interface SaleOffer {
    offerId: string;
    buyerName: string;
    batchIds: string[];
    batches: SaleOfferBatch[];
    pricePerKgFcfa: number;
    totalWeightKg: number;
    totalFcfa: number;
    paymentTerms: string;
    status: 'PENDING' | 'ACCEPTED' | 'REJECTED';
    createdAt: string;
    decidedAt: string | null;
}

type Decision = 'accept' | 'reject';

const formatNumber = (value: number) => new Intl.NumberFormat('fr-FR').format(value);
const formatMetric = (value: number | null | undefined, unit: string) =>
    value == null ? '—' : `${formatNumber(value)} ${unit}`;

const SaleOfferPage: React.FC = () => {
    const { offerId = '' } = useParams<{ offerId: string }>();
    const [offer, setOffer] = useState<SaleOffer | null>(null);
    const [loading, setLoading] = useState(true);
    const [notFound, setNotFound] = useState(false);
    const [loadError, setLoadError] = useState('');
    const [confirmDecision, setConfirmDecision] = useState<Decision | null>(null);
    const [deciding, setDeciding] = useState(false);
    const [decisionError, setDecisionError] = useState('');

    const loadOffer = useCallback(async () => {
        setLoading(true);
        setNotFound(false);
        setLoadError('');
        try {
            const response = await getBuyerPortalData('getSaleOffer', { offerId });
            setOffer(response.offer as SaleOffer);
        } catch (error: any) {
            const reason = String(error?.message || '');
            if (['offer_not_found', 'not_authorized', 'not_a_buyer'].includes(reason)) {
                setNotFound(true);
                setOffer(null);
            } else {
                setLoadError('We could not load this offer. Please try again.');
            }
        } finally {
            setLoading(false);
        }
    }, [offerId]);

    useEffect(() => {
        void loadOffer();
    }, [loadOffer]);

    const confirm = async () => {
        if (!confirmDecision) return;
        const action = confirmDecision === 'accept' ? 'acceptSaleOffer' : 'rejectSaleOffer';
        setConfirmDecision(null);
        setDecisionError('');
        setDeciding(true);
        try {
            await getBuyerPortalData(action, { offerId });
            await loadOffer();
        } catch (error: any) {
            if (error?.message === 'offer_already_decided') {
                await loadOffer();
            } else if (['offer_not_found', 'not_authorized', 'not_a_buyer'].includes(String(error?.message || ''))) {
                setNotFound(true);
                setOffer(null);
            } else {
                setDecisionError(error?.message || 'Your decision could not be saved. Please try again.');
            }
        } finally {
            setDeciding(false);
        }
    };

    if (loading) {
        return <main className="min-h-screen flex items-center justify-center px-4"><div className="animate-spin rounded-full h-10 w-10 border-b-2 border-primary" aria-label="Loading offer" /></main>;
    }

    if (notFound) {
        return <main className="min-h-screen flex items-center justify-center px-4 py-12"><div className="max-w-xl w-full"><GlassCard title="Sale offer"><p className="text-gray-700">Offer not found.</p></GlassCard></div></main>;
    }

    if (loadError || !offer) {
        return <main className="min-h-screen flex items-center justify-center px-4 py-12"><div className="max-w-xl w-full"><GlassCard title="Sale offer"><p className="text-gray-700">{loadError || 'We could not load this offer.'}</p><button onClick={() => void loadOffer()} className="mt-4 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-white">Try again</button></GlassCard></div></main>;
    }

    const decided = offer.status !== 'PENDING';
    const statusClass = offer.status === 'ACCEPTED'
        ? 'bg-green-100 text-green-800'
        : offer.status === 'REJECTED'
            ? 'bg-red-100 text-red-800'
            : 'bg-amber-100 text-amber-800';

    return (
        <main className="min-h-screen bg-gradient-to-br from-[#f6f8f6] via-[#eef4ef] to-[#f5f2e9] px-4 py-10 sm:py-14">
            <div className="mx-auto max-w-4xl space-y-5">
                <GlassCard icon={FaFileInvoiceDollar} title="Sale offer from AfriNuts Export" subtitle={`Prepared for ${offer.buyerName}`}>
                    <div className="flex flex-wrap items-center justify-between gap-3">
                        <p className="text-sm text-gray-600">Offer {offer.offerId}</p>
                        <span className={`rounded-full px-3 py-1 text-xs font-bold ${statusClass}`}>{offer.status}</span>
                    </div>
                </GlassCard>

                {offer.batches.map(batch => (
                    <GlassCard key={batch.batchId} icon={FaBox} title={batch.batchId} subtitle="Batch quality and quantity">
                        <div className="mb-4">
                            <span className="inline-flex rounded-full border border-primary/20 bg-primary/10 px-3 py-1 text-xs font-bold text-primary">{batch.qualityGrade || 'Grade —'}</span>
                        </div>
                        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                            {[
                                { label: 'KOR', value: formatMetric(batch.korGPerKg, 'g/kg') },
                                { label: 'Moisture', value: formatMetric(batch.moistureContent, '%') },
                                { label: 'Nut count', value: formatMetric(batch.nutCount, '/kg') },
                                { label: 'Weight', value: formatMetric(batch.weightKg, 'kg') },
                            ].map(metric => (
                                <div key={metric.label} className="rounded-xl border border-white/70 bg-white/60 p-3">
                                    <div className="text-xs text-gray-500">{metric.label}</div>
                                    <div className="mt-1 font-semibold text-gray-900">{metric.value}</div>
                                </div>
                            ))}
                        </div>
                    </GlassCard>
                ))}

                <GlassCard icon={FaFileInvoiceDollar} title="Agreed price" subtitle="The total is calculated from the offered batch weights.">
                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                        <div className="rounded-xl border border-white/70 bg-white/60 p-4">
                            <div className="text-sm text-gray-500">Price per kg</div>
                            <div className="mt-1 text-xl font-bold text-gray-900">{formatNumber(offer.pricePerKgFcfa)} FCFA/kg</div>
                        </div>
                        <div className="rounded-xl border border-white/70 bg-white/60 p-4">
                            <div className="text-sm text-gray-500">Derived total</div>
                            <div className="mt-1 text-xl font-bold text-gray-900">{formatNumber(offer.totalFcfa)} FCFA</div>
                            <div className="mt-1 text-xs text-gray-500">{formatNumber(offer.totalWeightKg)} kg × {formatNumber(offer.pricePerKgFcfa)} FCFA/kg</div>
                        </div>
                    </div>
                    <div className="mt-4 rounded-xl border border-white/70 bg-white/60 p-4">
                        <div className="text-sm font-medium text-gray-700">Payment terms</div>
                        <p className="mt-1 whitespace-pre-wrap text-gray-800">{offer.paymentTerms}</p>
                    </div>
                </GlassCard>

                {decided ? (
                    <GlassCard
                        icon={offer.status === 'ACCEPTED' ? FaCheckCircle : FaTimesCircle}
                        title={offer.status === 'ACCEPTED' ? 'Offer accepted' : 'Offer rejected'}
                        subtitle={offer.decidedAt ? new Date(offer.decidedAt).toLocaleString() : ''}
                        variant={offer.status === 'ACCEPTED' ? 'primary' : 'accent'}
                    >
                        <p className="text-gray-700">{offer.status === 'ACCEPTED' ? 'Your acceptance has been recorded.' : 'Your rejection has been recorded.'}</p>
                    </GlassCard>
                ) : (
                    <div className="pt-2">
                        {decisionError && <p role="alert" className="mb-3 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{decisionError}</p>}
                        <div className="flex flex-col-reverse justify-end gap-3 sm:flex-row">
                            <button
                                type="button"
                                disabled={deciding}
                                onClick={() => setConfirmDecision('reject')}
                                className="rounded-xl border border-red-200 bg-red-50 px-6 py-3 font-semibold text-red-700 transition hover:bg-red-100 disabled:opacity-50"
                            >Reject offer</button>
                            <button
                                type="button"
                                disabled={deciding}
                                onClick={() => setConfirmDecision('accept')}
                                className="rounded-xl bg-green-700 px-6 py-3 font-semibold text-white transition hover:bg-green-800 disabled:opacity-50"
                            >Accept offer</button>
                        </div>
                    </div>
                )}
            </div>
            <ConfirmDialog
                isOpen={confirmDecision !== null}
                title={confirmDecision === 'accept' ? 'Confirm acceptance' : 'Confirm rejection'}
                message={confirmDecision === 'accept'
                    ? 'Are you sure you want to accept this offer? This cannot be undone.'
                    : 'Are you sure you want to reject this offer? This cannot be undone.'}
                confirmLabel={confirmDecision === 'accept' ? 'Accept' : 'Reject'}
                onConfirm={confirm}
                onCancel={() => setConfirmDecision(null)}
            />
        </main>
    );
};

export default SaleOfferPage;
