import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link, useNavigate } from 'react-router-dom';
import type { IconType } from 'react-icons';
import { useAuth } from '@/contexts/AuthContext';
import { callApi, getWorkforceData } from '@/services/api';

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

type LeaveNotification = {
    id: string;
    type: 'LEAVE_REQUEST_CREATED' | 'LEAVE_REQUEST_DECIDED';
    leaveId: string;
    employeeId: string;
    employeeName: string;
    leaveType: 'ANNUAL' | 'MEDICAL';
    startDate: number;
    endDate: number;
    workingDays: number;
    decision: 'APPROVED' | 'REJECTED' | null;
    reason: string | null;
    isRequester?: boolean;
    read: boolean;
    createdAt: number | null;
};

const ALLOWED_ROLES = ['OWNER', 'CEO', 'COMPLIANCE_OFFICER', 'MANAGER'];
const formatDate = (value: number | null | undefined) => value ? new Date(value).toLocaleDateString() : '—';

const dateLabel = (value: number) => new Date(value).toLocaleDateString('en-GB', {
    timeZone: 'Africa/Abidjan', day: 'numeric', month: 'short', year: 'numeric',
});

const relativeDate = (value: number | null) => {
    if (!value) return '—';
    const seconds = Math.round((value - Date.now()) / 1000);
    const absoluteSeconds = Math.abs(seconds);
    if (absoluteSeconds < 60) return 'just now';
    const unit = absoluteSeconds < 3600 ? 'minute' : absoluteSeconds < 86400 ? 'hour' : 'day';
    const divisor = unit === 'minute' ? 60 : unit === 'hour' ? 3600 : 86400;
    const amount = Math.round(seconds / divisor);
    if (Math.abs(amount) > 30) return new Date(value).toLocaleDateString('en-GB', { timeZone: 'Africa/Abidjan', day: 'numeric', month: 'short', year: 'numeric' });
    return new Intl.RelativeTimeFormat('en', { numeric: 'auto' }).format(amount, unit);
};

const notificationText = (notice: LeaveNotification) => {
    const leaveType = notice.leaveType === 'ANNUAL' ? 'Annual' : 'Medical';
    const dates = `${dateLabel(notice.startDate)}–${dateLabel(notice.endDate)}`;
    if (notice.type === 'LEAVE_REQUEST_CREATED') {
        return `${notice.employeeName} requested ${leaveType} leave, ${dates} (${notice.workingDays} working days).`;
    }
    const result = notice.decision === 'APPROVED' ? 'approved' : 'rejected';
    const subject = notice.isRequester ? 'Your' : `${notice.employeeName}'s`;
    const reason = notice.decision === 'REJECTED' && notice.reason ? `: ${notice.reason}` : '';
    return `${subject} ${leaveType} leave, ${dates}, was ${result}${reason}.`;
};

const NotificationsBell: React.FC<{ icon: IconType }> = ({ icon: BellIcon }) => {
    const { user } = useAuth();
    const navigate = useNavigate();
    const canSeeIntegrity = ALLOWED_ROLES.includes(user?.role || '');
    const [open, setOpen] = useState(false);
    const [integrityLoading, setIntegrityLoading] = useState(false);
    const [leaveLoading, setLeaveLoading] = useState(false);
    const [assignedOpen, setAssignedOpen] = useState<FindingAlert[]>([]);
    const [resolvedByMe, setResolvedByMe] = useState<FindingAlert[]>([]);
    const [notifications, setNotifications] = useState<LeaveNotification[]>([]);
    const [integrityError, setIntegrityError] = useState('');
    const [leaveError, setLeaveError] = useState('');
    const bellRef = useRef<HTMLButtonElement>(null);
    const panelRef = useRef<HTMLDivElement>(null);
    const [panelPosition, setPanelPosition] = useState<{ top: number; right: number; maxHeight: number } | null>(null);

    const refreshIntegrity = useCallback(async () => {
        if (!canSeeIntegrity) {
            setAssignedOpen([]);
            setResolvedByMe([]);
            setIntegrityError('');
            setIntegrityLoading(false);
            return;
        }
        setIntegrityLoading(true);
        setIntegrityError('');
        try {
            const result = await callApi('integrityData', { action: 'getMyAssigned' });
            if (!result || !Array.isArray(result.assignedOpen) || !Array.isArray(result.resolvedByMe)) {
                throw new Error('Could not load your integrity notifications.');
            }
            setAssignedOpen(result.assignedOpen);
            setResolvedByMe(result.resolvedByMe);
        } catch (err: any) {
            setIntegrityError(err?.message || 'Could not load your integrity notifications.');
        } finally {
            setIntegrityLoading(false);
        }
    }, [canSeeIntegrity]);

    const refreshLeave = useCallback(async () => {
        if (!user) {
            setNotifications([]);
            setLeaveError('');
            setLeaveLoading(false);
            return;
        }
        setLeaveLoading(true);
        setLeaveError('');
        try {
            const result = await getWorkforceData('getMyNotifications');
            if (!result || !Array.isArray(result.notifications)) throw new Error('Could not load leave notifications.');
            setNotifications(result.notifications as LeaveNotification[]);
        } catch (loadError: any) {
            setLeaveError(loadError?.message || 'Could not load leave notifications.');
        } finally {
            setLeaveLoading(false);
        }
    }, [user]);

    useEffect(() => { void refreshIntegrity(); }, [refreshIntegrity]);
    useEffect(() => { void refreshLeave(); }, [refreshLeave]);
    useEffect(() => {
        if (open) {
            void refreshIntegrity();
            void refreshLeave();
        }
    }, [open, refreshIntegrity, refreshLeave]);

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

    if (!user) return null;
    const unreadLeaveCount = notifications.filter(notification => notification.read === false).length;
    const combinedCount = assignedOpen.length + unreadLeaveCount;
    const badge = combinedCount > 99 ? '99+' : String(combinedCount);

    const openFinding = (finding: FindingAlert) => {
        setOpen(false);
        navigate(`/dashboard/integrity?finding=${encodeURIComponent(finding.firestoreId)}`);
    };

    const openNotification = async (notification: LeaveNotification) => {
        try {
            const result = await getWorkforceData('markNotificationRead', { notificationId: notification.id });
            if (result?.error) throw new Error(result.error);
            setNotifications(current => current.map(item => item.id === notification.id ? { ...item, read: true } : item));
        } catch (markError: any) {
            setLeaveError(markError?.message || 'Could not mark this notification as read.');
        } finally {
            setOpen(false);
            navigate(`/dashboard/workforce?leaveId=${encodeURIComponent(notification.leaveId)}`);
        }
    };

    return (
        <div className="relative">
            <button
                ref={bellRef}
                type="button"
                onClick={() => setOpen(value => !value)}
                aria-label={`Notifications${combinedCount > 0 ? `, ${combinedCount} unread` : ''}`}
                title="Notifications"
                aria-expanded={open}
                className="relative rounded-full p-2 text-gray-500 transition hover:bg-white/70 hover:text-primary"
            >
                <BellIcon size={15} />
                {combinedCount > 0 && <span className="absolute -right-1 -top-1 min-w-4 rounded-full bg-red-600 px-1 text-center text-[9px] font-bold leading-4 text-white">{badge}</span>}
            </button>

            {open && panelPosition && createPortal(
                <div
                    ref={panelRef}
                    style={{ top: panelPosition.top, right: panelPosition.right, maxHeight: panelPosition.maxHeight }}
                    className="fixed z-50 max-h-[75vh] w-[min(92vw,380px)] overflow-y-auto rounded-2xl border-2 border-white/40 bg-white/80 p-4 text-left shadow-xl backdrop-blur-lg"
                >
                    <div className="mb-3 text-base font-bold text-gray-900">Notifications</div>

                    {canSeeIntegrity && <section className="mb-5">
                        <div className="mb-1 text-sm font-bold text-gray-900">Integrity notifications</div>
                        <p className="mb-4 text-xs text-gray-500">Other owners see only their own assigned findings.</p>
                        {integrityError && <div role="alert" className="mb-3 rounded-lg bg-red-50 p-2 text-sm text-red-700">{integrityError}</div>}
                        {integrityLoading && <p className="mb-3 text-sm text-gray-500">Loading…</p>}

                        <div className="mb-4">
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
                        </div>

                        <div>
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
                        </div>
                    </section>}

                    <section>
                        <div className="mb-3 text-sm font-bold text-gray-900">Leave notifications</div>
                        {leaveError && <div role="alert" className="mb-3 rounded-lg bg-red-50 p-2 text-sm text-red-700">{leaveError}</div>}
                        {leaveLoading && <p className="mb-3 text-sm text-gray-500">Loading…</p>}
                        {!leaveLoading && notifications.length === 0 ? <p className="rounded-lg bg-gray-50 p-3 text-sm text-gray-500">No notifications.</p> : (
                            <ul className="space-y-2">{notifications.map(notification => (
                                <li key={notification.id}>
                                    <button
                                        type="button"
                                        onClick={() => void openNotification(notification)}
                                        className={`w-full rounded-xl border border-gray-100 p-3 text-left transition hover:bg-green-50 ${notification.read ? 'text-gray-700' : 'font-semibold text-gray-900'}`}
                                    >
                                        <span className="flex items-start gap-2">
                                            {!notification.read && <span aria-label="Unread" className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-primary" />}
                                            <span className="min-w-0 flex-1">
                                                <span className="block text-sm">{notificationText(notification)}</span>
                                                <span className="mt-1 block text-xs font-normal text-gray-500">{relativeDate(notification.createdAt)}</span>
                                            </span>
                                        </span>
                                    </button>
                                </li>
                            ))}</ul>
                        )}
                    </section>
                </div>,
                document.body,
            )}
        </div>
    );
};

export default NotificationsBell;
