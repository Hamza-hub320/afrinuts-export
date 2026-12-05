import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { FaExclamationTriangle, FaSearch, FaShieldAlt, FaEye, FaCheckCircle, FaTimesCircle } from 'react-icons/fa';
import { motion } from 'framer-motion';
import type { IconType } from 'react-icons';
import DashboardNavbar from '@/components/DashboardNavbar/DashboardNavbar';
import Section from '@/components/Section/Section';
import { InfoCard } from '@/components/InfoCard/InfoCard';
import { Typography } from '@/components/Typography/Typography';
import { fadeIn, staggerContainer } from '@/utils/animations';
import { callApi } from '@/services/api';
import { auth } from '@/services/firebase';
import { useAuth } from '@/contexts/AuthContext';

type HistoryEntry = { status?: string; actor?: string; at?: number; notes?: string };
type Finding = {
    id: number | null;
    firestoreId: string;
    scanId: number | null;
    farmId: number;
    entityType: string;
    entityId: string;
    ruleCode: string;
    severity: string;
    description: string;
    expectedValue: string;
    actualValue: string;
    expectedNumeric: number | null;
    actualNumeric: number | null;
    status: string;
    detectedAt: number | null;
    resolvedAt: number | null;
    resolvedBy: string | null;
    resolutionNotes: string | null;
    updatedAt: number | null;
    historyJson: string;
    history: HistoryEntry[];
    ownerId: string | null;
    ownerName: string | null;
    assignedBy: string | null;
    assignedAt: number | null;
};
type PortalUser = { uid: string; displayName: string; role: string; businessRoles: string[] };

const INTERNAL_ROLES = ['OWNER', 'CEO', 'COMPLIANCE_OFFICER', 'MANAGER'];
const ASSIGN_ROLES = ['OWNER', 'CEO', 'COMPLIANCE_OFFICER'];
const ROLE_LABEL: Record<string, string> = {
    CFO: 'CFO', COO: 'COO', FARM_DIRECTOR: 'Farm Director', COMMERCIAL_DIRECTOR: 'Commercial Director',
    CTO: 'CTO', COMPLIANCE_OFFICER: 'Compliance Officer', OWNER: 'Owner', CEO: 'CEO',
};
const businessRoleLabel = (roles: string[]) => roles.map(role => ROLE_LABEL[role] || role).join(' / ');
const STATUS_ICON: Record<string, IconType> = {
    OPEN: FaExclamationTriangle, UNDER_REVIEW: FaEye, RESOLVED: FaCheckCircle, REJECTED: FaTimesCircle,
};
const STATUS_ICON_COLOR: Record<string, string> = {
    OPEN: 'text-red-800', UNDER_REVIEW: 'text-amber-800', RESOLVED: 'text-green-800', REJECTED: 'text-gray-700',
};

// ── GlassCard (matches BuyerDashboard) ──
const GlassCard: React.FC<{ children: React.ReactNode; className?: string; bodyClassName?: string }> = ({ children, className = '', bodyClassName = '' }) => (
    <motion.div
        className={`group relative bg-gradient-to-br from-primary/5 to-accent/5 border-2 border-primary/20 transition-all duration-500 rounded-2xl shadow-xl transform-gpu overflow-hidden ${className}`}
        style={{ transformStyle: 'preserve-3d', perspective: '1000px' }}
        whileHover={{ y: -5, scale: 1.01, boxShadow: '0 20px 35px -10px rgba(0, 0, 0, 0.2)', transition: { duration: 0.3 } }}
    >
        <div className="absolute inset-0 rounded-2xl border-2 border-white/20 transform-gpu translate-z-[-6px] group-hover:translate-z-[-10px] transition-all duration-500" />
        <div className="absolute inset-0 rounded-2xl bg-gradient-to-b from-white/15 to-transparent opacity-40 group-hover:opacity-60 transition-opacity duration-500" />
        <div className="absolute inset-0 rounded-2xl shadow-[inset_0_2px_12px_rgba(0,0,0,0.08)] group-hover:shadow-[inset_0_4px_16px_rgba(0,0,0,0.12)] transition-shadow duration-500" />
        <div className={`relative z-10 p-5 ${bodyClassName}`}>{children}</div>
    </motion.div>
);
const SEVERITY_ORDER: Record<string, number> = { Critical: 0, High: 1, Warning: 2, Medium: 3, Low: 4 };
const DEFAULT_ROLE_BY_RULE: Record<string, string> = {
    'INT-00': 'CFO', 'INT-01': 'COO', 'INT-02': 'CFO', 'INT-03': 'COMPLIANCE_OFFICER',
    'INT-04': 'COO', 'INT-05': 'COMPLIANCE_OFFICER', 'INT-06': 'CFO', 'INT-07': 'COO',
    'INT-08': 'FARM_DIRECTOR', 'INT-09': 'OWNER', 'INT-10': 'COMMERCIAL_DIRECTOR',
    'INT-11': 'FARM_DIRECTOR', 'INT-12': 'COMPLIANCE_OFFICER', 'INT-13': 'COMPLIANCE_OFFICER',
    'INT-14': 'COMPLIANCE_OFFICER', 'INT-15': 'COMPLIANCE_OFFICER', 'INT-16': 'COO',
    'INT-17': 'CTO', 'INT-18': 'COO', 'INT-19': 'CTO', 'INT-20': 'CTO', 'INT-21': 'CTO',
    'INT-22': 'COMPLIANCE_OFFICER', 'INT-23': 'COMPLIANCE_OFFICER', 'INT-24': 'FARM_DIRECTOR',
};
const STATUS_ORDER: Record<string, number> = { OPEN: 0, UNDER_REVIEW: 1, RESOLVED: 2, REJECTED: 3 };
const STATUS_LABEL: Record<string, string> = {
    OPEN: 'Open', UNDER_REVIEW: 'Under review', RESOLVED: 'Resolved', REJECTED: 'Rejected', ASSIGNED: 'Assigned',
};

const dateLabel = (value: unknown) => {
    const time = Number(value);
    return Number.isFinite(time) && time > 0 ? new Date(time).toLocaleString() : '—';
};
const pillStyle = (value: string) => {
    if (value === 'Critical' || value === 'OPEN') return 'bg-red-100 text-red-800';
    if (value === 'High' || value === 'UNDER_REVIEW') return 'bg-amber-100 text-amber-800';
    if (value === 'RESOLVED') return 'bg-green-100 text-green-800';
    if (value === 'REJECTED') return 'bg-gray-100 text-gray-700';
    if (value === 'Medium') return 'bg-yellow-100 text-yellow-800';
    return 'bg-slate-100 text-slate-700';
};
const safeHistory = (finding: Finding): HistoryEntry[] => {
    if (Array.isArray(finding.history)) return finding.history;
    try {
        const parsed = JSON.parse(finding.historyJson || '[]');
        return Array.isArray(parsed) ? parsed : [];
    } catch {
        return [];
    }
};

const Integrity: React.FC = () => {
    const { user } = useAuth();
    const [searchParams] = useSearchParams();
    const findingParam = searchParams.get('finding');
    const [findings, setFindings] = useState<Finding[]>([]);
    const [findingsLoaded, setFindingsLoaded] = useState(false);
    const [users, setUsers] = useState<PortalUser[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [tab, setTab] = useState<'findings' | 'audit'>('findings');
    const [selectedId, setSelectedId] = useState<string | null>(findingParam);
    const [statusFilter, setStatusFilter] = useState('All statuses');
    const [severityFilter, setSeverityFilter] = useState('All severities');
    const [ruleFilter, setRuleFilter] = useState('All rules');
    const [unassignedOnly, setUnassignedOnly] = useState(false);
    const [assignedToMe, setAssignedToMe] = useState(false);
    const [search, setSearch] = useState('');
    const [ownerChoice, setOwnerChoice] = useState('');
    const [saving, setSaving] = useState(false);
    const [saveMessage, setSaveMessage] = useState('');

    const loadFindings = useCallback(async () => {
        setLoading(true);
        setError('');
        try {
            const [data, token] = await Promise.all([
                callApi('integrityData', { action: 'getFindings' }),
                auth.currentUser?.getIdToken(),
            ]);
            if (!data || !Array.isArray(data.findings)) throw new Error('Could not load integrity findings.');
            setFindings(data.findings);
            setFindingsLoaded(true);
            if (findingParam && data.findings.some((finding: Finding) => finding.firestoreId === findingParam)) {
                setSelectedId(findingParam);
            }
            if (!token) throw new Error('Your session could not be verified. Please sign in again.');
            const response = await fetch('/.netlify/functions/manageUsers', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
                body: JSON.stringify({ action: 'listUsers' }),
            });
            const usersData = await response.json();
            if (!response.ok || !Array.isArray(usersData.users)) throw new Error(usersData.error || 'Could not load eligible owners.');
            setUsers(usersData.users.map((person: any) => ({
                uid: String(person.uid),
                displayName: String(person.displayName || person.name || person.uid),
                role: String(person.role || ''),
                businessRoles: Array.isArray(person.businessRoles) ? person.businessRoles.map(String) : [],
            })));
        } catch (err: any) {
            setError(err?.message || 'Could not load integrity findings.');
        } finally {
            setLoading(false);
        }
    }, [findingParam]);

    useEffect(() => { void loadFindings(); }, [loadFindings]);
    useEffect(() => { setSelectedId(findingParam); }, [findingParam]);

    const visibleFindings = useMemo(() => {
        const query = search.trim().toLocaleLowerCase();
        const filtered = findings.filter(finding => {
            if (statusFilter !== 'All statuses' && finding.status !== statusFilter) return false;
            if (severityFilter !== 'All severities' && finding.severity !== severityFilter) return false;
            if (ruleFilter !== 'All rules' && finding.ruleCode !== ruleFilter) return false;
            if (unassignedOnly && finding.ownerId) return false;
            if (assignedToMe && finding.ownerId !== user?.uid) return false;
            return !query || [finding.entityId, finding.description, finding.ruleCode]
                .some(value => String(value || '').toLocaleLowerCase().includes(query));
        });
        return filtered.sort((a, b) => unassignedOnly
            ? Number(a.detectedAt ?? 0) - Number(b.detectedAt ?? 0)
            : (STATUS_ORDER[a.status] ?? 9) - (STATUS_ORDER[b.status] ?? 9)
                || Number(b.detectedAt ?? 0) - Number(a.detectedAt ?? 0));
    }, [findings, statusFilter, severityFilter, ruleFilter, unassignedOnly, assignedToMe, search, user?.uid]);

    const selected = findings.find(finding => finding.firestoreId === selectedId) || null;
    const statusCounts = ['OPEN', 'UNDER_REVIEW', 'RESOLVED', 'REJECTED'].map(status => ({ status, count: findings.filter(f => f.status === status).length }));
    const severities = [...new Set(findings.map(finding => finding.severity).filter(Boolean))]
        .sort((a, b) => (SEVERITY_ORDER[a] ?? Number.MAX_SAFE_INTEGER) - (SEVERITY_ORDER[b] ?? Number.MAX_SAFE_INTEGER));
    const severityCounts = severities.map(severity => ({ severity, count: findings.filter(f => f.severity === severity).length }));
    const rules = [...new Set(findings.map(finding => finding.ruleCode).filter(Boolean))].sort();
    const eligibleOwners = users.filter(person => person.businessRoles.length > 0);
    const userById = new Map(users.map(person => [person.uid, person]));
    const inheritedOwner = selected && findings
        .filter(finding => finding.status === 'RESOLVED'
            && finding.ruleCode === selected.ruleCode
            && finding.entityId === selected.entityId
            && !!finding.ownerId)
        .sort((a, b) => Number(b.detectedAt ?? 0) - Number(a.detectedAt ?? 0))[0];
    const defaultRole = selected ? DEFAULT_ROLE_BY_RULE[selected.ruleCode] : undefined;
    const suggestedOwner = (inheritedOwner && userById.get(inheritedOwner.ownerId || ''))
        || eligibleOwners.find(person => person.uid === inheritedOwner?.ownerId)
        || (defaultRole ? eligibleOwners.find(person => person.businessRoles.includes(defaultRole)) : undefined);
    const canAssign = ASSIGN_ROLES.includes(user?.role || '');

    useEffect(() => {
        setOwnerChoice(suggestedOwner?.uid || '');
        setSaveMessage('');
    }, [selectedId, suggestedOwner?.uid]);

    const assignOwner = async () => {
        if (!selected || !ownerChoice) return;
        setSaving(true);
        setSaveMessage('');
        try {
            const result = await callApi('integrityData', {
                action: 'assignOwner', findingId: selected.firestoreId, ownerUid: ownerChoice,
            });
            if (!result?.finding) throw new Error(result?.error || 'Owner assignment failed.');
            const updated = result.finding as Finding;
            setFindings(previous => previous.map(finding => finding.firestoreId === selected.firestoreId ? updated : finding));
            setSaveMessage('Owner assigned.');
        } catch (err: any) {
            setSaveMessage(err?.message || 'Owner assignment failed.');
        } finally {
            setSaving(false);
        }
    };

    const recordLink = selected?.entityType === 'supplier'
        ? `/dashboard/suppliers?supplier=${encodeURIComponent(selected.entityId)}`
        : selected?.entityType === 'batch'
            ? `/dashboard/batches?batch=${encodeURIComponent(selected.entityId)}`
            : null;

    return (
        <>
          <div className="min-h-screen relative overflow-hidden pt-[72px]">
            <DashboardNavbar />
            <Section fullHeight={false} className="flex items-center min-h-[40vh] relative">
                <div className="max-w-6xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-8 lg:py-12">
                <motion.div className="grid grid-cols-1 lg:grid-cols-2 gap-8 lg:gap-12 items-center" initial="hidden" animate="visible" variants={staggerContainer}>
                    <motion.div className="text-center lg:text-left" variants={fadeIn}>
                    <motion.div className="text-center lg:text-left" variants={fadeIn}>
                        <Typography variant="subhead" className="uppercase tracking-widest text-primary mb-4">
                            <FaShieldAlt className="inline mr-3 text-accent" />
                            Data Integrity
                        </Typography>
                    </motion.div>
                    <motion.h1 className="font-display text-3xl md:text-4xl lg:text-5xl text-text-dark mb-4 leading-tight" variants={fadeIn} style={{ letterSpacing: '-0.03em' }}>
                        Integrity
                    </motion.h1>
                    <motion.div variants={fadeIn}>
                        <Typography variant="lead" className="text-text-dark mb-6 text-base lg:text-lg max-w-lg mx-auto lg:mx-0">
                            Every integrity finding from Farm OS — open and resolved — with its full resolution history: who resolved it, when, and what was done. Counts, not a score: there is no headline health percentage on this page.
                        </Typography>
                    </motion.div>
                    <div className="flex flex-wrap justify-center lg:justify-start gap-2 mb-2">
                        <span className="inline-flex items-center gap-1.5 px-3 py-1 bg-primary/10 text-primary text-xs rounded-full font-medium"><FaShieldAlt aria-hidden="true" />Findings &amp; counts</span>
                        <span className="inline-flex items-center gap-1.5 px-3 py-1 bg-accent/10 text-accent text-xs rounded-full font-medium"><FaCheckCircle aria-hidden="true" />Live data</span>
                    </div>
                    </motion.div>
                    <motion.div className="mx-auto w-full max-w-md lg:ml-auto" variants={fadeIn}>
                        <GlassCard>
                            <div className="mb-5 flex items-center justify-between gap-4"><h2 className="text-2xl font-semibold text-text-dark">Integrity at a glance</h2><FaShieldAlt className="text-xl text-accent/70" aria-hidden="true" /></div>
                            <div className="space-y-3">{statusCounts.map(item => <div key={item.status} className="flex items-center justify-between gap-4 border-b border-gray-200/60 pb-3 last:border-b-0 last:pb-0"><span className="text-sm text-gray-600">{STATUS_LABEL[item.status]}</span><span className="text-lg font-semibold text-text-dark">{findingsLoaded ? item.count : '—'}</span></div>)}</div>
                        </GlassCard>
                    </motion.div>
                </motion.div>
                </div>
            </Section>
            <Section className="py-8">
                <div className="max-w-7xl mx-auto px-4 sm:px-6">
                    <div className="mb-6">
                        <InfoCard icon={FaShieldAlt} iconColor="text-primary" title="Read-only in the portal" variant="primary" className="border-l-4 border-l-primary">
                            Farm OS (the app) is the only place an issue gets fixed. Nothing is resolved, edited or corrected from this page – findings are viewed, tracked and assigned here; the fix itself always happens in Farm OS, and the next scan updates the finding.
                        </InfoCard>
                    </div>

                    <div className="mb-5 flex gap-2 border-b border-gray-200">
                        <button onClick={() => setTab('findings')} className={`px-4 py-3 text-sm font-semibold ${tab === 'findings' ? 'border-b-2 border-primary text-primary' : 'text-gray-500'}`}>Findings</button>
                        <button onClick={() => setTab('audit')} className={`px-4 py-3 text-sm font-semibold ${tab === 'audit' ? 'border-b-2 border-primary text-primary' : 'text-gray-500'}`}>Audit Trail</button>
                    </div>

                    {tab === 'audit' ? (
                        <div className="rounded-2xl border border-gray-200 bg-white p-6 text-gray-700 shadow-sm">
                            The audit trail arrives with the full change log (queued last). It will show who changed which record, the before and after values, the reason, and the timestamp. No log data yet.
                        </div>
                    ) : loading ? (
                        <div className="flex min-h-56 items-center justify-center rounded-2xl bg-white shadow-sm">
                            <div className="h-10 w-10 animate-spin rounded-full border-4 border-primary/20 border-t-primary" aria-label="Loading integrity findings" />
                        </div>
                    ) : error ? (
                        <div role="alert" className="rounded-2xl border border-red-200 bg-white p-6 shadow-sm">
                            <p className="mb-4 text-red-700">{error}</p>
                            <button onClick={() => void loadFindings()} className="rounded-xl bg-primary px-4 py-2 font-semibold text-white">Retry</button>
                        </div>
                    ) : (
                        <>
                            <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
                                {statusCounts.map(item => (
                                    <InfoCard key={item.status} icon={STATUS_ICON[item.status]} iconColor={STATUS_ICON_COLOR[item.status]} title={STATUS_LABEL[item.status]} variant="primary">
                                        <div className="text-2xl font-bold text-gray-900">{item.count}</div>
                                    </InfoCard>
                                ))}
                            </div>
                            <div className="mb-5 flex flex-wrap gap-2">
                                {severityCounts.map(item => (
                                    <span key={item.severity} className={`rounded-full px-3 py-1.5 text-sm font-semibold ${pillStyle(item.severity)}`}>
                                        {item.severity}: {item.count}
                                    </span>
                                ))}
                            </div>

                            <div className="grid min-w-0 grid-cols-1 gap-5 xl:grid-cols-[minmax(360px,0.85fr)_minmax(0,1.4fr)] xl:items-stretch">
                                <GlassCard className="min-w-0 xl:h-[60rem]" bodyClassName="flex h-full min-h-0 flex-col">
                                    <div className="mb-4 flex shrink-0 flex-col gap-3">
                                        <label className="relative block">
                                            <FaSearch className="absolute left-3 top-3 text-gray-400" />
                                            <input value={search} onChange={event => setSearch(event.target.value)} placeholder="Search record, description, or rule" className="w-full rounded-xl border border-gray-200 py-2.5 pl-9 pr-3 text-sm" />
                                        </label>
                                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                                            <select aria-label="Filter by status" value={statusFilter} onChange={event => setStatusFilter(event.target.value)} className="rounded-lg border border-gray-200 px-2 py-2 text-sm">
                                                <option>All statuses</option>{['OPEN', 'UNDER_REVIEW', 'RESOLVED', 'REJECTED'].map(value => <option key={value} value={value}>{STATUS_LABEL[value]}</option>)}
                                            </select>
                                            <select aria-label="Filter by severity" value={severityFilter} onChange={event => setSeverityFilter(event.target.value)} className="rounded-lg border border-gray-200 px-2 py-2 text-sm">
                                                <option>All severities</option>{severities.map(value => <option key={value}>{value}</option>)}
                                            </select>
                                            <select aria-label="Filter by rule" value={ruleFilter} onChange={event => setRuleFilter(event.target.value)} className="rounded-lg border border-gray-200 px-2 py-2 text-sm">
                                                <option>All rules</option>{rules.map(value => <option key={value}>{value}</option>)}
                                            </select>
                                        </div>
                                        <div className="flex flex-wrap gap-x-5 gap-y-2 text-sm text-gray-700">
                                            <label className="flex items-center gap-2"><input type="checkbox" checked={unassignedOnly} onChange={event => { setUnassignedOnly(event.target.checked); if (event.target.checked) setAssignedToMe(false); }} />Unassigned</label>
                                            <label className="flex items-center gap-2"><input type="checkbox" checked={assignedToMe} onChange={event => { setAssignedToMe(event.target.checked); if (event.target.checked) setUnassignedOnly(false); }} />Assigned to me</label>
                                        </div>
                                    </div>
                                    <div className="max-h-[65vh] space-y-2 overflow-y-auto pr-1 xl:min-h-0 xl:flex-1 xl:max-h-[44.5rem]">
                                        {visibleFindings.length === 0 ? (
                                            <div className="rounded-xl bg-gray-50 p-6 text-center text-sm text-gray-500">No findings match these filters.</div>
                                        ) : visibleFindings.map(finding => (
                                            <button key={finding.firestoreId} onClick={() => setSelectedId(finding.firestoreId)} className={`w-full rounded-xl border p-3 text-left transition-colors xl:h-28 xl:shrink-0 ${selectedId === finding.firestoreId ? 'border-green-300 bg-green-50' : 'border-gray-100 hover:bg-gray-50'}`}>
                                                <div className="mb-2 flex flex-wrap items-center gap-2">
                                                    <span className={`rounded-full px-2 py-1 text-[11px] font-bold ${pillStyle(finding.severity)}`}>{finding.severity}</span>
                                                    <span className={`rounded-full px-2 py-1 text-[11px] font-bold ${pillStyle(finding.status)}`}>{STATUS_LABEL[finding.status] || finding.status}</span>
                                                    <span className="font-bold text-primary">{finding.ruleCode}</span>
                                                </div>
                                                <div className="line-clamp-2 text-sm font-semibold text-gray-900">{finding.description || finding.ruleCode}</div>
                                                <div className="mt-1 flex flex-wrap justify-between gap-2 text-xs text-gray-500"><span>{finding.ownerName || 'Unassigned'}</span><span>{dateLabel(finding.detectedAt)}</span></div>
                                            </button>
                                        ))}
                                    </div>
                                </GlassCard>

                                <GlassCard className="min-w-0 xl:h-[60rem]" bodyClassName="h-full min-h-0 overflow-y-auto">
                                    {!selected ? (
                                        <div className="flex min-h-64 flex-col items-center justify-center text-center text-gray-500"><FaExclamationTriangle className="mb-3 text-3xl text-amber-500" /><p>Select a finding to view its details.</p></div>
                                    ) : (
                                        <div className="space-y-5">
                                            <div>
                                                <div className="mb-3 flex flex-wrap gap-2">
                                                    <span className={`rounded-full px-3 py-1 text-xs font-bold ${pillStyle(selected.severity)}`}>{selected.severity}</span>
                                                    <span className={`rounded-full px-3 py-1 text-xs font-bold ${pillStyle(selected.status)}`}>{STATUS_LABEL[selected.status] || selected.status}</span>
                                                </div>
                                                <h2 className="text-xl font-bold text-gray-900">{selected.ruleCode} — {selected.description}</h2>
                                            </div>

                                            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                                                {[
                                                    ['Finding ID', selected.firestoreId], ['Numeric ID', selected.id], ['Scan ID', selected.scanId], ['Farm ID', selected.farmId],
                                                    ['Entity type', selected.entityType], ['Entity ID', selected.entityId], ['Rule code', selected.ruleCode], ['Severity', selected.severity],
                                                    ['Status', STATUS_LABEL[selected.status] || selected.status], ['Detected', dateLabel(selected.detectedAt)], ['Expected value', selected.expectedValue || '—'],
                                                    ['Actual value', selected.actualValue || '—'], ['Expected numeric', selected.expectedNumeric ?? '—'], ['Actual numeric', selected.actualNumeric ?? '—'],
                                                    ['Resolved at', dateLabel(selected.resolvedAt)], ['Resolved by', selected.resolvedBy || '—'],
                                                    ['Resolution notes', selected.resolutionNotes || '—'], ['Updated at', dateLabel(selected.updatedAt)],
                                                ].map(([label, value]) => <div key={String(label)} className="rounded-xl bg-gray-50 p-3"><div className="text-xs font-semibold text-gray-500">{label}</div><div className="mt-1 break-words text-sm text-gray-900">{String(value ?? '—')}</div></div>)}
                                            </div>

                                            <div className="rounded-xl border border-gray-200 p-4">
                                                <h3 className="mb-2 font-bold text-gray-900">Linked record</h3>
                                                {recordLink ? <Link className="font-semibold text-primary underline" to={recordLink}>{selected.entityType}: {selected.entityId}</Link> : <span className="text-sm text-gray-700">{selected.entityType}: {selected.entityId}</span>}
                                            </div>

                                            <div className="rounded-xl border border-gray-200 p-4">
                                                <h3 className="mb-2 font-bold text-gray-900">Owner</h3>
                                                <p className="text-sm text-gray-800">{selected.ownerName || 'Unassigned'}</p>
                                                {selected.assignedBy && <p className="mt-1 text-xs text-gray-500">Assigned by {userById.get(selected.assignedBy)?.displayName || selected.assignedBy} · {dateLabel(selected.assignedAt)}</p>}
                                                {suggestedOwner && <p className="mt-2 text-sm text-gray-600">Suggested: {suggestedOwner.displayName} ({businessRoleLabel(suggestedOwner.businessRoles)})</p>}
                                                {canAssign && (
                                                    <div className="mt-3 flex flex-col gap-2 sm:flex-row">
                                                        <select value={ownerChoice} onChange={event => setOwnerChoice(event.target.value)} className="min-w-0 flex-1 rounded-lg border border-gray-200 px-3 py-2 text-sm">
                                                            <option value="">Choose an owner</option>
                                                            {eligibleOwners.map(person => <option key={person.uid} value={person.uid}>{person.displayName} ({businessRoleLabel(person.businessRoles)})</option>)}
                                                        </select>
                                                        <button onClick={() => void assignOwner()} disabled={!ownerChoice || saving} className="rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">{saving ? 'Saving…' : 'Save owner'}</button>
                                                    </div>
                                                )}
                                                {saveMessage && <p role="status" className="mt-2 text-sm text-gray-600">{saveMessage}</p>}
                                            </div>

                                            <div className="rounded-xl border border-gray-200 p-4">
                                                <h3 className="mb-3 font-bold text-gray-900">Full history</h3>
                                                {safeHistory(selected).length ? <ol className="space-y-3">{safeHistory(selected).map((entry, index) => <li key={`${entry.at}-${index}`} className="border-l-2 border-primary/30 pl-3"><div className="flex flex-wrap justify-between gap-2 text-sm font-semibold text-gray-900"><span>{STATUS_LABEL[entry.status || ''] || entry.status || 'Event'} · {entry.actor || 'Unknown actor'}</span><span className="text-xs font-normal text-gray-500">{dateLabel(entry.at)}</span></div>{entry.notes && <p className="mt-1 text-sm text-gray-600">{entry.notes}</p>}</li>)}</ol> : <p className="text-sm text-gray-500">No history entries.</p>}
                                            </div>
                                        </div>
                                    )}
                                </GlassCard>
                            </div>
                        </>
                    )}
                </div>
            </Section>
          </div>
        </>
    );
};

export default Integrity;
