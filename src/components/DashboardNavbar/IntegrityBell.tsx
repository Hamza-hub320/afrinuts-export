import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link, useNavigate } from 'react-router-dom';
import type { IconType } from 'react-icons';
import { useAuth } from '@/contexts/AuthContext';
import { callApi } from '@/services/api';

type FindingAlert = {
    firestoreId: string;
    ruleCode: string;
    description: string;
    severity: string;
    status: string;
    detectedAt: number | null;
    history?: Array<{ status?: string; actor?: string; at?: number; notes?: string }>;
    historyJson?: string;
};

const ALLOWED_ROLES = ['OWNER', 'CEO', 'COMPLIANCE_OFFICER', 'MANAGER'];
const formatDate = (value: number | null | undefined) => value ? new Date(value).toLocaleDateString() : '—';

const IntegrityBell: React.FC<{ icon: IconType }> = ({ icon: BellIcon }) => {
    const { user } = useAuth();
    const navigate = useNavigate();
    const [open, setOpen] = useState(false);
    const [loading, setLoading] = useState(false);
    const [assignedOpen, setAssignedOpen] = useState<FindingAlert[]>([]);
    const [resolvedByMe, setResolvedByMe] = useState<FindingAlert[]>([]);
    const [error, setError] = useState('');
    const bellRef = useRef<HTMLButtonElement>(null);
    const panelRef = useRef<HTMLDivElement>(null);
    const [panelPosition, setPanelPosition] = useState<{ top: number; right: number; maxHeight: number } | null>(null);

    const refresh = useCallback(async () => {
        setLoading(true);
        setError('');
        try {
            const result = await callApi('integrityData', { action: 'getMyAssigned' });
            if (!result || !Array.isArray(result.assignedOpen) || !Array.isArray(result.resolvedByMe)) {
                throw new Error('Could not load your integrity notifications.');
            }
            setAssignedOpen(result.assignedOpen);
            setResolvedByMe(result.resolvedByMe);
        } catch (err: any) {
            setError(err?.message || 'Could not load your integrity notifications.');
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => { void refresh(); }, [refresh]);
    useEffect(() => { if (open) void refresh(); }, [open, refresh]);

    useEffect(() => {
        if (!open) {
            setPanelPosition(null);
            return;
        }

        const updatePosition = () => {
            const button = bellRef.current;
            if (!button) return;
            const rect = button.getBoundingClientRect();
            const top = Math.min(rect.bottom + 8, window.innerHeight - 8);
            const maxHeight = Math.max(0, Math.min(window.innerHeight * 0.75, window.innerHeight - top - 8));
            setPanelPosition({ top, right: Math.max(8, window.innerWidth - rect.right), maxHeight });
        };
        const closeOnOutsideClick = (event: PointerEvent) => {
            const target = event.target as Node;
            if (bellRef.current?.contains(target) || panelRef.current?.contains(target)) return;
            setOpen(false);
        };

        updatePosition();
        window.addEventListener('resize', updatePosition);
        window.addEventListener('scroll', updatePosition, true);
        document.addEventListener('pointerdown', closeOnOutsideClick);
        return () => {
            window.removeEventListener('resize', updatePosition);
            window.removeEventListener('scroll', updatePosition, true);
            document.removeEventListener('pointerdown', closeOnOutsideClick);
        };
    }, [open]);

    if (!ALLOWED_ROLES.includes(user?.role || '')) return null;
    const badge = assignedOpen.length > 99 ? '99+' : String(assignedOpen.length);

    const openFinding = (finding: FindingAlert) => {
        setOpen(false);
        navigate(`/dashboard/integrity?finding=${encodeURIComponent(finding.firestoreId)}`);
    };

    return (
        <div className="relative">
            <button
                ref={bellRef}
                type="button"
                onClick={() => setOpen(value => !value)}
                aria-label={`Integrity notifications${assignedOpen.length ? `, ${assignedOpen.length} assigned open` : ''}`}
                title="Integrity notifications"
                aria-expanded={open}
                className="relative rounded-full p-2 text-gray-500 transition hover:bg-white/70 hover:text-primary"
            >
                <BellIcon size={15} />
                {assignedOpen.length > 0 && <span className="absolute -right-1 -top-1 min-w-4 rounded-full bg-red-600 px-1 text-center text-[9px] font-bold leading-4 text-white">{badge}</span>}
            </button>

            {open && panelPosition && createPortal(
                <div
                    ref={panelRef}
                    style={{ top: panelPosition.top, right: panelPosition.right, maxHeight: panelPosition.maxHeight }}
                    className="fixed z-50 max-h-[75vh] w-[min(92vw,380px)] overflow-y-auto rounded-2xl border-2 border-white/40 bg-white/80 p-4 text-left shadow-xl backdrop-blur-lg"
                >
                    <div className="mb-1 text-base font-bold text-gray-900">Integrity notifications</div>
                    <p className="mb-4 text-xs text-gray-500">Other owners see only their own assigned findings.</p>
                    {error && <div role="alert" className="mb-3 rounded-lg bg-red-50 p-2 text-sm text-red-700">{error}</div>}
                    {loading && <p className="mb-3 text-sm text-gray-500">Loading…</p>}

                    <section className="mb-4">
                        <h3 className="mb-2 text-sm font-semibold text-gray-800">Assigned to you — still open</h3>
                        {assignedOpen.length === 0 ? <p className="rounded-lg bg-gray-50 p-3 text-xs text-gray-500">No assigned findings are still open.</p> : (
                            <ul className="space-y-2">{assignedOpen.map(finding => <li key={finding.firestoreId}>
                                <button onClick={() => openFinding(finding)} className="w-full rounded-xl border border-gray-100 p-3 text-left hover:bg-green-50">
                                    <div className="flex items-center justify-between gap-2"><span className="font-bold text-primary">{finding.ruleCode}</span><span className="text-[11px] text-gray-500">{finding.severity} · {finding.status.replace('_', ' ')}</span></div>
                                    <div className="mt-1 line-clamp-2 text-sm text-gray-800">{finding.description}</div>
                                    <div className="mt-1 text-xs text-gray-500">Detected {formatDate(finding.detectedAt)}</div>
                                </button>
                            </li>)}</ul>
                        )}
                    </section>

                    <section>
                        <h3 className="mb-2 text-sm font-semibold text-gray-800">Resolved by you · latest 3</h3>
                        {resolvedByMe.length === 0 ? <p className="rounded-lg bg-gray-50 p-3 text-xs text-gray-500">No findings resolved by you.</p> : (
                            <ul className="space-y-3">{resolvedByMe.map(finding => {
                                let history = finding.history || [];
                                if (!history.length && finding.historyJson) {
                                    try { const parsed = JSON.parse(finding.historyJson); if (Array.isArray(parsed)) history = parsed; } catch { history = []; }
                                }
                                return <li key={finding.firestoreId} className="rounded-xl border border-gray-100 p-3">
                                    <button onClick={() => openFinding(finding)} className="text-left font-semibold text-primary hover:underline">{finding.ruleCode} · {finding.description}</button>
                                    <ol className="mt-2 space-y-2">{history.map((entry, index) => <li key={`${entry.at}-${index}`} className="border-l-2 border-gray-200 pl-2 text-xs text-gray-600">
                                        <div className="font-medium">{entry.status || 'Event'} · {entry.actor || 'Unknown'} · {formatDate(entry.at || null)}</div>
                                        {entry.notes && <div className="mt-0.5">{entry.notes}</div>}
                                    </li>)}</ol>
                                </li>;
                            })}</ul>
                        )}
                        <Link to="/dashboard/integrity" onClick={() => setOpen(false)} className="mt-3 inline-block text-sm font-semibold text-primary hover:underline">
                            View all resolved on the Integrity page
                        </Link>
                    </section>
                </div>,
                document.body,
            )}
        </div>
    );
};

export default IntegrityBell;
