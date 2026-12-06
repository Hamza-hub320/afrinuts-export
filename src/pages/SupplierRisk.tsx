import React, { useEffect, useState, useMemo } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { useNavigate } from 'react-router-dom';
import {
    FaExclamationTriangle, FaSearch, FaCheckCircle, FaTimes,
    FaShieldAlt, FaClipboardCheck, FaBalanceScale, FaHistory,
    FaArrowDown, FaArrowUp, FaChevronLeft, FaFileAlt
} from 'react-icons/fa';
import { Typography } from '@/components/Typography/Typography';
import { InfoCard } from '@/components/InfoCard/InfoCard';
import DashboardNavbar from '@/components/DashboardNavbar/DashboardNavbar';
import ConfirmDialog, { type ConfirmDialogProps } from '@/components/ConfirmDialog';
import Section from '@/components/Section/Section';
import { fadeIn, staggerContainer } from '@/utils/animations';
import { getSupplierData } from '../services/api';
import { computeTrustScore, TrustResult } from '@/utils/trustScore';
import { GiFarmer } from 'react-icons/gi';
import { useAuth } from '@/contexts/AuthContext';

interface Supplier {
    id: string;
    firestoreId?: string;
    name: string;
    type: string;
    status: string;
    isActive: boolean;
    yearsFarming?: number;
    [key: string]: any;
}

type SeverityFilter = 'all' | 'critical' | 'high' | 'medium' | 'low';
type SortMode = 'severity' | 'trust_asc' | 'trust_desc' | 'name_asc' | 'flags_desc';
type PendingConfirmation = Pick<ConfirmDialogProps, 'title' | 'message' | 'confirmLabel' | 'onConfirm'>;

const PAGE_SIZE = 4;

const severityOf = (trust: TrustResult): 'critical' | 'high' | 'medium' | 'low' => {
    if (trust.hasCriticalViolation) return 'critical';
    if ((trust.overall ?? 100) < 40) return 'high';
    if ((trust.overall ?? 100) < 60) return 'medium';
    return 'low';
};

const severityColor = (sev: SeverityFilter): string =>
    sev === 'critical' ? 'bg-red-600' :
        sev === 'high' ? 'bg-orange-500' :
            sev === 'medium' ? 'bg-amber-500' : 'bg-blue-500';

const SupplierRisk: React.FC = () => {
    const navigate = useNavigate();
    const { user } = useAuth();
    const [suppliers, setSuppliers] = useState<any[]>([]);
    const [batchesBySupplier, setBatchesBySupplier] = useState<Record<string, any[]>>({});
    const [commitmentsBySupplier, setCommitmentsBySupplier] = useState<Record<string, any[]>>({});
    const [inspectionsBySupplier, setInspectionsBySupplier] = useState<Record<string, any[]>>({});
    const [pendingCommitments, setPendingCommitments] = useState<any[]>([]);
    const [pendingInspections, setPendingInspections] = useState<any[]>([]);
    const [openDisputes, setOpenDisputes] = useState<any[]>([]);
    const [loading, setLoading] = useState(true);
    const [correctedValues, setCorrectedValues] = useState<Record<string, string>>({});
    const [inspectionTasks, setInspectionTasks] = useState<any[]>([]);


    const [searchQuery, setSearchQuery] = useState('');
    const [severityFilter, setSeverityFilter] = useState<SeverityFilter>('all');
    const [sortMode, setSortMode] = useState<SortMode>('trust_asc');
    const [page, setPage] = useState(1);

    const [selectedSupplierId, setSelectedSupplierId] = useState<string | null>(null);
    const [actionLoading, setActionLoading] = useState(false);
    const [confirmation, setConfirmation] = useState<PendingConfirmation | null>(null);

    const fetchAll = async () => {
        try {
            const [data, disputesRes, inspectionTasksRes] = await Promise.allSettled([
                getSupplierData('getSuppliersWithTrust'),
                getSupplierData('getOpenDisputes'),
                getSupplierData('getInspectionActions', { farmId: '1' }),
            ]);

            if (data.status === 'fulfilled' && data.value) {
                setSuppliers(data.value.suppliers || []);
                setBatchesBySupplier(data.value.batchesBySupplier || {});
                setCommitmentsBySupplier(data.value.commitmentsBySupplier || {});
                setInspectionsBySupplier(data.value.inspectionsBySupplier || {});
                setPendingCommitments(data.value.pendingCommitments || []);
                setPendingInspections(data.value.pendingInspections || []);
            }
            if (disputesRes.status === 'fulfilled' && disputesRes.value) {
                setOpenDisputes(disputesRes.value.disputes || []);
            }
            if (inspectionTasksRes.status === 'fulfilled' && inspectionTasksRes.value) {
                setInspectionTasks(inspectionTasksRes.value.actions || []);
            }
        } catch (error) {
            console.error('Error fetching risk data:', error);
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => { fetchAll(); }, []);

    const trustBySupplier = useMemo(() => {
        const map: Record<string, TrustResult> = {};
        suppliers.forEach(s => {
            map[s.id] = computeTrustScore({
                supplier: { ...s, isActive: s.isActive ?? s.status === 'ACTIVE' },
                batches: batchesBySupplier[s.id] || [],
                commitments: commitmentsBySupplier[s.id] || [],
                inspections: inspectionsBySupplier[s.id] || [],
            });
        });
        return map;
    }, [suppliers, batchesBySupplier, commitmentsBySupplier, inspectionsBySupplier]);

    const counts = useMemo(() => {
        const c = { critical: 0, high: 0, medium: 0, low: 0 };
        suppliers.forEach(s => {
            const t = trustBySupplier[s.id];
            if (t && (t.flags.length > 0 || t.hasCriticalViolation)) {
                const sev = severityOf(t);
                c[sev]++;
            }
        });
        return c;
    }, [suppliers, trustBySupplier]);

    const filtered = useMemo(() => {
        const q = searchQuery.toLowerCase();
        return suppliers
            .map(s => ({ supplier: s, trust: trustBySupplier[s.id] }))
            .filter(x => x.trust && (x.trust.flags.length > 0 || x.trust.hasCriticalViolation))
            .filter(x => {
                if (severityFilter !== 'all' && severityOf(x.trust) !== severityFilter) return false;
                if (q && !x.supplier.name.toLowerCase().includes(q)) return false;
                return true;
            })
            .sort((a, b) => {
                const sevOrder = { critical: 0, high: 1, medium: 2, low: 3 };
                if (sortMode === 'severity') {
                    const sevA = sevOrder[severityOf(a.trust)];
                    const sevB = sevOrder[severityOf(b.trust)];
                    if (sevA !== sevB) return sevA - sevB;
                    return (a.trust.overall ?? 100) - (b.trust.overall ?? 100);
                }
                if (sortMode === 'trust_asc') return (a.trust.overall ?? 100) - (b.trust.overall ?? 100);
                if (sortMode === 'trust_desc') return (b.trust.overall ?? 0) - (a.trust.overall ?? 0);
                if (sortMode === 'flags_desc') return b.trust.flagDetails.length - a.trust.flagDetails.length;
                return a.supplier.name.localeCompare(b.supplier.name);
            });
    }, [suppliers, trustBySupplier, severityFilter, searchQuery, sortMode]);

    const totalPages = Math.ceil(filtered.length / PAGE_SIZE);
    const paginated = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
    useEffect(() => { setPage(1); }, [severityFilter, searchQuery, sortMode]);

    // Selected supplier workspace
    const selected = selectedSupplierId
        ? suppliers.find(s => String(s.id) === selectedSupplierId) || null
        : null;
    const selectedTrust = selectedSupplierId ? trustBySupplier[selectedSupplierId] : null;
    const selectedBatches = selectedSupplierId ? batchesBySupplier[selectedSupplierId] || [] : [];
    const selectedPendingCommitments = selectedSupplierId
        ? pendingCommitments.filter((c: any) => String(c.supplierId) === selectedSupplierId)
        : [];
    const selectedPendingInspections = selectedSupplierId
        ? pendingInspections.filter((i: any) => String(i.supplierId) === selectedSupplierId)
        : [];
    const selectedDisputes = selectedSupplierId
        ? openDisputes.filter((d: any) => String(d.supplierId) === selectedSupplierId)
        : [];
    const selectedInspectionTasks = selectedSupplierId
        ? inspectionTasks.filter((t: any) =>
            String(t.supplierId) === String(selectedSupplierId) && t.status === 'OPEN'
        )
        : [];

    const handleValidate = async (
        collection: 'supplier_commitments' | 'supplier_inspections',
        firestoreId: string
    ) => {
        setActionLoading(true);
        try {
            await getSupplierData('validateEvidence', {
                collection,
                docId: firestoreId,
                userId: 'portal-manager',
                farmId: '1',
            });
            await fetchAll();
        } catch (error) {
            console.error('Validation failed:', error);
        } finally {
            setActionLoading(false);
        }
    };

    const requestValidation = (collection: 'supplier_commitments' | 'supplier_inspections', firestoreId: string) => {
        setConfirmation({
            title: 'Confirm validation',
            message: 'Are you sure you want to validate this record? This cannot be undone.',
            confirmLabel: 'Validate',
            onConfirm: () => { void handleValidate(collection, firestoreId); },
        });
    };

    const findCriticalSource = (
        inspections: any[],
        batches: any[]
    ): { inspection: any; batch: any } | null => {
        const criticalFail = inspections.find(
            i => i.severity === 'CRITICAL' && i.outcome === 'FAIL' && i.validatedAt
        );
        if (!criticalFail) return null;
        const linkedBatch = criticalFail.linkedBatchIds
            ? batches.find(b => criticalFail.linkedBatchIds.includes(Number(b.id)))
            : null;
        return { inspection: criticalFail, batch: linkedBatch };
    };

    const handleResolveDispute = async (disputeId: string, resolution: 'UPHELD' | 'REJECTED') => {
        setActionLoading(true);
        try {
            const dispute = openDisputes.find((d: any) => (d.firestoreId || d.id) === disputeId);
            const payload: any = {
                disputeId,
                resolution,
                reviewedBy: user?.email || 'portal-manager',
            };

            // R4 — if batch dispute is upheld and a corrected value was entered, send it
            if (
                resolution === 'UPHELD' &&
                String(dispute?.targetEntity ?? '').toUpperCase() === 'BATCH' &&
                correctedValues[disputeId]
            ) {
                payload.originalValue = dispute.originalValue ?? null;
                payload.correctedValue = parseFloat(correctedValues[disputeId]);
                payload.correctionApplied = true;
            }

            await getSupplierData('resolveDispute', payload);
            await fetchAll();
        } catch (error) {
            console.error('Dispute resolution failed:', error);
        } finally {
            setActionLoading(false);
        }
    };

    const requestDisputeResolution = (disputeId: string, resolution: 'UPHELD' | 'REJECTED') => {
        const upheld = resolution === 'UPHELD';
        setConfirmation({
            title: upheld ? 'Confirm upheld' : 'Confirm rejection',
            message: upheld
                ? 'Are you sure you want to uphold this dispute? This cannot be undone.'
                : 'Are you sure you want to reject this dispute? This cannot be undone.',
            confirmLabel: upheld ? 'Uphold' : 'Reject',
            onConfirm: () => { void handleResolveDispute(disputeId, resolution); },
        });
    };

    const handleRecalculate = async () => {
        if (!selected || !selectedTrust) return;
        setActionLoading(true);
        try {
            await getSupplierData('saveScoreSnapshot', {
                supplierId: selected.firestoreId || selected.id,
                snapshotData: {
                    overall: selectedTrust.overall,
                    confidence: selectedTrust.confidence,
                    verifiedTransactions: selectedTrust.verifiedTransactions,
                    dimensions: selectedTrust.dimensions,
                    weightsUsed: selectedTrust.weights,
                    scoringVersion: selectedTrust.scoringVersion,
                    evidenceRefs: {
                        batchIds: selectedBatches.map((b: any) => b.firestoreId || b.id),
                    },
                },
            });
            await fetchAll();
        } catch (error) {
            console.error('Recalculate failed:', error);
        } finally {
            setActionLoading(false);
        }
    };

    if (loading) {
        return (
            <main>
                <DashboardNavbar />
                <Section className="flex items-center justify-center min-h-[60vh]">
                    <div className="relative w-24 h-24 mx-auto mb-4">
                        <div className="absolute inset-0 rounded-full border-b-2 border-primary animate-spin"></div>
                        <div className="absolute inset-0 flex items-center justify-center">
                            <GiFarmer className="text-primary text-3xl" />
                        </div>
                    </div>
                </Section>
            </main>
        );
    }

    return (
        <div className="min-h-screen relative overflow-hidden pt-[72px]">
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

            {/* HERO */}
            <Section className="flex items-center justify-center min-h-[40vh]" animate={false}>
                <div className="max-w-6xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-8 lg:py-12">
                    <motion.div
                        className="grid grid-cols-1 lg:grid-cols-2 gap-8 lg:gap-12 items-center"
                        initial="hidden"
                        animate="visible"
                        variants={staggerContainer}
                    >
                        {/* LEFT COLUMN: Title & Context */}
                        <motion.div className="text-center lg:text-left" variants={fadeIn}>
                            <Typography variant="subhead" className="uppercase tracking-widest text-amber-600 mb-3">
                                <FaExclamationTriangle className="inline mr-2" />
                                Risk Workbench
                            </Typography>

                            <motion.h1
                                className="font-display text-3xl md:text-4xl lg:text-5xl text-text-dark mb-4 leading-tight"
                                variants={fadeIn}
                                style={{ letterSpacing: '-0.03em' }}
                            >
                                Supplier Risk & Attention
                            </motion.h1>

                            <Typography variant="lead" className="text-text-dark mb-6 text-base lg:text-lg max-w-lg mx-auto lg:mx-0">
                                Review flags, validate evidence, and resolve disputes — all in one workspace.
                            </Typography>

                            <div className="flex flex-wrap justify-center lg:justify-start gap-2 mb-6">
                                <span className="inline-flex items-center gap-1.5 px-3 py-1 bg-red-100 text-red-700 text-xs rounded-full font-medium">
                                    <FaExclamationTriangle className="text-[10px]" /> Critical Flags
                                </span>
                                <span className="inline-flex items-center gap-1.5 px-3 py-1 bg-amber-100 text-amber-700 text-xs rounded-full font-medium">
                                    <FaBalanceScale className="text-[10px]" /> Dispute Review
                                </span>
                            </div>

                            <button
                                onClick={() => navigate('/dashboard/suppliers')}
                                className="text-sm text-primary hover:text-accent inline-flex items-center gap-1 font-medium transition-colors"
                            >
                                <FaChevronLeft className="text-xs" /> Back to Supplier Management
                            </button>
                        </motion.div>

                        {/* RIGHT COLUMN: Critical Risk Controls card */}
                        <motion.div className="w-full max-w-md mx-auto lg:ml-auto" variants={fadeIn} transition={{ delay: 0.2 }}>
                            <div className="group relative bg-gradient-to-br from-primary/5 to-accent/5 border-2 border-primary/20 transition-all duration-500 rounded-2xl shadow-xl p-6 transform-gpu overflow-hidden">
                                <div className="absolute inset-0 rounded-2xl border-2 border-white/20 transform-gpu translate-z-[-6px]" />
                                <div className="absolute inset-0 rounded-2xl bg-gradient-to-b from-white/15 to-transparent opacity-40" />
                                <div className="absolute inset-0 rounded-2xl shadow-[inset_0_2px_12px_rgba(0,0,0,0.08)]" />

                                <div className="relative z-10">
                                    <div className="flex justify-between items-center mb-6">
                                        <Typography variant="h4" className="text-amber-700 font-bold">
                                            Critical Risk Controls
                                        </Typography>
                                        <FaShieldAlt className="text-accent/50 text-xl" />
                                    </div>

                                    <div className="space-y-4">
                                        {[
                                            { icon: FaShieldAlt, title: 'Food-safety violations', desc: 'Validated CRITICAL + FAIL inspections' },
                                            { icon: FaBalanceScale, title: 'Legal issues', desc: 'Contracts, disputes, and upheld corrections' },
                                            { icon: FaExclamationTriangle, title: 'Integrity issues', desc: 'Documentation, consent, and evidence' },
                                            { icon: FaFileAlt, title: 'Applicable policy', desc: 'Reason, evidence, and review status on record' },
                                        ].map((step, i, arr) => (
                                            <div key={step.title} className="flex gap-4 relative">
                                                {i < arr.length - 1 && (
                                                    <div className="absolute left-[15px] top-[32px] bottom-[-16px] w-0.5 bg-amber-500/20" />
                                                )}
                                                <div className="flex-shrink-0 w-8 h-8 rounded-full bg-amber-100 flex items-center justify-center relative z-10 border border-amber-200">
                                                    <step.icon className="text-amber-700 text-xs" />
                                                </div>
                                                <div className="pb-1">
                                                    <div className="text-sm font-semibold text-gray-800">{step.title}</div>
                                                    <div className="text-xs text-gray-500 mt-0.5">{step.desc}</div>
                                                </div>
                                            </div>
                                        ))}
                                    </div>

                                    <div className="mt-6 pt-4 border-t border-gray-200/50 text-center">
                                        <p className="text-[10px] text-gray-500 uppercase tracking-wider leading-relaxed">
                                            A high average score never hides a critical violation.
                                            Buyer warnings and eligibility restrictions may follow.
                                        </p>
                                    </div>
                                </div>
                            </div>
                        </motion.div>
                    </motion.div>
                </div>
            </Section>

            <Section className="py-6">
                <div className="max-w-7xl mx-auto px-4 sm:px-6">
                    {/* Summary Strip */}
                    <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3 mb-6">
                        {[
                            { label: 'Critical', count: counts.critical, icon: FaExclamationTriangle, iconColor: 'text-red-600' },
                            { label: 'High', count: counts.high, icon: FaExclamationTriangle, iconColor: 'text-orange-500' },
                            { label: 'Medium', count: counts.medium, icon: FaExclamationTriangle, iconColor: 'text-amber-500' },
                            { label: 'Low', count: counts.low, icon: FaShieldAlt, iconColor: 'text-blue-500' },
                            { label: 'Pending Validation', count: pendingCommitments.length + pendingInspections.length, icon: FaClipboardCheck, iconColor: 'text-primary' },
                            { label: 'Open Disputes', count: openDisputes.length, icon: FaBalanceScale, iconColor: 'text-gray-600' },
                        ].map((item, i) => (
                            <motion.div
                                key={i}
                                initial={{ opacity: 0, y: 10 }}
                                animate={{ opacity: 1, y: 0 }}
                                transition={{ delay: i * 0.05 }}
                            >
                                <InfoCard
                                    icon={item.icon}
                                    title={String(item.count)}
                                    subtitle={item.label}
                                    iconColor={item.iconColor}
                                    showInfoBadge={false}
                                    className="h-full"
                                />
                            </motion.div>
                        ))}
                    </div>
                    {/* Filters */}
                    <div className="flex flex-col gap-3 mb-6">
                        <div className="flex flex-col sm:flex-row gap-3">
                            <div className="relative flex-1">
                                <FaSearch className="absolute left-4 top-3.5 text-gray-400" />
                                <input
                                    type="text"
                                    placeholder="Search suppliers..."
                                    value={searchQuery}
                                    onChange={(e) => setSearchQuery(e.target.value)}
                                    className="w-full pl-11 pr-4 py-3 rounded-full border border-gray-300 bg-white/60 backdrop-blur-md text-sm focus:outline-none focus:ring-2 focus:ring-primary"
                                />
                            </div>
                            <select
                                value={sortMode}
                                onChange={(e) => setSortMode(e.target.value as SortMode)}
                                className="px-4 py-3 rounded-full border border-gray-300 bg-white/60 backdrop-blur-md text-sm focus:outline-none focus:ring-2 focus:ring-primary"
                            >
                                <option value="severity">Sort: Severity</option>
                                <option value="trust_asc">Trust: Low → High</option>
                                <option value="trust_desc">Trust: High → Low</option>
                                <option value="flags_desc">Most flags</option>
                                <option value="name_asc">Name A → Z</option>
                            </select>
                        </div>

                        <div className="flex flex-wrap gap-2">
                            {(['all', 'critical', 'high', 'medium', 'low'] as SeverityFilter[]).map(sev => {
                                const count = sev === 'all'
                                    ? filtered.length
                                    : suppliers.filter(s => {
                                        const t = trustBySupplier[s.id];
                                        return t && (t.flags.length > 0 || t.hasCriticalViolation) && severityOf(t) === sev;
                                    }).length;
                                const active = severityFilter === sev;
                                return (
                                    <button
                                        key={sev}
                                        onClick={() => setSeverityFilter(sev)}
                                        className={`px-4 py-2 rounded-full text-sm font-medium transition-all ${
                                            active
                                                ? `${severityColor(sev)} text-white shadow-md`
                                                : 'bg-white/60 text-gray-600 hover:bg-white/80 border border-gray-200'
                                        }`}
                                    >
                                        {sev === 'all' ? 'All' : sev.charAt(0).toUpperCase() + sev.slice(1)}
                                        <span className={`ml-2 text-xs ${active ? 'opacity-80' : 'text-gray-400'}`}>
                                            {count}
                                        </span>
                                    </button>
                                );
                            })}
                        </div>
                    </div>

                    {/* Split layout: list + detail panel */}
                    <div className="grid grid-cols-1 lg:grid-cols-5 gap-6">
                        {/* Left: supplier list */}
                        <div className={`${selected ? 'lg:col-span-2' : 'lg:col-span-5'} transition-all flex flex-col`}>
                            {filtered.length === 0 ? (
                                <InfoCard icon={FaCheckCircle} title="No suppliers require attention" iconColor="text-green-600" showInfoBadge={false}>
                                    <p className="text-sm text-gray-500 text-center py-4">
                                        All suppliers are within thresholds.
                                    </p>
                                </InfoCard>
                            ) : (
                                <>
                                    <div className="space-y-2">
                                        {paginated.map(({ supplier, trust }) => {
                                            const sev = severityOf(trust);
                                            const isActive = selectedSupplierId === String(supplier.id);

                                            // R1: list rows carry conduct flags only — evidence/documentation
                                            // live in the detail panel where they have room to breathe.
                                            const conductFlags = trust.flagDetails
                                                .filter(f => f.kind === 'conduct')
                                                .map(f => f.label);

                                            return (
                                                <motion.div
                                                    key={supplier.id}
                                                    onClick={() => setSelectedSupplierId(String(supplier.id))}
                                                    className={`rounded-xl p-3 border cursor-pointer transition-all ${
                                                        isActive
                                                            ? 'bg-primary/10 border-primary/40 ring-1 ring-primary/20'
                                                            : 'bg-white/40 border-white/30 hover:bg-white/60'
                                                    }`}
                                                >
                                                    <div className="flex items-start justify-between gap-2 mb-1.5">
                                                        <div className="flex items-center gap-2 min-w-0 flex-1">
                                                        <span className={`px-1.5 py-0.5 ${severityColor(sev)} text-white text-[9px] uppercase rounded-full font-bold flex-shrink-0`}>
                                                            {sev === 'critical' ? 'CRIT' : sev === 'high' ? 'HIGH' : sev === 'medium' ? 'MED' : 'LOW'}
                                                        </span>
                                                            <p className="text-sm font-medium truncate">{supplier.name}</p>
                                                        </div>
                                                        <span className={`text-sm font-bold flex-shrink-0 ${
                                                            (trust.overall ?? 0) < 40 ? 'text-red-600' :
                                                                (trust.overall ?? 0) < 60 ? 'text-amber-600' : 'text-gray-700'}`}>{trust.overall ?? '—'}</span>
                                                    </div>

                                                    {/* R1: conduct flags only */}
                                                    {conductFlags.length > 0 && (
                                                        <div className="flex flex-wrap gap-1">
                                                            {conductFlags.slice(0, 2).map(f => (
                                                                <span
                                                                    key={f}
                                                                    className={`px-1.5 py-0.5 text-[10px] rounded-full ${
                                                                        f.startsWith('CRITICAL')
                                                                            ? 'bg-red-100 text-red-700 font-medium'
                                                                            : 'bg-amber-100 text-amber-700'
                                                                    }`}
                                                                > {f}
                                                                </span>
                                                            ))}
                                                            {conductFlags.length > 2 && (
                                                                <span className="px-1.5 py-0.5 bg-gray-100 text-gray-600 text-[10px] rounded-full">+{conductFlags.length - 2}</span>
                                                            )}
                                                        </div>
                                                    )}

                                                    {/* R1 placeholder: deterioration marker (R5 wires the data) */}
                                                    {conductFlags.length === 0 && (
                                                        <p className="text-[10px] text-gray-400">
                                                            no conduct flags — evidence backlog only
                                                        </p>
                                                    )}
                                                </motion.div>
                                            );
                                        })}
                                    </div>
                                    {/* Pagination Controls */}
                                    {totalPages > 1 && (
                                        <div className="flex items-center justify-between bg-white/40 rounded-xl p-2 border border-white/30 mt-2">
                                            <button
                                                disabled={page === 1}
                                                onClick={() => setPage(p => Math.max(1, p - 1))}
                                                className="px-3 py-1.5 text-xs font-medium text-primary bg-white/60 border border-gray-200 rounded-full hover:bg-white disabled:opacity-40 transition-colors"
                                            >
                                                Prev
                                            </button>
                                            <span className="text-xs text-gray-500 font-medium">Page {page} of {totalPages}</span>
                                            <button
                                                disabled={page === totalPages}
                                                onClick={() => setPage(p => Math.min(totalPages, p + 1))}
                                                className="px-3 py-1.5 text-xs font-medium text-primary bg-white/60 border border-gray-200 rounded-full hover:bg-white disabled:opacity-40 transition-colors"
                                            >
                                                Next
                                            </button>
                                        </div>
                                    )}
                                </>
                            )}
                        </div>

                        {/* Right: detail panel */}
                        <AnimatePresence>
                            {selected && selectedTrust && (
                                <motion.div
                                    className="lg:col-span-3"
                                    initial={{ opacity: 0, x: 20 }}
                                    animate={{ opacity: 1, x: 0 }}
                                    exit={{ opacity: 0, x: 20 }}
                                >
                                    {/* Glass Card Container */}
                                    <motion.div
                                        className="relative bg-gradient-to-br from-primary/5 to-accent/5 border-2 border-primary/20 transition-all duration-500 rounded-2xl shadow-xl transform-gpu overflow-hidden sticky top-24 p-6"
                                        style={{ transformStyle: 'preserve-3d', perspective: '1000px' }}
                                        whileHover={{
                                            y: -2,
                                            boxShadow: '0 20px 35px -10px rgba(0, 0, 0, 0.15)',
                                            transition: { duration: 0.3 }
                                        }}
                                    >
                                        {/* 3D edge effect */}
                                        <div className="absolute inset-0 rounded-2xl border-2 border-white/20 transform-gpu translate-z-[-6px] group-hover:translate-z-[-10px] transition-all duration-500" />

                                        {/* Glassy overlay */}
                                        <div className="absolute inset-0 rounded-2xl bg-gradient-to-b from-white/15 to-transparent opacity-40 group-hover:opacity-60 transition-opacity duration-500" />

                                        {/* Inner shadow effect */}
                                        <div className="absolute inset-0 rounded-2xl shadow-[inset_0_2px_12px_rgba(0,0,0,0.08)] transition-shadow duration-500" />

                                        <div className="relative z-10">
                                            {/* Header & Close Button */}
                                            <div className="flex justify-between items-start mb-4">
                                                <div>
                                                    <h2 className="text-xl font-bold text-primary">{selected.name}</h2>
                                                    <p className="text-xs text-gray-500 capitalize">{selected.type?.replace(/_/g, ' ')}</p>
                                                </div>
                                                <button
                                                    onClick={() => setSelectedSupplierId(null)}
                                                    className="w-8 h-8 flex items-center justify-center rounded-full bg-white/50 hover:bg-white text-gray-500 hover:text-gray-800 transition-colors"
                                                    aria-label="Close panel"
                                                >
                                                    <FaTimes />
                                                </button>
                                            </div>

                                            {/* Score snapshot */}
                                            <div className="flex items-end justify-between gap-3 mb-6 pb-4 border-b border-white/30">
                                                <div>
                                                    <div className="text-xs text-gray-500 font-medium uppercase tracking-wide">Trust Score</div>
                                                    <div className="text-xs font-medium text-gray-600 mt-0.5">
                                                        {selectedTrust.confidence} · {selectedTrust.verifiedTransactions} verified batch{selectedTrust.verifiedTransactions !== 1 ? 'es' : ''}
                                                    </div>
                                                </div>
                                                <div className={`text-5xl font-bold ${
                                                    (selectedTrust.overall ?? 0) < 40 ? 'text-red-600' :
                                                        (selectedTrust.overall ?? 0) < 60 ? 'text-amber-600' : 'text-primary'
                                                }`}>
                                                    {selectedTrust.overall ?? '—'}
                                                </div>
                                            </div>

                                            {/* ============================== */}
                                            {/* R2 — CRITICAL VIOLATION BANNER */}
                                            {/* ============================== */}
                                            {selectedTrust.hasCriticalViolation && (() => {
                                                const source = findCriticalSource(
                                                    inspectionsBySupplier[selected.id] || [],
                                                    batchesBySupplier[selected.id] || []
                                                );
                                                return (
                                                    <motion.div
                                                        initial={{ opacity: 0, y: -8 }}
                                                        animate={{ opacity: 1, y: 0 }}
                                                        className="bg-red-50/90 border-2 border-red-300 rounded-xl p-3 mb-4"
                                                    >
                                                        <div className="flex items-start gap-2 mb-1.5">
                                                            <FaExclamationTriangle className="text-red-600 mt-0.5 flex-shrink-0" />
                                                            <div className="flex-1">
                                                                <p className="text-sm font-bold text-red-700">
                                                                    CRITICAL VIOLATION — procurement restricted pending review
                                                                </p>
                                                                {source ? (
                                                                    <>
                                                                        <p className="text-xs text-red-600 mt-1">
                                                                            Source: <strong>{source.inspection.inspectionType?.replace(/_/g, ' ')}</strong>
                                                                            {' '}inspection · {source.inspection.inspectionDate
                                                                            ? new Date(source.inspection.inspectionDate).toLocaleDateString()
                                                                            : 'date unknown'}
                                                                            {source.inspection.inspector && ` · Inspector: ${source.inspection.inspector}`}
                                                                        </p>
                                                                        {source.inspection.findings && (
                                                                            <p className="text-xs text-red-600 mt-1 italic">
                                                                                Findings: "{source.inspection.findings}"
                                                                            </p>
                                                                        )}
                                                                        {source.batch && (
                                                                            <p className="text-[10px] text-red-500 mt-1">
                                                                                Linked batch: {source.batch.batchNumber}
                                                                            </p>
                                                                        )}
                                                                    </>
                                                                ) : (
                                                                    <p className="text-xs text-red-600 mt-1">
                                                                        Source inspection details unavailable — verify in Firestore.
                                                                    </p>
                                                                )}
                                                                <p className="text-[10px] text-red-500 mt-2 pt-2 border-t border-red-200">
                                                                    Clears automatically when a later validated PASS of the same inspection type is recorded.
                                                                </p>
                                                            </div>
                                                        </div>
                                                    </motion.div>
                                                );
                                            })()}

                                            {/* Dimension grid */}
                                            <div className="grid grid-cols-3 gap-2 mb-6">
                                                {Object.entries(selectedTrust.dimensions).map(([k, v]) => {
                                                    if (k === 'delivery' && v === null) {
                                                        return (
                                                            <div key={k} className="bg-white/40 rounded-lg p-2 text-center border border-white/40">
                                                                <div className="text-xs text-gray-400">—</div>
                                                                <div className="text-[9px] text-gray-500 mt-0.5">Delivery</div>
                                                            </div>
                                                        );
                                                    }
                                                    if (v === null) return null;
                                                    return (
                                                        <div key={k} className="bg-white/40 rounded-lg p-2 text-center border border-white/40 shadow-sm">
                                                            <div className="text-sm font-bold text-gray-800">{Math.round(v)}</div>
                                                            <div className="text-[9px] text-gray-500 mt-0.5 capitalize">{k}</div>
                                                        </div>
                                                    );
                                                })}
                                            </div>

                                            {/* ============================== */}
                                            {/* R1 — FLAGS GROUPED BY KIND     */}
                                            {/* ============================== */}
                                            {selectedTrust.flagDetails.length > 0 && (() => {
                                                const conduct = selectedTrust.flagDetails.filter(f => f.kind === 'conduct');
                                                const evidence = selectedTrust.flagDetails.filter(f => f.kind === 'evidence');
                                                const docs = selectedTrust.flagDetails.filter(f => f.kind === 'documentation');

                                                const renderGroup = (label: string, items: typeof conduct) => {
                                                    if (items.length === 0) {
                                                        return (
                                                            <div key={label} className="flex items-baseline gap-2 text-xs py-1">
                                                                <span className="text-gray-500 font-medium w-28 flex-shrink-0">{label}</span>
                                                                <span className="text-gray-400 italic">none</span>
                                                            </div>
                                                        );
                                                    }
                                                    return (
                                                        <div key={label} className="flex items-baseline gap-2 text-xs py-1">
                                                            <span className="text-gray-500 font-medium w-28 flex-shrink-0">{label}</span>
                                                            <div className="flex flex-wrap gap-1">
                                                                {items.map(f => (
                                                                    <span
                                                                        key={f.label}
                                                                        className={`px-1.5 py-0.5 rounded-full text-[10px] ${
                                                                            f.label.startsWith('CRITICAL')
                                                                                ? 'bg-red-100 text-red-700 font-medium'
                                                                                : f.kind === 'conduct'
                                                                                    ? 'bg-amber-100 text-amber-700'
                                                                                    : f.kind === 'evidence'
                                                                                        ? 'bg-blue-100 text-blue-700'
                                                                                        : 'bg-gray-100 text-gray-600'
                                                                        }`}
                                                                    >
                                                {f.label}
                                            </span>
                                                                ))}
                                                            </div>
                                                        </div>
                                                    );
                                                };

                                                return (
                                                    <div className="mb-4 pb-4 border-b border-white/30">
                                                        <h4 className="text-xs font-medium text-gray-600 mb-1.5 uppercase tracking-wide">Flags</h4>
                                                        <div className="space-y-0.5">
                                                            {renderGroup('Conduct', conduct)}
                                                            {renderGroup('Evidence status', evidence)}
                                                            {renderGroup('Documentation', docs)}
                                                        </div>
                                                    </div>
                                                );
                                            })()}

                                            {/* Pending evidence */}
                                            {(selectedPendingCommitments.length > 0 || selectedPendingInspections.length > 0) && (
                                                <div className="mb-4">
                                                    <h4 className="text-xs font-medium text-gray-600 mb-2 flex items-center gap-1 uppercase tracking-wide">
                                                        <FaClipboardCheck /> Pending Validation ({selectedPendingCommitments.length + selectedPendingInspections.length})
                                                    </h4>
                                                    <div className="space-y-1.5">
                                                        {selectedPendingCommitments.map((c: any) => (
                                                            <div key={c.firestoreId || c.id} className="bg-white/60 rounded-lg p-2 border border-white/40 flex items-center gap-2">
                                                                <div className="flex-1 min-w-0">
                                                                    <div className="text-xs font-medium truncate text-gray-800">
                                                                        Commitment {c.contractId} · {c.committedKg}kg
                                                                    </div>
                                                                    <div className="text-[10px] text-gray-500">{c.status}</div>
                                                                </div>
                                                                <button
                                                                    disabled={actionLoading}
                                                                    onClick={() => requestValidation('supplier_commitments', c.firestoreId || c.id)}
                                                                    className="px-2 py-1 bg-primary text-white text-[10px] rounded-full hover:bg-dark-orange disabled:opacity-50 transition-colors"
                                                                >
                                                                    Validate
                                                                </button>
                                                            </div>
                                                        ))}
                                                        {selectedPendingInspections.map((i: any) => (
                                                            <div key={i.firestoreId || i.id} className="bg-white/60 rounded-lg p-2 border border-white/40 flex items-center gap-2">
                                                                <div className="flex-1 min-w-0">
                                                                    <div className="text-xs font-medium truncate text-gray-800">
                                                                        {i.inspectionType} · {i.outcome}
                                                                    </div>
                                                                    <div className="text-[10px] text-gray-500 truncate">{i.findings}</div>
                                                                </div>
                                                                <button
                                                                    disabled={actionLoading}
                                                                    onClick={() => requestValidation('supplier_inspections', i.firestoreId || i.id)}
                                                                    className="px-2 py-1 bg-primary text-white text-[10px] rounded-full hover:bg-dark-orange disabled:opacity-50 transition-colors"
                                                                >
                                                                    Validate
                                                                </button>
                                                            </div>
                                                        ))}
                                                    </div>
                                                </div>
                                            )}

                                            {/* D5 — Open Inspection Tasks */}
                                            {selectedInspectionTasks.length > 0 && (
                                                <div className="mb-4">
                                                    <h4 className="text-xs font-medium text-gray-600 mb-2 flex items-center gap-1 uppercase tracking-wide">
                                                        <FaClipboardCheck /> Open Inspection Actions ({selectedInspectionTasks.length})
                                                    </h4>
                                                    <div className="space-y-1.5">
                                                        {selectedInspectionTasks.map((task: any) => {
                                                            const isOverdueDate =
                                                                task.dueTrigger?.type === 'date' &&
                                                                Date.now() > task.dueTrigger.date;
                                                            const isOverdueNextBatch =
                                                                task.dueTrigger?.type === 'next_batch' &&
                                                                (batchesBySupplier[String(task.supplierId)] || [])
                                                                    .some((b: any) => b.verifiedAt && b.verifiedAt > task.givenAt);
                                                            const overdue = isOverdueDate || isOverdueNextBatch;

                                                            return (
                                                                <div key={task.id} className="bg-white/60 rounded-lg p-2 border border-white/40">
                                                                    <div className="flex items-center gap-2 mb-1">
                                                                        <span className="text-[10px] px-1.5 py-0.5 bg-amber-100 text-amber-700 rounded-full font-bold">
                                                                            {task.inspectionType || 'INSPECTION'}
                                                                        </span>
                                                                        {overdue && (
                                                                            <span className="text-[10px] px-1.5 py-0.5 bg-red-100 text-red-700 rounded-full font-bold">
                                                                                OVERDUE
                                                                            </span>
                                                                        )}
                                                                    </div>
                                                                    <div className="text-xs text-gray-800">
                                                                        <strong>{task.finding}</strong>
                                                                    </div>
                                                                    <div className="text-[11px] text-gray-600 mt-0.5">
                                                                        Action: {task.correctiveAction}
                                                                    </div>
                                                                    <div className="text-[10px] text-gray-500 mt-1">
                                                                        Owner: {task.owner || '—'}
                                                                        {' · '}
                                                                        Due: {task.dueTrigger?.type === 'date'
                                                                        ? new Date(task.dueTrigger.date).toLocaleDateString()
                                                                        : 'next delivery'}
                                                                    </div>
                                                                </div>
                                                            );
                                                        })}
                                                    </div>
                                                </div>
                                            )}

                                            {/* Disputes */}
                                            {selectedDisputes.length > 0 && (
                                                <div className="mb-4">
                                                    <h4 className="text-xs font-medium text-gray-600 mb-2 flex items-center gap-1 uppercase tracking-wide">
                                                        <FaBalanceScale /> Open Disputes ({selectedDisputes.length})
                                                    </h4>
                                                    <div className="space-y-1.5">
                                                        {selectedDisputes.map((d: any) => {
                                                            const key = d.firestoreId || d.id;
                                                            const isBatchTarget = String(d.targetEntity ?? '').toUpperCase() === 'BATCH';

                                                            return (
                                                                <div key={key} className="bg-red-50/80 rounded-lg p-2 border border-red-200">
                                                                    <div className="text-xs font-medium text-gray-800 truncate mb-1">
                                                                        {d.reason}
                                                                    </div>
                                                                    <div className="text-[10px] text-gray-500 mb-1.5">
                                                                        Target: {d.targetEntity} #{d.targetId}
                                                                    </div>

                                                                    {isBatchTarget && (
                                                                        <div className="flex items-center gap-2 mb-2">
                                                    <span className="text-[10px] text-gray-600">
                                                        Original: <strong>{d.originalValue ?? '—'}</strong>
                                                    </span>
                                                                            <span className="text-[10px] text-gray-400">→</span>
                                                                            <span className="text-[10px] text-gray-600">Corrected:</span>
                                                                            <input
                                                                                type="number"
                                                                                placeholder={String(d.correctedValue ?? '')}
                                                                                value={correctedValues[key] || ''}
                                                                                onChange={(e) =>
                                                                                    setCorrectedValues(prev => ({ ...prev, [key]: e.target.value }))
                                                                                }
                                                                                className="w-16 px-1 py-0.5 text-[10px] border border-gray-300 rounded focus:outline-none focus:border-primary"
                                                                            />
                                                                        </div>
                                                                    )}

                                                                    <div className="flex gap-1.5">
                                                                        <button
                                                                            disabled={actionLoading}
                                                                            onClick={() => requestDisputeResolution(key, 'UPHELD')}
                                                                            className="flex-1 px-2 py-1 bg-green-600 text-white text-[10px] rounded-full hover:bg-green-700 disabled:opacity-50 transition-colors"
                                                                        >
                                                                            Upheld
                                                                        </button>
                                                                        <button
                                                                            disabled={actionLoading}
                                                                            onClick={() => requestDisputeResolution(key, 'REJECTED')}
                                                                            className="flex-1 px-2 py-1 bg-gray-500 text-white text-[10px] rounded-full hover:bg-gray-600 disabled:opacity-50 transition-colors"
                                                                        >
                                                                            Rejected
                                                                        </button>
                                                                    </div>
                                                                </div>
                                                            );
                                                        })}
                                                    </div>
                                                </div>
                                            )}

                                            {/* Recent deliveries */}
                                            {selectedBatches.length > 0 && (
                                                <div className="mb-4">
                                                    <h4 className="text-xs font-medium text-gray-600 mb-1 flex items-center gap-1 uppercase tracking-wide">
                                                        <FaFileAlt /> Recent Deliveries ({selectedBatches.length})
                                                    </h4>
                                                    <div className="space-y-1">
                                                        {selectedBatches.slice(0, 3).map((b: any) => (
                                                            <div key={b.firestoreId || b.id} className="flex items-center justify-between text-[10px] bg-white/40 px-2 py-1.5 rounded-lg border border-white/30">
                                                                <span className="truncate font-medium text-gray-700">{b.batchNumber}</span>
                                                                <div className="flex gap-2 flex-shrink-0">
                                            <span className={`px-1.5 py-0.5 rounded-full ${
                                                b.qualityGrade === 'PREMIUM' ? 'bg-amber-100 text-amber-700' :
                                                    b.qualityGrade === 'REJECT' ? 'bg-red-100 text-red-700' :
                                                        'bg-blue-100 text-blue-700'
                                            }`}>{b.qualityGrade}</span>
                                                                    <span className="text-gray-500">{(b.weightKg / 1000).toFixed(1)}T</span>
                                                                </div>
                                                            </div>
                                                        ))}
                                                    </div>
                                                </div>
                                            )}

                                            {/* Actions footer */}
                                            <div className="pt-4 border-t border-white/30 flex flex-wrap gap-2">
                                                <button
                                                    disabled={actionLoading}
                                                    onClick={handleRecalculate}
                                                    className="flex-1 min-w-[140px] py-2 bg-primary text-white text-xs font-medium rounded-full hover:bg-dark-orange disabled:opacity-50 flex items-center justify-center gap-1 transition-colors"
                                                >
                                                    <FaHistory /> Recalculate & Snapshot
                                                </button>
                                                <button
                                                    onClick={() => navigate(`/dashboard/suppliers?open=${selected.firestoreId || selected.id}`)}
                                                    className="flex-1 min-w-[120px] py-2 bg-white/60 border border-gray-200 text-xs font-medium rounded-full hover:bg-white/80 text-gray-700 transition-colors"
                                                >
                                                    Full Profile →
                                                </button>
                                                <button
                                                    onClick={() => navigate(`/dashboard/suppliers/development?supplier=${selected.firestoreId || selected.id}`)}
                                                    className="flex-1 min-w-[140px] py-2 bg-white/60 border border-gray-200 text-xs font-medium rounded-full hover:bg-white/80 text-gray-700 transition-colors"
                                                >
                                                    View in Development →
                                                </button>
                                            </div>
                                        </div>
                                    </motion.div>
                                </motion.div>
                            )}
                        </AnimatePresence>
                    </div>
                </div>
            </Section>
        </div>
    );
};

export default SupplierRisk;
