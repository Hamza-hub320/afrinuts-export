import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { IconType } from 'react-icons';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '@/contexts/AuthContext';
import { getWorkforceData } from '@/services/api';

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

const LeaveBell: React.FC<{ icon: IconType }> = ({ icon: BellIcon }) => {
    const { user } = useAuth();
    const navigate = useNavigate();
    const [open, setOpen] = useState(false);
    const [loading, setLoading] = useState(false);
    const [notifications, setNotifications] = useState<LeaveNotification[]>([]);
    const [error, setError] = useState('');
    const bellRef = useRef<HTMLButtonElement>(null);
    const panelRef = useRef<HTMLDivElement>(null);
    const [panelPosition, setPanelPosition] = useState<{ top: number; right: number; maxHeight: number } | null>(null);

    const refresh = useCallback(async () => {
        setLoading(true);
        setError('');
        try {
            const result = await getWorkforceData('getMyNotifications');
            if (!result || !Array.isArray(result.notifications)) throw new Error('Could not load leave notifications.');
            setNotifications(result.notifications as LeaveNotification[]);
        } catch (loadError: any) {
            setError(loadError?.message || 'Could not load leave notifications.');
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        if (user) void refresh();
        else setNotifications([]);
    }, [user, refresh]);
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

    if (!user) return null;
    const unreadCount = notifications.filter(notification => notification.read === false).length;
    const badge = unreadCount > 99 ? '99+' : String(unreadCount);

    const openNotification = async (notification: LeaveNotification) => {
        try {
            const result = await getWorkforceData('markNotificationRead', { notificationId: notification.id });
            if (result?.error) throw new Error(result.error);
            setNotifications(current => current.map(item => item.id === notification.id ? { ...item, read: true } : item));
        } catch (markError: any) {
            setError(markError?.message || 'Could not mark this notification as read.');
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
                aria-label={`Leave notifications${unreadCount ? `, ${unreadCount} unread` : ''}`}
                title="Leave notifications"
                aria-expanded={open}
                className="relative rounded-full p-2 text-gray-500 transition hover:bg-white/70 hover:text-primary"
            >
                <BellIcon size={15} />
                {unreadCount > 0 && <span className="absolute -right-1 -top-1 min-w-4 rounded-full bg-red-600 px-1 text-center text-[9px] font-bold leading-4 text-white">{badge}</span>}
            </button>
            {open && panelPosition && createPortal(
                <div
                    ref={panelRef}
                    style={{ top: panelPosition.top, right: panelPosition.right, maxHeight: panelPosition.maxHeight }}
                    className="fixed z-50 max-h-[75vh] w-[min(92vw,380px)] overflow-y-auto rounded-2xl border-2 border-white/40 bg-white/80 p-4 text-left shadow-xl backdrop-blur-lg"
                >
                    <div className="mb-3 text-base font-bold text-gray-900">Leave notifications</div>
                    {error && <div role="alert" className="mb-3 rounded-lg bg-red-50 p-2 text-sm text-red-700">{error}</div>}
                    {loading && <p className="mb-3 text-sm text-gray-500">Loading…</p>}
                    {!loading && notifications.length === 0 ? <p className="rounded-lg bg-gray-50 p-3 text-sm text-gray-500">No notifications.</p> : (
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
                </div>,
                document.body,
            )}
        </div>
    );
};

export default LeaveBell;
