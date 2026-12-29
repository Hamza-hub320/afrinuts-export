import React, { useEffect, useState, Fragment, useMemo } from 'react';
import { motion } from 'framer-motion';
import { useAuth } from '@/contexts/AuthContext';
import {
    FaUserPlus, FaUsers, FaBox, FaCheckCircle,
    FaTrash, FaEdit, FaPlus, FaMinus, FaSearch,
    FaSave, FaTimes, FaUserShield, FaUserClock,
    FaExclamationTriangle, FaLink, FaTrophy,
    FaEnvelope, FaLock, FaChartLine, FaShip, FaLightbulb, FaClock, FaWallet, FaTags,
    FaFileInvoiceDollar, FaUndo, FaCheck, FaChevronDown, FaChevronUp,
} from 'react-icons/fa';
import { Dialog, Transition } from '@headlessui/react';
import { Typography } from '@/components/Typography/Typography';
import { InfoCard } from '@/components/InfoCard/InfoCard';
import DashboardNavbar from '@/components/DashboardNavbar/DashboardNavbar';
import Section from '@/components/Section/Section';
import { fadeIn, staggerContainer } from '@/utils/animations';
import { ApiResponseError, getAdminData } from '@/services/api';
import { canDeleteBuyer, canManageBuyerManagement } from '@/lib/portalAccess';
import { GiFarmer } from 'react-icons/gi';
import ConfirmDialog from '@/components/ConfirmDialog';
import { auditFilter, auditLabel, financeFilter, financeTone, financeWaiting, saleOfferNextStep, shortLotId, sortFinanceSales } from '@/utils/portalFinanceCards';

interface Buyer {
    id: string;
    email: string;
    companyName: string;
    contactPerson: string;
    allowedBatchIds: string[];
    allowedBatchCount: number;
    allowedMasterBatchIds: string[];
    allowedMasterCount: number;
    emailBounced?: boolean;
    emailBounceType?: 'hard' | 'soft' | 'complaint' | null;
    lastBounceAt?: string | null;
    isActive: boolean;
    uid: string | null;
    createdAt: string;
    lastLoginAt: string | null;
    pendingCount?: number;
    pendingAssignments?: any[];
    auditTrail?: any[];
}

const isForbiddenResponse = (error: unknown): error is ApiResponseError =>
    error instanceof ApiResponseError && error.status === 403;

const Pager = ({ page, pages, setPage }: { page: number; pages: number; setPage: React.Dispatch<React.SetStateAction<number>> }) => (
    <div className="mt-4 flex items-center justify-between gap-3">
        <button type="button" onClick={() => setPage(value => Math.max(1, value - 1))} disabled={page <= 1} className="rounded-full border border-[#E8DFC9] bg-white px-4 py-2 text-sm disabled:opacity-50">Previous</button>
        <span className="text-sm text-[#59544C]">Page {page} of {pages}</span>
        <button type="button" onClick={() => setPage(value => Math.min(pages, value + 1))} disabled={page >= pages} className="rounded-full border border-[#E8DFC9] bg-white px-4 py-2 text-sm disabled:opacity-50">Next</button>
    </div>
);

interface BatchSummary {
    id: string;
    batchId: string;
    processingDate: number;
    qualityGrade: string;
    sourceType: string;
    weightKg: number;
    korGPerKg: number | null;
    moistureContent: number | null;
    nutCount: number | null;
    productType?: string;
    kernelOutputKg?: number | null;
    saleWeightKg?: number | null;
    cartonCount?: number | null;
    packed?: boolean;
    packedWeightKg?: number | null;
    inProcess?: boolean;
    kernelQcVerdict?: string | null;
    kernelQcDate?: number | null;
    kernelMoistureContent?: number | null;
    intakeGrade?: string | null;
    regradeGrade?: string | null;
    isTraced?: boolean;
    isAssigned?: boolean;
    isSold?: boolean;
    isReceived?: boolean;
    isActiveOffer?: boolean;
}

interface SaleOfferSummary {
    offerId: string;
    buyerName: string;
    batchIds: string[];
    pricePerKgFcfa: number;
    status: 'PENDING' | 'ACCEPTED' | 'REJECTED';
    createdAt: string;
    totalWeightKg: number;
    totalFcfa: number;
    paymentTerms?: string;
    buyerId?: string;
    contactPerson?: string;
    destination?: string;
    buyerEmail?: string;
    createdBy?: string;
    lastOfferEmailAt?: string | null;
    lastOfferEmailOk?: boolean | null;
    lastOfferEmailError?: string | null;
    offerEmailSendCount?: number;
}

interface MasterBatchSummary {
    id: string;
    masterBatchNumber: string;
    shipmentName: string | null;
    buyer: string | null;
    destination: string | null;
    exportDate: number | null;
    totalBatches: number;
    totalWeightKg: number;
    grades: string | null;
    batchNumbers: string[];
    traceabilityUrl: string | null;
    isReceived?: boolean;
}

// ── Helpers ─────────────────────────────────────────────
const relativeTime = (iso: string | null): string => {
    if (!iso) return 'Never';
    const d = new Date(iso);
    const diff = Date.now() - d.getTime();
    const mins = Math.floor(diff / 60000);
    if (mins < 1) return 'just now';
    if (mins < 60) return `${mins}m ago`;
    const hrs = Math.floor(mins / 60);
    if (hrs < 24) return `${hrs}h ago`;
    const days = Math.floor(hrs / 24);
    if (days < 30) return `${days}d ago`;
    const months = Math.floor(days / 30);
    if (months < 12) return `${months}mo ago`;
    return `${Math.floor(months / 12)}y ago`;
};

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

const SALE_OFFERS_PER_PAGE = 5;

const AdminBuyers: React.FC = () => {
    const [buyers, setBuyers] = useState<Buyer[]>([]);
    const [buyersLoaded, setBuyersLoaded] = useState(false);
    const [allBatches, setAllBatches] = useState<BatchSummary[]>([]);
    const [allMasters, setAllMasters] = useState<MasterBatchSummary[]>([]);
    const [saleOffers, setSaleOffers] = useState<SaleOfferSummary[]>([]);
    const [saleOffersPage, setSaleOffersPage] = useState(1);
    const [financePage, setFinancePage] = useState(1);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<'refused' | 'failure' | null>(null);
    const [searchQuery, setSearchQuery] = useState('');
    const { user } = useAuth();
    const canManageBuyers = canManageBuyerManagement(user?.role, user?.businessRoles);
    const canDeleteBuyers = canDeleteBuyer(user?.role);

    const [createOpen, setCreateOpen] = useState(false);
    const [editBuyer, setEditBuyer] = useState<Buyer | null>(null);
    const [assignBuyer, setAssignBuyer] = useState<Buyer | null>(null);
    const [assignKind, setAssignKind] = useState<'batch' | 'master'>('batch');

    const [formEmail, setFormEmail] = useState('');
    const [formCompany, setFormCompany] = useState('');
    const [formContact, setFormContact] = useState('');
    const [saving, setSaving] = useState(false);
    const [formError, setFormError] = useState<string | null>(null);

    const [batchOwners, setBatchOwners] = useState<Record<string, string>>({});
    const [masterOwners, setMasterOwners] = useState<Record<string, string>>({});
    const [childToMaster, setChildToMaster] = useState<Record<string, string>>({});
    const [lastNotified, setLastNotified] = useState<{ email: string; ok: boolean } | null>(null);
    const [withdrawTarget, setWithdrawTarget] = useState<{ buyerId: string; pendingId: string } | null>(null);
    const [rejectTarget, setRejectTarget] = useState<{ buyerId: string; pendingId: string } | null>(null);
    const [rejectReason, setRejectReason] = useState('');
    const [saleOfferOpen, setSaleOfferOpen] = useState(false);
    const [saleOfferBuyerId, setSaleOfferBuyerId] = useState('');
    const [saleOfferBuyerName, setSaleOfferBuyerName] = useState('');
    const [saleOfferBuyerEmail, setSaleOfferBuyerEmail] = useState('');
    const [saleOfferContactPerson, setSaleOfferContactPerson] = useState('');
    const [saleOfferDestination, setSaleOfferDestination] = useState('');
    const [saleOfferBatchIds, setSaleOfferBatchIds] = useState<string[]>([]);
    const [saleOfferPrice, setSaleOfferPrice] = useState('');
    const [saleOfferTerms, setSaleOfferTerms] = useState('');
    const [saleOfferUpfront, setSaleOfferUpfront] = useState('50');
    const [saleOfferBalanceDays, setSaleOfferBalanceDays] = useState('5');
    const [financeView, setFinanceView] = useState<{ sales: any[]; audit: any[] } | null>(null);
    const [financeFilterName, setFinanceFilterName] = useState('All');
    const [saleOffersFilterName, setSaleOffersFilterName] = useState('All');
    const [auditFilterName, setAuditFilterName] = useState('All');
    const [auditExpanded, setAuditExpanded] = useState(false);
    const [auditOpen, setAuditOpen] = useState(false);
    const [auditPage, setAuditPage] = useState(1);
    const financeChief = user?.role === 'OWNER' || user?.role === 'CEO' ||
        (user?.role === 'MANAGER' && (user.businessRoles || []).includes('CFO'));
    const [saleOfferError, setSaleOfferError] = useState<string | null>(null);
    const [resendingOfferId, setResendingOfferId] = useState<string | null>(null);
    const [saleOfferSaving, setSaleOfferSaving] = useState(false);


    const canActOn = (pending: any): { allowed: boolean; reason?: string } => {
        if (!user) return { allowed: false, reason: 'Not signed in' };
        if (pending.requestedBy === user.uid) return { allowed: false, reason: 'You cannot approve your own request' };
        if (user.role === 'OWNER' || user.role === 'CEO' ||
            (user.role === 'MANAGER' && (user.businessRoles || []).includes('CFO'))) return { allowed: true };
        return { allowed: false, reason: 'Only the CFO or the CEO can approve this sale' };
    };

    const canWithdraw = (pending: any): { allowed: boolean; reason?: string } => {
        if (!user) return { allowed: false, reason: 'Not signed in' };
        if (pending.requestedBy === user.uid || user.role === 'OWNER' || user.role === 'CEO') {
            return { allowed: true };
        }
        return { allowed: false, reason: 'Not the requester or a senior admin' };
    };

    const loadData = async () => {
        try {
            const [buyersRes, batchesRes, mastersRes, assignmentsRes, offersRes] = await Promise.all([
                getAdminData('admin_listBuyers'),
                getAdminData('admin_listBatches'),
                getAdminData('admin_listMasterBatches'),
                getAdminData('admin_listAssignments'),
                getAdminData('admin_listSaleOffers'),
            ]);
            const freshBuyers = buyersRes.buyers || [];
            setBuyers(freshBuyers);
            setBuyersLoaded(Array.isArray(buyersRes.buyers));
            setAllBatches(batchesRes.batches || []);
            setAllMasters(mastersRes.masters || []);
            setBatchOwners(assignmentsRes.batchOwners || {});
            setMasterOwners(assignmentsRes.masterOwners || {});
            setChildToMaster(assignmentsRes.childToMaster || {});
            setSaleOffers(offersRes.offers || []);
            if (financeChief) {
                getAdminData('finance_listSales').then(setFinanceView).catch(() => setFinanceView(null));
            } else setFinanceView(null);
            setSaleOffersPage(1);

            // Sync the open Assign modal (if any) with fresh data
            if (assignBuyer) {
                const fresh = freshBuyers.find((b: Buyer) => b.id === assignBuyer.id);
                if (fresh) setAssignBuyer(fresh);
            }
        } catch (err: any) {
            setError(isForbiddenResponse(err) ? 'refused' : 'failure');
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        loadData();
    }, []);

    // ── Ownership resolution (used by the assign modal) ──
    const resolveBatchOwner = (batchId: string): { companyName: string; viaMaster?: string; self?: boolean } | null => {
        if (!assignBuyer) return null;

        // Already assigned directly to this buyer → not a conflict, allow remove
        if (assignBuyer.allowedBatchIds.includes(batchId)) return null;

        // 1. Direct owner (someone else has it directly)
        const direct = batchOwners[batchId];
        if (direct && direct !== assignBuyer.companyName) {
            return { companyName: direct };
        }
        // Edge case: direct === assignBuyer.companyName is handled by the
        // early-return above (allowedBatchIds check), so no extra branch needed.

        // 2. Child of any bulk — locked regardless of who owns the bulk.
        const parentMaster = childToMaster[batchId];
        if (parentMaster) {
            const bulkOwner = masterOwners[parentMaster]; // may be undefined
            return {
                companyName: bulkOwner || 'a bulk shipment',
                viaMaster: parentMaster,
                self: bulkOwner === assignBuyer.companyName,
            };
        }

        return null;
    };

    const resolveMasterOwner = (masterBatchNumber: string): { companyName: string } | null => {
        if (!assignBuyer) return null;
        if (assignBuyer.allowedMasterBatchIds.includes(masterBatchNumber)) return null;
        const owner = masterOwners[masterBatchNumber];
        if (owner && owner !== assignBuyer.companyName) return { companyName: owner };
        return null;
    };

    const handleCreate = async (e: React.FormEvent) => {
        e.preventDefault();
        setSaving(true);
        setFormError(null);
        try {
            await getAdminData('admin_createBuyer', {
                email: formEmail,
                companyName: formCompany,
                contactPerson: formContact,
                allowedBatchIds: [],
                allowedMasterBatchIds: [],
            });
            setCreateOpen(false);
            setFormEmail('');
            setFormCompany('');
            setFormContact('');
            await loadData();
        } catch (err: any) {
            if (isForbiddenResponse(err)) { setError('refused'); return; }
            setFormError(err.message || 'Failed to create buyer');
        } finally {
            setSaving(false);
        }
    };

    const resetSaleOfferForm = () => {
        setSaleOfferBuyerId('');
        setSaleOfferBuyerName('');
        setSaleOfferBuyerEmail('');
        setSaleOfferContactPerson('');
        setSaleOfferDestination('');
        setSaleOfferBatchIds([]);
        setSaleOfferPrice('');
        setSaleOfferTerms('');
        setSaleOfferUpfront('50');
        setSaleOfferBalanceDays('5');
        setSaleOfferError(null);
    };

    const handleSaleOfferBuyerChange = (buyerId: string) => {
        setSaleOfferBuyerId(buyerId);
        const selectedBuyer = buyers.find(buyer => buyer.id === buyerId);
        setSaleOfferBuyerName(selectedBuyer?.companyName || '');
        setSaleOfferBuyerEmail(selectedBuyer?.email || '');
        setSaleOfferContactPerson(selectedBuyer?.contactPerson || '');
    };

    const hasMeasuredKernelQcPass = (batch: BatchSummary) =>
        batch.kernelQcVerdict === 'PASS'
        && Number(batch.kernelQcDate) > 0
        && Number(batch.kernelMoistureContent) > 0;
    const availableSaleOfferBatches = allBatches.filter(batch => {
        const sharedEligibility = ['PREMIUM', 'STANDARD'].includes(batch.qualityGrade)
            && batch.isTraced === true
            && batch.isAssigned !== true
            && batch.isSold !== true
            && batch.isReceived !== true
            && batch.isActiveOffer !== true
            && batch.inProcess !== true;
        if (!sharedEligibility) return false;
        if (batch.packed === true) return hasMeasuredKernelQcPass(batch);
        if (batch.productType === 'KERNEL') {
            return hasMeasuredKernelQcPass(batch) && Number(batch.kernelOutputKg) > 0;
        }
        return batch.productType === 'RCN';
    });
    const getSaleWeightKg = (batch: BatchSummary) => {
        if (batch.packed === true) return Number(batch.packedWeightKg) || 0;
        if (batch.productType === 'KERNEL') {
            return Number(batch.kernelOutputKg) > 0 ? Number(batch.kernelOutputKg) : 0;
        }
        return Number(batch.weightKg) || 0;
    };
    const saleOfferBatches = availableSaleOfferBatches.filter(batch => saleOfferBatchIds.includes(batch.batchId));
    const saleOfferTotalWeightKg = saleOfferBatches.reduce((sum, batch) => sum + getSaleWeightKg(batch), 0);
    const saleOfferTotalFcfa = (Number(saleOfferPrice) || 0) * saleOfferTotalWeightKg;
    const saleOfferMoney = (amount: number) => new Intl.NumberFormat('fr-FR').format(amount);

    const handleSendSaleOffer = async (event: React.FormEvent) => {
        event.preventDefault();
        setSaleOfferError(null);
        if (!saleOfferBuyerName.trim() || !saleOfferBuyerEmail.trim() || saleOfferBatchIds.length === 0
            || !Number.isFinite(Number(saleOfferPrice)) || Number(saleOfferPrice) <= 0 || !saleOfferTerms.trim()) {
            setSaleOfferError('Complete all fields and select at least one batch.');
            return;
        }

        const dueDays = Number(saleOfferBalanceDays);
        if (!saleOfferBalanceDays.trim() || !Number.isInteger(dueDays) || dueDays < 0 || dueDays > 365) {
            setSaleOfferError('Balance due days must be an integer from 0 to 365.');
            return;
        }
        setSaleOfferSaving(true);
        try {
            const result = await getAdminData('admin_createSaleOffer', {
                buyerName: saleOfferBuyerName,
                buyerEmail: saleOfferBuyerEmail,
                contactPerson: saleOfferContactPerson,
                destination: saleOfferDestination,
                batchIds: saleOfferBatchIds,
                pricePerKgFcfa: Number(saleOfferPrice),
                paymentTerms: saleOfferTerms,
                upfrontPercent: Number(saleOfferUpfront),
                balanceDueDays: dueDays,
            });
            setSaleOfferOpen(false);
            resetSaleOfferForm();
            await loadData();
            setLastNotified({
                email: result.emailSent
                    ? `Sale offer sent to ${saleOfferBuyerEmail}`
                    : 'Sale offer created, but the buyer email was not sent.',
                ok: true,
            });
            setTimeout(() => setLastNotified(null), 6000);
        } catch (err: any) {
            if (isForbiddenResponse(err)) { setError('refused'); return; }
            setSaleOfferError(err?.message || 'Failed to send sale offer');
        } finally {
            setSaleOfferSaving(false);
        }
    };

    const handleResendSaleOffer = async (offer: SaleOfferSummary) => {
        if (resendingOfferId) return;
        setResendingOfferId(offer.offerId);
        try {
            const result = await getAdminData('admin_resendSaleOffer', { offerId: offer.offerId });
            await loadData();
            const message = result.emailSent
                ? `Offer link resent to ${offer.buyerEmail || offer.buyerName}`
                : result.error === 'email_bounced'
                    ? 'Offer link could not be resent — address bounced'
                    : 'Offer link could not be resent — sending failed';
            setLastNotified({ email: message, ok: !!result.emailSent });
            setTimeout(() => setLastNotified(null), 6000);
        } catch (err: any) {
            const code = String(err?.message || '');
            const message = code === 'resend_too_soon' ? 'Wait a minute before resending.'
                : code === 'email_bounced' ? 'Offer link could not be resent — address bounced'
                    : 'Offer link could not be resent — sending failed';
            setLastNotified({ email: message, ok: false });
            setTimeout(() => setLastNotified(null), 6000);
        } finally {
            setResendingOfferId(null);
        }
    };

    const handleUpdate = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!editBuyer) return;
        setSaving(true);
        setFormError(null);
        try {
            await getAdminData('admin_updateBuyer', {
                buyerId: editBuyer.id,
                companyName: formCompany,
                contactPerson: formContact,
                email: editBuyer.email,
                emailBounced: editBuyer.emailBounced,
            });
            setEditBuyer(null);
            await loadData();
        } catch (err: any) {
            if (isForbiddenResponse(err)) { setError('refused'); return; }
            setFormError(err.message || 'Failed to update');
        } finally {
            setSaving(false);
        }
    };

    const handleAssignToggle = async (id: string, kind: 'batch' | 'master' = 'batch') => {
        if (!assignBuyer) return;
        const list = kind === 'master' ? assignBuyer.allowedMasterBatchIds : assignBuyer.allowedBatchIds;
        const isAssigned = list.includes(id);

        try {
            const result = await getAdminData('admin_assignBatches', {
                buyerId: assignBuyer.id,
                batchIds: [id],
                kind,
                mode: isAssigned ? 'remove' : 'add',
            });

            if (result.pending) {
                setLastNotified({
                    email: 'Queued for approval — a Manager or Owner must approve before the buyer is notified.',
                    ok: true,
                });
                setTimeout(() => setLastNotified(null), 6000);
            } else if (isAssigned) {
                setLastNotified({ email: `Removed from ${assignBuyer.companyName}`, ok: true });
                setTimeout(() => setLastNotified(null), 4000);
            } else if (result.notified !== undefined) {
                setLastNotified({ email: assignBuyer.email, ok: !!result.notified });
                setTimeout(() => setLastNotified(null), 6000);
            }

            await loadData();
        } catch (err: any) {
            if (isForbiddenResponse(err)) { setError('refused'); return; }
            const raw = err?.message || '';
            if (raw.includes('already_assigned_to_other_buyer')) {
                alert(raw.replace('already_assigned_to_other_buyer', '').trim() || 'Already assigned to another buyer.');
            } else if (raw.includes('buyer_already_has_other_kind')) {
                alert(assignKind === 'batch'
                    ? 'This buyer already holds bulk shipments. Remove them first.'
                    : 'This buyer already holds individual batches. Remove them first.');
            } else if (raw.includes('pending_already_exists')) {
                alert('This assignment is already pending approval.');
            } else {
                alert('Failed to update assignment: ' + raw);
            }
        }
    };

    const handleDelete = async (buyer: Buyer) => {
        if (!window.confirm(`Delete buyer "${buyer.companyName}"? This cannot be undone.`)) return;
        try {
            await getAdminData('admin_deleteBuyer', { buyerId: buyer.id });
            await loadData();
        } catch (err: any) {
            if (isForbiddenResponse(err)) { setError('refused'); return; }
            alert('Failed to delete: ' + err.message);
        }
    };

    const handleApprove = async (buyerId: string, pendingId: string) => {
        try {
            const result = await getAdminData('admin_approveAssignment', { buyerId, pendingId });
            if (result.approved) {
                setLastNotified({ email: 'approved', ok: true });
                setTimeout(() => setLastNotified(null), 4000);
            }
            await loadData();
        } catch (err: any) {
            if (isForbiddenResponse(err)) { setError('refused'); return; }
            const raw = err?.message || 'Approval failed';
            alert(raw.replace(/^[a-z_]+:\s*/i, '') || raw);
        }
    };

    const handleReject = (buyerId: string, pendingId: string) => {
        setRejectTarget({ buyerId, pendingId });
        setRejectReason('');
    };

    const confirmReject = async () => {
        if (!rejectTarget || !rejectReason.trim()) return;
        try {
            await getAdminData('admin_rejectAssignment', {
                buyerId: rejectTarget.buyerId,
                pendingId: rejectTarget.pendingId,
                reason: rejectReason.trim(),
            });
            setRejectTarget(null);
            setRejectReason('');
            await loadData();
        } catch (err: any) {
            if (isForbiddenResponse(err)) { setError('refused'); return; }
            alert(err?.message || 'Rejection failed');
        }
    };

    const handleWithdraw = (buyerId: string, pendingId: string) => {
        setWithdrawTarget({ buyerId, pendingId });
    };

    const confirmWithdraw = async () => {
        if (!withdrawTarget) return;
        const { buyerId, pendingId } = withdrawTarget;
        setWithdrawTarget(null);
        try {
            await getAdminData('admin_withdrawAssignment', { buyerId, pendingId });
            await loadData();
        } catch (err: any) {
            if (isForbiddenResponse(err)) { setError('refused'); return; }
            alert(err?.message || 'Withdrawal failed');
        }
    };

    const openEdit = (buyer: Buyer) => {
        setEditBuyer(buyer);
        setFormCompany(buyer.companyName);
        setFormContact(buyer.contactPerson || '');
        setFormError(null);
    };

    const openAssign = (buyer: Buyer) => {
        setAssignBuyer(buyer);
        setAssignKind(buyer.allowedMasterCount > 0 ? 'master' : 'batch');
    };

    const filteredBuyers = buyers.filter(b =>
        b.companyName.toLowerCase().includes(searchQuery.toLowerCase())
        || b.email.toLowerCase().includes(searchQuery.toLowerCase())
        || b.contactPerson?.toLowerCase().includes(searchQuery.toLowerCase())
    );

    // ── Intelligence metrics ────────────────────────────
    const intel = useMemo(() => {
        const total = buyers.length;
        const active = buyers.filter(b => b.isActive).length;
        const totalAssignments = buyers.reduce((s, b) => s + b.allowedBatchCount, 0);
        const totalPending = buyers.reduce((s, b) => s + ((b as any).pendingCount || 0), 0);
        const totalBulk = buyers.reduce((s, b) => s + b.allowedMasterCount, 0);
        const unassigned = buyers.filter(b => b.allowedBatchCount === 0 && b.allowedMasterCount === 0).length;
        const neverLoggedIn = buyers.filter(b => !b.uid).length;
        const avgAssignments = total > 0 ? (totalAssignments + totalBulk) / total : 0;
        const bounced = buyers.filter(b => b.emailBounced === true).length;
        const topBuyer = [...buyers].sort(
            (a, b) => (b.allowedBatchCount + b.allowedMasterCount) - (a.allowedBatchCount + a.allowedMasterCount)
        )[0];
        return { total, active, totalAssignments, totalBulk, unassigned, neverLoggedIn, avgAssignments, topBuyer, bounced, totalPending };
    }, [buyers]);

    const financeSales = sortFinanceSales(financeView?.sales || []);
    const filteredFinanceSales = financeFilter(financeSales, financeFilterName);
    const filteredFinanceTotalPages = Math.max(1, Math.ceil(filteredFinanceSales.length / SALE_OFFERS_PER_PAGE));
    const financePageClamped = Math.min(financePage, filteredFinanceTotalPages);
    const financePageItems = filteredFinanceSales.slice(
        (financePageClamped - 1) * SALE_OFFERS_PER_PAGE,
        financePageClamped * SALE_OFFERS_PER_PAGE,
    );
    const filteredSaleOffers = saleOffers
        .filter(offer => saleOffersFilterName === 'All' || offer.status === saleOffersFilterName.toUpperCase())
        .slice().sort((a,b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    const saleOffersTotalPages = Math.max(1, Math.ceil(filteredSaleOffers.length / SALE_OFFERS_PER_PAGE));
    const saleOffersPageClamped = Math.min(saleOffersPage, saleOffersTotalPages);
    const saleOffersPageItems = filteredSaleOffers.slice(
        (saleOffersPageClamped - 1) * SALE_OFFERS_PER_PAGE,
        saleOffersPageClamped * SALE_OFFERS_PER_PAGE,
    );
    const sortedAudit = [...(financeView?.audit || [])].sort((a,b) => {
        const time = (value: any) => typeof value === 'number' ? value : new Date(value || 0).getTime();
        return time(b.createdAt) - time(a.createdAt);
    });
    const filteredAudit = auditFilter(sortedAudit, auditFilterName);
    const auditPageCount = Math.max(1, Math.ceil(filteredAudit.length / 10));
    const auditPageClamped = Math.min(auditPage, auditPageCount);
    const allAuditPageItems = filteredAudit.slice((auditPageClamped - 1) * 10, auditPageClamped * 10);
    const auditSaleFor = (event: any) => financeSales.find(sale => sale.offerId === event.saleId);
    const eventDate = (value: any) => {
        const date = new Date(typeof value === 'number' ? value : value || '');
        return Number.isFinite(date.getTime()) ? date.toLocaleString() : '—';
    };
    const portalToneStyles = {
        grey: { edge: '#B9B2A2', bg: '#EFEAE0', text: '#59544C', line: '#59544C' },
        amber: { edge: '#D9A62E', bg: '#F6ECD2', text: '#8A6414', line: '#8A6414' },
        teal: { edge: '#178A6B', bg: '#DDF0E9', text: '#0E5F49', line: '#0E5F49' },
        blue: { edge: '#2F6B9A', bg: '#E2EDF5', text: '#24567E', line: '#24567E' },
        green: { edge: '#0E6B3C', bg: '#E3F0E7', text: '#0A5530', line: '#0A5530' },
        red: { edge: '#B3402A', bg: '#F8E4DD', text: '#B3402A', line: '#B3402A' },
        solidGreen: { edge: '#0A5530', bg: '#0E6B3C', text: '#FFFFFF', line: '#0A5530' },
    };
    const screen11StateLabel = (sale: any) => {
        if (sale.state === 'RECONCILED') return 'Reconciled';
        if (Number(sale.overdueDays || 0) > 0) return 'Delivered · balance overdue';
        const labels: Record<string, string> = { AGREED: 'Agreed', INVOICED: 'Invoiced · upfront pending', UPFRONT_RECEIVED: 'Upfront received', DISPATCHED: 'Dispatched', DELIVERED: 'Delivered', BALANCE_RECEIVED: 'Balance received' };
        return labels[sale.state] || 'Agreed';
    };
    const offerToneStyles = {
        pending: portalToneStyles.amber,
        accepted: portalToneStyles.green,
        rejected: portalToneStyles.red,
    };

    if (loading) {
        return (
            <div className="min-h-screen relative overflow-hidden pt-[72px]">
                <DashboardNavbar />
                <Section className="flex items-center justify-center min-h-[60vh]">
                    <div className="relative w-24 h-24 mx-auto">
                        <div className="absolute inset-0 rounded-full border-b-2 border-primary animate-spin" />
                        <div className="absolute inset-0 flex items-center justify-center">
                            <GiFarmer className="text-primary text-3xl" />
                        </div>
                    </div>
                </Section>
            </div>
        );
    }

    if (error) {
        return (
            <div className="min-h-screen relative overflow-hidden pt-[72px]">
                <DashboardNavbar />
                <Section className="py-12">
                    <div className="max-w-md mx-auto">
                        <InfoCard icon={FaUserShield} title={error === 'refused' ? 'Not part of your role' : 'Access Error'} variant="accent" showInfoBadge={false}>
                            <Typography variant="body" className="text-gray-700 mb-4 text-sm">
                                {error === 'refused'
                                    ? "This page isn't shown for your role. If you need it for your work, ask Hamza."
                                    : 'Something went wrong loading this page. Try again.'}
                            </Typography>
                            {error === 'refused' ? (
                                <button onClick={() => { window.location.href = '/dashboard'; }} className="bg-primary text-white px-6 py-2 rounded-full text-sm font-medium">
                                    Go to Dashboard
                                </button>
                            ) : (
                                <button onClick={() => { setError(null); setLoading(true); void loadData(); }} className="bg-primary text-white px-6 py-2 rounded-full text-sm font-medium">
                                    Retry
                                </button>
                            )}
                        </InfoCard>
                    </div>
                </Section>
            </div>
        );
    }

    return (
        <div className="min-h-screen relative overflow-hidden pt-[72px]">
            <DashboardNavbar />

            {/* ── Hero ──────────────────────────────────────── */}
            <Section fullHeight={false} className="flex items-center justify-center min-h-[40vh] relative">
                <div className="max-w-6xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-8 lg:py-12">
                <motion.div className="grid grid-cols-1 lg:grid-cols-2 gap-8 lg:gap-12 items-center" initial="hidden" animate="visible" variants={staggerContainer}>
                    <motion.div className="text-center lg:text-left" variants={fadeIn}>
                        <Typography variant="subhead" className="uppercase tracking-widest text-primary mb-4">
                            <FaUsers className="inline mr-3 text-accent" />
                            Buyer Relations
                        </Typography>
                    <motion.h1
                        className="font-display text-3xl md:text-4xl lg:text-5xl text-text-dark mb-4 leading-tight"
                        variants={fadeIn}
                        style={{ letterSpacing: '-0.03em' }}
                    >
                        Buyer Management
                    </motion.h1>
                    <motion.div variants={fadeIn}>
                        <Typography variant="lead" className="text-text-dark mb-6 text-base lg:text-lg max-w-lg mx-auto lg:mx-0">
                            Provision buyer accounts, grant portal access, and assign the exact batches or bulk shipments each buyer can see.
                        </Typography>
                    </motion.div>
                    <div className="flex flex-wrap justify-center lg:justify-start gap-2 mb-2">
                        <span className="inline-flex items-center gap-1.5 px-3 py-1 bg-primary/10 text-primary text-xs rounded-full font-medium"><FaUsers aria-hidden="true" />Buyer accounts</span>
                        <span className="inline-flex items-center gap-1.5 px-3 py-1 bg-accent/10 text-accent text-xs rounded-full font-medium"><FaCheckCircle aria-hidden="true" />Live data</span>
                    </div>
                    </motion.div>
                    <motion.div className="mx-auto w-full max-w-md lg:ml-auto" variants={fadeIn}>
                        <GlassCard>
                            <div className="mb-5 flex items-center justify-between gap-4"><h2 className="text-2xl font-semibold text-text-dark">Buyers at a glance</h2><FaUsers className="text-xl text-accent/70" aria-hidden="true" /></div>
                            <div className="space-y-3">{[
                                { label: 'Total buyers', value: intel.total },
                                { label: 'Active', value: intel.active },
                                { label: 'Never logged in', value: intel.neverLoggedIn },
                                { label: 'Unassigned', value: intel.unassigned },
                            ].map(item => <div key={item.label} className="flex items-center justify-between gap-4 border-b border-gray-200/60 pb-3 last:border-b-0 last:pb-0"><span className="text-sm text-gray-600">{item.label}</span><span className="text-lg font-semibold text-text-dark">{buyersLoaded ? item.value : '—'}</span></div>)}</div>
                        </GlassCard>
                    </motion.div>
                </motion.div>
                </div>
            </Section>

            <div className="dashboard-content container mx-auto px-4 py-6 relative z-10 max-w-6xl">
                {/* ── Workflow banner ────────────────────────── */}
                <motion.div
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    className="mb-8"
                >
                    <GlassCard className="!p-0">
                        <div className="p-4 sm:p-5">
                            <div className="flex items-center gap-2 mb-3">
                                <FaLightbulb className="text-amber-500" />
                                <Typography variant="small" className="font-semibold text-primary">
                                    How buyer onboarding works
                                </Typography>
                            </div>
                            <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
                                {[
                                    { icon: FaUserPlus, label: 'Create buyer', hint: 'Company + email' },
                                    { icon: FaLink,     label: 'Assign shipments', hint: 'Batches or bulk' },
                                    { icon: FaEnvelope, label: 'Buyer receives link', hint: 'Via /portal/login' },
                                    { icon: FaCheckCircle, label: 'Buyer sees shipments', hint: 'Only assigned' },
                                ].map((step, i) => (
                                    <div key={i} className="flex items-start gap-3">
                                        <div className="w-8 h-8 rounded-full bg-primary/10 flex items-center justify-center flex-shrink-0">
                                            <step.icon className="text-primary text-sm" />
                                        </div>
                                        <div>
                                            <div className="text-sm font-medium text-primary">{step.label}</div>
                                            <div className="text-xs text-gray-500">{step.hint}</div>
                                        </div>
                                    </div>
                                ))}
                            </div>
                        </div>
                    </GlassCard>
                </motion.div>

                {/* ── KPI Cards ─────────────────────────────── */}
                <motion.div
                    className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-6"
                    initial="hidden"
                    animate="visible"
                    variants={staggerContainer}
                >
                    <GlassCard>
                        <motion.div variants={fadeIn} className="text-center">
                            <div className="bg-primary/10 p-3 rounded-full w-fit mx-auto mb-2">
                                <FaUsers className="text-xl text-primary" />
                            </div>
                            <div className="text-2xl font-bold text-primary">{intel.total}</div>
                            <div className="text-xs text-gray-600 mt-1">Total Buyers</div>
                        </motion.div>
                    </GlassCard>
                    <GlassCard>
                        <motion.div variants={fadeIn} className="text-center">
                            <div className="bg-green-100 p-3 rounded-full w-fit mx-auto mb-2">
                                <FaCheckCircle className="text-xl text-green-600" />
                            </div>
                            <div className="text-2xl font-bold text-green-600">{intel.active}</div>
                            <div className="text-xs text-gray-600 mt-1">Active</div>
                        </motion.div>
                    </GlassCard>
                    <GlassCard>
                        <motion.div variants={fadeIn} className="text-center">
                            <div className="bg-accent/10 p-3 rounded-full w-fit mx-auto mb-2">
                                <FaBox className="text-xl text-accent" />
                            </div>
                            <div className="text-2xl font-bold text-accent">
                                {intel.totalAssignments}
                                {intel.totalBulk > 0 && (
                                    <span className="text-sm text-blue-600 ml-1">+ {intel.totalBulk} bulk</span>
                                )}
                            </div>
                            <div className="text-xs text-gray-600 mt-1">Assignments</div>
                        </motion.div>
                    </GlassCard>
                    <GlassCard>
                        <motion.div variants={fadeIn} className="text-center">
                            <div className="bg-blue-100 p-3 rounded-full w-fit mx-auto mb-2">
                                <FaChartLine className="text-xl text-blue-600" />
                            </div>
                            <div className="text-2xl font-bold text-blue-600">{intel.avgAssignments.toFixed(1)}</div>
                            <div className="text-xs text-gray-600 mt-1">Avg. per buyer</div>
                        </motion.div>
                    </GlassCard>
                </motion.div>

                {/* ── Intelligence strip ────────────────────── */}
                {/* Pending Approvals */}
                {intel.totalPending > 0 && (
                    <motion.div
                        initial={{ opacity: 0, y: 10 }}
                        animate={{ opacity: 1, y: 0 }}
                        className="mb-6 rounded-2xl border-2 border-purple-200 bg-purple-50/60 backdrop-blur-sm p-4"
                    >
                        <div className="flex items-center gap-2 mb-3">
                            <FaClock className="text-purple-600" />
                            <Typography variant="small" className="font-semibold text-purple-800">
                                {intel.totalPending} pending approval{intel.totalPending !== 1 ? 's' : ''}
                            </Typography>
                        </div>

                        <div className="space-y-2">
                            {buyers.flatMap(b =>
                                (b.pendingAssignments || []).map((p: any) => {
                                    const gate = canActOn(p);
                                    const withdrawGate = canWithdraw(p);
                                    const master = p.kind === 'master' ? allMasters.find(m => p.items.includes(m.masterBatchNumber)) : undefined;
                                    const ids: string[] = master ? master.batchNumbers : (p.items || []);
                                    const lots = ids.map(id => allBatches.find(batch => batch.batchId === id || batch.id === id))
                                        .filter((batch): batch is BatchSummary => !!batch);
                                    const offer = saleOffers.find(o => o.buyerId === b.id && o.status === 'ACCEPTED'
                                        && ids.every(id => o.batchIds.includes(id)));
                                    return (
                                        <div key={p.id} className="bg-white/80 rounded-xl p-3 flex flex-col gap-3">
                                            <div className="flex-1 min-w-0">
                                                <div className="text-sm font-medium text-primary truncate">
                                                    {b.companyName} — {p.kind === 'master' ? 'Bulk shipment' : `${p.items.length} batch${p.items.length !== 1 ? 'es' : ''}`}
                                                </div>
                                                <div className="text-xs text-gray-500">
                                                    {p.items.join(', ')} · requested by{' '}
                                                    <span className="font-medium text-gray-700">{p.requestedByName}</span>{' '}
                                                    {p.requestedByRole && (
                                                        <span className="text-gray-400">({p.requestedByRole})</span>
                                                    )}{' '}
                                                    {relativeTime(p.requestedAt)}
                                                </div>
                                                {p.paymentSummary && <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950">
                                                    <strong>Upfront status</strong>
                                                    <p>{p.paymentSummary.upfrontReceived ? 'Upfront received' :
                                                        p.paymentSummary.received > 0 ? 'Upfront partially received' : 'Upfront not yet received'}</p>
                                                    <p>Expected upfront · {Number(p.paymentSummary.expectedUpfront).toLocaleString()} FCFA</p>
                                                    <p>Received · {Number(p.paymentSummary.received).toLocaleString()} FCFA</p>
                                                    {(p.paymentSummary.receipts || []).map((r: any) => <p key={r.id}>{r.bankReference} · {r.valueDate}</p>)}
                                                    {p.paymentSummary.waiver && <p>CEO waiver · {p.paymentSummary.waiver.actorName} · {p.paymentSummary.waiver.reason}</p>}
                                                </div>}
                                                <div className="mt-3 space-y-2 text-xs text-gray-700">
                                                    <div>Contact: {offer?.contactPerson || b.contactPerson || 'Not recorded'}</div>
                                                    {master && <div>Master {master.masterBatchNumber} · {master.totalBatches} lots · {master.totalWeightKg.toLocaleString()} kg · {master.grades || '—'}</div>}
                                                    {lots.map(lot => {
                                                        const finishedKernel = lot.packed === true || lot.productType === 'KERNEL';
                                                        return (
                                                        <div key={lot.id} className="rounded-lg bg-gray-50 p-2">
                                                            <div className="font-semibold">{lot.batchId.split('-').pop()}</div>
                                                            <div>{finishedKernel ? 'Kernel' : 'Raw'} kg: {Number(lot.saleWeightKg ?? lot.packedWeightKg ?? lot.weightKg).toLocaleString()} · Cartons: {lot.cartonCount?.toLocaleString() ?? '—'}</div>
                                                            <div>Programme grade: {lot.qualityGrade || '—'}</div>
                                                            <div>Kernel QC: {finishedKernel ? (lot.kernelQcVerdict || '—') : '—'} · Moisture: {lot.kernelMoistureContent ? lot.kernelMoistureContent + '%' : '—'} · {lot.kernelQcDate ? new Date(lot.kernelQcDate).toLocaleDateString() : '—'}</div>
                                                        </div>
                                                        );
                                                    })}
                                                    {offer ? <>
                                                        <div>Price: {saleOfferMoney(offer.pricePerKgFcfa)} FCFA/kg · Total: {saleOfferMoney(offer.totalFcfa)} FCFA</div>
                                                        <div>Payment terms: {offer.paymentTerms || '—'} · Destination: {offer.destination || '—'}</div>
                                                    </> : <div>No sale offer on record — direct Set Export</div>}
                                                </div>
                                            </div>
                                            <div className="flex items-center gap-2 flex-shrink-0">
                                                {gate.allowed ? (
                                                    <>
                                                        <button
                                                            onClick={() => handleApprove(b.id, p.id)}
                                                            className="px-3 py-1.5 bg-green-600 text-white rounded-lg text-xs font-medium hover:bg-green-700 transition"
                                                        >
                                                            Approve
                                                        </button>
                                                        <button
                                                            onClick={() => handleReject(b.id, p.id)}
                                                            className="px-3 py-1.5 bg-red-50 text-red-600 border border-red-200 rounded-lg text-xs font-medium hover:bg-red-100 transition"
                                                        >
                                                            Reject
                                                        </button>
                                                    </>
                                                ) : !withdrawGate.allowed ? (
                                                    <span className="text-xs text-gray-400 px-3 py-1.5 rounded-lg bg-gray-50 border border-gray-200">
                                                        {gate.reason}
                                                    </span>
                                                ) : null}
                                                {withdrawGate.allowed && (
                                                    <button
                                                        onClick={() => handleWithdraw(b.id, p.id)}
                                                        className="px-3 py-1.5 bg-red-50 text-red-600 border border-red-200 rounded-lg text-xs font-medium hover:bg-red-100 transition"
                                                    >
                                                        Withdraw
                                                    </button>
                                                )}
                                            </div>
                                        </div>
                                    );
                                })
                            )}
                        </div>
                    </motion.div>
                )}
                {((financeChief && financeView) || saleOffers.length > 0) && <div className="mb-6 p-0">
                    <div className="mb-5 flex flex-wrap gap-4 rounded-xl bg-white/60 backdrop-blur-sm border border-white/40 px-4 py-3 text-sm font-medium text-[#45413B]">{[['#B9B2A2','Grey — nothing owed yet'],['#D9A62E','Amber — waiting on money or a reply'],['#2F6B9A','Blue — in transit'],['#0E6B3C','Green — progress / accepted'],['#B3402A','Red — problem'],['#0A5530','Solid green — closed']].map(([color,label])=><span key={label} className="inline-flex items-center gap-2"><i className="h-3 w-3 rounded" style={{background:color}}/>{label}</span>)}</div>
                    <div className={`grid grid-cols-1 gap-6 ${financeChief && financeView && saleOffers.length?'lg:grid-cols-2':''}`}>
                    {financeChief && financeView && <section aria-label="Finance read-only" className="min-w-0"><header className="mb-3"><div className="flex justify-between gap-3"><h3 className="text-xl font-bold text-primary"><FaWallet className="mr-2 inline"/>Finance · Read-only</h3><span>{financeSales.length} sales</span></div><p className="mt-1 text-sm">Overview — most urgent first. Viewing only; receipts are recorded in the app.</p></header>
                    <div className="mb-4 flex flex-wrap gap-2">{['All','Waiting','Overdue','Closed'].map(f=><button key={f} type="button" onClick={()=>{setFinanceFilterName(f);setFinancePage(1)}} className={`rounded-full border border-[#E8DFC9] px-4 py-2 ${financeFilterName===f?'bg-[#191817] text-white':'border-[#E8DFC9] text-[#59544C]'}`}>{f} <span className="opacity-70">{f==='All'?financeSales.length:financeFilter(financeSales,f).length}</span></button>)}</div>
                    <div className="space-y-3">{financePageItems.map(s=>{const t=portalToneStyles[financeTone(s)], waiting=financeWaiting(s), overdue=Number(s.overdueDays||0)>0;return <details key={s.offerId} className="relative overflow-hidden rounded-2xl bg-white/60 backdrop-blur-sm border border-white/40 shadow-md p-4 pl-5"><i className="absolute inset-y-0 left-0 w-1" style={{background:t.edge}}/><summary className="cursor-pointer list-none"><div className="flex items-start justify-between gap-3"><b className="text-lg">{s.buyerName}</b><span className="shrink-0 rounded-full px-3 py-1 text-xs font-bold uppercase" style={{background:t.bg,color:t.text}}>{screen11StateLabel(s)}</span></div>{s.state==='AGREED'?<p className="mt-2 text-sm">Agreed total <b>{Number(s.invoiceTotal||s.totalFcfa||s.agreedTotal||0).toLocaleString()} FCFA</b> · not invoiced yet</p>:<p className="mt-2 text-sm">Received {Number(s.received||0).toLocaleString()} · Outstanding <b>{Number(s.outstanding||0).toLocaleString()} FCFA</b></p>}{s.state!=='AGREED'&&<div className="mt-3 h-2 rounded-full bg-[#F2EAD9]"><div className="h-full rounded-full bg-[#0E6B3C]" style={{width:`${Math.min(100,Number(s.invoiceTotal||s.totalFcfa||0)?Number(s.received||0)/Number(s.invoiceTotal||s.totalFcfa)*100:0)}%`}}/></div>}<p className="mt-3 flex items-center gap-2 text-sm font-semibold" style={{color:t.line}}>{overdue?<FaClock/>:waiting?<FaLock/>:<FaCheck/>}{overdue?`Balance was due ${s.balanceDueDate?new Date(s.balanceDueDate).toLocaleDateString():'—'} · ${s.overdueDays} days late`:waiting?`Dispatch held — ${Number(s.expectedUpfront||0).toLocaleString()} FCFA upfront expected`:s.state==='AGREED'?`Invoice is issued on approval · terms ${s.paymentTerms||'50 / 50'}`:s.state==='RECONCILED'?'Closed · matched to bank statement':s.state==='UPFRONT_RECEIVED'?'Upfront received · awaiting dispatch':s.state==='DISPATCHED'?`In transit${s.destination?` to ${s.destination}`:''}`:s.state==='DELIVERED'?`Delivered · balance due ${s.balanceDueDate?new Date(s.balanceDueDate).toLocaleDateString():'—'}`:s.state==='BALANCE_RECEIVED'?'Balance received · awaiting reconciliation':screen11StateLabel(s)}</p><div className="mt-3 flex flex-wrap gap-2">{(s.batchIds||[]).map((id:string,i:number)=><span key={i} className="rounded-full bg-[#F1EBDD] px-3 py-1 text-xs font-semibold">{shortLotId(id)}</span>)}{s.invoiceNumber&&<span className="rounded-full bg-[#F1EBDD] px-3 py-1 text-xs">{s.invoiceNumber}</span>}{s.isSimulation&&<span className="rounded-full bg-[#F1EBDD] px-3 py-1 text-xs">SIM</span>}</div></summary><div className="mt-3 space-y-2 border-t border-[#E8DFC9] pt-3 text-sm"><p>Full sale reference: {s.offerId}</p>{(s.batchIds||[]).map((id:string,i:number)=><p key={`full-${i}`}>Full lot ID: {id}</p>)}{s.waiver?.reason&&<p>Gate waiver reason: {s.waiver.reason}</p>}</div>{(s.events||[]).filter((e:any)=>String(e.kind).includes('RECEIPT')).map((e:any)=><p key={e.id} className="mt-3 border-t border-[#E8DFC9] pt-3 text-sm">{auditLabel(e.kind)} · {Number(e.amountFcfa||0).toLocaleString()} FCFA · {e.bankReference||'no bank reference'} · value date {e.valueDate||'—'}{e.reason?` · ${e.reason}`:''}</p>)}</details>})}{!financePageItems.length&&<p className="rounded-xl bg-white p-4">Nothing in this state.</p>}</div>
                    {filteredFinanceTotalPages>1&&<Pager page={financePageClamped} pages={filteredFinanceTotalPages} setPage={setFinancePage}/>}</section>}
                    {(financeChief&&financeView||saleOffers.length>0)&&<section aria-label="Sale offers" className="min-w-0"><header className="mb-3"><div className="flex justify-between gap-3"><h3 className="text-xl font-bold text-primary"><FaTags className="mr-2 inline"/>Sale offers</h3><span>{saleOffers.length} sent</span></div><p className="mt-1 text-sm">Newest first. Pending is the only amber here — it is waiting on the buyer.</p></header><div className="mb-4 flex flex-wrap gap-2">{['All','Pending','Accepted','Rejected'].map(f=><button key={f} type="button" onClick={()=>{setSaleOffersFilterName(f);setSaleOffersPage(1)}} className={`rounded-full border border-[#E8DFC9] px-4 py-2 ${saleOffersFilterName===f?'bg-[#191817] text-white':'border-[#E8DFC9] text-[#59544C]'}`}>{f} <span className="opacity-70">{f==='All'?saleOffers.length:saleOffers.filter(o=>o.status===f.toUpperCase()).length}</span></button>)}</div><div className="space-y-3">{saleOffersPageItems.map(o=>{const n=saleOfferNextStep(o,financeView?.audit||[]),t=offerToneStyles[n.kind],kernel=(o.batches||[]).some((b:any)=>b.packed||b.productType==='KERNEL');return <article key={o.offerId} className="relative overflow-hidden rounded-2xl bg-white/60 backdrop-blur-sm border border-white/40 shadow-md p-4 pl-5"><i className="absolute inset-y-0 left-0 w-1" style={{background:t.edge}}/><div className="flex justify-between gap-3"><b className="text-lg">{o.buyerName}</b><span className="rounded-full px-3 py-1 text-xs font-bold uppercase" style={{background:t.bg,color:t.text}}>{o.status==='PENDING'?'Pending':o.status==='ACCEPTED'?'Accepted':'Rejected'}</span></div><p className="mt-2 text-sm"><b>{saleOfferMoney(Number(o.pricePerKgFcfa)||0)} FCFA/kg</b> · {Number(o.totalWeightKg||0).toLocaleString()} kg · total {saleOfferMoney(Number(o.totalFcfa)||0)} FCFA</p><p className="mt-3 text-sm font-semibold" style={{color:t.text}}>{n.kind==='pending'?'◷':n.kind==='accepted'?'✓':'×'} {n.text}</p><div className="mt-3 flex flex-wrap gap-2">{(o.batchIds||[]).map((id:string)=><span key={id} className="rounded-full bg-[#F1EBDD] px-3 py-1 text-xs">{shortLotId(id)}</span>)}<span className="rounded-full bg-[#F1EBDD] px-3 py-1 text-xs">{kernel?'Kernel':'RCN'}{o.qualityGrade?` · ${o.qualityGrade}`:''}</span></div>{o.status==='PENDING'&&<button type="button" onClick={()=>void handleResendSaleOffer(o)} disabled={resendingOfferId!==null} className="mt-3 rounded-full bg-[#D9C7A7] px-4 py-2 text-sm font-semibold text-[#191817] disabled:opacity-60">{resendingOfferId===o.offerId?'Sending…':'Resend offer'}</button>}</article>})}{!saleOffersPageItems.length&&<p className="rounded-xl bg-white p-4">Nothing in this state.</p>}</div>{saleOffersTotalPages>1&&<Pager page={saleOffersPageClamped} pages={saleOffersTotalPages} setPage={setSaleOffersPage}/>}</section>}
                    </div>
                    {financeChief&&financeView&&<section aria-label="Finance audit" className="mt-6 rounded-2xl bg-white/60 backdrop-blur-sm border border-white/40 shadow-md p-4"><header className="flex flex-wrap items-center justify-between gap-3"><h3 className="text-xl font-bold text-primary">▤ Finance audit <small className="text-sm font-normal">{sortedAudit.length} events · newest first</small></h3><button type="button" onClick={()=>{setAuditPage(1);setAuditOpen(true)}} className="rounded-full bg-[#E3F0E7] px-4 py-2 font-semibold text-[#0A5530]">View all audit</button></header><div className="mt-4 flex flex-wrap gap-2">{['All','Receipts','Waivers','Reversals'].map(f=><button key={f} onClick={()=>{setAuditFilterName(f);setAuditExpanded(false)}} className={`rounded-full border border-[#E8DFC9] px-4 py-2 ${auditFilterName===f?'bg-[#191817] text-white':'border-[#E8DFC9]'}`}>{f}</button>)}</div><div className="mt-3 divide-y divide-[#E8DFC9]">{filteredAudit.slice(0,auditExpanded?8:5).map(e=><div key={e.id} className="flex gap-3 py-4"><span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl" style={{backgroundColor:String(e.kind).includes('REVERS')||String(e.kind).includes('DISPATCH_BLOCKED')?'#F8E4DD':String(e.kind).includes('WAIVER')||String(e.kind).includes('INVOICE')?'#F3EBD8':'#E3F0E7',color:String(e.kind).includes('REVERS')||String(e.kind).includes('DISPATCH_BLOCKED')?'#B3402A':String(e.kind).includes('WAIVER')||String(e.kind).includes('INVOICE')?'#80601C':'#0A5530'}}>{String(e.kind).includes('REVERS')?<FaUndo/>:String(e.kind).includes('WAIVER')?<FaExclamationTriangle/>:String(e.kind).includes('DISPATCH')?<FaLock/>:String(e.kind).includes('DELIVERY')?<FaCheck/>:String(e.kind).includes('INVOICE')?<FaFileInvoiceDollar/>:<FaWallet/>}</span><div><b>{auditLabel(e.kind)}</b><p className="text-sm text-[#59544C]">{shortLotId(auditSaleFor(e)?.batchIds?.[0]||e.batchId||e.saleId)} · {auditSaleFor(e)?.buyerName||e.buyerName||''} · {e.actorName||''}{e.capacity?` (${e.capacity})`:''} · {eventDate(e.createdAt)}{e.amountFcfa?` · ${Number(e.amountFcfa).toLocaleString()} FCFA`:''}{e.bankReference?` · bank ref ${e.bankReference}`:''}{e.valueDate?` · value date ${e.valueDate}`:''}{e.reason?` · reason: ${e.reason}`:''}</p></div></div>)}</div><footer className="mt-3 flex items-center justify-between gap-3 border-t border-[#E8DFC9] pt-4 text-sm"><span>Showing latest {Math.min(auditExpanded?8:5,filteredAudit.length)} of {filteredAudit.length} · full trail behind View all</span>{filteredAudit.length>5&&<button type="button" onClick={()=>setAuditExpanded(v=>!v)} className="inline-flex items-center gap-2 rounded-full border border-[#E8DFC9] bg-[#F3EBD8] px-4 py-2 font-semibold">{auditExpanded?'Show less — latest 5 only':`Show ${Math.min(3,filteredAudit.length-5)} more`}{auditExpanded?<FaChevronUp/>:<FaChevronDown/>}</button>}</footer></section>}
                </div>}
                <Transition.Root show={auditOpen} as={Fragment}>
                    <Dialog as="div" className="relative z-50" onClose={() => setAuditOpen(false)}>
                        <Transition.Child as={Fragment} enter="ease-out duration-200" enterFrom="opacity-0" enterTo="opacity-100" leave="ease-in duration-150" leaveFrom="opacity-100" leaveTo="opacity-0"><div className="fixed inset-0 bg-black/40 backdrop-blur-sm" /></Transition.Child>
                        <div className="fixed inset-0 z-50 overflow-y-auto"><div className="flex min-h-full items-center justify-center p-4">
                            <Dialog.Panel className="w-full max-w-4xl rounded-2xl bg-white/60 backdrop-blur-sm border border-white/40 p-5 shadow-xl">
                                <div className="flex items-center justify-between gap-4"><Dialog.Title className="text-xl font-bold text-primary">Finance audit · {filteredAudit.length} events</Dialog.Title><button type="button" onClick={() => setAuditOpen(false)} className="rounded-full bg-white px-4 py-2" aria-label="Close audit">Close</button></div>
                                <div className="mt-4 flex flex-wrap gap-2">{['All','Receipts','Waivers','Reversals'].map(f=><button key={f} type="button" onClick={()=>{setAuditFilterName(f);setAuditPage(1)}} className={`rounded-full border border-[#E8DFC9] px-4 py-2 ${auditFilterName===f?'bg-[#191817] text-white':'border-[#E8DFC9] bg-white'}`}>{f}</button>)}</div>
                                <div className="mt-4 max-h-[65vh] divide-y divide-[#E8DFC9] overflow-y-auto rounded-xl bg-white/60 backdrop-blur-sm border border-white/40 px-4">{allAuditPageItems.map(e=><article key={e.id} className="py-4"><b>{auditLabel(e.kind)}</b><p className="text-sm text-[#59544C]">{shortLotId(auditSaleFor(e)?.batchIds?.[0]||e.batchId||e.saleId)} · {auditSaleFor(e)?.buyerName||e.buyerName||''} · {e.actorName||''}{e.capacity?` (${e.capacity})`:''} · {eventDate(e.createdAt)}{e.amountFcfa?` · ${Number(e.amountFcfa).toLocaleString()} FCFA`:''}{e.bankReference?` · bank ref ${e.bankReference}`:''}{e.valueDate?` · value date ${e.valueDate}`:''}{e.reason?` · reason: ${e.reason}`:''}</p></article>)}</div>
                                {auditPageCount>1&&<Pager page={auditPageClamped} pages={auditPageCount} setPage={setAuditPage}/>}
                            </Dialog.Panel>
                        </div></div>
                    </Dialog>
                </Transition.Root>
                {(intel.unassigned > 0 || intel.neverLoggedIn > 0 || (intel.topBuyer && (intel.topBuyer.allowedBatchCount + intel.topBuyer.allowedMasterCount) > 0)) && (
                    <motion.div
                        initial={{ opacity: 0, y: 10 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{ delay: 0.15 }}
                        className="grid grid-cols-1 md:grid-cols-3 gap-3 mb-6"
                    >
                        {intel.unassigned > 0 && (
                            <div className="rounded-xl border border-amber-200 bg-amber-50/60 backdrop-blur-sm p-3 flex items-start gap-3">
                                <FaExclamationTriangle className="text-amber-600 mt-0.5" />
                                <div className="text-sm">
                                    <div className="font-medium text-amber-800">{intel.unassigned} unassigned buyer{intel.unassigned !== 1 ? 's' : ''}</div>
                                    <div className="text-xs text-amber-700">Created but no shipments yet — assign to activate.</div>
                                </div>
                            </div>
                        )}
                        {intel.neverLoggedIn > 0 && (
                            <div className="rounded-xl border border-blue-200 bg-blue-50/60 backdrop-blur-sm p-3 flex items-start gap-3">
                                <FaUserClock className="text-blue-600 mt-0.5" />
                                <div className="text-sm">
                                    <div className="font-medium text-blue-800">{intel.neverLoggedIn} never logged in</div>
                                    <div className="text-xs text-blue-700">Buyer hasn't clicked their magic link yet.</div>
                                </div>
                            </div>
                        )}
                        {intel.bounced > 0 && (
                            <div className="rounded-xl border border-red-200 bg-red-50/60 backdrop-blur-sm p-3 flex items-start gap-3">
                                <FaEnvelope className="text-red-600 mt-0.5" />
                                <div className="text-sm">
                                    <div className="font-medium text-red-800">
                                        {intel.bounced} buyer{intel.bounced !== 1 ? 's' : ''} with bounced email
                                    </div>
                                    <div className="text-xs text-red-700">
                                        Notifications won't reach them — update email or clear the flag.
                                    </div>
                                </div>
                            </div>
                        )}
                        {intel.topBuyer && (intel.topBuyer.allowedBatchCount + intel.topBuyer.allowedMasterCount) > 0 && (
                            <div className="rounded-xl border border-green-200 bg-green-50/60 backdrop-blur-sm p-3 flex items-start gap-3">
                                <FaTrophy className="text-green-600 mt-0.5" />
                                <div className="text-sm">
                                    <div className="font-medium text-green-800">Top buyer: {intel.topBuyer.companyName}</div>
                                    <div className="text-xs text-green-700">
                                        {intel.topBuyer.allowedBatchCount + intel.topBuyer.allowedMasterCount} shipment{
                                        (intel.topBuyer.allowedBatchCount + intel.topBuyer.allowedMasterCount) !== 1 ? 's' : ''
                                    } assigned
                                    </div>
                                </div>
                            </div>
                        )}
                    </motion.div>
                )}

                {lastNotified && (
                    <div className={`mb-4 rounded-xl border p-3 text-sm ${lastNotified.ok ? 'border-purple-200 bg-purple-50 text-purple-700' : 'border-amber-200 bg-amber-50 text-amber-700'}`}>
                        {lastNotified.ok ? lastNotified.email : 'Error — check logs'}
                    </div>
                )}

                {/* ── Actions row (Create + Search) ─────────── */}
                <div className="flex flex-col sm:flex-row justify-between items-stretch sm:items-center gap-3 mb-6">
                    <div className="relative flex-1 max-w-md">
                        <FaSearch className="absolute left-4 top-3.5 text-gray-400" />
                        <input
                            type="text"
                            placeholder="Search by company, email, or contact…"
                            value={searchQuery}
                            onChange={(e) => setSearchQuery(e.target.value)}
                            className="w-full pl-11 pr-4 py-3 rounded-full border border-gray-300 bg-white/70 backdrop-blur-sm text-sm focus:outline-none focus:ring-2 focus:ring-primary"
                        />
                    </div>
                    <div className="flex flex-col sm:flex-row gap-2">
                        {canManageBuyers && (
                            <button
                                onClick={() => { resetSaleOfferForm(); setSaleOfferOpen(true); }}
                                className="flex items-center justify-center gap-2 border border-primary bg-white text-primary px-5 py-3 rounded-full font-medium hover:bg-primary/5 transition text-sm"
                            >
                                New Sale Offer
                            </button>
                        )}
                        {canManageBuyers && <button
                            onClick={() => { setCreateOpen(true); setFormError(null); setFormEmail(''); setFormCompany(''); setFormContact(''); }}
                            className="flex items-center justify-center gap-2 bg-gradient-to-r from-primary to-accent text-white px-5 py-3 rounded-full font-medium shadow-md hover:shadow-lg transition text-sm"
                        >
                            <FaUserPlus /> Create Buyer
                        </button>}
                    </div>
                </div>

                {/* ── Buyers list ───────────────────────────── */}
                {filteredBuyers.length === 0 ? (
                    <GlassCard>
                        <div className="text-center py-10">
                            <div className="bg-primary/10 p-4 rounded-full w-fit mx-auto mb-4">
                                <FaUsers className="text-3xl text-primary" />
                            </div>
                            <Typography variant="h4" className="text-primary mb-2">
                                {buyers.length === 0 ? 'No buyers yet' : 'No matches'}
                            </Typography>
                            <Typography variant="body" className="text-gray-500 mb-4 text-sm max-w-md mx-auto">
                                {buyers.length === 0
                                    ? 'Create your first buyer to start granting portal access.'
                                    : 'Try a different search term.'}
                            </Typography>
                            {buyers.length === 0 && canManageBuyers && (
                                <button
                                    onClick={() => setCreateOpen(true)}
                                    className="bg-gradient-to-r from-primary to-accent text-white px-6 py-2.5 rounded-full text-sm font-medium inline-flex items-center gap-2"
                                >
                                    <FaUserPlus /> Create First Buyer
                                </button>
                            )}
                        </div>
                    </GlassCard>
                ) : (
                    <div className="space-y-3">
                        {filteredBuyers.map((buyer) => {
                            const totalAssigned = buyer.allowedBatchCount + buyer.allowedMasterCount;
                            const isUnassigned = totalAssigned === 0;
                            const statusColor = !buyer.isActive
                                ? 'bg-gray-400'
                                : isUnassigned
                                    ? 'bg-amber-400'
                                    : buyer.allowedMasterCount > 0
                                        ? 'bg-blue-500'
                                        : 'bg-green-500';
                            return (
                                <motion.div
                                    key={buyer.id}
                                    initial={{ opacity: 0, y: 10 }}
                                    animate={{ opacity: 1, y: 0 }}
                                >
                                    <div className="relative bg-white/60 backdrop-blur-sm border border-white/40 rounded-2xl shadow-md overflow-hidden hover:shadow-lg transition-shadow">
                                        <div className={`absolute left-0 top-0 bottom-0 w-1 ${statusColor}`} />
                                        <div className="p-5 pl-6">
                                            <div className="flex flex-col md:flex-row justify-between gap-4">
                                                <div className="flex-1 min-w-0">
                                                    <div className="flex items-center gap-2 mb-1 flex-wrap">
                                                        <span className="font-semibold text-primary text-lg truncate">{buyer.companyName}</span>
                                                        {buyer.isActive ? (
                                                            <span className="px-2 py-0.5 bg-green-100 text-green-700 text-xs rounded-full">Active</span>
                                                        ) : (
                                                            <span className="px-2 py-0.5 bg-gray-100 text-gray-600 text-xs rounded-full">Inactive</span>
                                                        )}
                                                        {buyer.uid ? (
                                                            <span className="px-2 py-0.5 bg-blue-100 text-blue-700 text-xs rounded-full inline-flex items-center gap-1">
                                                                <FaLock className="text-[9px]" /> Activated
                                                            </span>
                                                        ) : (
                                                            <span className="px-2 py-0.5 bg-amber-100 text-amber-700 text-xs rounded-full inline-flex items-center gap-1">
                                                                <FaUserClock className="text-[9px]" /> Not logged in
                                                            </span>
                                                        )}
                                                        {buyer.emailBounced && (
                                                            <span
                                                                className="px-2 py-0.5 bg-red-100 text-red-700 text-xs rounded-full inline-flex items-center gap-1"
                                                                title={`${buyer.emailBounceType === 'complaint' ? 'Marked as spam' : 'Email bounced'} on ${buyer.lastBounceAt ? new Date(buyer.lastBounceAt).toLocaleDateString() : 'unknown'}`}
                                                            >
                                                                <FaExclamationTriangle className="text-[9px]" />
                                                                Email {buyer.emailBounceType === 'complaint' ? 'spam-flagged' : 'bounced'}
                                                            </span>
                                                        )}
                                                        {isUnassigned && (
                                                            <span className="px-2 py-0.5 bg-red-100 text-red-700 text-xs rounded-full inline-flex items-center gap-1">
                                                                <FaExclamationTriangle className="text-[9px]" /> No shipments
                                                            </span>
                                                        )}
                                                        {(buyer.pendingCount ?? 0) > 0 && (
                                                            <span className="px-2 py-0.5 bg-purple-100 text-purple-700 text-xs rounded-full inline-flex items-center gap-1">
                                                                <FaClock className="text-[9px]" /> {buyer.pendingCount} pending
                                                             </span>
                                                        )}
                                                        {buyer.allowedMasterCount > 0 && (
                                                            <span className="px-2 py-0.5 bg-blue-100 text-blue-700 text-xs rounded-full inline-flex items-center gap-1">
                                                                <FaShip className="text-[9px]" /> Bulk
                                                            </span>
                                                        )}
                                                    </div>

                                                    <div className="text-sm text-gray-600 space-y-0.5">
                                                        <div className="flex items-center gap-2">
                                                            <FaEnvelope className="text-[10px] text-gray-400" />
                                                            <span className="truncate">{buyer.email}</span>
                                                        </div>
                                                        {buyer.contactPerson && (
                                                            <div className="text-xs text-gray-500 pl-4">{buyer.contactPerson}</div>
                                                        )}
                                                    </div>

                                                    <div className="mt-3 flex items-center gap-3 text-xs text-gray-500 flex-wrap">
                                                        <span className="inline-flex items-center gap-1">
                                                            <FaBox className="text-[10px]" />
                                                            <strong className={buyer.allowedBatchCount > 0 ? 'text-primary' : 'text-gray-400'}>
                                                                {buyer.allowedBatchCount}
                                                            </strong>
                                                            {' '}batch{buyer.allowedBatchCount !== 1 ? 'es' : ''}
                                                        </span>
                                                        {buyer.allowedMasterCount > 0 && (
                                                            <>
                                                                <span className="text-gray-300">·</span>
                                                                <span className="inline-flex items-center gap-1 text-blue-700">
                                                                    <FaShip className="text-[10px]" />
                                                                    <strong>{buyer.allowedMasterCount}</strong> bulk shipment{buyer.allowedMasterCount !== 1 ? 's' : ''}
                                                                </span>
                                                            </>
                                                        )}
                                                        <span className="text-gray-300">·</span>
                                                        <span title={buyer.lastLoginAt || 'Never'}>
                                                            {buyer.uid ? `Last seen ${relativeTime(buyer.lastLoginAt)}` : 'Awaiting first login'}
                                                        </span>
                                                        <span className="text-gray-300">·</span>
                                                        <span title={buyer.createdAt}>
                                                            Created {relativeTime(buyer.createdAt)}
                                                        </span>
                                                    </div>

                                                    {(buyer.allowedBatchIds.length > 0 || buyer.allowedMasterBatchIds.length > 0) && (
                                                        <div className="mt-2 flex flex-wrap gap-1">
                                                            {buyer.allowedBatchIds.slice(0, 4).map((bid) => (
                                                                <span key={bid} className="px-2 py-0.5 bg-primary/10 text-primary text-[10px] rounded-full font-mono">
                                                                    {bid}
                                                                </span>
                                                            ))}
                                                            {buyer.allowedBatchIds.length > 4 && (
                                                                <span className="px-2 py-0.5 bg-gray-100 text-gray-600 text-[10px] rounded-full">
                                                                    +{buyer.allowedBatchIds.length - 4} more
                                                                </span>
                                                            )}
                                                            {buyer.allowedMasterBatchIds.slice(0, 2).map((mid) => (
                                                                <span key={mid} className="px-2 py-0.5 bg-blue-100 text-blue-700 text-[10px] rounded-full font-mono inline-flex items-center gap-1">
                                                                    <FaShip className="text-[8px]" />
                                                                    {mid}
                                                                </span>
                                                            ))}
                                                            {buyer.allowedMasterBatchIds.length > 2 && (
                                                                <span className="px-2 py-0.5 bg-gray-100 text-gray-600 text-[10px] rounded-full">
                                                                    +{buyer.allowedMasterBatchIds.length - 2} bulk
                                                                </span>
                                                            )}
                                                        </div>
                                                    )}
                                                </div>

                                                <div className="flex gap-2 flex-wrap md:flex-nowrap md:items-start">
                                                    {canManageBuyers && <button
                                                        onClick={() => openAssign(buyer)}
                                                        className="px-3 py-2 bg-primary/10 text-primary rounded-lg text-xs font-medium hover:bg-primary/20 transition flex items-center gap-1.5"
                                                    >
                                                        <FaBox className="text-[10px]" />
                                                        Assign
                                                    </button>}
                                                    {canManageBuyers && <button
                                                        onClick={() => openEdit(buyer)}
                                                        className="px-3 py-2 bg-white/70 border border-gray-200 rounded-lg text-xs font-medium hover:bg-white transition flex items-center gap-1.5"
                                                    >
                                                        <FaEdit className="text-[10px]" />
                                                        Edit
                                                    </button>}
                                                    {canDeleteBuyers && <button
                                                        onClick={() => handleDelete(buyer)}
                                                        className="px-3 py-2 bg-red-50 text-red-600 border border-red-200 rounded-lg text-xs font-medium hover:bg-red-100 transition flex items-center gap-1.5"
                                                    >
                                                        <FaTrash className="text-[10px]" />
                                                        Delete
                                                    </button>}
                                                </div>
                                            </div>
                                        </div>
                                    </div>
                                </motion.div>
                            );
                        })}
                    </div>
                )}
            </div>

            {/* ── Create Modal ───────────────────────────────── */}
            <Transition.Root show={createOpen} as={Fragment}>
                <Dialog as="div" className="relative z-50" onClose={() => setCreateOpen(false)}>
                    <Transition.Child as={Fragment} enter="ease-out duration-200" enterFrom="opacity-0" enterTo="opacity-100" leave="ease-in duration-150" leaveFrom="opacity-100" leaveTo="opacity-0">
                        <div className="fixed inset-0 bg-black/40 backdrop-blur-sm" />
                    </Transition.Child>
                    <div className="fixed inset-0 z-50 overflow-y-auto">
                        <div className="flex min-h-full items-center justify-center p-4">
                            <Dialog.Panel className="w-full max-w-md bg-white rounded-2xl shadow-xl p-6">
                                <div className="flex justify-between items-center mb-4">
                                    <Dialog.Title className="text-lg font-semibold text-primary">Create Buyer</Dialog.Title>
                                    <button onClick={() => setCreateOpen(false)} className="text-gray-400 hover:text-gray-600">
                                        <FaTimes />
                                    </button>
                                </div>
                                <form onSubmit={handleCreate} className="space-y-4">
                                    <div>
                                        <label className="block text-sm font-medium text-gray-700 mb-1">Email *</label>
                                        <input
                                            type="email"
                                            value={formEmail}
                                            onChange={(e) => setFormEmail(e.target.value)}
                                            required
                                            className="w-full px-4 py-2 rounded-lg border border-gray-300 focus:outline-none focus:ring-2 focus:ring-primary text-sm"
                                            placeholder="procurement@nutriglobal.com"
                                        />
                                    </div>
                                    <div>
                                        <label className="block text-sm font-medium text-gray-700 mb-1">Company Name *</label>
                                        <input
                                            type="text"
                                            value={formCompany}
                                            onChange={(e) => setFormCompany(e.target.value)}
                                            required
                                            className="w-full px-4 py-2 rounded-lg border border-gray-300 focus:outline-none focus:ring-2 focus:ring-primary text-sm"
                                            placeholder="NutriGlobal BV"
                                        />
                                    </div>
                                    <div>
                                        <label className="block text-sm font-medium text-gray-700 mb-1">Contact Person</label>
                                        <input
                                            type="text"
                                            value={formContact}
                                            onChange={(e) => setFormContact(e.target.value)}
                                            className="w-full px-4 py-2 rounded-lg border border-gray-300 focus:outline-none focus:ring-2 focus:ring-primary text-sm"
                                            placeholder="Jan de Vries"
                                        />
                                    </div>
                                    {formError && (
                                        <div className="bg-red-50 border border-red-200 rounded-lg p-2">
                                            <Typography variant="small" className="text-red-700 text-xs">{formError}</Typography>
                                        </div>
                                    )}
                                    <div className="flex gap-2 pt-2">
                                        <button type="button" onClick={() => setCreateOpen(false)} className="flex-1 px-4 py-2 border border-gray-300 rounded-lg text-sm font-medium">
                                            Cancel
                                        </button>
                                        <button type="submit" disabled={saving} className="flex-1 bg-primary text-white px-4 py-2 rounded-lg text-sm font-medium disabled:opacity-50">
                                            {saving ? 'Creating...' : 'Create Buyer'}
                                        </button>
                                    </div>
                                </form>
                            </Dialog.Panel>
                        </div>
                    </div>
                </Dialog>
            </Transition.Root>

            {/* ── New Sale Offer Modal ─────────────────────── */}
            <Transition.Root show={saleOfferOpen} as={Fragment}>
                <Dialog as="div" className="relative z-50" onClose={() => setSaleOfferOpen(false)}>
                    <Transition.Child as={Fragment} enter="ease-out duration-200" enterFrom="opacity-0" enterTo="opacity-100" leave="ease-in duration-150" leaveFrom="opacity-100" leaveTo="opacity-0">
                        <div className="fixed inset-0 bg-black/40 backdrop-blur-sm" />
                    </Transition.Child>
                    <div className="fixed inset-0 z-50 overflow-y-auto">
                        <div className="flex min-h-full items-center justify-center p-4">
                            <Dialog.Panel className="w-full max-w-2xl bg-white rounded-2xl shadow-xl p-6">
                                <div className="flex justify-between items-center mb-5">
                                    <div>
                                        <Dialog.Title className="text-xl font-semibold text-primary">New Sale Offer</Dialog.Title>
                                        <p className="text-sm text-gray-500 mt-1">Agree the batches, price and payment terms with the buyer.</p>
                                    </div>
                                    <button type="button" onClick={() => setSaleOfferOpen(false)} className="text-gray-400 hover:text-gray-600" aria-label="Close sale offer">
                                        <FaTimes />
                                    </button>
                                </div>
                                <form onSubmit={handleSendSaleOffer} className="space-y-4">
                                    <div>
                                        <label className="block text-sm font-medium text-gray-700 mb-1">Buyer</label>
                                        <select
                                            value={saleOfferBuyerId}
                                            onChange={event => handleSaleOfferBuyerChange(event.target.value)}
                                            className="w-full px-4 py-2 rounded-lg border border-gray-300 focus:outline-none focus:ring-2 focus:ring-primary text-sm"
                                        >
                                            <option value="">New buyer</option>
                                            {buyers.map(buyer => <option key={buyer.id} value={buyer.id}>{buyer.companyName} · {buyer.email}</option>)}
                                        </select>
                                    </div>
                                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                                        <div>
                                            <label className="block text-sm font-medium text-gray-700 mb-1">Buyer name *</label>
                                            <input
                                                type="text"
                                                value={saleOfferBuyerName}
                                                onChange={event => setSaleOfferBuyerName(event.target.value)}
                                                required
                                                placeholder="Buyer company or trading name"
                                                className="w-full px-4 py-2 rounded-lg border border-gray-300 focus:outline-none focus:ring-2 focus:ring-primary text-sm"
                                            />
                                        </div>
                                        <div>
                                            <label className="block text-sm font-medium text-gray-700 mb-1">Buyer email *</label>
                                            <input
                                                type="email"
                                                value={saleOfferBuyerEmail}
                                                onChange={event => setSaleOfferBuyerEmail(event.target.value)}
                                                required
                                                placeholder="procurement@buyer.com"
                                                className="w-full px-4 py-2 rounded-lg border border-gray-300 focus:outline-none focus:ring-2 focus:ring-primary text-sm"
                                            />
                                        </div>
                                    </div>
                                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                                        <div>
                                            <label className="block text-sm font-medium text-gray-700 mb-1">Contact person</label>
                                            <input
                                                type="text"
                                                value={saleOfferContactPerson}
                                                onChange={event => setSaleOfferContactPerson(event.target.value)}
                                                placeholder="Contact person"
                                                className="w-full px-4 py-2 rounded-lg border border-gray-300 focus:outline-none focus:ring-2 focus:ring-primary text-sm"
                                            />
                                        </div>
                                        <div>
                                            <label className="block text-sm font-medium text-gray-700 mb-1">Destination</label>
                                            <input
                                                type="text"
                                                value={saleOfferDestination}
                                                onChange={event => setSaleOfferDestination(event.target.value)}
                                                placeholder="Abidjan, Côte d'Ivoire"
                                                className="w-full px-4 py-2 rounded-lg border border-gray-300 focus:outline-none focus:ring-2 focus:ring-primary text-sm"
                                            />
                                        </div>
                                    </div>
                                    <div>
                                        <div className="flex justify-between items-center mb-1">
                                            <label className="block text-sm font-medium text-gray-700">Batches *</label>
                                            <span className="text-xs text-gray-500">Available batches · select at least one</span>
                                        </div>
                                        <div className="max-h-56 overflow-y-auto rounded-xl border border-gray-200 divide-y divide-gray-100">
                                            {availableSaleOfferBatches.length === 0 ? (
                                                <p className="p-4 text-sm text-gray-500">No available traced batches.</p>
                                            ) : availableSaleOfferBatches.map(batch => {
                                                const selected = saleOfferBatchIds.includes(batch.batchId);
                                                return (
                                                    <label key={batch.id} className={`flex items-center gap-3 p-3 cursor-pointer ${selected ? 'bg-primary/5' : 'hover:bg-gray-50'}`}>
                                                        <input
                                                            type="checkbox"
                                                            checked={selected}
                                                            onChange={() => setSaleOfferBatchIds(current => selected
                                                                ? current.filter(id => id !== batch.batchId)
                                                                : [...current, batch.batchId])}
                                                            className="h-4 w-4 rounded border-gray-300 text-primary focus:ring-primary"
                                                        />
                                                        <span className="min-w-0 flex-1">
                                                            <span className="flex flex-wrap items-center gap-1.5">
                                                                <span className="font-mono text-sm font-medium text-gray-900 truncate">{batch.batchId}</span>
                                                                <span className={`px-2 py-0.5 text-[10px] rounded-full flex-shrink-0 ${batch.packed || batch.productType === 'KERNEL' ? 'bg-amber-100 text-amber-800' : 'bg-sky-100 text-sky-800'}`}>
                                                                    {batch.packed || batch.productType === 'KERNEL' ? 'Kernel' : 'RCN'}
                                                                </span>
                                                                {batch.regradeGrade && batch.regradeGrade !== batch.intakeGrade && (
                                                                    <span className="px-2 py-0.5 text-[10px] rounded-full flex-shrink-0 bg-orange-100 text-orange-800">
                                                                        Re-graded
                                                                    </span>
                                                                )}
                                                            </span>
                                                            <span className="block text-xs text-gray-500">
                                                                {batch.processingDate ? new Date(batch.processingDate).toLocaleDateString() : '—'} · {batch.qualityGrade} · KOR {batch.korGPerKg ?? '—'} g/kg · {(getSaleWeightKg(batch) / 1000).toFixed(1)}T
                                                            </span>
                                                        </span>
                                                    </label>
                                                );
                                            })}
                                        </div>
                                    </div>
                                    <div>
                                        <label className="block text-sm font-medium text-gray-700 mb-1">Agreed price (FCFA/kg) *</label>
                                        <input
                                            type="number"
                                            min="0.01"
                                            step="any"
                                            value={saleOfferPrice}
                                            onChange={event => setSaleOfferPrice(event.target.value)}
                                            required
                                            className="w-full px-4 py-2 rounded-lg border border-gray-300 focus:outline-none focus:ring-2 focus:ring-primary text-sm"
                                            placeholder="Price per kilogram"
                                        />
                                        <p className="mt-2 text-sm text-gray-600">
                                            Total: {saleOfferPrice || '0'} × {saleOfferMoney(saleOfferTotalWeightKg)} kg = {saleOfferMoney(saleOfferTotalFcfa)} FCFA
                                        </p>
                                    </div>
                                    <div>
                                        <label className="block text-sm font-medium text-gray-700 mb-1">Upfront percentage</label>
                                        <input type="number" min="0" max="100" step="1" required value={saleOfferUpfront}
                                            onChange={event => setSaleOfferUpfront(event.target.value)}
                                            className="w-full px-4 py-2 rounded-lg border border-gray-300 text-sm" />
                                    </div>
                                    <div>
                                        <label className="block text-sm font-medium text-gray-700 mb-1">Balance due (days after delivery)</label>
                                        <input type="number" min="0" max="365" step="1" required value={saleOfferBalanceDays}
                                            onChange={event => setSaleOfferBalanceDays(event.target.value)}
                                            onInvalid={() => setSaleOfferError('Balance due days must be an integer from 0 to 365.')}
                                            className="w-full px-4 py-2 rounded-lg border border-gray-300 text-sm" />
                                        <p className="mt-1 text-sm text-gray-600">Balance is due this many days after delivery. Unpaid balances become overdue after that date.</p>
                                    </div>
                                    <div>
                                        <label className="block text-sm font-medium text-gray-700 mb-1">Payment terms *</label>
                                        <textarea
                                            value={saleOfferTerms}
                                            onChange={event => setSaleOfferTerms(event.target.value)}
                                            required
                                            rows={3}
                                            className="w-full px-4 py-2 rounded-lg border border-gray-300 focus:outline-none focus:ring-2 focus:ring-primary text-sm"
                                            placeholder="Describe the agreed payment terms"
                                        />
                                    </div>
                                    {saleOfferError && (
                                        <div className="bg-red-50 border border-red-200 rounded-lg p-3">
                                            <Typography variant="small" className="text-red-700 text-xs">{saleOfferError}</Typography>
                                        </div>
                                    )}
                                    <div className="flex gap-2 pt-2">
                                        <button type="button" onClick={() => setSaleOfferOpen(false)} className="flex-1 px-4 py-2 border border-gray-300 rounded-lg text-sm font-medium">Cancel</button>
                                        <button type="submit" disabled={saleOfferSaving} className="flex-1 bg-primary text-white px-4 py-2 rounded-lg text-sm font-medium disabled:opacity-50">
                                            {saleOfferSaving ? 'Sending...' : 'Send offer'}
                                        </button>
                                    </div>
                                </form>
                            </Dialog.Panel>
                        </div>
                    </div>
                </Dialog>
            </Transition.Root>

            {/* ── Edit Modal ──────────────────────────────────── */}
            <Transition.Root show={!!editBuyer} as={Fragment}>
                <Dialog as="div" className="relative z-50" onClose={() => setEditBuyer(null)}>
                    <Transition.Child as={Fragment} enter="ease-out duration-200" enterFrom="opacity-0" enterTo="opacity-100" leave="ease-in duration-150" leaveFrom="opacity-100" leaveTo="opacity-0">
                        <div className="fixed inset-0 bg-black/40 backdrop-blur-sm" />
                    </Transition.Child>
                    <div className="fixed inset-0 z-50 overflow-y-auto">
                        <div className="flex min-h-full items-center justify-center p-4">
                            <Dialog.Panel className="w-full max-w-md bg-white rounded-2xl shadow-xl p-6">
                                <div className="flex justify-between items-center mb-4">
                                    <Dialog.Title className="text-lg font-semibold text-primary">Edit Buyer</Dialog.Title>
                                    <button onClick={() => setEditBuyer(null)} className="text-gray-400 hover:text-gray-600">
                                        <FaTimes />
                                    </button>
                                </div>
                                <form onSubmit={handleUpdate} className="space-y-4">
                                    {editBuyer?.emailBounced && (
                                        <div className="bg-amber-50 border border-amber-200 rounded-lg p-3 mb-2">
                                            <div className="flex items-start gap-2">
                                                <FaExclamationTriangle className="text-amber-600 mt-0.5 flex-shrink-0" />
                                                <div className="flex-1">
                                                    <Typography variant="small" className="font-semibold text-amber-800">
                                                        Email previously bounced
                                                    </Typography>
                                                    <Typography variant="small" className="text-amber-700 text-xs">
                                                        {editBuyer.emailBounceType === 'complaint'
                                                            ? 'This address was marked as spam.'
                                                            : 'The last email we sent to this address bounced.'}
                                                    </Typography>
                                                    <Typography variant="small" className="text-amber-700 text-xs mt-1">
                                                        Change the email below to a new address (this will automatically clear the bounce flag), or click below to just clear the flag.
                                                    </Typography>
                                                    <button
                                                        type="button"
                                                        onClick={() => setEditBuyer({ ...editBuyer, emailBounced: false })}
                                                        className="mt-2 text-xs text-amber-700 hover:text-amber-900 underline font-medium"
                                                    >
                                                        Clear bounce flag without changing email
                                                    </button>
                                                </div>
                                            </div>
                                        </div>
                                    )}
                                    {editBuyer?.auditTrail && editBuyer.auditTrail.length > 0 && (
                                        <div className="border-t border-gray-200 pt-3">
                                            <Typography variant="small" className="font-semibold text-gray-700 mb-2">
                                                Recent activity
                                            </Typography>
                                            <div className="space-y-1.5 max-h-40 overflow-y-auto">
                                                {editBuyer.auditTrail.slice(-10).reverse().map((a: any, i: number) => (
                                                    <div key={i} className="text-xs text-gray-500 flex items-start gap-2">
                                                    <span className="text-gray-400 font-mono whitespace-nowrap">
                                                        {new Date(a.ts).toLocaleDateString()}
                                                    </span>
                                                        <span>
                                                            <strong>{a.actorName}</strong>{' '}
                                                            <span className="text-gray-400">({a.actorRole || 'Admin'})</span>{' '}
                                                            {a.action.replace(/_/g, ' ')}
                                                        </span>
                                                    </div>
                                                ))}
                                            </div>
                                        </div>
                                    )}
                                    <div>
                                        <label className="block text-sm font-medium text-gray-700 mb-1">Email</label>
                                        <input
                                            type="email"
                                            value={editBuyer?.email || ''}
                                            onChange={(e) => setEditBuyer(prev => prev ? { ...prev, email: e.target.value } : prev)}
                                            className="w-full px-4 py-2 rounded-lg border border-gray-300 focus:outline-none focus:ring-2 focus:ring-primary text-sm"
                                        />
                                    </div>
                                    <div>
                                        <label className="block text-sm font-medium text-gray-700 mb-1">Company Name</label>
                                        <input
                                            type="text"
                                            value={formCompany}
                                            onChange={(e) => setFormCompany(e.target.value)}
                                            required
                                            className="w-full px-4 py-2 rounded-lg border border-gray-300 focus:outline-none focus:ring-2 focus:ring-primary text-sm"
                                        />
                                    </div>
                                    <div>
                                        <label className="block text-sm font-medium text-gray-700 mb-1">Contact Person</label>
                                        <input
                                            type="text"
                                            value={formContact}
                                            onChange={(e) => setFormContact(e.target.value)}
                                            className="w-full px-4 py-2 rounded-lg border border-gray-300 focus:outline-none focus:ring-2 focus:ring-primary text-sm"
                                        />
                                    </div>
                                    {formError && (
                                        <div className="bg-red-50 border border-red-200 rounded-lg p-2">
                                            <Typography variant="small" className="text-red-700 text-xs">{formError}</Typography>
                                        </div>
                                    )}
                                    <div className="flex gap-2 pt-2">
                                        <button type="button" onClick={() => setEditBuyer(null)} className="flex-1 px-4 py-2 border border-gray-300 rounded-lg text-sm font-medium">
                                            Cancel
                                        </button>
                                        <button type="submit" disabled={saving} className="flex-1 bg-primary text-white px-4 py-2 rounded-lg text-sm font-medium disabled:opacity-50 flex items-center justify-center gap-2">
                                            <FaSave className="text-xs" />
                                            {saving ? 'Saving...' : 'Save'}
                                        </button>
                                    </div>
                                </form>
                            </Dialog.Panel>
                        </div>
                    </div>
                </Dialog>
            </Transition.Root>

            {/* ── Assign Batches / Bulk Modal ────────────────── */}
            <Transition.Root show={!!assignBuyer} as={Fragment}>
                <Dialog as="div" className="relative z-50" onClose={() => setAssignBuyer(null)}>
                    <Transition.Child as={Fragment} enter="ease-out duration-200" enterFrom="opacity-0" enterTo="opacity-100" leave="ease-in duration-150" leaveFrom="opacity-100" leaveTo="opacity-0">
                        <div className="fixed inset-0 bg-black/40 backdrop-blur-sm" />
                    </Transition.Child>
                    <div className="fixed inset-0 z-50 overflow-y-auto">
                        <div className="flex min-h-full items-center justify-center p-4">
                            <Dialog.Panel className="w-full max-w-2xl bg-white rounded-2xl shadow-xl p-6 max-h-[85vh] overflow-y-auto">
                                <div className="flex justify-between items-center mb-2">
                                    <Dialog.Title className="text-lg font-semibold text-primary">
                                        Assign shipments to {assignBuyer?.companyName}
                                    </Dialog.Title>
                                    <button onClick={() => setAssignBuyer(null)} className="text-gray-400 hover:text-gray-600">
                                        <FaTimes />
                                    </button>
                                </div>
                                <Typography variant="small" className="text-gray-500 text-xs mb-4">
                                    A buyer can hold either individual batches or bulk shipments — not both. Batches that are already part of another buyer's bulk shipment are locked.
                                </Typography>

                                {/* Kind toggle */}
                                <div className="grid grid-cols-2 gap-2 p-1 bg-gray-100 rounded-xl mb-4">
                                    <button
                                        type="button"
                                        onClick={() => setAssignKind('batch')}
                                        className={`py-2 rounded-lg text-xs font-medium transition ${
                                            assignKind === 'batch' ? 'bg-primary text-white shadow' : 'text-gray-600'
                                        }`}
                                    >
                                        Individual Batches ({assignBuyer?.allowedBatchCount || 0})
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => setAssignKind('master')}
                                        className={`py-2 rounded-lg text-xs font-medium transition ${
                                            assignKind === 'master' ? 'bg-primary text-white shadow' : 'text-gray-600'
                                        }`}
                                    >
                                        Bulk Shipments ({assignBuyer?.allowedMasterCount || 0})
                                    </button>
                                </div>

                                <div className="space-y-2">
                                    {assignKind === 'batch' ? (
                                        allBatches.filter(b => b.isReceived !== true).map((b) => {
                                            const isAssigned = assignBuyer?.allowedBatchIds.includes(b.batchId);
                                            const isPending = (assignBuyer?.pendingAssignments || []).some(
                                                (p: any) => p.kind === 'batch' && p.items.includes(b.batchId)
                                            );
                                            const conflict = isAssigned ? null : resolveBatchOwner(b.batchId);
                                            const disabled = !!conflict;

                                            return (
                                                <button
                                                    key={b.id}
                                                    onClick={() => !disabled && !isPending && handleAssignToggle(b.batchId, 'batch')}
                                                    disabled={disabled || isPending}
                                                    className={`w-full text-left p-3 rounded-xl border transition-all ${
                                                        isPending
                                                            ? 'bg-purple-50 border-purple-300 opacity-60 cursor-not-allowed'
                                                            : disabled
                                                                ? 'bg-gray-100 border-gray-200 opacity-60 cursor-not-allowed'
                                                                : isAssigned
                                                                    ? 'bg-primary/10 border-primary/40'
                                                                    : 'bg-gray-50 border-gray-200 hover:bg-gray-100'
                                                    }`}
                                                >
                                                    <div className="flex items-center justify-between gap-2">
                                                        <div className="flex items-center gap-3 flex-1 min-w-0">
                                                            <div className={`w-6 h-6 rounded-full flex items-center justify-center flex-shrink-0 ${
                                                                isPending
                                                                    ? 'bg-purple-500 text-white'
                                                                    : disabled
                                                                        ? 'bg-gray-300 text-gray-500'
                                                                        : isAssigned
                                                                            ? 'bg-primary text-white'
                                                                            : 'bg-gray-200 text-gray-500'
                                                            }`}>
                                                                {isPending
                                                                    ? <FaClock className="text-[10px]" />
                                                                    : disabled
                                                                        ? <FaLock className="text-[9px]" />
                                                                        : isAssigned
                                                                            ? <FaMinus className="text-[10px]" />
                                                                            : <FaPlus className="text-[10px]" />}
                                                            </div>
                                                            <div className="min-w-0">
                                                                <div className="flex flex-wrap items-center gap-1.5">
                                                                    <div className="font-mono text-sm font-medium truncate">{b.batchId}</div>
                                                                    <span className={`px-2 py-0.5 text-[10px] rounded-full flex-shrink-0 ${(b.packed || b.productType === 'KERNEL') ? 'bg-amber-100 text-amber-800' : 'bg-sky-100 text-sky-800'}`}>
                                                                        {b.packed || b.productType === 'KERNEL' ? 'Kernel' : 'RCN'}
                                                                    </span>
                                                                    {b.regradeGrade && b.regradeGrade !== b.intakeGrade && (
                                                                        <span className="px-2 py-0.5 text-[10px] rounded-full flex-shrink-0 bg-orange-100 text-orange-800">
                                                                            Re-graded
                                                                        </span>
                                                                    )}
                                                                </div>
                                                                <div className="text-xs text-gray-500">
                                                                    {new Date(b.processingDate).toLocaleDateString()} · {b.qualityGrade} · KOR {b.korGPerKg ?? '—'} g/kg · {(b.weightKg / 1000).toFixed(1)}T
                                                                </div>
                                                            </div>
                                                        </div>
                                                        {isPending ? (
                                                            <span className="px-2 py-0.5 bg-purple-100 text-purple-700 text-[10px] rounded-full flex-shrink-0">
                                                                Pending
                                                            </span>
                                                        ) : disabled && conflict ? (
                                                            <span className="px-2 py-0.5 bg-gray-200 text-gray-700 text-[10px] rounded-full flex-shrink-0 max-w-[220px] truncate text-right">
                                                                    {conflict.viaMaster
                                                                        ? conflict.self
                                                                            ? `In your bulk ${conflict.viaMaster}`
                                                                            : `In bulk ${conflict.viaMaster} · ${conflict.companyName}`
                                                                            : `Taken by ${conflict.companyName}`}
                                                            </span>
                                                        ) : isAssigned ? (
                                                            <FaCheckCircle className="text-primary text-sm flex-shrink-0" />
                                                        ) : null}
                                                    </div>
                                                </button>
                                            );
                                        })
                                    ) : (
                                        allMasters.filter(m => m.isReceived !== true).map((m) => {
                                            const isAssigned = assignBuyer?.allowedMasterBatchIds.includes(m.masterBatchNumber);
                                            const isPending = (assignBuyer?.pendingAssignments || []).some(
                                                (p: any) => p.kind === 'master' && p.items.includes(m.masterBatchNumber)
                                            );
                                            const conflict = isAssigned ? null : resolveMasterOwner(m.masterBatchNumber);
                                            const disabled = !!conflict;

                                            return (
                                                <button
                                                    key={m.id}
                                                    onClick={() => !disabled && !isPending && handleAssignToggle(m.masterBatchNumber, 'master')}
                                                    disabled={disabled || isPending}
                                                    className={`w-full text-left p-3 rounded-xl border transition-all ${
                                                        isPending
                                                            ? 'bg-purple-50 border-purple-300 opacity-60 cursor-not-allowed'
                                                            : disabled
                                                                ? 'bg-gray-100 border-gray-200 opacity-60 cursor-not-allowed'
                                                                : isAssigned
                                                                    ? 'bg-blue-50 border-blue-300'
                                                                    : 'bg-gray-50 border-gray-200 hover:bg-gray-100'
                                                    }`}
                                                >
                                                    <div className="flex items-center justify-between gap-2">
                                                        <div className="flex items-center gap-3 flex-1 min-w-0">
                                                            <div className={`w-6 h-6 rounded-full flex items-center justify-center flex-shrink-0 ${
                                                                isPending
                                                                    ? 'bg-purple-500 text-white'
                                                                    : disabled
                                                                        ? 'bg-gray-300 text-gray-500'
                                                                        : isAssigned
                                                                            ? 'bg-blue-600 text-white'
                                                                            : 'bg-gray-200 text-gray-500'
                                                            }`}>
                                                                {isPending
                                                                    ? <FaClock className="text-[10px]" />
                                                                    : disabled
                                                                        ? <FaLock className="text-[9px]" />
                                                                        : isAssigned
                                                                            ? <FaMinus className="text-[10px]" />
                                                                            : <FaPlus className="text-[10px]" />}
                                                            </div>
                                                            <div className="min-w-0">
                                                                <div className="font-mono text-sm font-medium truncate">{m.masterBatchNumber}</div>
                                                                <div className="text-xs text-gray-500 truncate">
                                                                    {m.shipmentName || '—'} · {m.totalBatches} batches · {(m.totalWeightKg / 1000).toFixed(1)}T
                                                                    {m.destination ? ` · ${m.destination}` : ''}
                                                                </div>
                                                            </div>
                                                        </div>
                                                        {isPending ? (
                                                            <span className="px-2 py-0.5 bg-purple-100 text-purple-700 text-[10px] rounded-full flex-shrink-0">
                                                                Pending
                                                            </span>
                                                        ) : disabled && conflict ? (
                                                            <span className="px-2 py-0.5 bg-gray-200 text-gray-700 text-[10px] rounded-full flex-shrink-0 max-w-[200px] truncate text-right">
                                                                Taken by {conflict.companyName}
                                                            </span>
                                                        ) : isAssigned ? (
                                                            <FaCheckCircle className="text-blue-600 text-sm flex-shrink-0" />
                                                        ) : null}
                                                    </div>
                                                </button>
                                            );
                                        })
                                    )}
                                </div>

                                <div className="mt-4 pt-4 border-t border-gray-200">
                                    {lastNotified && (
                                        <div className={`mt-3 p-2 rounded-lg text-xs flex items-center gap-2 ${
                                            lastNotified.ok
                                                ? 'bg-purple-50 border border-purple-200 text-purple-700'
                                                : 'bg-amber-50 border border-amber-200 text-amber-700'
                                        }`}>
                                            <FaClock className="text-[10px]" />
                                            {lastNotified.ok ? lastNotified.email : `Error — check logs`}
                                        </div>
                                    )}
                                    <button
                                        onClick={() => setAssignBuyer(null)}
                                        className="w-full bg-primary text-white px-4 py-2 rounded-lg text-sm font-medium"
                                    >
                                        Done
                                    </button>
                                </div>
                            </Dialog.Panel>
                        </div>
                    </div>
                </Dialog>
            </Transition.Root>
            <ConfirmDialog
                isOpen={withdrawTarget !== null}
                title="Withdraw assignment request"
                message="Are you sure you want to withdraw this assignment request? The buyer has not been notified."
                confirmLabel="Withdraw"
                onConfirm={confirmWithdraw}
                onCancel={() => setWithdrawTarget(null)}
            />
            <Transition.Root show={rejectTarget !== null} as={Fragment}>
                <Dialog
                    as="div"
                    className="relative z-50"
                    onClose={() => {
                        setRejectTarget(null);
                        setRejectReason('');
                    }}
                >
                    <Transition.Child as={Fragment} enter="ease-out duration-200" enterFrom="opacity-0" enterTo="opacity-100" leave="ease-in duration-150" leaveFrom="opacity-100" leaveTo="opacity-0">
                        <div className="fixed inset-0 bg-black/40 backdrop-blur-sm" />
                    </Transition.Child>
                    <div className="fixed inset-0 z-50 overflow-y-auto">
                        <div className="flex min-h-full items-center justify-center p-4">
                            <Dialog.Panel className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl">
                                <Dialog.Title className="text-lg font-semibold text-primary">Reject assignment request</Dialog.Title>
                                <p className="mt-2 text-sm text-gray-600">The requester will be emailed with your reason. The buyer will not be notified.</p>
                                <div className="mt-4">
                                    <label htmlFor="assignment-rejection-reason" className="mb-1 block text-sm font-medium text-gray-700">Reason for rejection</label>
                                    <textarea
                                        id="assignment-rejection-reason"
                                        value={rejectReason}
                                        onChange={(event) => setRejectReason(event.target.value)}
                                        required
                                        rows={4}
                                        className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary"
                                    />
                                </div>
                                <div className="mt-6 flex justify-end gap-3">
                                    <button
                                        type="button"
                                        onClick={() => {
                                            setRejectTarget(null);
                                            setRejectReason('');
                                        }}
                                        className="rounded-lg border border-gray-300 bg-white px-4 py-2 text-sm font-semibold text-gray-700 transition-colors hover:bg-gray-50"
                                    >Cancel</button>
                                    <button
                                        type="button"
                                        onClick={confirmReject}
                                        disabled={!rejectReason.trim()}
                                        className="rounded-lg bg-red-600 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-50"
                                    >Reject request</button>
                                </div>
                            </Dialog.Panel>
                        </div>
                    </div>
                </Dialog>
            </Transition.Root>
        </div>
    );
};

export default AdminBuyers;
