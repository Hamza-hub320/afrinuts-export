import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
    FaArrowLeft, FaCertificate, FaClipboardCheck, FaClipboardList,
    FaExclamationTriangle, FaExternalLinkAlt, FaFileAlt, FaHistory, FaCheckCircle, FaLeaf,
    FaChartBar, FaTint, FaSeedling, FaTree, FaCloud, FaRecycle,
} from 'react-icons/fa';
import { Bar, BarChart, CartesianGrid, Cell, LabelList, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { InfoCard } from '@/components/InfoCard/InfoCard';
import DashboardNavbar from '@/components/DashboardNavbar/DashboardNavbar';
import ConfirmDialog, { type ConfirmDialogProps } from '@/components/ConfirmDialog';
import Section from '@/components/Section/Section';
import { Typography } from '@/components/Typography/Typography';
import { useAuth } from '@/contexts/AuthContext';
import { getComplianceData } from '@/services/api';
import { fadeIn, staggerContainer } from '@/utils/animations';

type Programme = {
    certificationId: string;
    farmId: string;
    certificationName: string;
    certificationBody: string;
    status: string;
    effectiveStatus: string;
    scope: string;
    applicableStandards: any[];
    statusHistory: any[];
    targetDate: number;
    approvalDate: number;
    expiryDate: number;
    buyerPublishedAt?: number | null;
    buyerPublishedBy?: string | null;
    buyerPublishedCertificateId?: string | null;
    publicPublishedAt?: number | null;
    publicPublishedBy?: string | null;
    publicPublishedCertificateId?: string | null;
    createdAt: number | null;
    updatedAt: number | null;
};

type ComplianceRecord = Record<string, any> & { validatedByName?: string | null };

type OrganicInputsAggregation = {
    compostUsedKg: number;
    neemOilUsedL: number;
    organicFertilizerKg: number;
    noChemicalInputs: boolean;
    organicCompliance: boolean;
};

type QueueItem = {
    collection: 'audits' | 'inspections' | 'verifications';
    docId: string;
    recordId: string;
    certificationId: string;
    certificationName: string;
    recordType: string;
    result: string;
    date: number;
    validatedAt: number | null;
};
type PendingConfirmation = Pick<ConfirmDialogProps, 'title' | 'message' | 'confirmLabel' | 'onConfirm'>;

type ProgrammeDetail = {
    programme: Programme;
    audits: ComplianceRecord[];
    inspections: ComplianceRecord[];
    verifications: ComplianceRecord[];
    documents: ComplianceRecord[];
    inputs: ComplianceRecord[];
    inputsAggregation: OrganicInputsAggregation;
};

type SustainabilityMetricKey = 'water' | 'waste' | 'carbon' | 'organic' | 'soil' | 'biodiversity';

type SustainabilityTarget = {
    text: string;
    year: number | null;
    updatedBy?: string;
    updatedAt?: number;
};

type SustainabilityMetric = {
    key: SustainabilityMetricKey;
    name: string;
    section: string;
    icon: React.ComponentType<{ className?: string }>;
    needs: string;
};

type SustainabilityTargetsResponse = { targets?: Partial<Record<SustainabilityMetricKey, SustainabilityTarget>> };

const SUSTAINABILITY_TARGET_DEFAULTS: Record<SustainabilityMetricKey, SustainabilityTarget> = {
    water: { text: '30% of water recycled by 2030', year: 2030 },
    waste: { text: '40% of waste reused by 2028', year: 2028 },
    carbon: { text: '20% reduction by 2030', year: 2030 },
    organic: { text: 'Maintain 100% organic inputs (no chemical inputs); maintain 100% compliant; first compost application on the blocks by end of 2027', year: 2027 },
    soil: { text: '100% of blocks sampled each year (35 of 35)', year: null },
    biodiversity: { text: 'Zero loss of native trees; buffer zones on all boundaries by 2027; wildlife corridors maintained', year: 2027 },
};

const SUSTAINABILITY_METRICS: SustainabilityMetric[] = [
    { key: 'water', name: 'Water Usage', section: '§7.1', icon: FaTint, needs: 'water-usage records (used, harvested, recycled, source, method)' },
    { key: 'soil', name: 'Soil Health', section: '§7.5', icon: FaSeedling, needs: 'soil-sample records per block (pH, organic matter, microbial activity)' },
    { key: 'biodiversity', name: 'Biodiversity', section: '§7.6', icon: FaTree, needs: 'biodiversity records (native trees, buffer zones, corridors)' },
    { key: 'carbon', name: 'Carbon Footprint', section: '§7.4', icon: FaCloud, needs: 'emissions records (fuel, energy, transport, other sources by scope)' },
    { key: 'waste', name: 'Waste Management', section: '§7.3', icon: FaRecycle, needs: 'waste records (generated, recycled, composted, landfill)' },
];

const EXPIRING_WINDOW_DAYS = 90;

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

function SustainabilityQuantityChart({
                                         title,
                                         unit,
                                         data,
                                     }: {
    title: string;
    unit: 'L' | 'kg';
    data: { name: string; value: number; fill: string }[];
}) {
    return (
        <div>
            <h3 className="mb-2 text-sm font-semibold text-text-dark">{title}</h3>
            <div className="h-64 w-full" role="img" aria-label={`${title} measured totals`}>
                <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={data} layout="vertical" margin={{ top: 10, right: 40, left: 0, bottom: 10 }}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" />
                        <XAxis type="number" stroke="#6b7280" allowDecimals={false} label={{ value: unit, position: 'insideBottomRight' }} />
                        <YAxis type="category" dataKey="name" stroke="#6b7280" interval={0} width={130} />
                        <Tooltip formatter={(value) => [`${value} ${unit}`, title]} />
                        <Bar dataKey="value" name={title} radius={[0, 6, 6, 0]} barSize={24}>
                            {data.map(item => <Cell key={item.name} fill={item.fill} />)}
                            <LabelList dataKey="value" position="right" formatter={(value: number) => `${value} ${unit}`} />
                        </Bar>
                    </BarChart>
                </ResponsiveContainer>
            </div>
        </div>
    );
}

function SustainabilityView({
                                aggregation,
                                loading,
                                error,
                                targets,
                                canEditTargets,
                                onEditTarget,
                            }: {
    aggregation: OrganicInputsAggregation | null;
    loading: boolean;
    error: string | null;
    targets: Partial<Record<SustainabilityMetricKey, SustainabilityTarget>>;
    canEditTargets: boolean;
    onEditTarget: (metric: SustainabilityMetricKey) => void;
}) {
    const effectiveTarget = (metric: SustainabilityMetricKey) => targets[metric] || SUSTAINABILITY_TARGET_DEFAULTS[metric];
    const liquidData = aggregation ? [
        { name: 'Neem oil', value: aggregation.neemOilUsedL, fill: '#5A7411' },
    ] : [];
    const solidData = aggregation ? [
        { name: 'Organic fertilizer', value: aggregation.organicFertilizerKg, fill: '#E04E00' },
        { name: 'Compost', value: aggregation.compostUsedKg, fill: '#A0C800' },
    ] : [];

    return (
        <div className="space-y-6">
            <p className="mt-3 text-sm text-gray-600">Every number on this page comes from a real record in Farm OS. The Organic inputs are measured from the input log on the Organic programme; the other metrics show "No data yet" until their records are collected, because no figure is shown until real records exist. The targets are the goals AfriNuts has set for itself — a target without a baseline is a stated intention, not a measurement.</p>

            <InfoCard
                icon={FaChartBar}
                title="Organic inputs — totals"
                subtitle="All time · Measured data"
                iconColor="text-primary"
                showInfoBadge={false}
                className="min-h-0"
            >
                {loading ? (
                    <p className="py-12 text-center text-gray-500">Loading measured data…</p>
                ) : error ? (
                    <p role="alert" className="py-12 text-center text-red-700">{error}</p>
                ) : aggregation ? (
                    <div className="grid grid-cols-1 gap-6 sm:grid-cols-2">
                        <SustainabilityQuantityChart title="Liquid inputs (L)" unit="L" data={liquidData} />
                        <SustainabilityQuantityChart title="Solid inputs (kg)" unit="kg" data={solidData} />
                    </div>
                ) : null}
                <div className="mt-5 border-t border-primary/10 pt-4">
                    {aggregation && <div className="mb-4 flex flex-wrap gap-2">
                        <span className="rounded-full bg-primary/10 px-3 py-1.5 text-sm text-primary">No chemical inputs: {aggregation.noChemicalInputs ? 'Yes' : 'No'}</span>
                        <span className="rounded-full bg-primary/10 px-3 py-1.5 text-sm text-primary">Organic compliant: {aggregation.organicCompliance ? 'Yes' : 'No'}</span>
                    </div>}
                    <p className="text-sm text-gray-700">The Organic programme is in conversion (AUDIT_READY), not certified organic.</p>
                    <div className="mt-5">
                        <div className="flex flex-wrap items-start justify-between gap-3">
                            <p className="text-sm text-gray-700"><span className="font-semibold text-text-dark">Target (intention):</span> {effectiveTarget('organic').text}</p>
                            {canEditTargets && <button type="button" onClick={() => onEditTarget('organic')} className="shrink-0 text-sm font-semibold text-primary hover:underline">Edit target</button>}
                        </div>
                    </div>
                </div>
                <p className="mt-2 text-center text-sm text-gray-500">Trend over time will appear as inputs are logged across months.</p>
            </InfoCard>

            <div className="grid grid-cols-1 gap-5 md:grid-cols-2 xl:grid-cols-3">
                {SUSTAINABILITY_METRICS.map(metric => {
                    const Icon = metric.icon;
                    return (
                        <GlassCard key={metric.key}>
                            <div className="flex items-start justify-between gap-3">
                                <h2 className="font-semibold text-primary">{metric.name} — {metric.section}</h2>
                            </div>
                            <div className="flex min-h-32 flex-col items-center justify-center py-5 text-center">
                                <Icon className="mb-2 text-2xl text-gray-400" aria-hidden="true" />
                                <p className="text-lg font-semibold text-gray-500">No data yet</p>
                                <p className="mt-1 text-xs text-gray-500">No figure is shown until real records exist.</p>
                            </div>
                            <div className="space-y-3 border-t border-primary/10 pt-4 text-sm">
                                <div className="flex flex-wrap items-start justify-between gap-3">
                                    <p className="text-gray-700"><span className="font-semibold text-text-dark">Target (intention):</span> {effectiveTarget(metric.key).text}</p>
                                    {canEditTargets && <button type="button" onClick={() => onEditTarget(metric.key)} className="shrink-0 text-sm font-semibold text-primary hover:underline">Edit target</button>}
                                </div>
                                <p className="text-gray-600"><span className="font-semibold text-text-dark">Needs:</span> {metric.needs}</p>
                            </div>
                        </GlassCard>
                    );
                })}
            </div>
        </div>
    );
}

function formatDate(value: unknown): string {
    const timestamp = typeof value === 'number' ? value : Number(value);
    if (!Number.isFinite(timestamp) || timestamp <= 0) return '—';
    const date = new Date(timestamp);
    return Number.isNaN(date.getTime())
        ? '—'
        : date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

function formatStatus(status: string): string {
    return (status || 'UNKNOWN').replace(/_/g, ' ');
}

function StatusPill({ status }: { status: string }) {
    const normalized = (status || '').toUpperCase();
    const color = normalized === 'CERTIFIED' || normalized === 'CLOSED' || normalized === 'PASS'
        ? 'bg-green-100 text-green-800'
        : normalized === 'EXPIRED' || normalized === 'SUSPENDED' || normalized === 'FAIL' || normalized === 'OPEN'
            ? 'bg-red-100 text-red-800'
            : normalized.includes('PROGRESS') || normalized === 'AUDIT_READY' || normalized.includes('CONDITION')
                ? 'bg-amber-100 text-amber-800'
                : 'bg-slate-100 text-slate-700';
    return <span className={`inline-flex rounded-full px-2.5 py-1 text-xs font-semibold ${color}`}>{formatStatus(status)}</span>;
}

function EmptyState({ children }: { children: React.ReactNode }) {
    return <div className="py-8 text-center text-sm italic text-gray-500">{children}</div>;
}

function recordTitle(record: ComplianceRecord, key: string): string {
    return record[key] || record.auditId || record.inspectionId || record.verificationId || record.documentId || '—';
}

function safeFileUrl(value: unknown): string | null {
    if (typeof value !== 'string' || !value) return null;
    try {
        const url = new URL(value);
        return url.protocol === 'https:' || url.protocol === 'http:' ? url.toString() : null;
    } catch {
        return null;
    }
}

const Compliance: React.FC = () => {
    const { certificationId } = useParams<{ certificationId: string }>();
    const { user, isOwner, isCEO, isComplianceOfficer, isManager } = useAuth();
    const navigate = useNavigate();
    const canValidate = isOwner || isCEO || isComplianceOfficer || isManager;
    const canPublish = user?.role === 'CEO' || user?.role === 'COMPLIANCE_OFFICER';
    const canEditTargets = isOwner || isCEO || isComplianceOfficer;

    const [programmes, setProgrammes] = useState<Programme[]>([]);
    const [queue, setQueue] = useState<QueueItem[]>([]);
    const [listDataLoaded, setListDataLoaded] = useState(false);
    const [detail, setDetail] = useState<ProgrammeDetail | null>(null);
    const [activeTab, setActiveTab] = useState<'audits' | 'inspections' | 'verifications' | 'documents' | 'inputs' | 'history'>('audits');
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [notice, setNotice] = useState<string | null>(null);
    const [validatingId, setValidatingId] = useState<string | null>(null);
    const [confirmation, setConfirmation] = useState<PendingConfirmation | null>(null);
    const [publishing, setPublishing] = useState(false);
    const [publishingPublic, setPublishingPublic] = useState(false);
    const [view, setView] = useState<'compliance' | 'sustainability'>('compliance');
    const [sustainabilityAggregation, setSustainabilityAggregation] = useState<OrganicInputsAggregation | null>(null);
    const [sustainabilityLoading, setSustainabilityLoading] = useState(false);
    const [sustainabilityError, setSustainabilityError] = useState<string | null>(null);
    const [sustainabilityTargets, setSustainabilityTargets] = useState<Partial<Record<SustainabilityMetricKey, SustainabilityTarget>>>({});
    const [editingTarget, setEditingTarget] = useState<SustainabilityMetricKey | null>(null);
    const [editingTargetText, setEditingTargetText] = useState('');
    const [editingTargetYear, setEditingTargetYear] = useState('');
    const [savingTarget, setSavingTarget] = useState(false);
    const sustainabilityFetchStarted = useRef(false);

    const effectiveTarget = (metric: SustainabilityMetricKey) => sustainabilityTargets[metric] || SUSTAINABILITY_TARGET_DEFAULTS[metric];

    const selectView = (nextView: 'compliance' | 'sustainability') => {
        setView(nextView);
        setError(null);
        setNotice(null);
        if (nextView !== 'sustainability' || sustainabilityFetchStarted.current) return;

        sustainabilityFetchStarted.current = true;
        setSustainabilityLoading(true);
        setSustainabilityError(null);
        Promise.all([
            getComplianceData('getProgramme', { certificationId: 'CERT-ORG-2026-001' }),
            getComplianceData('sustainabilityTargets'),
        ])
            .then(([programmeResponse, targetsResponse]: [ProgrammeDetail | null, SustainabilityTargetsResponse | null]) => {
                if (!programmeResponse?.inputsAggregation) {
                    throw new Error('Could not load the Organic inputs totals. Please refresh and try again.');
                }
                if (!targetsResponse?.targets) {
                    throw new Error('Could not load Sustainability targets. Please refresh and try again.');
                }
                setSustainabilityAggregation(programmeResponse.inputsAggregation);
                setSustainabilityTargets(targetsResponse.targets);
            })
            .catch((loadError: any) => {
                setSustainabilityError(loadError?.message || 'Could not load Sustainability data.');
            })
            .finally(() => setSustainabilityLoading(false));
    };

    const openTargetEditor = (metric: SustainabilityMetricKey) => {
        const target = effectiveTarget(metric);
        setEditingTarget(metric);
        setEditingTargetText(target.text);
        setEditingTargetYear(target.year == null ? '' : String(target.year));
        setError(null);
        setNotice(null);
    };

    const saveTarget = async (event: React.FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        if (!editingTarget) return;
        const trimmedText = editingTargetText.trim();
        const trimmedYear = editingTargetYear.trim();
        const year = trimmedYear ? Number(trimmedYear) : null;
        if (!trimmedText) {
            setError('Target text is required.');
            return;
        }
        if (year !== null && !Number.isFinite(year)) {
            setError('Target year must be a number or empty.');
            return;
        }

        setSavingTarget(true);
        setNotice(null);
        setError(null);
        try {
            const response = await getComplianceData('sustainabilityTargets', {
                target: { metric: editingTarget, text: trimmedText, year },
            }) as SustainabilityTargetsResponse | null;
            if (!response?.targets) throw new Error('Could not update the target.');
            setSustainabilityTargets(response.targets);
            setNotice('Target updated.');
            setEditingTarget(null);
        } catch (saveError: any) {
            setError(saveError?.message || 'Could not update the target.');
        } finally {
            setSavingTarget(false);
        }
    };

    const loadListData = useCallback(async () => {
        setLoading(true);
        setError(null);
        try {
            const [programmeResponse, queueResponse] = await Promise.all([
                getComplianceData('listProgrammes'),
                getComplianceData('listValidationQueue'),
            ]);
            if (!programmeResponse?.programmes || !queueResponse?.queue) {
                throw new Error('Could not load compliance data. Please refresh and try again.');
            }
            setProgrammes(programmeResponse.programmes);
            setListDataLoaded(true);
            setQueue(queueResponse.queue);
        } catch (loadError: any) {
            setError(loadError?.message || 'Could not load compliance data.');
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        if (!certificationId) {
            setDetail(null);
            void loadListData();
            return;
        }

        let cancelled = false;
        setLoading(true);
        setError(null);
        setActiveTab('audits');
        getComplianceData('getProgramme', { certificationId })
            .then((response: ProgrammeDetail | null) => {
                if (!response?.programme) throw new Error('Could not load this programme.');
                if (!cancelled) setDetail(response);
            })
            .catch((loadError: any) => {
                if (!cancelled) setError(loadError?.message || 'Could not load this programme.');
            })
            .finally(() => {
                if (!cancelled) setLoading(false);
            });

        return () => { cancelled = true; };
    }, [certificationId, loadListData]);

    const dueAndExpiring = useMemo(() => {
        const now = Date.now();
        const cutoff = now + EXPIRING_WINDOW_DAYS * 24 * 60 * 60 * 1000;
        return programmes
            .filter(programme => programme.effectiveStatus === 'EXPIRED'
                || (programme.effectiveStatus === 'CERTIFIED'
                    && programme.expiryDate >= now
                    && programme.expiryDate <= cutoff))
            .sort((a, b) => a.expiryDate - b.expiryDate);
    }, [programmes]);

    const handleValidate = async (item: QueueItem) => {
        setValidatingId(item.docId);
        setNotice(null);
        try {
            const response = await getComplianceData('validateComplianceRecord', {
                collection: item.collection,
                docId: item.docId,
            });
            if (!response?.success) throw new Error(response?.error || 'Validation failed.');
            setNotice(response.unchanged ? 'This record was already validated.' : 'Record validated.');
            await loadListData();
        } catch (validateError: any) {
            setError(validateError?.message || 'Validation failed.');
        } finally {
            setValidatingId(null);
        }
    };

    const requestValidation = (item: QueueItem) => {
        setConfirmation({
            title: 'Confirm validation',
            message: 'Are you sure you want to validate this record? This cannot be undone.',
            confirmLabel: 'Validate',
            onConfirm: () => { void handleValidate(item); },
        });
    };

    const handlePublish = async () => {
        if (!certificationId) return;
        setPublishing(true);
        setNotice(null);
        setError(null);
        try {
            const response = await getComplianceData('publishProgrammeToBuyers', { certificationId });
            if (!response?.success) throw new Error(response?.error || 'Could not publish this programme.');
            setNotice('Programme published to buyers.');
            try {
                const refreshed = await getComplianceData('getProgramme', { certificationId });
                if (!refreshed?.programme) throw new Error('Could not refresh programme details.');
                setDetail(refreshed);
            } catch (refreshError: any) {
                setError(refreshError?.message || 'Programme was published, but its details could not be refreshed.');
            }
        } catch (publishError: any) {
            setError(publishError?.message || 'Could not publish this programme.');
        } finally {
            setPublishing(false);
        }
    };

    const handlePublishPublic = async () => {
        if (!certificationId) return;
        setPublishingPublic(true);
        setNotice(null);
        setError(null);
        try {
            const response = await getComplianceData('publishProgrammeToPublic', { certificationId });
            if (!response?.success) throw new Error(response?.error || 'Could not publish this programme publicly.');
            setNotice('Programme published to the public claim notice.');
            const refreshed = await getComplianceData('getProgramme', { certificationId });
            if (!refreshed?.programme) throw new Error('Programme was published, but its details could not be refreshed.');
            setDetail(refreshed);
        } catch (publishError: any) {
            setError(publishError?.message || 'Could not publish this programme publicly.');
        } finally {
            setPublishingPublic(false);
        }
    };

    const pageTitle = certificationId ? detail?.programme.certificationName || 'Programme' : 'Compliance';

    return (
        <div className="min-h-screen relative overflow-hidden pt-[40px]">
            <DashboardNavbar />
            <ConfirmDialog
                isOpen={!!confirmation}
                title={confirmation?.title ?? ''}
                message={confirmation?.message ?? ''}
                confirmLabel={confirmation?.confirmLabel ?? 'Confirm'}
                onCancel={() => setConfirmation(null)}
                onConfirm={() => {
                    const action = confirmation?.onConfirm;
                    setConfirmation(null);
                    action?.();
                }}
            />
            <Section className="relative py-8 sm:py-10">
                <div className="mx-auto w-full max-w-7xl px-4 sm:px-6 lg:px-8">
                    <Section className="flex items-center justify-center min-h-[40vh]" animate={false}>
                        {certificationId && detail ? (
                            <div className="max-w-6xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-8 lg:py-12">
                                <motion.div
                                    className="grid grid-cols-1 lg:grid-cols-2 gap-8 lg:gap-12 items-center"
                                    initial="hidden"
                                    animate="visible"
                                    variants={staggerContainer}
                                >
                                    <motion.div className="text-center lg:text-left" variants={fadeIn}>
                                        <Typography variant="subhead" className="uppercase tracking-widest text-primary mb-3">
                                            <FaCertificate className="inline mr-2 text-accent" />
                                            {detail.programme.certificationBody || 'Certification programme'}
                                            {detail.programme.scope ? ` · ${detail.programme.scope}` : ''}
                                        </Typography>
                                        <motion.h1
                                            className="font-display text-3xl md:text-4xl lg:text-5xl text-text-dark mb-4 leading-tight"
                                            variants={fadeIn}
                                            style={{ letterSpacing: '-0.03em' }}
                                        >
                                            {pageTitle}
                                        </motion.h1>
                                        <Typography variant="lead" className="text-text-dark mb-6 text-base lg:text-lg max-w-lg mx-auto lg:mx-0">
                                            {detail.programme.certificationBody || 'Certification programme'}
                                            {detail.programme.scope ? ` · ${detail.programme.scope}` : ''}
                                        </Typography>
                                        <div className="flex flex-wrap justify-center lg:justify-start gap-2 mb-2">
                                            <span className="inline-flex items-center gap-1.5 px-3 py-1 bg-primary/10 text-primary text-xs rounded-full font-medium">
                                                <FaCheckCircle /> {formatStatus(detail.programme.effectiveStatus)}
                                            </span>
                                            <span className="inline-flex items-center gap-1.5 px-3 py-1 bg-accent/10 text-accent text-xs rounded-full font-medium">
                                                <FaCertificate /> Certification programme
                                            </span>
                                        </div>
                                    </motion.div>

                                    <motion.div className="w-full max-w-md mx-auto lg:ml-auto" variants={fadeIn} transition={{ delay: 0.2 }}>
                                        <GlassCard className="p-6">
                                            <div className="relative z-10">
                                                <div className="flex justify-between items-center mb-6">
                                                    <Typography variant="h4" className="text-primary font-bold">Programme at a glance</Typography>
                                                    <FaCertificate className="text-accent/50 text-xl" />
                                                </div>
                                                <dl className="space-y-4 text-sm">
                                                    <div className="flex justify-between gap-4"><dt className="text-gray-500">Effective status</dt><dd><StatusPill status={detail.programme.effectiveStatus} /></dd></div>
                                                    <div className="flex justify-between gap-4"><dt className="text-gray-500">Certification body</dt><dd className="text-right font-medium text-gray-800">{detail.programme.certificationBody || '—'}</dd></div>
                                                    <div className="flex justify-between gap-4"><dt className="text-gray-500">Scope</dt><dd className="text-right font-medium text-gray-800">{detail.programme.scope || '—'}</dd></div>
                                                    <div className="flex justify-between gap-4"><dt className="text-gray-500">Expiry date</dt><dd className="text-right font-medium text-gray-800">{formatDate(detail.programme.expiryDate)}</dd></div>
                                                </dl>
                                            </div>
                                        </GlassCard>
                                    </motion.div>
                                </motion.div>
                            </div>
                        ) : view === 'sustainability' ? (
                            <div className="max-w-6xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-8 lg:py-12">
                                <motion.div
                                    className="grid grid-cols-1 lg:grid-cols-2 gap-8 lg:gap-12 items-center"
                                    initial="hidden"
                                    animate="visible"
                                    variants={staggerContainer}
                                >
                                    <motion.div className="text-center lg:text-left" variants={fadeIn}>
                                        <Typography variant="subhead" className="uppercase tracking-widest text-primary mb-3">
                                            <FaLeaf className="inline mr-2 text-accent" />
                                            Sustainability
                                        </Typography>
                                        <motion.h1
                                            className="font-display text-3xl md:text-4xl lg:text-5xl text-text-dark mb-4 leading-tight"
                                            variants={fadeIn}
                                            style={{ letterSpacing: '-0.03em' }}
                                        >
                                            Measuring What Matters
                                        </motion.h1>
                                        <Typography variant="lead" className="text-text-dark mb-6 text-base lg:text-lg max-w-lg mx-auto lg:mx-0">
                                            How AfriNuts manages its farm and its processing — tracked honestly, against the goals it has set for itself.
                                        </Typography>
                                        <div className="flex flex-wrap justify-center lg:justify-start gap-2 mb-2">
                                            <span className="inline-flex items-center gap-1.5 px-3 py-1 bg-primary/10 text-primary text-xs rounded-full font-medium">
                                                <FaChartBar /> Measured from records
                                            </span>
                                            <span className="inline-flex items-center gap-1.5 px-3 py-1 bg-accent/10 text-accent text-xs rounded-full font-medium">
                                                <FaCheckCircle /> Targets are intentions
                                            </span>
                                        </div>
                                    </motion.div>

                                    <motion.div className="w-full max-w-md mx-auto lg:ml-auto" variants={fadeIn} transition={{ delay: 0.2 }}>
                                        <div className="group relative bg-gradient-to-br from-primary/5 to-accent/5 border-2 border-primary/20 transition-all duration-500 rounded-2xl shadow-xl p-6 transform-gpu overflow-hidden">
                                            <div className="absolute inset-0 rounded-2xl border-2 border-white/20 transform-gpu translate-z-[-6px]" />
                                            <div className="absolute inset-0 rounded-2xl bg-gradient-to-b from-white/15 to-transparent opacity-40" />
                                            <div className="absolute inset-0 rounded-2xl shadow-[inset_0_2px_12px_rgba(0,0,0,0.08)]" />

                                            <div className="relative z-10">
                                                <div className="flex justify-between items-center mb-6">
                                                    <Typography variant="h4" className="text-primary font-bold">A measured path</Typography>
                                                    <FaHistory className="text-accent/50 text-xl" />
                                                </div>
                                                <div className="space-y-4">
                                                    {[
                                                        { icon: FaClipboardList, title: 'Record real inputs', desc: 'Log organic inputs per application' },
                                                        { icon: FaChartBar, title: 'Measure from records', desc: 'Show recorded liquid and solid totals' },
                                                        { icon: FaCheckCircle, title: 'Set clear intentions', desc: 'Targets are goals, not measurements' },
                                                        { icon: FaLeaf, title: 'Expand as data grows', desc: 'Add other metrics when their records exist' },
                                                    ].map((step, i, arr) => (
                                                        <div key={step.title} className="flex gap-4 relative">
                                                            {i < arr.length - 1 && <div className="absolute left-[15px] top-[32px] bottom-[-16px] w-0.5 bg-primary/20" />}
                                                            <div className="flex-shrink-0 w-8 h-8 rounded-full bg-primary/10 flex items-center justify-center relative z-10 border border-primary/20">
                                                                <step.icon className="text-primary text-xs" />
                                                            </div>
                                                            <div className="pb-1">
                                                                <div className="text-sm font-semibold text-gray-800">{step.title}</div>
                                                                <div className="text-xs text-gray-500 mt-0.5">{step.desc}</div>
                                                            </div>
                                                        </div>
                                                    ))}
                                                </div>
                                                <div className="mt-6 pt-4 border-t border-gray-200/50 text-center">
                                                    <p className="text-[10px] text-gray-500 uppercase tracking-wider">Measured from records, never estimated</p>
                                                </div>
                                            </div>
                                        </div>
                                    </motion.div>
                                </motion.div>
                            </div>
                        ) : (
                            <div className="max-w-6xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-8 lg:py-12">
                            <motion.div className="grid grid-cols-1 lg:grid-cols-2 gap-8 lg:gap-12 items-center" initial="hidden" animate="visible" variants={staggerContainer}>
                                <motion.div className="text-center lg:text-left" variants={fadeIn}>
                                <motion.div className="text-center lg:text-left" variants={fadeIn}>
                                    <Typography variant="subhead" className="uppercase tracking-widest text-primary mb-4">
                                        <FaCertificate className="inline mr-3 text-accent" />Certification Programmes
                                    </Typography>
                                </motion.div>
                                <motion.h1 className="font-display text-3xl md:text-4xl lg:text-5xl text-text-dark mb-4 leading-tight" variants={fadeIn} style={{ letterSpacing: '-0.03em' }}>
                                    {pageTitle}
                                </motion.h1>
                                <motion.div variants={fadeIn}>
                                    <Typography variant="lead" className="text-text-dark mb-6 text-base lg:text-lg max-w-lg mx-auto lg:mx-0">
                                        Certification programmes, the validation queue, and expiring certificates.
                                    </Typography>
                                </motion.div>
                                <div className="flex flex-wrap justify-center lg:justify-start gap-2 mb-2">
                                    <span className="inline-flex items-center gap-1.5 px-3 py-1 bg-primary/10 text-primary text-xs rounded-full font-medium"><FaCertificate aria-hidden="true" />Certification</span>
                                    <span className="inline-flex items-center gap-1.5 px-3 py-1 bg-accent/10 text-accent text-xs rounded-full font-medium"><FaCheckCircle aria-hidden="true" />Live data</span>
                                </div>
                                </motion.div>
                                <motion.div className="mx-auto w-full max-w-md lg:ml-auto" variants={fadeIn}>
                                    <GlassCard>
                                        <div className="mb-5 flex items-center justify-between gap-4"><h2 className="text-2xl font-semibold text-text-dark">Compliance at a glance</h2><FaCertificate className="text-xl text-accent/70" aria-hidden="true" /></div>
                                        <div className="space-y-3">{[
                                            { label: 'Programmes', value: programmes.length },
                                            { label: 'Awaiting validation', value: queue.length },
                                            { label: 'Expiring soon', value: dueAndExpiring.length },
                                        ].map(item => <div key={item.label} className="flex items-center justify-between gap-4 border-b border-gray-200/60 pb-3 last:border-b-0 last:pb-0"><span className="text-sm text-gray-600">{item.label}</span><span className="text-lg font-semibold text-text-dark">{listDataLoaded ? item.value : '—'}</span></div>)}</div>
                                    </GlassCard>
                                </motion.div>
                            </motion.div>
                            </div>
                        )}
                    </Section>

                    {!certificationId && (
                        <div className="mb-5 flex gap-2 border-b border-gray-200">
                            <button onClick={() => selectView('compliance')} className={`px-4 py-3 text-sm font-semibold ${view === 'compliance' ? 'border-b-2 border-primary text-primary' : 'text-gray-500'}`}>Compliance</button>
                            <button onClick={() => selectView('sustainability')} className={`px-4 py-3 text-sm font-semibold ${view === 'sustainability' ? 'border-b-2 border-primary text-primary' : 'text-gray-500'}`}>Sustainability</button>
                        </div>
                    )}

                    {certificationId && (
                        <button
                            onClick={() => navigate('/dashboard/compliance')}
                            className="mb-4 inline-flex items-center gap-2 text-sm font-semibold text-primary hover:text-accent"
                        >
                            <FaArrowLeft /> Back to Compliance
                        </button>
                    )}

                    {notice && <div role="status" className="mb-4 rounded-xl border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-800">{notice}</div>}
                    {error && <div role="alert" className="mb-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">{error}</div>}

                    {certificationId ? (
                        loading ? (
                            <div className="flex min-h-[35vh] items-center justify-center">
                                <div className="h-10 w-10 animate-spin rounded-full border-b-2 border-primary" />
                            </div>
                        ) : detail ? (
                            <ProgrammePage detail={detail} activeTab={activeTab} setActiveTab={setActiveTab} canPublish={canPublish} onPublish={() => void handlePublish()} publishing={publishing} onPublishPublic={() => void handlePublishPublic()} publishingPublic={publishingPublic} />
                        ) : <EmptyState>Programme details are unavailable.</EmptyState>
                    ) : view === 'sustainability' ? (
                        <SustainabilityView
                            aggregation={sustainabilityAggregation}
                            loading={sustainabilityLoading}
                            error={sustainabilityError}
                            targets={sustainabilityTargets}
                            canEditTargets={canEditTargets}
                            onEditTarget={openTargetEditor}
                        />
                    ) : loading ? (
                        <div className="flex min-h-[35vh] items-center justify-center">
                            <div className="h-10 w-10 animate-spin rounded-full border-b-2 border-primary" />
                        </div>
                    ) : (
                        <>
                            <motion.div className="mb-6 grid grid-cols-1 gap-4 sm:grid-cols-3" initial="hidden" whileInView="visible" viewport={{ once: true }} variants={staggerContainer}>
                                <motion.div variants={fadeIn} transition={{ delay: 0 }}><InfoCard icon={FaCertificate} iconColor="text-primary" showInfoBadge={false} title={programmes.length} subtitle="Programmes" className="min-h-0" /></motion.div>
                                <motion.div variants={fadeIn} transition={{ delay: 0.05 }}><InfoCard icon={FaClipboardCheck} iconColor="text-accent" showInfoBadge={false} title={queue.length} subtitle="Awaiting validation" className="min-h-0" /></motion.div>
                                <motion.div variants={fadeIn} transition={{ delay: 0.1 }}><InfoCard icon={FaExclamationTriangle} iconColor="text-amber-600" showInfoBadge={false} title={dueAndExpiring.length} subtitle="Expiring soon" className="min-h-0" /></motion.div>
                            </motion.div>

                            <div className="space-y-5">
                                <GlassCard>
                                    <div className="flex items-start gap-3 mb-4"><FaCertificate className="text-accent text-xl mt-1" /><div><h2 className="text-lg font-semibold text-text-dark">Programmes</h2><p className="text-xs text-gray-500">Open a programme to review its status, records, and history.</p></div></div>
                                    {programmes.length === 0 ? <EmptyState>No certification programmes found.</EmptyState> : (
                                        <div className="overflow-x-auto">
                                            <table className="w-full min-w-[720px] text-left text-sm">
                                                <thead>
                                                <tr className="border-b border-gray-200 text-xs uppercase tracking-wide text-gray-500">
                                                    <th className="py-3 pr-4">Programme</th><th className="py-3 pr-4">Body</th>
                                                    <th className="py-3 pr-4">Scope</th><th className="py-3 pr-4">Status</th>
                                                    <th className="py-3 pr-4">Target</th><th className="py-3">Expiry</th>
                                                </tr>
                                                </thead>
                                                <tbody>
                                                {programmes.map(programme => (
                                                    <tr key={programme.certificationId} className="border-b border-gray-100 last:border-0 hover:bg-white/30">
                                                        <td className="py-3 pr-4">
                                                            <Link className="font-semibold text-primary hover:underline" to={`/dashboard/compliance/${encodeURIComponent(programme.certificationId)}`}>
                                                                {programme.certificationName || programme.certificationId}
                                                            </Link>
                                                            <div className="text-xs text-gray-500">{programme.certificationId}</div>
                                                        </td>
                                                        <td className="py-3 pr-4">{programme.certificationBody || '—'}</td>
                                                        <td className="py-3 pr-4">{programme.scope || '—'}</td>
                                                        <td className="py-3 pr-4"><StatusPill status={programme.effectiveStatus} /></td>
                                                        <td className="py-3 pr-4">{formatDate(programme.targetDate)}</td>
                                                        <td className="py-3">{formatDate(programme.expiryDate)}</td>
                                                    </tr>
                                                ))}
                                                </tbody>
                                            </table>
                                        </div>
                                    )}
                                </GlassCard>

                                <GlassCard>
                                    <div className="flex items-start gap-3 mb-4"><FaClipboardCheck className="text-accent text-xl mt-1" /><div><h2 className="text-lg font-semibold text-text-dark">Validation queue</h2><p className="text-xs text-gray-500">Internal audits, inspections and verifications waiting for validation.</p></div></div>
                                    {queue.length === 0 ? <EmptyState>Queue clear — nothing awaiting validation.</EmptyState> : (
                                        <div className="overflow-x-auto">
                                            <table className="w-full min-w-[650px] text-left text-sm">
                                                <thead><tr className="border-b border-gray-200 text-xs uppercase tracking-wide text-gray-500">
                                                    <th className="py-3 pr-4">Record</th><th className="py-3 pr-4">Type</th><th className="py-3 pr-4">Result</th><th className="py-3 pr-4">Date</th><th className="py-3">Action</th>
                                                </tr></thead>
                                                <tbody>{queue.map(item => (
                                                    <tr key={`${item.collection}:${item.docId}`} className="border-b border-gray-100 last:border-0">
                                                        <td className="py-3 pr-4"><Link className="font-semibold text-primary hover:underline" to={`/dashboard/compliance/${encodeURIComponent(item.certificationId)}`}>{item.recordId}</Link><div className="text-xs text-gray-500">{item.certificationName || item.certificationId}</div></td>
                                                        <td className="py-3 pr-4">{item.recordType}</td>
                                                        <td className="py-3 pr-4">{item.result ? <StatusPill status={item.result} /> : '—'}</td>
                                                        <td className="py-3 pr-4">{formatDate(item.date)}</td>
                                                        <td className="py-3">{canValidate && <button disabled={validatingId === item.docId} onClick={() => requestValidation(item)} className="rounded-lg bg-primary px-3 py-2 text-xs font-semibold text-white hover:bg-accent disabled:cursor-wait disabled:opacity-60">{validatingId === item.docId ? 'Validating…' : 'Validate'}</button>}</td>
                                                    </tr>
                                                ))}</tbody>
                                            </table>
                                        </div>
                                    )}
                                </GlassCard>

                                <GlassCard>
                                    <div className="flex items-start gap-3 mb-4"><FaExclamationTriangle className="text-accent text-xl mt-1" /><div><h2 className="text-lg font-semibold text-text-dark">Due &amp; expiring</h2><p className="text-xs text-gray-500">Certified programmes expiring within {EXPIRING_WINDOW_DAYS} days, plus expired programmes.</p></div></div>
                                    {dueAndExpiring.length === 0 ? <EmptyState>No programmes expiring in the next {EXPIRING_WINDOW_DAYS} days.</EmptyState> : (
                                        <div className="space-y-2">{dueAndExpiring.map(programme => (
                                            <Link key={programme.certificationId} to={`/dashboard/compliance/${encodeURIComponent(programme.certificationId)}`} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-primary/10 bg-white/40 px-4 py-3 hover:bg-white/70">
                                                <span><strong className="text-primary">{programme.certificationName || programme.certificationId}</strong><span className="ml-2 text-xs text-gray-500">{programme.certificationBody}</span></span>
                                                <span className="flex items-center gap-3"><StatusPill status={programme.effectiveStatus} /><span className="text-sm text-gray-600">{formatDate(programme.expiryDate)}</span></span>
                                            </Link>
                                        ))}</div>
                                    )}
                                </GlassCard>
                            </div>
                        </>
                    )}

                    {editingTarget && (
                        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/50 p-4" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget && !savingTarget) setEditingTarget(null); }}>
                            <form onSubmit={event => void saveTarget(event)} role="dialog" aria-modal="true" aria-labelledby="target-dialog-title" className="w-full max-w-lg rounded-2xl bg-white p-6 shadow-2xl">
                                <h2 id="target-dialog-title" className="mb-5 font-display text-2xl text-text-dark">Edit target</h2>
                                <div className="space-y-4">
                                    <label className="block text-sm font-semibold text-text-dark">
                                        Target
                                        <input type="text" value={editingTargetText} onChange={event => setEditingTargetText(event.target.value)} className="mt-2 w-full rounded-xl border border-gray-300 bg-white px-3 py-2 font-normal text-gray-800 focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20" required />
                                    </label>
                                    <label className="block text-sm font-semibold text-text-dark">
                                        Target year
                                        <input type="number" value={editingTargetYear} onChange={event => setEditingTargetYear(event.target.value)} className="mt-2 w-full rounded-xl border border-gray-300 bg-white px-3 py-2 font-normal text-gray-800 focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20" />
                                    </label>
                                </div>
                                <div className="mt-6 flex justify-end gap-3">
                                    <button type="button" onClick={() => setEditingTarget(null)} disabled={savingTarget} className="rounded-xl border border-gray-300 px-4 py-2 text-sm font-semibold text-gray-700 hover:bg-gray-50 disabled:opacity-60">Cancel</button>
                                    <button type="submit" disabled={savingTarget} className="rounded-xl bg-primary px-4 py-2 text-sm font-semibold text-white hover:bg-primary/90 disabled:cursor-wait disabled:opacity-60">{savingTarget ? 'Saving…' : 'Save'}</button>
                                </div>
                            </form>
                        </div>
                    )}
                </div>
            </Section>
        </div>
    );
};

function ProgrammePage({
                           detail,
                           activeTab,
                           setActiveTab,
                           canPublish,
                           onPublish,
                           publishing,
                           onPublishPublic,
                           publishingPublic,
                       }: {
    detail: ProgrammeDetail;
    activeTab: 'audits' | 'inspections' | 'verifications' | 'documents' | 'inputs' | 'history';
    setActiveTab: (tab: 'audits' | 'inspections' | 'verifications' | 'documents' | 'inputs' | 'history') => void;
    canPublish: boolean;
    onPublish: () => void;
    publishing: boolean;
    onPublishPublic: () => void;
    publishingPublic: boolean;
}) {
    const programme = detail.programme;
    const currentCertificate = detail.documents
        .filter(document => String(document.documentType || '').toUpperCase() === 'CERTIFICATE' && Number(document.issueDate) > 0)
        .sort((a, b) => Number(b.issueDate) - Number(a.issueDate))[0];
    const showPublishButton = canPublish
        && programme.effectiveStatus === 'CERTIFIED'
        && currentCertificate
        && programme.buyerPublishedCertificateId !== currentCertificate.documentId;
    const showPublicPublishButton = canPublish
        && programme.effectiveStatus === 'CERTIFIED'
        && currentCertificate
        && programme.publicPublishedCertificateId !== currentCertificate.documentId;
    const tabs = [
        ['audits', 'Audits', FaClipboardCheck],
        ['inspections', 'Compliance inspections', FaClipboardList],
        ['verifications', 'Verifications', FaCheckCircle],
        ['documents', 'Documents', FaFileAlt],
        ['inputs', 'Inputs', FaLeaf],
        ['history', 'Status history', FaHistory],
    ] as const;
    const history = [...(programme.statusHistory || [])].sort((a, b) => Number(b.date ?? 0) - Number(a.date ?? 0));

    return (
        <div className="space-y-5">
            <GlassCard>
                <dl className="grid grid-cols-1 gap-x-8 gap-y-3 text-sm sm:grid-cols-[160px_1fr]">
                    <dt className="text-gray-500">Effective status</dt><dd className="font-medium"><StatusPill status={programme.effectiveStatus} />{programme.effectiveStatus !== programme.status && <span className="ml-2 text-xs text-gray-500">Stored status: {formatStatus(programme.status)}</span>}</dd>
                    <dt className="text-gray-500">Body</dt><dd>{programme.certificationBody || '—'}</dd>
                    <dt className="text-gray-500">Scope</dt><dd>{programme.scope || '—'}</dd>
                    <dt className="text-gray-500">Standards</dt><dd>{programme.applicableStandards?.length ? programme.applicableStandards.map(item => typeof item === 'string' ? item : item?.name || JSON.stringify(item)).join(' · ') : '—'}</dd>
                    <dt className="text-gray-500">Target date</dt><dd>{formatDate(programme.targetDate)}</dd>
                    <dt className="text-gray-500">Approval date</dt><dd>{formatDate(programme.approvalDate)}</dd>
                    <dt className="text-gray-500">Expiry date</dt><dd>{formatDate(programme.expiryDate)}</dd>
                </dl>
                {(showPublishButton || showPublicPublishButton) && <div className="mt-5 flex flex-wrap gap-3">
                    {showPublishButton && (
                        <button
                            onClick={onPublish}
                            disabled={publishing}
                            className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-white hover:bg-accent disabled:cursor-wait disabled:opacity-60"
                        >
                            <FaCertificate />{publishing ? 'Publishing…' : 'Publish to buyers'}
                        </button>
                    )}
                    {showPublicPublishButton && <button onClick={onPublishPublic} disabled={publishingPublic} className="inline-flex items-center gap-2 rounded-lg border border-primary px-4 py-2 text-sm font-semibold text-primary hover:bg-primary/5 disabled:cursor-wait disabled:opacity-60"><FaCertificate />{publishingPublic ? 'Publishing…' : 'Publish to public'}</button>}
                </div>}
                <p className="mt-4 rounded-xl bg-white/40 p-3 text-xs text-gray-600">Effective expiry is derived at read time: a certified programme past its expiry date displays as expired without changing its stored status.</p>
            </GlassCard>

            <div className="flex flex-wrap gap-2" role="tablist" aria-label="Programme records">
                {tabs.map(([key, label, Icon]) => (
                    <button key={key} role="tab" aria-selected={activeTab === key} onClick={() => setActiveTab(key)} className={`rounded-full border px-4 py-2 text-sm font-medium transition-colors ${activeTab === key ? 'border-primary bg-primary text-white' : 'border-gray-300 bg-white/50 text-gray-700 hover:border-primary'}`}>
                        <Icon className="mr-2 inline" />{label}
                    </button>
                ))}
            </div>

            {activeTab === 'audits' && <GlassCard>
                <div className="flex items-start gap-3 mb-4"><FaClipboardCheck className="text-accent text-xl mt-1" /><div><h2 className="text-lg font-semibold text-text-dark">Audits</h2></div></div>
                {detail.audits.length === 0 ? <EmptyState>No audits recorded.</EmptyState> : <div className="max-h-[65vh] overflow-y-auto pr-2"><div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">{detail.audits.map(audit => (
                    <div key={audit.auditId} className="rounded-xl border border-primary/10 bg-white/30 p-3">
                        <div className="flex flex-wrap items-center justify-between gap-3"><div><h3 className="text-lg font-semibold text-primary">{recordTitle(audit, 'auditId')}</h3><p className="text-sm text-gray-600">{audit.auditType || '—'} · {audit.auditorName || '—'}{audit.auditorBody ? ` · ${audit.auditorBody}` : ''}</p></div><StatusPill status={audit.status || '—'} /></div>
                        <div className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-xs text-gray-500"><span>Date: {formatDate(audit.auditDate)}</span><span>Scope: {audit.scope || '—'}</span><span>Validated: {isValidatedAt(audit.validatedAt) ? formatDate(audit.validatedAt) : '—'}</span>{audit.validatedBy && <span>By: {audit.validatedByName || audit.validatedBy}</span>}</div>
                        {safeFileUrl(audit.reportUrl) && <a className="mt-2 inline-flex items-center gap-1 text-sm text-primary hover:underline" href={safeFileUrl(audit.reportUrl) || undefined} target="_blank" rel="noreferrer">Open audit report <FaExternalLinkAlt size={11} /></a>}
                        {audit.findings?.length > 0 && <div className="mt-3 space-y-2">{audit.findings.map((finding: any, index: number) => <Finding key={`${audit.auditId}-finding-${index}`} title={finding.finding} action={finding.correctiveAction} status={finding.status} assignedTo={finding.assignedTo} dueDate={finding.dueDate} />)}</div>}
                    </div>
                ))}</div></div>}
            </GlassCard>}

            {activeTab === 'inspections' && <GlassCard>
                <div className="flex items-start gap-3 mb-4"><FaClipboardList className="text-accent text-xl mt-1" /><div><h2 className="text-lg font-semibold text-text-dark">Compliance inspections</h2></div></div>
                {detail.inspections.length === 0 ? <EmptyState>No compliance inspections recorded.</EmptyState> : <div className="space-y-4">{detail.inspections.map(inspection => (
                    <div key={inspection.inspectionId} className="rounded-xl border border-primary/10 bg-white/30 p-4">
                        <div className="flex flex-wrap items-center justify-between gap-3"><div><h3 className="font-semibold text-primary">{recordTitle(inspection, 'inspectionId')}</h3><p className="text-sm text-gray-600">{inspection.inspectorName || '—'}{inspection.inspectorBody ? ` · ${inspection.inspectorBody}` : ''}</p></div><span className="text-sm text-gray-600">{formatDate(inspection.inspectionDate)}</span></div>
                        {inspection.remarks && <p className="mt-2 whitespace-pre-wrap text-sm text-gray-700">{inspection.remarks}</p>}
                        <div className="mt-2 text-xs text-gray-500">Validated: {isValidatedAt(inspection.validatedAt) ? formatDate(inspection.validatedAt) : '—'}{inspection.validatedBy ? ` · by ${inspection.validatedByName || inspection.validatedBy}` : ''}</div>
                        {inspection.correctiveActions?.length > 0 && <div className="mt-3 space-y-2">{inspection.correctiveActions.map((action: any, index: number) => <Finding key={`${inspection.inspectionId}-action-${index}`} title={action.description} action={action.description} status={action.status} assignedTo={action.assignedTo} dueDate={action.dueDate} />)}</div>}
                        {safeFileUrl(inspection.reportUrl) && <a className="mt-2 inline-flex items-center gap-1 text-sm text-primary hover:underline" href={safeFileUrl(inspection.reportUrl) || undefined} target="_blank" rel="noreferrer">Open inspection report <FaExternalLinkAlt size={11} /></a>}
                        {inspection.photos?.length > 0 && <div className="mt-3 flex flex-wrap gap-2">{inspection.photos.map((photo: any, index: number) => { const url = safeFileUrl(typeof photo === 'string' ? photo : photo?.url); return url ? <a key={`${inspection.inspectionId}-photo-${index}`} href={url} target="_blank" rel="noreferrer" className="text-xs text-primary underline">Evidence photo {index + 1}</a> : null; })}</div>}
                    </div>
                ))}</div>}
            </GlassCard>}

            {activeTab === 'verifications' && <GlassCard>
                <div className="flex items-start gap-3 mb-4"><FaCheckCircle className="text-accent text-xl mt-1" /><div><h2 className="text-lg font-semibold text-text-dark">Verifications</h2></div></div>
                {detail.verifications.length === 0 ? <EmptyState>No verifications recorded.</EmptyState> : <div className="overflow-x-auto"><table className="w-full min-w-[600px] text-left text-sm"><thead><tr className="border-b border-gray-200 text-xs uppercase text-gray-500"><th className="py-3 pr-4">Type</th><th className="py-3 pr-4">Date</th><th className="py-3 pr-4">Result</th><th className="py-3 pr-4">Verified by</th><th className="py-3">Validated</th></tr></thead><tbody>{detail.verifications.map(record => <tr key={record.verificationId} className="border-b border-gray-100 last:border-0"><td className="py-3 pr-4">{record.verificationType || '—'}<div className="text-xs text-gray-500">{record.verificationId}</div></td><td className="py-3 pr-4">{formatDate(record.verificationDate)}</td><td className="py-3 pr-4"><StatusPill status={record.status || '—'} /></td><td className="py-3 pr-4">{record.verifiedBy || '—'}</td><td className="py-3">{isValidatedAt(record.validatedAt) ? formatDate(record.validatedAt) : '—'}</td></tr>)}</tbody></table>{detail.verifications.some(record => record.comment || record.evidence?.length) && <div className="mt-4 space-y-3">{detail.verifications.filter(record => record.comment || record.evidence?.length).map(record => <div key={`${record.verificationId}-evidence`} className="rounded-lg bg-white/30 p-3 text-sm"><strong>{record.verificationId}</strong>{record.comment && <p className="mt-1 whitespace-pre-wrap">{record.comment}</p>}{record.evidence?.map((evidence: any, index: number) => <p key={index} className="mt-1 text-xs text-gray-600">{typeof evidence === 'string' ? evidence : evidence?.name || JSON.stringify(evidence)}</p>)}</div>)}</div>}</div>}
            </GlassCard>}

            {activeTab === 'documents' && <GlassCard>
                <div className="flex items-start gap-3 mb-4"><FaFileAlt className="text-accent text-xl mt-1" /><div><h2 className="text-lg font-semibold text-text-dark">Documents</h2></div></div>
                {detail.documents.length === 0 ? <EmptyState>No documents recorded.</EmptyState> : <div className="overflow-x-auto"><table className="w-full min-w-[600px] text-left text-sm"><thead><tr className="border-b border-gray-200 text-xs uppercase text-gray-500"><th className="py-3 pr-4">Document</th><th className="py-3 pr-4">Type</th><th className="py-3 pr-4">Issue date</th><th className="py-3 pr-4">Expiry date</th><th className="py-3">Status</th></tr></thead><tbody>{detail.documents.map(document => { const url = safeFileUrl(document.fileUrl); return <tr key={document.documentId} className="border-b border-gray-100 last:border-0"><td className="py-3 pr-4">{url ? <a href={url} target="_blank" rel="noreferrer" className="font-semibold text-primary hover:underline">{document.documentName || document.documentId} <FaExternalLinkAlt className="inline" size={10} /></a> : document.documentName || document.documentId}</td><td className="py-3 pr-4">{formatStatus(document.documentType || '—')}</td><td className="py-3 pr-4">{formatDate(document.issueDate)}</td><td className="py-3 pr-4">{formatDate(document.expiryDate)}</td><td className="py-3">{document.status ? <StatusPill status={document.status} /> : '—'}</td></tr>; })}</tbody></table></div>}
            </GlassCard>}

            {activeTab === 'inputs' && <GlassCard>
                <div className="flex items-start gap-3 mb-4"><FaLeaf className="text-accent text-xl mt-1" /><div><h2 className="text-lg font-semibold text-text-dark">Inputs</h2></div></div>
                {detail.inputs.length > 0 && <div className="mb-3 rounded-xl border border-primary/10 bg-white/30 p-3">
                    <h3 className="font-semibold text-primary">Organic inputs — totals</h3>
                    <p className="mt-1 text-xs text-gray-500">All time</p>
                    <dl className="mt-3 space-y-2 text-sm">
                        <div className="flex justify-between gap-4"><dt>Neem oil used</dt><dd className="font-medium">{detail.inputsAggregation.neemOilUsedL} L</dd></div>
                        <div className="flex justify-between gap-4"><dt>Organic fertilizer used</dt><dd className="font-medium">{detail.inputsAggregation.organicFertilizerKg} kg</dd></div>
                        <div className="flex justify-between gap-4"><dt>Compost used</dt><dd className="font-medium">{detail.inputsAggregation.compostUsedKg} kg</dd></div>
                        <div className="flex justify-between gap-4"><dt>No chemical inputs</dt><dd className="font-medium">{detail.inputsAggregation.noChemicalInputs ? 'Yes' : 'No'}</dd></div>
                        <div className="flex justify-between gap-4"><dt>Organic compliant</dt><dd className="font-medium">{detail.inputsAggregation.organicCompliance ? 'Yes' : 'No'}</dd></div>
                    </dl>
                </div>}
                {detail.inputs.length === 0 ? <EmptyState>No inputs recorded.</EmptyState> : <div className="max-h-[65vh] overflow-y-auto pr-2"><div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">{detail.inputs.map(input => {
                    const inputTypeLabels: Record<string, string> = {
                        FERTILIZER: 'Fertilizer',
                        PESTICIDE: 'Pesticide',
                        SOIL_AMENDMENT: 'Soil Amendment',
                        SEED: 'Seed',
                        WATER_TREATMENT: 'Water Treatment',
                    };
                    const type = String(input.inputType || '');
                    const sourceUrl = safeFileUrl(input.inputSource);
                    const documentUrl = safeFileUrl(input.documentUrl);
                    const quantity = `${input.quantity ?? 0} ${input.unit || ''}`.trim();
                    return <div key={input.inputId} className="rounded-xl border border-primary/10 bg-white/30 p-3">
                        <div className="flex flex-wrap items-start justify-between gap-3">
                            <div>
                                <h3 className="text-base font-semibold text-primary">{input.inputName || '—'}</h3>
                                <p className="text-xs text-gray-500">{input.inputId}</p>
                                <p className="mt-1 text-sm text-gray-600">{inputTypeLabels[type] || type || '—'} · {quantity} · {input.blockId || 'Farm-wide'}</p>
                            </div>
                            <span className={`inline-flex rounded-full px-2.5 py-1 text-xs font-semibold ${input.certificationCompliance ? 'bg-green-100 text-green-800' : 'bg-red-100 text-red-800'}`}>
                                {input.certificationCompliance ? 'Compliant' : 'Not compliant'}
                            </span>
                        </div>
                        <div className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-xs text-gray-500">
                            <span>Date: {formatDate(input.applicationDate)}</span>
                            <span>Applied by: {input.operatorId || '—'}</span>
                            <span>Source: {sourceUrl ? <a className="text-primary hover:underline" href={sourceUrl} target="_blank" rel="noreferrer">Open source <FaExternalLinkAlt className="inline" size={10} /></a> : input.inputSource || '—'}</span>
                            <span>Approved: {formatDate(input.approvalDate)}</span>
                        </div>
                        {documentUrl && <a className="mt-2 inline-flex items-center gap-1 text-sm text-primary hover:underline" href={documentUrl} target="_blank" rel="noreferrer">Open documentation <FaExternalLinkAlt size={11} /></a>}
                    </div>;
                })}</div></div>}
            </GlassCard>}

            {activeTab === 'history' && <GlassCard>
                <div className="flex items-start gap-3 mb-4"><FaHistory className="text-accent text-xl mt-1" /><div><h2 className="text-lg font-semibold text-text-dark">Status history</h2></div></div>
                {history.length === 0 ? <EmptyState>No status changes recorded.</EmptyState> : <div className="space-y-3">{history.map((event: any, index: number) => <div key={`${event.date || 'event'}-${index}`} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-primary/10 bg-white/30 px-4 py-3"><div className="flex flex-wrap items-center gap-2"><StatusPill status={event.fromStatus || '—'} /><span className="text-gray-400">→</span><StatusPill status={event.toStatus || '—'} /></div><div className="text-right text-xs text-gray-600"><div>{formatDate(event.date)}</div><div>{event.actor || '—'}{event.documentId ? ` · ${event.documentId}` : ''}</div></div></div>)}</div>}
            </GlassCard>}
        </div>
    );
}

function isValidatedAt(value: unknown): boolean {
    const timestamp = Number(value);
    return Number.isFinite(timestamp) && timestamp > 0;
}

function Finding({ title, action, status, assignedTo, dueDate }: { title?: string; action?: string; status?: string; assignedTo?: string; dueDate?: number }) {
    return (
        <div className="flex flex-wrap items-start justify-between gap-3 rounded-xl bg-primary/5 p-3 text-sm">
            <div className="min-w-[220px] flex-1"><strong>{title || 'Finding'}</strong>{action && action !== title && <p className="mt-1 text-gray-600">Action: {action}</p>}<p className="mt-1 text-xs text-gray-500">{assignedTo ? `Assigned to ${assignedTo} · ` : ''}Due {formatDate(dueDate)}</p></div>
            <StatusPill status={status || 'OPEN'} />
        </div>
    );
}

export default Compliance;
