import React, { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import {
    FaBox, FaBuilding, FaCheckCircle, FaCalendarAlt, FaMapMarkerAlt,
    FaShip, FaTruck, FaFlask, FaFileAlt, FaLeaf,
    FaShieldAlt, FaDownload, FaPrint, FaShare, FaCopy,
    FaWhatsapp, FaTwitter, FaLinkedin, FaEnvelope, FaChartBar,
    FaUser, FaMobile, FaCertificate, FaArrowRight,
} from 'react-icons/fa';
import { GiFarmer, GiFruitTree } from 'react-icons/gi';
import ConfirmDialog from '@/components/ConfirmDialog';
import { Typography } from '@/components/Typography/Typography';
import { getBuyerPortalData } from '@/services/api';
import { buyerPortalErrorMessage } from '@/services/buyerPortalErrors';
import { InfoCard } from '@/components/InfoCard/InfoCard';
import { BatchFarmerCard } from '@/components/batch/BatchFarmerCard';
import { BatchSustainabilityCard } from '@/components/batch/BatchSustainabilityCard';
import { BatchSignatureCard } from '@/components/batch/BatchSignatureCard';
import BatchLocationMap from '@/components/BatchLocationMap/BatchLocationMap';
import type { MasterBatch, MyBatch, MyBatchesResponse } from '@/pages/BuyerPortal/BuyerDashboard';
import { JourneyRoute, type JourneyRouteState, type JourneyRouteStep } from '@/components/buyer/JourneyRoute';

type BuyerJourneyBatch = MyBatch & {
    shippedAt?: string | null;
    receivedAt?: string | null;
    packedAt?: string | number | null;
    packedWeightKg?: number | null;
    currentStage?: string | null;
    stageStatus?: string | null;
};

interface BatchDossierProps {
    batch: BuyerJourneyBatch;
    master?: MasterBatch | null;
    bulkSteps?: JourneyRouteStep[];
    onReceiptConfirmed: () => Promise<MyBatchesResponse>;
    onViewShipmentJourney?: () => void;
}

type Tab = 'overview' | 'quality' | 'documents' | 'farmer' | 'map' | 'signature';

// ── GlassCard — matches AdminBuyers / Financials ──
const GlassCard: React.FC<{ children: React.ReactNode; className?: string }> = ({ children, className = '' }) => (
    <motion.div
        className={`group relative bg-gradient-to-br from-primary/5 to-accent/5 border-2 border-primary/20 transition-all duration-500 rounded-2xl shadow-xl transform-gpu overflow-hidden ${className}`}
        style={{ transformStyle: 'preserve-3d', perspective: '1000px' }}
        whileHover={{
            y: -5,
            scale: 1.01,
            boxShadow: '0 20px 35px -10px rgba(0, 0, 0, 0.2)',
            transition: { duration: 0.3 },
        }}
    >
        <div className="absolute inset-0 rounded-2xl border-2 border-white/20 transform-gpu translate-z-[-6px] group-hover:translate-z-[-10px] transition-all duration-500" />
        <div className="absolute inset-0 rounded-2xl bg-gradient-to-b from-white/15 to-transparent opacity-40 group-hover:opacity-60 transition-opacity duration-500" />
        <div className="absolute inset-0 rounded-2xl shadow-[inset_0_2px_12px_rgba(0,0,0,0.08)] group-hover:shadow-[inset_0_4px_16px_rgba(0,0,0,0.12)] transition-shadow duration-500" />
        <div className="relative z-10 p-5">{children}</div>
    </motion.div>
);

export const BatchDossier: React.FC<BatchDossierProps> = ({ batch, master, bulkSteps, onReceiptConfirmed, onViewShipmentJourney }) => {
    const [activeTab, setActiveTab] = useState<Tab>('overview');
    const [showShareMenu, setShowShareMenu] = useState(false);
    const [copied, setCopied] = useState(false);
    const [batchReceivedAt, setBatchReceivedAt] = useState<string | null>(batch.receivedAt || null);
    const [savingReceipt, setSavingReceipt] = useState(false);
    const [pendingReceipt, setPendingReceipt] = useState<'bulk' | 'batch' | null>(null);
    const [receiptMessage, setReceiptMessage] = useState('');
    const [bulkReceivedAt, setBulkReceivedAt] = useState<number | null>(master?.receivedAt || null);
    const [savingBulkReceipt, setSavingBulkReceipt] = useState(false);
    const [bulkReceiptMessage, setBulkReceiptMessage] = useState('');

    useEffect(() => setBatchReceivedAt(batch.receivedAt || null), [batch.id, batch.receivedAt]);
    useEffect(() => setBulkReceivedAt(master?.receivedAt || null), [master?.masterBatchNumber, master?.receivedAt]);

    const status = batch.status || 'PENDING';
    const isKernel = batch.packed === true || Boolean(batch.packedAt) || Number(batch.packedWeightKg) > 0 || batch.productType === 'KERNEL' || batch.kernelQcVerdict === 'PASS';
    const displayMoisture = isKernel ? (batch.kernelMoistureContent ?? batch.moistureContent) : batch.moistureContent;
    const displayNutCount = isKernel ? (batch.kernelNutCountPerKg ?? batch.nutCount) : batch.nutCount;
    const displayDefective = isKernel ? (batch.kernelDefectiveRate ?? batch.defectiveRate) : batch.defectiveRate;
    const locationWithheld = batch.farmer?.locationWithheld === true;
    const displayLocation = locationWithheld || batch.farmer?.consentShared?.location !== true
        ? "Côte d'Ivoire · Odienné region"
        : `${batch.farmLocation}${batch.block ? ` · ${batch.block.startsWith('Block ') ? batch.block : `Block ${batch.block}`}` : ''}`;
    const formatJourneyDate = (value: number | string | null | undefined) => {
        if (value == null || value === '') return '';
        const numeric = typeof value === 'number' ? value : Number(value);
        const time = Number.isFinite(numeric) && numeric > 0 ? numeric : new Date(value).getTime();
        return Number.isFinite(time) && time > 0
            ? new Date(time).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
            : '';
    };
    const harvestedAt = formatJourneyDate(batch.harvestDate);
    const packedAt = formatJourneyDate(batch.packedAt);
    const packingDetail = packedAt
        ? `Packed ${packedAt}${batch.packedWeightKg ? ` · ${batch.packedWeightKg.toLocaleString()} kg` : ''}`
        : batch.currentStage || batch.stageStatus
            ? `In processing · ${batch.currentStage || batch.stageStatus}`
            : status.toUpperCase().includes('PACK')
                ? 'Packed'
                : status.toUpperCase().includes('PROCESS') || status.toUpperCase().includes('STAGE')
                    ? `In processing · ${status.replace(/_/g, ' ').toLowerCase()}`
                    : 'Packing status unavailable';
    const departedAt = formatJourneyDate(master?.exportDate || batch.shippedAt);
    const receivedAt = formatJourneyDate(master?.receivedAt || bulkReceivedAt || batchReceivedAt);
    const departed = Boolean(departedAt);
    const received = Boolean(receivedAt);
    const qualityMeasures = [
        displayMoisture != null ? `Moisture ${displayMoisture}%` : '',
        displayDefective != null ? `Defects ${displayDefective}%` : '',
        displayNutCount != null ? `Nut count ${displayNutCount}/kg` : '',
        batch.korGPerKg != null ? `KOR ${batch.korGPerKg} g/kg` : '',
    ].filter(Boolean).join(' · ');
    const journeySteps = [
        { icon: GiFruitTree, title: 'Harvest & Collection', detail: harvestedAt || '—', sub: harvestedAt ? displayLocation : '', status: harvestedAt ? 'complete' : 'active' },
        { icon: FaFlask, title: 'Processing & Quality', detail: batch.qualityGrade || '—', sub: qualityMeasures, status: batch.qualityGrade ? 'complete' : 'active' },
        { icon: FaBox, title: 'Packing', detail: packingDetail, sub: '', status: packedAt || status.toUpperCase().includes('PACK') ? 'complete' : 'active' },
        { icon: FaShip, title: 'Port Departure', detail: departed ? 'Shipped ' + departedAt : 'Not departed', sub: departed ? (master?.destination || batch.destination || '') : '', status: departed ? 'complete' : 'upcoming' },
        { icon: FaBuilding, title: 'Arrival', detail: received ? `Received ${receivedAt}` : departed ? 'In transit' : 'Awaiting departure', sub: '', status: received ? 'complete' : departed ? 'active' : 'upcoming' },
    ];


    const routeSteps: JourneyRouteStep[] = journeySteps.map(step => ({
        title: step.title,
        state: step.status as JourneyRouteState,
        summary: [step.detail, step.sub].filter(Boolean).join(' · '),
    }));

    const bulkSubtitle = master
        ? [
            master.shipmentName,
            `${master.totalBatches} batches`,
            `${((master.totalWeightKg || 0) / 1000).toFixed(1)}T`,
            master.destination,
        ].filter(Boolean).join(' · ')
        : undefined;
    const batchSubtitle = [
        'This batch',
        batch.rawWeightKg ? `${(batch.rawWeightKg / 1000).toFixed(1)}T` : '',
        batch.qualityGrade || '',
    ].filter(Boolean).join(' · ');

    const effectiveBulkSteps = bulkSteps?.map(step => step.title === 'Arrival' && bulkReceivedAt
        ? { ...step, state: 'complete' as const, summary: 'Received ' + formatJourneyDate(bulkReceivedAt) }
        : step);
    const bulkDeparted = Boolean(master && Number(master.exportDate) > 0 && !master.receivedAt && !bulkReceivedAt);

    const confirmBulkReceipt = async () => {
        if (!master) return;
        setSavingBulkReceipt(true);
        setBulkReceiptMessage('');
        try {
            const result = await getBuyerPortalData('confirmReceipt', { masterBatchNumber: master.masterBatchNumber });
            const stamp = Number(result.receivedAt);
            if (!Number.isFinite(stamp) || stamp <= 0) throw new Error('Receipt confirmation was not returned.');
            setBulkReceivedAt(stamp);
            const refreshed = await onReceiptConfirmed();
            const persisted = refreshed.masters?.find(item => item.masterBatchNumber === master.masterBatchNumber)
                || (refreshed.masterBatch?.masterBatchNumber === master.masterBatchNumber ? refreshed.masterBatch : null);
            const persistedAt = Number(persisted?.receivedAt);
            if (!Number.isFinite(persistedAt) || persistedAt <= 0) throw new Error('Receipt was sent, but the server refresh did not confirm it. Refresh and check again.');
            setBulkReceivedAt(persistedAt);
            setBulkReceiptMessage('Receipt confirmed.');
        } catch (error) {
            setBulkReceiptMessage(buyerPortalErrorMessage(error, 'Could not confirm receipt. Please try again.'));
        } finally {
            setSavingBulkReceipt(false);
        }
    };

    const confirmBatchReceipt = async () => {
        setSavingReceipt(true);
        setReceiptMessage('');
        try {
            const result = await getBuyerPortalData('confirmReceipt', { batchNumber: batch.batchId });
            const stamp = Number(result.receivedAt);
            if (!Number.isFinite(stamp) || stamp <= 0) throw new Error('Receipt confirmation was not returned.');
            setBatchReceivedAt(new Date(stamp).toISOString());
            const refreshed = await onReceiptConfirmed();
            const persisted = refreshed.batches?.find(item => item.batchId === batch.batchId);
            const persistedAt = Number(persisted?.receivedAt) || new Date(persisted?.receivedAt || '').getTime();
            if (!Number.isFinite(persistedAt) || persistedAt <= 0) throw new Error('Receipt was sent, but the server refresh did not confirm it. Refresh and check again.');
            setBatchReceivedAt(persisted?.receivedAt || new Date(persistedAt).toISOString());
            setReceiptMessage('Receipt confirmed.');
        } catch (error) {
            setReceiptMessage(buyerPortalErrorMessage(error, 'Could not confirm receipt. Please try again.'));
        } finally {
            setSavingReceipt(false);
        }
    };

    const handleShare = async (platform?: string) => {
        const url = `${window.location.origin}/trace?batchId=${encodeURIComponent(batch.batchId)}`;
        const text = `AfriNuts Batch: ${batch.batchId}`;
        if (platform === 'whatsapp') window.open(`https://wa.me/?text=${encodeURIComponent(text + ' ' + url)}`);
        else if (platform === 'twitter') window.open(`https://twitter.com/intent/tweet?text=${encodeURIComponent(text)}&url=${encodeURIComponent(url)}`);
        else if (platform === 'linkedin') window.open(`https://www.linkedin.com/sharing/share-offsite/?url=${encodeURIComponent(url)}`);
        else if (platform === 'email') window.location.href = `mailto:?subject=${encodeURIComponent(text)}&body=${encodeURIComponent(text + '\n\n' + url)}`;
        else {
            try {
                await navigator.clipboard.writeText(url);
                setCopied(true);
                setTimeout(() => setCopied(false), 2000);
            } catch {}
        }
        setShowShareMenu(false);
    };

    const qualityMetrics = [
        { label: 'Moisture Content', value: displayMoisture, unit: '%', max: 10, good: true },
        { label: 'Defective Rate', value: displayDefective, unit: '%', max: 10, good: true },
        { label: 'Broken Kernels', value: batch.brokenKernels ?? null, unit: '%', max: 100, good: true },
        { label: 'Nut Count', value: displayNutCount, unit: '/kg', max: 250, good: true },
    ];

    return (
        <div className="space-y-4">
            <ConfirmDialog
                isOpen={pendingReceipt !== null}
                title="Confirm receipt"
                message={pendingReceipt === 'bulk'
                    ? 'Are you sure you want to confirm receipt of this shipment? This cannot be undone.'
                    : 'Are you sure you want to confirm receipt of this batch? This cannot be undone.'}
                confirmLabel="Confirm receipt"
                onCancel={() => setPendingReceipt(null)}
                onConfirm={() => {
                    const kind = pendingReceipt;
                    setPendingReceipt(null);
                    if (kind === 'bulk') void confirmBulkReceipt();
                    else if (kind === 'batch') void confirmBatchReceipt();
                }}
            />
            {/* ── DOSSIER HEADER ── */}
            <GlassCard>
                <div className="flex flex-col md:flex-row md:items-start md:justify-between gap-4">
                    <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2 mb-3 flex-wrap">
                            {batch.qualityGrade && (
                                <span
                                    className={`px-2.5 py-1 text-xs font-bold rounded-full ${
                                        batch.qualityGrade === 'PREMIUM'
                                            ? 'bg-amber-100 text-amber-800'
                                            : 'bg-blue-100 text-blue-800'
                                    }`}
                                >
                                    {batch.qualityGrade}
                                </span>
                            )}
                            {batch.intakeGrade && batch.intakeGrade !== batch.qualityGrade && (
                                <span className="px-2.5 py-1 text-xs font-semibold rounded-full bg-gray-100 text-gray-700">
                                    Intake: {batch.intakeGrade}{batch.regradeNote ? ` · ${batch.regradeNote}` : ''}
                                </span>
                            )}
                            <span className="flex items-center gap-1.5 text-xs font-semibold text-gray-700">
                                <span className="w-2 h-2 rounded-full bg-green-500" />
                                {status.replace(/_/g, ' ')}
                            </span>
                        </div>

                        <Typography variant="h2" className="font-mono text-2xl md:text-3xl font-bold text-gray-900 mb-3">
                            {batch.batchId}
                        </Typography>

                        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-gray-600">
                            <span className="flex items-center gap-1.5">
                                <FaCalendarAlt className="text-gray-400" />
                                {batch.processingDate || batch.harvestDate
                                    ? new Date(batch.processingDate || batch.harvestDate || '').toLocaleDateString('en-US', {
                                        month: 'short',
                                        day: 'numeric',
                                        year: 'numeric',
                                    })
                                    : '—'}
                            </span>
                            <span className="flex items-center gap-1.5">
                                <FaMapMarkerAlt className="text-gray-400" />
                                {displayLocation}
                            </span>
                            {batch.rawWeightKg && (
                                <span className="flex items-center gap-1.5">
                                    <FaBox className="text-gray-400" />
                                    {(batch.rawWeightKg / 1000).toFixed(1)}T
                                </span>
                            )}
                        </div>
                        {onViewShipmentJourney && (
                            <button
                                type="button"
                                onClick={onViewShipmentJourney}
                                className="mt-3 inline-flex items-center gap-2 text-xs font-semibold text-primary hover:text-primary/80"
                            >
                                View shipment journey <FaArrowRight />
                            </button>
                        )}
                    </div>

                    <div className="flex gap-2 flex-shrink-0">
                        <button
                            onClick={() => window.print()}
                            className="px-3 py-2 bg-white/60 backdrop-blur-sm border border-white/40 rounded-lg text-xs font-medium text-gray-700 hover:bg-white transition flex items-center gap-1.5"
                        >
                            <FaPrint /> Print
                        </button>
                        <div className="relative">
                            <button
                                onClick={() => setShowShareMenu(!showShareMenu)}
                                className="px-3 py-2 bg-primary text-white rounded-lg text-xs font-medium hover:bg-primary/90 transition flex items-center gap-1.5"
                            >
                                {copied ? <FaCheckCircle /> : <FaShare />}
                                {copied ? 'Copied' : 'Share'}
                            </button>
                            {showShareMenu && (
                                <div className="absolute right-0 mt-2 w-44 bg-white rounded-xl shadow-xl border border-gray-200 overflow-hidden z-50">
                                    {[
                                        { icon: FaCopy, label: 'Copy Link', action: () => handleShare() },
                                        { icon: FaWhatsapp, label: 'WhatsApp', action: () => handleShare('whatsapp') },
                                        { icon: FaTwitter, label: 'Twitter', action: () => handleShare('twitter') },
                                        { icon: FaLinkedin, label: 'LinkedIn', action: () => handleShare('linkedin') },
                                        { icon: FaEnvelope, label: 'Email', action: () => handleShare('email') },
                                    ].map((item, i) => (
                                        <button
                                            key={i}
                                            onClick={item.action}
                                            className="w-full px-4 py-2.5 text-left hover:bg-gray-50 flex items-center gap-3 text-sm transition"
                                        >
                                            <item.icon className="text-gray-500 text-xs" />
                                            {item.label}
                                        </button>
                                    ))}
                                </div>
                            )}
                        </div>
                    </div>
                </div>
            </GlassCard>

            {master && effectiveBulkSteps && (
                <JourneyRoute
                    steps={effectiveBulkSteps}
                    title="Bulk Journey"
                    subtitle={bulkSubtitle}
                    receiptAction={bulkDeparted && (
                        <div className="mt-2">
                            <button type="button" onClick={() => setPendingReceipt('bulk')} disabled={savingBulkReceipt} className="inline-flex items-center gap-2 rounded-lg bg-primary px-3 py-2 text-xs font-semibold text-white hover:bg-primary/90 disabled:opacity-60">
                                {savingBulkReceipt ? 'Confirming…' : 'Confirm receipt'} <FaArrowRight />
                            </button>
                            {bulkReceiptMessage && <p role="status" className="mt-1 text-[10px] text-gray-600">{bulkReceiptMessage}</p>}
                        </div>
                    )}
                />
            )}

            <JourneyRoute
                steps={routeSteps}
                title="Batch Journey"
                subtitle={batchSubtitle}
                receiptAction={!master && batch.shippedAt && !received && (
                    <div className="mt-2">
                        <button type="button" onClick={() => setPendingReceipt('batch')} disabled={savingReceipt} className="inline-flex items-center gap-2 rounded-lg bg-primary px-3 py-2 text-xs font-semibold text-white hover:bg-primary/90 disabled:opacity-60">
                            {savingReceipt ? 'Confirming…' : 'Confirm receipt'} <FaArrowRight />
                        </button>
                        {receiptMessage && <p role="status" className="mt-1 text-[10px] text-gray-600">{receiptMessage}</p>}
                    </div>
                )}
            />

            {/* ── TAB BAR ── */}
            <GlassCard className="!p-1.5">
                <div className="flex overflow-x-auto scrollbar-hide">
                    {[
                        { key: 'overview' as Tab, icon: FaMapMarkerAlt, label: 'Overview' },
                        { key: 'quality' as Tab, icon: FaChartBar, label: 'Quality' },
                        { key: 'documents' as Tab, icon: FaFileAlt, label: 'Documents' },
                        { key: 'farmer' as Tab, icon: FaUser, label: 'Farmer' },
                        { key: 'map' as Tab, icon: FaMapMarkerAlt, label: 'Map' },
                        { key: 'signature' as Tab, icon: FaShieldAlt, label: 'Signature' },
                    ].map((tab) => {
                        const Icon = tab.icon;
                        const active = activeTab === tab.key;
                        return (
                            <button
                                key={tab.key}
                                onClick={() => setActiveTab(tab.key)}
                                className={`flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-medium transition-all whitespace-nowrap flex-shrink-0 ${
                                    active
                                        ? 'bg-primary text-white shadow-md'
                                        : 'text-gray-600 hover:bg-white/60'
                                }`}
                            >
                                <Icon className="text-xs" />
                                {tab.label}
                            </button>
                        );
                    })}
                </div>
            </GlassCard>

            {/* ── TAB CONTENT ── */}
            <motion.div
                key={activeTab}
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.2 }}
            >
                {/* OVERVIEW TAB */}
                {activeTab === 'overview' && (
                    <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
                        {/* ── LEFT COLUMN ── */}
                        <div className="space-y-4">
                            {/* Shipment Journey */}
                            <GlassCard>
                                <Typography variant="h4" className="font-bold text-gray-900 mb-4">
                                    Shipment Journey
                                </Typography>
                                <div className="space-y-0">
                                    {journeySteps.map((step, i) => {
                                        const Icon = step.icon;
                                        const isLast = i === journeySteps.length - 1;
                                        return (
                                            <div key={i} className="flex gap-3 relative">
                                                {!isLast && (
                                                    <div
                                                        className={`absolute left-[15px] top-8 bottom-0 w-0.5 ${
                                                            step.status === 'complete' ? 'bg-green-300' : 'bg-gray-200'
                                                        }`}
                                                    />
                                                )}
                                                <div
                                                    className={`relative z-10 w-8 h-8 rounded-full flex items-center justify-center flex-shrink-0 ${
                                                        step.status === 'complete'
                                                            ? 'bg-green-100 text-green-600'
                                                            : step.status === 'active'
                                                                ? 'bg-blue-100 text-blue-600'
                                                                : 'bg-gray-100 text-gray-400'
                                                    }`}
                                                >
                                                    {step.status === 'complete' ? (
                                                        <FaCheckCircle className="text-sm" />
                                                    ) : (
                                                        <Icon className="text-sm" />
                                                    )}
                                                </div>
                                                <div className="flex-1 pb-5">
                                                    <div className="flex items-start justify-between gap-2">
                                                        <div>
                                                            <div className="font-semibold text-sm text-gray-900">
                                                                {step.title}
                                                            </div>
                                                            <div className="text-xs text-gray-500 mt-0.5">
                                                                {step.detail}
                                                                {step.sub && ` · ${step.sub}`}
                                                            </div>
                                                        </div>
                                                        <span
                                                            className={`text-[10px] font-semibold px-2 py-0.5 rounded-full flex-shrink-0 ${
                                                                step.status === 'complete'
                                                                    ? 'bg-green-100 text-green-700'
                                                                    : step.status === 'active'
                                                                        ? 'bg-blue-100 text-blue-700'
                                                                        : 'bg-gray-100 text-gray-500'
                                                            }`}
                                                        >
                                            {step.status === 'complete'
                                                ? 'Completed'
                                                : step.status === 'active'
                                                    ? (step.title === 'Arrival' ? 'In Transit' : 'In Progress')
                                                    : 'Upcoming'}
                                        </span>
                                                    </div>
                                                </div>
                                            </div>
                                        );
                                    })}
                                </div>
                            </GlassCard>

                            {/* Compact Farmer Card */}
                            {batch.farmer && (
                                <GlassCard>
                                    <div className="flex items-center justify-between mb-4">
                                        <Typography variant="h4" className="font-bold text-gray-900">
                                            Farmer Information
                                        </Typography>
                                    </div>

                                    <div className="flex items-start gap-4">
                                        <div className="relative w-16 h-16 rounded-full overflow-hidden border-2 border-primary/20 flex items-center justify-center bg-white/60 flex-shrink-0">
                                            {batch.farmer.photo && !batch.farmer.photoWithheld ? (
                                                <img
                                                    src={batch.farmer.photo}
                                                    alt={batch.farmer.name || 'Verified farmer'}
                                                    className="w-full h-full object-cover"
                                                />
                                            ) : (
                                                <GiFarmer className="text-2xl text-primary/40" />
                                            )}
                                        </div>

                                        <div className="flex-1 min-w-0">
                                            <Typography variant="h4" className="text-gray-900 font-bold truncate">
                                                {batch.farmer.name || 'Verified Farmer'}
                                            </Typography>
                                            <div className="flex items-center gap-2 mt-1 flex-wrap">
                                <span className="text-xs text-accent font-medium">
                                    {batch.farmer.role}
                                </span>
                                                {!batch.farmer.identityWithheld && batch.farmer.yearsFarming && (
                                                    <span className="px-2 py-0.5 bg-primary/10 text-primary text-[10px] font-semibold rounded-full">
                                        {batch.farmer.yearsFarming}
                                    </span>
                                                )}
                                            </div>
                                            <div className="flex items-center gap-1 mt-1.5">
                                                <FaMapMarkerAlt className="text-gray-400 text-[10px]" />
                                                <span className="text-xs text-gray-500 truncate">
                                    {batch.farmer.location || "Côte d'Ivoire"}
                                                    {batch.farmer.locationWithheld && (
                                                        <span className="text-gray-400 italic"> (region only)</span>
                                                    )}
                                </span>
                                            </div>
                                        </div>
                                    </div>

                                    <div className="mt-4 pt-4 border-t border-white/40">
                                        <button
                                            onClick={() => setActiveTab('farmer')}
                                            className="inline-flex items-center gap-1.5 text-xs font-semibold text-primary hover:text-accent transition"
                                        >
                                            View Farmer Profile
                                            <FaArrowRight className="text-[10px]" />
                                        </button>
                                    </div>
                                </GlassCard>
                            )}

                            {/* Compact Location & Route — 160px map */}
                            {/* <GlassCard>
                                <div className="flex items-center justify-between mb-3">
                                    <Typography variant="h4" className="font-bold text-gray-900">
                                        Location & Route
                                    </Typography>
                                    <button
                                        onClick={() => setActiveTab('map')}
                                        className="text-xs font-semibold text-primary hover:text-accent transition"
                                    >
                                        Expand
                                    </button>
                                </div>
                                <div className="rounded-xl overflow-hidden">
                                    <BatchLocationMap
                                        latitude={batch.latitude ?? 9.51}
                                        longitude={batch.longitude ?? -7.5692}
                                        farmName={batch.farmLocation || 'AfriNuts Farm'}
                                        block={batch.block}
                                        locationWithheld={locationWithheld}
                                        height={160}
                                    />
                                </div>
                                <div className="flex items-center gap-1.5 mt-3">
                                    <FaMapMarkerAlt className="text-accent text-[10px]" />
                                    <span className="text-xs text-gray-600 truncate">
                                        {displayLocation}
                                    </span>
                                </div>
                            </GlassCard> */}

                        </div>

                        {/* ── RIGHT COLUMN ── */}
                        <div className="space-y-4">
                            {/* Quality Metrics */}
                            <GlassCard>
                                <Typography variant="h4" className="font-bold text-gray-900 mb-4">
                                    Quality Metrics
                                </Typography>

                                <div className="flex flex-col sm:flex-row items-center gap-6">
                                    <div className="relative w-32 h-32 flex-shrink-0">
                                        <svg className="w-full h-full -rotate-90" viewBox="0 0 100 100">
                                            <circle cx="50" cy="50" r="42" fill="none" stroke="#e5e7eb" strokeWidth="8" />
                                            <circle
                                                cx="50"
                                                cy="50"
                                                r="42"
                                                fill="none"
                                                stroke="#16a34a"
                                                strokeWidth="8"
                                                strokeLinecap="round"
                                                strokeDasharray={`${(batch.qualityScore || 0) * 2.64} 264`}
                                            />
                                        </svg>
                                        <div className="absolute inset-0 flex flex-col items-center justify-center">
                                            <div className="text-2xl font-bold text-gray-900">
                                                {batch.qualityScore ? Math.round(batch.qualityScore) : '—'}%
                                            </div>
                                        </div>
                                    </div>

                                    <div className="flex-1 w-full space-y-2.5">
                                        {qualityMetrics.map((m, i) => (
                                            <div key={i} className="flex items-center justify-between text-sm">
                                                <span className="text-gray-600">{m.label}</span>
                                                <div className="flex items-center gap-2">
                                    <span className="font-semibold text-gray-900">
                                        {m.value != null ? `${m.value}${m.unit}` : '—'}
                                    </span>
                                                    {m.value != null && (
                                                        <FaCheckCircle className="text-green-500 text-xs" />
                                                    )}
                                                </div>
                                            </div>
                                        ))}
                                        <div className="flex items-center justify-between text-sm pt-2 border-t border-white/40">
                                            <span className="text-gray-600">Grade</span>
                                            <span
                                                className={`px-2 py-0.5 text-xs font-bold rounded-full ${
                                                    batch.qualityGrade === 'PREMIUM'
                                                        ? 'bg-amber-100 text-amber-800'
                                                        : 'bg-blue-100 text-blue-800'
                                                }`}
                                            >
                                {batch.qualityGrade || '—'}
                            </span>
                                        </div>
                                    </div>
                                </div>
                            </GlassCard>

                            {/* Lab Test Results */}
                            {batch.testResults && (
                                <GlassCard>
                                    <Typography variant="h4" className="font-bold text-gray-900 mb-4 flex items-center gap-2">
                                        <FaFlask className="text-accent" /> Lab Test Results
                                    </Typography>
                                    <div className="space-y-2">
                                        {[
                                            { label: 'Aflatoxin', value: batch.testResults.aflatoxin, unit: 'ppb', limit: 10 },
                                            { label: 'Cadmium', value: batch.testResults.heavyMetals, unit: 'ppb', limit: 200 },
                                            { label: 'Pesticide Residue', value: batch.testResults.pesticideResidue, unit: 'ppb', limit: 10 },
                                        ].map((t, i) => {
                                            const passed = t.value != null && t.value < t.limit;
                                            return (
                                                <div
                                                    key={i}
                                                    className="flex items-center justify-between p-3 bg-white/50 rounded-lg border border-white/40"
                                                >
                                                    <div>
                                                        <div className="text-sm font-medium text-gray-900">
                                                            {t.label}
                                                        </div>
                                                        <div className="text-[10px] text-gray-500">
                                                            Limit: &lt; {t.limit} {t.unit}
                                                        </div>
                                                    </div>
                                                    <div className="flex items-center gap-2">
                                        <span
                                            className={`text-sm font-semibold ${
                                                passed ? 'text-green-600' : 'text-red-600'
                                            }`}
                                        >
                                            {t.value != null ? `${t.value} ${t.unit}` : 'Pending'}
                                        </span>
                                                        {passed && <FaCheckCircle className="text-green-500 text-xs" />}
                                                    </div>
                                                </div>
                                            );
                                        })}
                                    </div>
                                </GlassCard>
                            )}

                            {/* Compact Documents (available only) */}
                            <GlassCard>
                                <div className="flex items-center justify-between mb-3">
                                    <Typography variant="h4" className="font-bold text-gray-900">
                                        Documents
                                    </Typography>
                                    <button
                                        onClick={() => setActiveTab('documents')}
                                        className="text-xs font-semibold text-primary hover:text-accent transition"
                                    >
                                        View all
                                    </button>
                                </div>
                                <div className="space-y-2">
                                    {(() => {
                                        const availableDocs = [
                                            { title: 'Certificate of Origin', key: 'coo', icon: FaFileAlt },
                                            { title: 'Phytosanitary Certificate', key: 'phyto', icon: FaLeaf },
                                            { title: 'Bill of Lading', key: 'billOfLading', icon: FaTruck },
                                            { title: 'Packing List', key: 'packingList', icon: FaBox },
                                            { title: 'Commercial Invoice', key: 'invoice', icon: FaFileAlt },
                                            { title: 'Insurance Certificate', key: 'insurance', icon: FaShieldAlt },
                                        ].filter(doc => batch.documents?.[doc.key]);

                                        if (availableDocs.length === 0) {
                                            return (
                                                <p className="text-xs text-gray-400 italic">
                                                    Documents will be available once the batch is shipped.
                                                </p>
                                            );
                                        }

                                        return availableDocs.map((doc, i) => {
                                            const url = batch.documents?.[doc.key]!;
                                            const Icon = doc.icon;
                                            return (
                                                <a
                                                    key={i}
                                                    href={url}
                                                    target="_blank"
                                                    rel="noopener noreferrer"
                                                    className="flex items-center justify-between p-2.5 bg-white/50 rounded-lg border border-white/40 hover:bg-white/80 transition group"
                                                >
                                                    <div className="flex items-center gap-2.5 min-w-0">
                                                        <div className="w-7 h-7 rounded-md bg-green-100 text-green-600 flex items-center justify-center flex-shrink-0">
                                                            <Icon className="text-[10px]" />
                                                        </div>
                                                        <span className="text-xs font-medium text-gray-800 truncate">
                                            {doc.title}
                                        </span>
                                                    </div>
                                                    <FaDownload className="text-primary text-xs flex-shrink-0 opacity-60 group-hover:opacity-100 transition" />
                                                </a>
                                            );
                                        });
                                    })()}
                                </div>
                            </GlassCard>
                        </div>
                    </div>
                )}

                {activeTab === 'quality' && (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        <GlassCard>
                            <Typography variant="h4" className="font-bold text-gray-900 mb-3">
                                Quality Metrics
                            </Typography>
                            <div className="space-y-3">
                                {[
                                    { label: 'Moisture', value: displayMoisture, unit: '%', max: 10, color: 'bg-primary' },
                                    { label: 'Nut Count', value: displayNutCount, unit: '/kg', max: 250, color: 'bg-blue-500' },
                                    { label: 'KOR', value: batch.korGPerKg, unit: 'g/kg', max: 300, color: 'bg-amber-500' },
                                    { label: 'Kernel Ratio', value: batch.kernelRatio != null ? Math.round(batch.kernelRatio * 10) / 10 : null, unit: '%', max: 55, color: 'bg-accent' },
                                    { label: 'Defects', value: displayDefective, unit: '%', max: 10, color: 'bg-red-500' },
                                ]
                                    .filter((m) => m.value != null)
                                    .map((metric, i) => (
                                        <div
                                            key={i}
                                            className="bg-white/50 rounded-xl p-3 border border-white/40"
                                        >
                                            <div className="flex justify-between items-center mb-2">
                                                <span className="text-gray-700 font-medium text-sm">
                                                    {metric.label}
                                                </span>
                                                <span className="font-bold text-primary">
                                                    {metric.value}
                                                    {metric.unit}
                                                </span>
                                            </div>
                                            <div className="w-full bg-gray-200/60 rounded-full h-2">
                                                <div
                                                    className={`h-2 rounded-full ${metric.color}`}
                                                    style={{
                                                        width: `${Math.min((metric.value! / metric.max) * 100, 100)}%`,
                                                    }}
                                                />
                                            </div>
                                        </div>
                                    ))}
                                {batch.overallScore && (
                                    <div className="bg-gradient-to-r from-primary/10 to-accent/10 rounded-xl p-4 text-center border border-primary/20">
                                        <div className="font-bold text-primary text-3xl">
                                            {batch.overallScore}%
                                        </div>
                                        <div className="text-gray-500 text-sm">
                                            Overall Quality Score
                                        </div>
                                    </div>
                                )}
                            </div>
                        </GlassCard>

                        <GlassCard>
                            <Typography variant="h4" className="font-bold text-gray-900 mb-3">
                                Certifications
                            </Typography>
                            <div className="space-y-2">
                                {batch.certifications?.length > 0 ? (
                                    batch.certifications.map((cert, i) => (
                                        <div
                                            key={i}
                                            className="flex items-center gap-3 bg-white/50 rounded-xl p-3 border border-white/40"
                                        >
                                            <FaCertificate className="text-accent" />
                                            <div>
                                                <div className="font-medium text-gray-800">{cert}</div>
                                                <div className="text-green-600 text-xs flex items-center gap-1">
                                                    <FaCheckCircle className="text-[10px]" /> Verified
                                                </div>
                                            </div>
                                        </div>
                                    ))
                                ) : (
                                    <p className="text-gray-400 text-sm">No certifications recorded.</p>
                                )}
                            </div>
                        </GlassCard>
                    </div>
                )}

                {/* DOCUMENTS TAB */}
                {activeTab === 'documents' && (
                    <GlassCard>
                        <Typography variant="h4" className="font-bold text-gray-900 mb-4">
                            Export Documents
                        </Typography>
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                            {[
                                { title: 'Certificate of Origin', key: 'coo', icon: FaFileAlt },
                                { title: 'Phytosanitary Certificate', key: 'phyto', icon: FaLeaf },
                                { title: 'Bill of Lading', key: 'billOfLading', icon: FaTruck },
                                { title: 'Packing List', key: 'packingList', icon: FaBox },
                                { title: 'Commercial Invoice', key: 'invoice', icon: FaFileAlt },
                                { title: 'Insurance Certificate', key: 'insurance', icon: FaShieldAlt },
                            ].map((doc, i) => {
                                const url = batch.documents?.[doc.key];
                                return (
                                    <div
                                        key={i}
                                        className={`rounded-xl p-4 border flex items-center justify-between ${
                                            url
                                                ? 'bg-green-50/60 border-green-200/60'
                                                : 'bg-white/50 border-white/40'
                                        }`}
                                    >
                                        <div className="flex items-center gap-3">
                                            <div
                                                className={`w-9 h-9 rounded-lg flex items-center justify-center ${
                                                    url
                                                        ? 'bg-green-100 text-green-600'
                                                        : 'bg-gray-200 text-gray-400'
                                                }`}
                                            >
                                                <doc.icon className="text-sm" />
                                            </div>
                                            <div>
                                                <div className="text-sm font-semibold text-gray-800">
                                                    {doc.title}
                                                </div>
                                                <div className="text-[10px] text-gray-500">
                                                    {url ? 'Available' : 'Pending'}
                                                </div>
                                            </div>
                                        </div>
                                        {url && (
                                            <a
                                                href={url}
                                                target="_blank"
                                                rel="noopener noreferrer"
                                                className="text-primary hover:text-accent transition"
                                            >
                                                <FaDownload />
                                            </a>
                                        )}
                                    </div>
                                );
                            })}
                        </div>
                    </GlassCard>
                )}

                {/* FARMER TAB */}
                {activeTab === 'farmer' && (
                    <div className="space-y-4">
                        <BatchFarmerCard farmer={batch.farmer} />
                        {batch.supplier && (
                            <GlassCard>
                                <Typography
                                    variant="h4"
                                    className="font-bold text-gray-900 mb-4 flex items-center gap-2"
                                >
                                    <GiFarmer className="text-accent" /> Farm Network
                                </Typography>
                                <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
                                    {[
                                        { label: 'Supplier Type', value: batch.supplier.type, icon: GiFruitTree },
                                        { label: 'Farm OS Status', value: batch.supplier.farmOsStatus, icon: FaMobile },
                                        { label: 'Harvest Season', value: batch.supplier.season, icon: FaCalendarAlt },
                                        { label: 'Traceability Level', value: batch.supplier.traceLevel, icon: FaShieldAlt },
                                        { label: 'Cooperative', value: batch.supplier.cooperative || 'AfriNuts Owned', icon: GiFarmer },
                                    ].map((item, i) => {
                                        const Icon = item.icon;
                                        return (
                                            <div
                                                key={i}
                                                className="bg-white/50 rounded-xl p-3 border border-white/40 text-center"
                                            >
                                                <Icon className="text-accent text-lg mx-auto mb-1" />
                                                <div className="text-gray-500 text-[10px] uppercase tracking-wider">
                                                    {item.label}
                                                </div>
                                                <div className="text-primary font-semibold text-xs mt-0.5">
                                                    {item.value}
                                                </div>
                                            </div>
                                        );
                                    })}
                                </div>
                            </GlassCard>
                        )}
                    </div>
                )}

                {/* MAP TAB */}
               {activeTab === 'map' && (
                    <GlassCard>
                        <Typography
                            variant="h4"
                            className="font-bold text-gray-900 mb-4 flex items-center gap-2"
                        >
                            <FaMapMarkerAlt className="text-accent" /> Location & Route
                        </Typography>
                        <BatchLocationMap
                            latitude={batch.latitude ?? 9.51}
                            longitude={batch.longitude ?? -7.5692}
                            farmName={batch.farmLocation || 'AfriNuts Farm'}
                            block={batch.block}
                            locationWithheld={locationWithheld}
                        />
                        <div className="flex items-center justify-center gap-2 mt-4">
                            <FaMapMarkerAlt className="text-accent text-xs" />
                            <Typography variant="small" className="text-gray-600">
                                {displayLocation}
                            </Typography>
                        </div>
                    </GlassCard>
                )}

                {/* SIGNATURE TAB */}
                {activeTab === 'signature' && (
                    <div className="space-y-4">
                        <BatchSignatureCard
                            metadata={batch.farmOsMetadata}
                            signature={batch.digitalSignature}
                        />
                        <BatchSustainabilityCard sustainability={batch.sustainability} />
                    </div>
                )}
            </motion.div>
        </div>
    );
};
