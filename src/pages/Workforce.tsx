import React, { FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
import { flushSync } from 'react-dom';
import { motion } from 'framer-motion';
import { useSearchParams } from 'react-router-dom';
import { FaCheckCircle, FaEdit, FaMoneyBillWave, FaPlus, FaPrint, FaSearch, FaUserCheck, FaUserPlus, FaUserTimes, FaUsers } from 'react-icons/fa';
import DashboardNavbar from '@/components/DashboardNavbar/DashboardNavbar';
import ConfirmDialog, { type ConfirmDialogProps } from '@/components/ConfirmDialog';
import { InfoCard } from '@/components/InfoCard/InfoCard';
import { Typography } from '@/components/Typography/Typography';
import { useAuth } from '../contexts/AuthContext';
import { getWorkforceData } from '@/services/api';

type Employee = {
    employeeId: string;
    name: string;
    role: string;
    site: string;
    workArea: 'FIELD' | 'NDC';
    isSeniorTeam: boolean;
    fixedDays: string;
    monthlySalary?: number | null;
    startDate: number | null;
    leaveEntitlementDays: number;
    status: 'ACTIVE' | 'DEACTIVATED';
};

type AttendanceRecord = {
    attendanceId: string;
    employeeId: string;
    date: number | null;
    status: string;
    recordedBy: string;
    recordedByName?: string;
    recordedAt: number | null;
};

type LeaveRequest = {
    leaveId: string;
    employeeId: string;
    type: 'ANNUAL' | 'MEDICAL';
    startDate: number;
    endDate: number;
    workingDays: number;
    status: 'PENDING' | 'APPROVED' | 'REJECTED';
    requestedBy: string;
    requestedByName?: string;
    approvedBy?: string | null;
    approvedByName?: string;
    reason?: string;
};

type PendingConfirmation = Pick<ConfirmDialogProps, 'title' | 'message' | 'confirmLabel' | 'onConfirm'>;

type PayrollRow = {
    employee: Employee;
    counts: { worked: number; leave: number; unauthorized: number };
    scheduled: number;
    salary: number | null;
    deduction: number | null;
    netPay: number | null;
};

type ContractorPerformance = {
    contractorName: string;
    assignedTasks: number;
    completedTasks: number;
    daysOfWork: number;
    payBasis: 'Per contract';
};

const sections = ['Overview', 'Employees', 'Attendance history', 'Leave management', 'Monthly payroll', 'Contractor performance'];
const weekDays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const defaultDays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const overviewWorkforcePageSize = 5;
const employeeRegisterPageSize = 5;
const attendanceTablePageSize = 10;
const leaveRequestsPageSize = 10;
const inputClass = 'w-full rounded-xl border border-primary/15 bg-white/80 px-3.5 py-3 text-sm text-gray-900 outline-none transition focus:border-primary focus:ring-2 focus:ring-primary/15';

const GlassCard: React.FC<{ children: React.ReactNode; className?: string; bodyClassName?: string }> = ({ children, className = '', bodyClassName = '' }) => (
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
        <div className={`relative z-10 p-5 ${bodyClassName}`}>{children}</div>
    </motion.div>
);

const dateForInput = (milliseconds: number | null | undefined) => {
    if (!milliseconds) return '';
    const date = new Date(milliseconds);
    if (Number.isNaN(date.getTime())) return '';
    const local = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
    return local.toISOString().slice(0, 10);
};

const formatDate = (milliseconds: number | null | undefined) => {
    if (!milliseconds) return 'Not set';
    const date = new Date(milliseconds);
    return Number.isNaN(date.getTime()) ? 'Not set' : date.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
};

const formatSalary = (salary: number | null | undefined) => typeof salary === 'number' && Number.isFinite(salary)
    ? `${Math.round(salary).toLocaleString('en-US')} FCFA`
    : 'Not set';

const parsedDays = (fixedDays: string | undefined) => (fixedDays || '').split(',').map(day => day.trim()).filter(Boolean);

const currentFarmMonth = () => {
    const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Abidjan', year: 'numeric', month: '2-digit' }).formatToParts(new Date());
    return `${parts.find(part => part.type === 'year')?.value}-${parts.find(part => part.type === 'month')?.value}`;
};

const stepFarmMonth = (month: string, direction: -1 | 1) => {
    const [year, monthNumber] = month.split('-').map(Number);
    if (!year || !monthNumber) return month;
    const next = new Date(Date.UTC(year, monthNumber - 1 + direction, 1));
    return `${next.getUTCFullYear()}-${String(next.getUTCMonth() + 1).padStart(2, '0')}`;
};

const scheduledDaysInMonth = (fixedDays: string | undefined, month: string) => {
    const [year, monthNumber] = month.split('-').map(Number);
    if (!year || !monthNumber) return 0;
    const scheduled = new Set(parsedDays(fixedDays));
    const weekdayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    const daysInMonth = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
    let count = 0;
    for (let day = 1; day <= daysInMonth; day += 1) {
        if (scheduled.has(weekdayNames[new Date(Date.UTC(year, monthNumber - 1, day)).getUTCDay()])) count += 1;
    }
    return count;
};

const attendanceStatus = (status: string) => {
    if (status === 'PRESENT') return { label: 'Present', className: 'bg-green-100 text-green-800' };
    if (status === 'ABSENT_LEAVE') return { label: 'Authorized absence', className: 'bg-amber-100 text-amber-800' };
    if (status === 'ABSENT_UNAUTHORISED') return { label: 'Unauthorized absence', className: 'bg-red-100 text-red-800' };
    return { label: status || 'Unknown', className: 'bg-gray-100 text-gray-700' };
};

const farmDateLabel = (milliseconds: number | null | undefined) => milliseconds
    ? new Date(milliseconds).toLocaleDateString('en-GB', { timeZone: 'Africa/Abidjan', day: 'numeric', month: 'short', year: 'numeric' })
    : '—';

const farmDateKey = (milliseconds: number | null | undefined) => {
    if (typeof milliseconds !== 'number' || !Number.isFinite(milliseconds)) return '';
    const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Abidjan', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(milliseconds));
    return `${parts.find(part => part.type === 'year')?.value}-${parts.find(part => part.type === 'month')?.value}-${parts.find(part => part.type === 'day')?.value}`;
};

const currentFarmDateKey = () => farmDateKey(Date.now());

const workingDaysBetween = (start: string, end: string, fixedDays: string | undefined) => {
    if (!start || !end || start > end) return 0;
    const [sy, sm, sd] = start.split('-').map(Number);
    const [ey, em, ed] = end.split('-').map(Number);
    const first = Date.UTC(sy, sm - 1, sd);
    const last = Date.UTC(ey, em - 1, ed);
    const scheduled = new Set(parsedDays(fixedDays));
    const weekdays = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    let count = 0;
    for (let date = first; date <= last; date += 86400000) {
        if (scheduled.has(weekdays[new Date(date).getUTCDay()])) count += 1;
    }
    return count;
};

const leaveStatusStyle = (status: LeaveRequest['status']) => status === 'APPROVED'
    ? 'bg-green-100 text-green-800'
    : status === 'REJECTED' ? 'bg-red-100 text-red-800' : 'bg-amber-100 text-amber-800';

const farmTimeLabel = (milliseconds: number | null | undefined) => milliseconds
    ? new Date(milliseconds).toLocaleTimeString('en-GB', { timeZone: 'Africa/Abidjan', hour: '2-digit', minute: '2-digit' })
    : '—';

const Workforce: React.FC = () => {
    const { user } = useAuth();
    const [searchParams] = useSearchParams();
    const requestedLeaveId = searchParams.get('leaveId') || '';
    const [activeSection, setActiveSection] = useState('Overview');
    const [employees, setEmployees] = useState<Employee[]>([]);
    const canDecideLeave = (request: LeaveRequest) => {
        const requester = employees.find(employee => employee.employeeId === request.employeeId);
        if (!requester) return false;

        const requesterRoleLower = String(requester.role || '').trim().toLocaleLowerCase();
        const requesterIsSeniorTeam = requester.isSeniorTeam === true;
        const businessRoles = Array.isArray(user?.businessRoles) ? user.businessRoles : [];

        if (requesterRoleLower === 'chief executive officer') return user?.role === 'OWNER';
        if (requesterIsSeniorTeam) return user?.role === 'CEO' || user?.role === 'OWNER';
        if (user?.role === 'CEO' || user?.role === 'OWNER') return true;
        if (user?.role === 'COMPLIANCE_OFFICER' && request.type === 'MEDICAL') return true;
        if (user?.role === 'MANAGER') {
            const requiredBusinessRole = requester.workArea === 'NDC' ? 'NDC_MANAGER' : 'FARM_DIRECTOR';
            return businessRoles.includes(requiredBusinessRole);
        }
        return false;
    };
    const [selectedId, setSelectedId] = useState('');
    const [search, setSearch] = useState('');
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState('');
    const [formMode, setFormMode] = useState<'add' | 'edit' | null>(null);
    const [formName, setFormName] = useState('');
    const [formRole, setFormRole] = useState('');
    const [formDays, setFormDays] = useState<string[]>(defaultDays);
    const [formSalary, setFormSalary] = useState('');
    const [formStartDate, setFormStartDate] = useState('');
    const [formEntitlement, setFormEntitlement] = useState('26');
    const [formWorkArea, setFormWorkArea] = useState<'FIELD' | 'NDC'>('FIELD');
    const [formIsSeniorTeam, setFormIsSeniorTeam] = useState(false);
    const [attendanceMonth, setAttendanceMonth] = useState(currentFarmMonth);
    const [payrollMonth, setPayrollMonth] = useState(currentFarmMonth);
    const [attendanceRecords, setAttendanceRecords] = useState<AttendanceRecord[]>([]);
    const [attendanceLoading, setAttendanceLoading] = useState(false);
    const [attendanceError, setAttendanceError] = useState('');
    const [contractors, setContractors] = useState<ContractorPerformance[]>([]);
    const [contractorsLoading, setContractorsLoading] = useState(false);
    const [contractorsError, setContractorsError] = useState('');
    const [leaveRequests, setLeaveRequests] = useState<LeaveRequest[]>([]);
    const [leaveLoading, setLeaveLoading] = useState(false);
    const [leaveSaving, setLeaveSaving] = useState(false);
    const [leaveError, setLeaveError] = useState('');
    const [confirmation, setConfirmation] = useState<PendingConfirmation | null>(null);
    const [leaveEmployeeId, setLeaveEmployeeId] = useState('');
    const [leaveType, setLeaveType] = useState<'ANNUAL' | 'MEDICAL'>('ANNUAL');
    const [leaveStartDate, setLeaveStartDate] = useState('');
    const [leaveEndDate, setLeaveEndDate] = useState('');
    const [leaveReason, setLeaveReason] = useState('');
    const [leaveBalancesPage, setLeaveBalancesPage] = useState(1);
    const [leaveRequestsPage, setLeaveRequestsPage] = useState(1);
    const [overviewEmployeesPage, setOverviewEmployeesPage] = useState(1);
    const [payrollPage, setPayrollPage] = useState(1);
    const [employeeRegisterPage, setEmployeeRegisterPage] = useState(1);
    const [attendanceReconciliationPage, setAttendanceReconciliationPage] = useState(1);
    const [dayHistoryPage, setDayHistoryPage] = useState(1);
    const [payslipEmployee, setPayslipEmployee] = useState<PayrollRow | null>(null);
    const canAddLeaveRequest = user?.role === 'CEO' || user?.role === 'OWNER' || (Array.isArray(user?.businessRoles) && user.businessRoles.includes('HR'));

    const refreshEmployees = useCallback(async (selectAfterLoad?: string) => {
        setLoading(true);
        setError('');
        try {
            const result = await getWorkforceData('getAllEmployees');
            const rows = Array.isArray(result?.employees) ? result.employees as Employee[] : [];
            setEmployees(rows);
            setSelectedId(current => selectAfterLoad || (rows.some(row => row.employeeId === current) ? current : rows[0]?.employeeId || ''));
        } catch (loadError: any) {
            setError(loadError?.message || 'Unable to load employees. Please try again.');
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => { void refreshEmployees(); }, [refreshEmployees]);

    useEffect(() => {
        if (!requestedLeaveId) return;
        setActiveSection('Leave management');
    }, [requestedLeaveId]);

    const refreshLeaveRequests = useCallback(async () => {
        setLeaveLoading(true);
        setLeaveError('');
        try {
            const result = await getWorkforceData('getLeaveRequests');
            setLeaveRequests(Array.isArray(result?.leaveRequests) ? result.leaveRequests as LeaveRequest[] : []);
        } catch (loadError: any) {
            setLeaveError(loadError?.message || 'Unable to load leave requests. Please try again.');
        } finally {
            setLeaveLoading(false);
        }
    }, []);

    useEffect(() => {
        if (activeSection === 'Leave management' || activeSection === 'Overview') void refreshLeaveRequests();
    }, [activeSection, refreshLeaveRequests]);

    useEffect(() => {
        if (!requestedLeaveId || activeSection !== 'Leave management' || leaveLoading) return;
        const index = leaveRequests.findIndex(request => request.leaveId === requestedLeaveId);
        if (index === -1) return;
        const targetPage = Math.floor(index / leaveRequestsPageSize) + 1;
        if (targetPage !== leaveRequestsPage) {
            setLeaveRequestsPage(targetPage);
            return;
        }
        document.getElementById(`leave-request-${requestedLeaveId}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, [requestedLeaveId, activeSection, leaveLoading, leaveRequests, leaveRequestsPage]);

    const attendanceFetchMonth = activeSection === 'Employees' || activeSection === 'Overview' ? currentFarmMonth() : activeSection === 'Monthly payroll' ? payrollMonth : attendanceMonth;

    useEffect(() => {
        if (activeSection !== 'Employees' && activeSection !== 'Attendance history' && activeSection !== 'Monthly payroll' && activeSection !== 'Overview') return;
        let cancelled = false;
        setAttendanceLoading(true);
        setAttendanceError('');
        setAttendanceRecords([]);
        void getWorkforceData('getAttendance', { month: attendanceFetchMonth })
            .then(result => {
                if (!cancelled) setAttendanceRecords(Array.isArray(result?.attendance) ? result.attendance as AttendanceRecord[] : []);
            })
            .catch((loadError: any) => {
                if (!cancelled) {
                    setAttendanceRecords([]);
                    setAttendanceError(loadError?.message || 'Unable to load attendance records. Please try again.');
                }
            })
            .finally(() => { if (!cancelled) setAttendanceLoading(false); });
        return () => { cancelled = true; };
    }, [activeSection, attendanceFetchMonth]);

    useEffect(() => {
        if (activeSection !== 'Contractor performance') return;
        let cancelled = false;
        setContractorsLoading(true);
        setContractorsError('');
        setContractors([]);
        void getWorkforceData('getContractorPerformance')
            .then(result => {
                if (!cancelled) setContractors(Array.isArray(result?.contractors) ? result.contractors as ContractorPerformance[] : []);
            })
            .catch((loadError: any) => {
                if (!cancelled) {
                    setContractors([]);
                    setContractorsError(loadError?.message || 'Unable to load contractor performance. Please try again.');
                }
            })
            .finally(() => { if (!cancelled) setContractorsLoading(false); });
        return () => { cancelled = true; };
    }, [activeSection]);

    const filteredEmployees = useMemo(() => {
        const normalized = search.trim().toLocaleLowerCase();
        if (!normalized) return employees;
        return employees.filter(employee => `${employee.name} ${employee.role} ${employee.employeeId}`.toLocaleLowerCase().includes(normalized));
    }, [employees, search]);

    const employeeRegisterPageCount = Math.max(1, Math.ceil(filteredEmployees.length / employeeRegisterPageSize));
    const visibleEmployeeRegisterPage = Math.min(employeeRegisterPage, employeeRegisterPageCount);
    const visibleRegisterEmployees = filteredEmployees.slice((visibleEmployeeRegisterPage - 1) * employeeRegisterPageSize, visibleEmployeeRegisterPage * employeeRegisterPageSize);
    useEffect(() => {
        setEmployeeRegisterPage(page => Math.min(page, Math.max(1, Math.ceil(filteredEmployees.length / employeeRegisterPageSize))));
    }, [filteredEmployees.length]);

    const selectedEmployee = employees.find(employee => employee.employeeId === selectedId) || filteredEmployees[0] || null;
    const activeCount = employees.filter(employee => employee.status === 'ACTIVE').length;
    const deactivatedCount = employees.filter(employee => employee.status === 'DEACTIVATED').length;
    const salarySetCount = employees.filter(employee => typeof employee.monthlySalary === 'number').length;
    const activeEmployees = employees.filter(employee => employee.status === 'ACTIVE');
    const attendanceReconciliationPageCount = Math.max(1, Math.ceil(activeEmployees.length / attendanceTablePageSize));
    const visibleAttendanceReconciliationPage = Math.min(attendanceReconciliationPage, attendanceReconciliationPageCount);
    const visibleReconciliationEmployees = activeEmployees.slice((visibleAttendanceReconciliationPage - 1) * attendanceTablePageSize, visibleAttendanceReconciliationPage * attendanceTablePageSize);
    useEffect(() => {
        setAttendanceReconciliationPage(page => Math.min(page, Math.max(1, Math.ceil(activeEmployees.length / attendanceTablePageSize))));
    }, [activeEmployees.length]);
    const dayHistoryPageCount = Math.max(1, Math.ceil(attendanceRecords.length / attendanceTablePageSize));
    const visibleDayHistoryPage = Math.min(dayHistoryPage, dayHistoryPageCount);
    const visibleDayHistoryRecords = attendanceRecords.slice((visibleDayHistoryPage - 1) * attendanceTablePageSize, visibleDayHistoryPage * attendanceTablePageSize);
    useEffect(() => {
        setDayHistoryPage(page => Math.min(page, Math.max(1, Math.ceil(attendanceRecords.length / attendanceTablePageSize))));
    }, [attendanceMonth, attendanceRecords.length]);
    const overviewEmployeesPageCount = Math.max(1, Math.ceil(activeEmployees.length / overviewWorkforcePageSize));
    const visibleOverviewEmployeesPage = Math.min(overviewEmployeesPage, overviewEmployeesPageCount);
    const visibleOverviewEmployees = activeEmployees.slice((visibleOverviewEmployeesPage - 1) * overviewWorkforcePageSize, visibleOverviewEmployeesPage * overviewWorkforcePageSize);
    useEffect(() => {
        setOverviewEmployeesPage(page => Math.min(page, Math.max(1, Math.ceil(activeEmployees.length / overviewWorkforcePageSize))));
    }, [activeEmployees.length]);
    useEffect(() => {
        setLeaveBalancesPage(page => Math.min(page, Math.max(1, Math.ceil(activeEmployees.length / 10))));
    }, [activeEmployees.length]);
    useEffect(() => {
        setLeaveRequestsPage(page => Math.min(page, Math.max(1, Math.ceil(leaveRequests.length / leaveRequestsPageSize))));
    }, [leaveRequests.length]);
    const leaveBalancesPageCount = Math.max(1, Math.ceil(activeEmployees.length / 10));
    const visibleLeaveBalancesPage = Math.min(leaveBalancesPage, leaveBalancesPageCount);
    const visibleLeaveEmployees = activeEmployees.slice((visibleLeaveBalancesPage - 1) * 10, visibleLeaveBalancesPage * 10);
    const leaveRequestsPageCount = Math.max(1, Math.ceil(leaveRequests.length / leaveRequestsPageSize));
    const visibleLeaveRequestsPage = Math.min(leaveRequestsPage, leaveRequestsPageCount);
    const visibleLeaveRequests = leaveRequests.slice((visibleLeaveRequestsPage - 1) * leaveRequestsPageSize, visibleLeaveRequestsPage * leaveRequestsPageSize);
    const employeeById = new Map(employees.map(employee => [employee.employeeId, employee]));
    const attendanceCounts = useMemo(() => {
        const counts = new Map<string, { worked: number; leave: number; unauthorized: number }>();
        attendanceRecords.forEach(record => {
            const current = counts.get(record.employeeId) || { worked: 0, leave: 0, unauthorized: 0 };
            if (record.status === 'PRESENT') current.worked += 1;
            if (record.status === 'ABSENT_LEAVE') current.leave += 1;
            if (record.status === 'ABSENT_UNAUTHORISED') current.unauthorized += 1;
            counts.set(record.employeeId, current);
        });
        return counts;
    }, [attendanceRecords]);
    const attendanceMonthLabel = useMemo(() => {
        const [year, month] = attendanceMonth.split('-').map(Number);
        return year && month ? new Date(Date.UTC(year, month - 1, 1)).toLocaleDateString('en-GB', { timeZone: 'Africa/Abidjan', month: 'long', year: 'numeric' }) : attendanceMonth;
    }, [attendanceMonth]);
    const todayKey = currentFarmDateKey();
    const selectedEmployeeTodayRecord = selectedEmployee
        ? attendanceRecords.find(record => record.employeeId === selectedEmployee.employeeId && farmDateKey(record.date) === todayKey)
        : undefined;
    const selectedEmployeeTodayStatus = selectedEmployeeTodayRecord ? attendanceStatus(selectedEmployeeTodayRecord.status) : undefined;
    const selectedEmployeeCounts = selectedEmployee
        ? attendanceCounts.get(selectedEmployee.employeeId) || { worked: 0, leave: 0, unauthorized: 0 }
        : { worked: 0, leave: 0, unauthorized: 0 };
    // Payroll reads the employee's current salary; changing it will also change past-month views.
    const payrollRows: PayrollRow[] = activeEmployees.map(employee => {
        const counts = attendanceCounts.get(employee.employeeId) || { worked: 0, leave: 0, unauthorized: 0 };
        const scheduled = scheduledDaysInMonth(employee.fixedDays, payrollMonth);
        const salary = typeof employee.monthlySalary === 'number' && Number.isFinite(employee.monthlySalary) ? employee.monthlySalary : null;
        const deduction = salary === null ? null : scheduled > 0 ? Math.round(salary * (counts.unauthorized / scheduled)) : 0;
        return { employee, counts, scheduled, salary, deduction, netPay: salary === null || deduction === null ? null : salary - deduction };
    });
    const payrollPageCount = Math.max(1, Math.ceil(payrollRows.length / 10));
    const visiblePayrollPage = Math.min(payrollPage, payrollPageCount);
    const visiblePayrollRows = payrollRows.slice((visiblePayrollPage - 1) * 10, visiblePayrollPage * 10);
    useEffect(() => {
        setPayrollPage(page => Math.min(page, Math.max(1, Math.ceil(payrollRows.length / 10))));
    }, [payrollRows.length]);
    const payrollTotals = payrollRows.reduce((totals, row) => row.salary === null || row.deduction === null || row.netPay === null
        ? totals
        : { gross: totals.gross + row.salary, deduction: totals.deduction + row.deduction, netPay: totals.netPay + row.netPay }, { gross: 0, deduction: 0, netPay: 0 });
    const payrollHasUnsetSalary = payrollRows.some(row => row.salary === null);
    const payrollPrintedDate = new Date().toLocaleDateString('en-GB', { timeZone: 'Africa/Abidjan', day: 'numeric', month: 'long', year: 'numeric' });
    const payrollMonthLabel = useMemo(() => {
        const [year, month] = payrollMonth.split('-').map(Number);
        return year && month ? new Date(Date.UTC(year, month - 1, 1)).toLocaleDateString('en-GB', { timeZone: 'Africa/Abidjan', month: 'long', year: 'numeric' }) : payrollMonth;
    }, [payrollMonth]);
    const overviewMonth = currentFarmMonth();
    const overviewMonthLabel = useMemo(() => {
        const [year, month] = overviewMonth.split('-').map(Number);
        return year && month ? new Date(Date.UTC(year, month - 1, 1)).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' }) : overviewMonth;
    }, [overviewMonth]);
    const todayAttendanceByEmployee = new Map(attendanceRecords
        .filter(record => farmDateKey(record.date) === todayKey)
        .map(record => [record.employeeId, record] as const));
    const overviewTodayCounts = { present: 0, leave: 0, unauthorized: 0, unrecorded: 0 };
    activeEmployees.forEach(employee => {
        const record = todayAttendanceByEmployee.get(employee.employeeId);
        if (!record) overviewTodayCounts.unrecorded += 1;
        else if (record.status === 'PRESENT') overviewTodayCounts.present += 1;
        else if (record.status === 'ABSENT_LEAVE') overviewTodayCounts.leave += 1;
        else if (record.status === 'ABSENT_UNAUTHORISED') overviewTodayCounts.unauthorized += 1;
        else overviewTodayCounts.unrecorded += 1;
    });
    const overviewFlaggedEmployees = activeEmployees.filter(employee => (attendanceCounts.get(employee.employeeId)?.unauthorized || 0) >= 3);
    const overviewPendingLeaveCount = leaveRequests.filter(request => request.status === 'PENDING').length;
    const overviewPayrollTotals = activeEmployees.reduce((totals, employee) => {
        const salary = typeof employee.monthlySalary === 'number' && Number.isFinite(employee.monthlySalary) ? employee.monthlySalary : null;
        if (salary === null) return totals;
        const counts = attendanceCounts.get(employee.employeeId) || { worked: 0, leave: 0, unauthorized: 0 };
        const scheduled = scheduledDaysInMonth(employee.fixedDays, overviewMonth);
        const deduction = scheduled > 0 ? Math.round(salary * (counts.unauthorized / scheduled)) : 0;
        return { gross: totals.gross + salary, deduction: totals.deduction + deduction, netPay: totals.netPay + salary - deduction };
    }, { gross: 0, deduction: 0, netPay: 0 });
    const leaveYear = Number(currentFarmMonth().slice(0, 4));
    const annualUsedByEmployee = useMemo(() => {
        const used = new Map<string, number>();
        leaveRequests.forEach(request => {
            if (request.type !== 'ANNUAL' || request.status !== 'APPROVED' || !request.startDate || new Date(request.startDate).getUTCFullYear() !== leaveYear) return;
            used.set(request.employeeId, (used.get(request.employeeId) || 0) + Math.max(0, Number(request.workingDays) || 0));
        });
        return used;
    }, [leaveRequests, leaveYear]);
    const selectedLeaveEmployee = activeEmployees.find(employee => employee.employeeId === leaveEmployeeId) || activeEmployees[0];
    const leaveWorkingDays = workingDaysBetween(leaveStartDate, leaveEndDate, selectedLeaveEmployee?.fixedDays);

    const openAddForm = () => {
        setFormMode('add');
        setFormName('');
        setFormRole('');
        setFormDays(defaultDays);
        setFormSalary('');
        setFormStartDate('');
        setFormEntitlement('26');
        setFormWorkArea('FIELD');
        setFormIsSeniorTeam(false);
        setError('');
    };

    const openEditForm = (employee: Employee) => {
        setFormMode('edit');
        setFormName(employee.name);
        setFormRole(employee.role);
        setFormDays(parsedDays(employee.fixedDays));
        setFormSalary(typeof employee.monthlySalary === 'number' ? String(employee.monthlySalary) : '');
        setFormStartDate(dateForInput(employee.startDate));
        setFormEntitlement(String(employee.leaveEntitlementDays ?? 26));
        setFormWorkArea(employee.workArea ?? 'FIELD');
        setFormIsSeniorTeam(employee.isSeniorTeam ?? false);
        setError('');
    };

    const toggleDay = (day: string) => setFormDays(current => current.includes(day)
        ? current.filter(item => item !== day)
        : weekDays.filter(item => current.includes(item) || item === day));

    const submitLeaveRequest = async (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        if (!leaveEmployeeId && !activeEmployees.length) {
            setLeaveError('There are no active employees to select.');
            return;
        }
        if (leaveType === 'ANNUAL') {
            const todayStart = Date.parse(`${currentFarmDateKey()}T00:00:00Z`);
            const requestedStart = Date.parse(`${leaveStartDate}T00:00:00Z`);
            if (requestedStart - todayStart < 3 * 24 * 60 * 60 * 1000) {
                setLeaveError('annual_leave_requires_3_days_notice');
                return;
            }
        }
        setLeaveSaving(true);
        setLeaveError('');
        try {
            const result = await getWorkforceData('addLeaveRequest', {
                employeeId: leaveEmployeeId || activeEmployees[0]?.employeeId,
                type: leaveType,
                startDate: leaveStartDate,
                endDate: leaveEndDate,
                reason: leaveReason.trim() || undefined,
            });
            if (result?.error) throw new Error(result.error);
            setLeaveStartDate('');
            setLeaveEndDate('');
            setLeaveReason('');
            await refreshLeaveRequests();
        } catch (saveError: any) {
            setLeaveError(saveError?.message || 'Unable to add the leave request. Please try again.');
        } finally {
            setLeaveSaving(false);
        }
    };

    const decideLeave = async (request: LeaveRequest, decision: 'APPROVED' | 'REJECTED') => {
        setLeaveSaving(true);
        setLeaveError('');
        try {
            const result = await getWorkforceData('decideLeaveRequest', { leaveId: request.leaveId, decision });
            if (result?.error) throw new Error(result.error);
            await refreshLeaveRequests();
        } catch (decisionError: any) {
            setLeaveError(decisionError?.message || 'Unable to update this leave request. Please try again.');
        } finally {
            setLeaveSaving(false);
        }
    };

    const requestLeaveDecision = (request: LeaveRequest, decision: 'APPROVED' | 'REJECTED') => {
        const approved = decision === 'APPROVED';
        setConfirmation({
            title: approved ? 'Confirm approval' : 'Confirm rejection',
            message: approved
                ? 'Are you sure you want to approve this leave request? This cannot be undone.'
                : 'Are you sure you want to reject this leave request? This cannot be undone.',
            confirmLabel: approved ? 'Approve' : 'Reject',
            onConfirm: () => { void decideLeave(request, decision); },
        });
    };

    const readableLeaveError = (message: string) => ({
        annual_leave_requires_3_days_notice: 'Annual leave must be requested at least 3 days before it starts.',
        annual_balance_exceeded: 'This annual leave request exceeds the employee’s remaining annual balance.',
        leave_add_requires_hr_ceo_owner: 'Only HR, the CEO, or the Owner can add a leave request.',
        annual_approval_requires_ceo_owner: 'Annual leave over 5 working days requires approval from a CEO or Owner.',
        director_annual_approval_requires_ceo_owner: 'A Farm Director’s annual leave requires approval from a CEO or Owner.',
        medical_approval_requires_ceo_owner: 'Medical leave over 3 working days requires approval from a CEO or Owner.',
        senior_leave_requires_ceo_owner: 'Leave for a senior team member can only be decided by the CEO or Owner.',
        ceo_leave_requires_owner: "The CEO's leave can only be decided by the Owner.",
        area_manager_required: 'Only the area manager for this employee’s work area can decide this leave.',
        leave_request_not_pending: 'This request has already been decided. Refresh the list and try again.',
    } as Record<string, string>)[message] || message;

    const submitEmployee = async (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        if (!formDays.length) {
            setError('Choose at least one scheduled working day.');
            return;
        }
        setSaving(true);
        setError('');
        try {
            if (formMode === 'add') {
                const result = await getWorkforceData('addEmployee', {
                    name: formName.trim(),
                    role: formRole.trim(),
                    fixedDays: formDays.join(','),
                    monthlySalary: Number(formSalary),
                    startDate: new Date(`${formStartDate}T12:00:00`).getTime(),
                    leaveEntitlementDays: Number(formEntitlement),
                    workArea: formWorkArea,
                    isSeniorTeam: formIsSeniorTeam,
                });
                setFormMode(null);
                await refreshEmployees(result?.employee?.employeeId);
            } else if (formMode === 'edit' && selectedEmployee) {
                const updates: Record<string, unknown> = {
                    employeeId: selectedEmployee.employeeId,
                    role: formRole.trim(),
                    fixedDays: formDays.join(','),
                    leaveEntitlementDays: Number(formEntitlement),
                    workArea: formWorkArea,
                    isSeniorTeam: formIsSeniorTeam,
                };
                if (formSalary.trim()) updates.monthlySalary = Number(formSalary);
                if (formStartDate) updates.startDate = new Date(`${formStartDate}T12:00:00`).getTime();
                await getWorkforceData('updateEmployee', updates);
                setFormMode(null);
                await refreshEmployees(selectedEmployee.employeeId);
            }
        } catch (saveError: any) {
            setError(saveError?.message || 'Unable to save this employee. Please try again.');
        } finally {
            setSaving(false);
        }
    };

    const setEmployeeActive = async (employee: Employee) => {
        const reactivating = employee.status === 'DEACTIVATED';
        const actionLabel = reactivating ? 'reactivate' : 'deactivate';
        if (!window.confirm(`Are you sure you want to ${actionLabel} ${employee.name}?`)) return;
        setSaving(true);
        setError('');
        try {
            if (reactivating) {
                await getWorkforceData('updateEmployee', { employeeId: employee.employeeId, status: 'ACTIVE' });
            } else {
                await getWorkforceData('deactivateEmployee', { employeeId: employee.employeeId });
            }
            await refreshEmployees(employee.employeeId);
        } catch (updateError: any) {
            setError(updateError?.message || `Unable to ${actionLabel} this employee.`);
        } finally {
            setSaving(false);
        }
    };

    return (
        <div className="min-h-screen pb-12">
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
            <main className={`mx-auto max-w-7xl px-4 pb-12 pt-24 sm:px-6 lg:px-8 ${activeSection === 'Monthly payroll' ? 'print:px-0 print:pt-0' : ''}`}>
                <div className="max-w-6xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-8 lg:py-12">
                        <div className="grid grid-cols-1 lg:grid-cols-2 gap-8 lg:gap-12 items-center">
                            <div className="text-center lg:text-left">
                                <Typography variant="subhead" className="uppercase tracking-widest text-primary mb-3">
                                    <FaUsers className="inline mr-2 text-accent" aria-hidden="true" />
                                    WORKFORCE MANAGEMENT
                                </Typography>
                                <h1 className="font-display text-3xl md:text-4xl lg:text-5xl text-text-dark mb-4 leading-tight">
                                    People behind the harvest.
                                </h1>
                                <Typography variant="lead" className="text-text-dark mb-6 text-base lg:text-lg max-w-lg mx-auto lg:mx-0">
                                    Monitor attendance, manage leave and reconcile monthly wages from field records.
                                </Typography>
                                <div className="flex flex-wrap justify-center lg:justify-start gap-2 mb-2">
                                    <span className="inline-flex items-center gap-1.5 px-3 py-1 bg-primary/10 text-primary text-xs rounded-full font-medium">
                                        <FaUserCheck aria-hidden="true" /> Recorded by supervisors on site
                                    </span>
                                    <span className="inline-flex items-center gap-1.5 px-3 py-1 bg-accent/10 text-accent text-xs rounded-full font-medium">
                                        <FaCheckCircle aria-hidden="true" /> Approved leave is paid
                                    </span>
                                </div>
                            </div>
                            <GlassCard className="mx-auto w-full max-w-md lg:ml-auto" bodyClassName="p-6 sm:p-7">
                                <div className="mb-6 flex items-center justify-between gap-4">
                                    <h2 className="text-2xl font-semibold text-text-dark">A clear picture</h2>
                                    <FaUsers className="text-xl text-accent/70" aria-hidden="true" />
                                </div>
                                <div className="space-y-4">
                                    {[
                                        { title: 'Record today’s attendance', description: 'See who is on site, on leave or not recorded yet.' },
                                        { title: 'Review leave requests', description: 'Keep pending requests visible to the HR team.' },
                                        { title: 'Reconcile monthly wages', description: 'Use attendance records to preview payroll totals.' },
                                    ].map((item, index, items) => <div key={item.title} className="relative flex gap-4">
                                        {index < items.length - 1 && <div className="absolute bottom-[-16px] left-[15px] top-[32px] w-0.5 bg-primary/20" />}
                                        <div className="relative z-10 flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-primary/20 bg-primary/10 text-xs font-bold text-primary">{index + 1}</div>
                                        <div className="pb-1"><p className="text-sm font-semibold text-gray-800">{item.title}</p><p className="mt-0.5 text-xs text-gray-500">{item.description}</p></div>
                                    </div>)}
                                </div>
                                <div className="mt-6 border-t border-gray-200/60 pt-4 text-center"><p className="text-[10px] uppercase tracking-wider text-gray-500">People, attendance and pay in one view</p></div>
                            </GlassCard>
                            </div>
                        </div>

                <div className={`mb-6 flex gap-2 overflow-x-auto pb-1 ${activeSection === 'Monthly payroll' ? 'print:hidden' : ''}`} role="tablist" aria-label="Workforce sections">
                    {sections.map(section => (
                        <button key={section} role="tab" aria-selected={activeSection === section} onClick={() => setActiveSection(section)}
                            className={`whitespace-nowrap rounded-full border px-4 py-2.5 text-sm font-semibold transition ${activeSection === section ? 'border-primary bg-primary text-white shadow-md' : 'border-white/80 bg-white/65 text-gray-600 hover:bg-white'}`}>
                            {section}
                        </button>
                    ))}
                </div>

                {activeSection === 'Attendance history' ? (
                    <>
                        <div className="mb-5 flex flex-wrap items-end justify-between gap-4">
                            <div>
                                <h2 className="text-2xl font-bold text-gray-900">Attendance history</h2>
                                <p className="mt-1 text-sm text-gray-600">Odienné Farm · Read-only field records</p>
                            </div>
                            <div className="flex items-center gap-2" aria-label="Attendance month selector">
                                <button type="button" onClick={() => setAttendanceMonth(month => stepFarmMonth(month, -1))} aria-label="Previous month" className="rounded-xl border border-primary/20 bg-white/80 px-3 py-2 text-lg font-semibold leading-none text-primary transition hover:bg-white">‹</button>
                                <span aria-live="polite" className="min-w-36 text-center text-sm font-semibold text-gray-800">{attendanceMonthLabel}</span>
                                <button type="button" onClick={() => setAttendanceMonth(month => stepFarmMonth(month, 1))} aria-label="Next month" disabled={attendanceMonth >= currentFarmMonth()} className="rounded-xl border border-primary/20 bg-white/80 px-3 py-2 text-lg font-semibold leading-none text-primary transition hover:bg-white disabled:cursor-not-allowed disabled:opacity-40">›</button>
                            </div>
                        </div>
                        {attendanceError && <div role="alert" className="mb-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{attendanceError}</div>}
                        <GlassCard className="mb-5" bodyClassName="p-5 sm:p-6">
                            <h3 className="text-xl font-bold text-gray-900">Monthly attendance reconciliation</h3>
                            <p className="mt-1 text-sm text-gray-500">{attendanceMonthLabel} · Scheduled days are calculated from each employee’s fixed working days.</p>
                            <div className="mt-5 overflow-x-auto">
                                <table className="w-full min-w-[760px] border-collapse text-left text-sm">
                                    <thead><tr className="border-b border-primary/10 text-xs font-bold uppercase tracking-wide text-gray-500">
                                        <th className="px-3 py-3">Employee</th><th className="px-3 py-3">Scheduled</th><th className="px-3 py-3">Worked</th><th className="px-3 py-3">Approved leave</th><th className="px-3 py-3">Unauthorized</th><th className="px-3 py-3">Flag</th>
                                    </tr></thead>
                                    <tbody>
                                        {visibleReconciliationEmployees.map(employee => {
                                            const counts = attendanceCounts.get(employee.employeeId) || { worked: 0, leave: 0, unauthorized: 0 };
                                            return <tr key={employee.employeeId} className="border-b border-primary/10 last:border-b-0">
                                                <td className="px-3 py-3 font-semibold text-gray-900">{employee.name}</td>
                                                <td className="px-3 py-3 text-gray-700">{scheduledDaysInMonth(employee.fixedDays, attendanceMonth)}</td>
                                                <td className="px-3 py-3 text-gray-700">{counts.worked}</td>
                                                <td className="px-3 py-3 text-gray-700">{counts.leave}</td>
                                                <td className="px-3 py-3 text-gray-700">{counts.unauthorized}</td>
                                                <td className="px-3 py-3">{counts.unauthorized >= 3 ? <span className="inline-flex whitespace-nowrap rounded-full bg-red-100 px-3 py-1 text-xs font-bold text-red-800">Flagged</span> : <span className="text-gray-500">—</span>}</td>
                                            </tr>;
                                        })}
                                        {!activeEmployees.length && <tr><td colSpan={6} className="px-3 py-6 text-center text-sm text-gray-500">No active employees found.</td></tr>}
                                    </tbody>
                                </table>
                            </div>
                            <div className="mt-4 flex items-center justify-center gap-3" aria-label="Attendance reconciliation pagination">
                                <button type="button" onClick={() => setAttendanceReconciliationPage(page => Math.max(1, page - 1))} aria-label="Previous page" disabled={!activeEmployees.length || visibleAttendanceReconciliationPage <= 1} className="rounded-xl border border-primary/20 bg-white/80 px-3 py-2 text-lg font-semibold leading-none text-primary transition hover:bg-white disabled:cursor-not-allowed disabled:opacity-40">‹</button>
                                <span aria-live="polite" className="min-w-24 text-center text-sm font-semibold text-gray-800">Page {visibleAttendanceReconciliationPage} of {attendanceReconciliationPageCount}</span>
                                <button type="button" onClick={() => setAttendanceReconciliationPage(page => Math.min(attendanceReconciliationPageCount, page + 1))} aria-label="Next page" disabled={!activeEmployees.length || visibleAttendanceReconciliationPage >= attendanceReconciliationPageCount} className="rounded-xl border border-primary/20 bg-white/80 px-3 py-2 text-lg font-semibold leading-none text-primary transition hover:bg-white disabled:cursor-not-allowed disabled:opacity-40">›</button>
                            </div>
                            <p className="mt-4 rounded-xl bg-red-50 px-4 py-3 text-sm text-red-800">Flagged: 3 or more unauthorized absences in a month — the employee needs a one-on-one with their supervisor to give an explanation.</p>
                        </GlassCard>

                        <GlassCard bodyClassName="p-5 sm:p-6">
                            <h3 className="text-xl font-bold text-gray-900">Day history</h3>
                            <div className="mt-5 overflow-x-auto">
                                {attendanceLoading ? <p className="py-8 text-center text-sm text-gray-500">Loading attendance records…</p>
                                    : attendanceRecords.length === 0 ? <p className="py-8 text-center text-sm text-gray-500">No attendance records for this month.</p>
                                        : <table className="w-full min-w-[760px] border-collapse text-left text-sm">
                                            <thead><tr className="border-b border-primary/10 text-xs font-bold uppercase tracking-wide text-gray-500">
                                                <th className="px-3 py-3">Date</th><th className="px-3 py-3">Employee</th><th className="px-3 py-3">Status</th><th className="px-3 py-3">Recorded by</th><th className="px-3 py-3">Recorded at</th>
                                            </tr></thead>
                                            <tbody>{visibleDayHistoryRecords.map((record, index) => {
                                                const status = attendanceStatus(record.status);
                                                const recordedBy = record.recordedByName || record.recordedBy || 'Unknown';
                                                return <tr key={record.attendanceId || `${record.employeeId}-${record.date}-${index}`} className="border-b border-primary/10 last:border-b-0">
                                                    <td className="whitespace-nowrap px-3 py-3 text-gray-700">{farmDateLabel(record.date)}</td>
                                                    <td className="px-3 py-3 font-semibold text-gray-900">{employeeById.get(record.employeeId)?.name || record.employeeId}</td>
                                                    <td className="px-3 py-3"><span className={`inline-flex whitespace-nowrap rounded-full px-3 py-1 text-xs font-bold ${status.className}`}>{status.label}</span></td>
                                                    <td className="px-3 py-3 text-gray-700">{recordedBy}</td>
                                                    <td className="whitespace-nowrap px-3 py-3 text-gray-700">{farmTimeLabel(record.recordedAt)}</td>
                                                </tr>;
                                            })}</tbody>
                                        </table>}
                            </div>
                            {!attendanceLoading && attendanceRecords.length > 0 && <div className="mt-4 flex items-center justify-center gap-3" aria-label="Day history pagination">
                                <button type="button" onClick={() => setDayHistoryPage(page => Math.max(1, page - 1))} aria-label="Previous page" disabled={visibleDayHistoryPage <= 1} className="rounded-xl border border-primary/20 bg-white/80 px-3 py-2 text-lg font-semibold leading-none text-primary transition hover:bg-white disabled:cursor-not-allowed disabled:opacity-40">‹</button>
                                <span aria-live="polite" className="min-w-24 text-center text-sm font-semibold text-gray-800">Page {visibleDayHistoryPage} of {dayHistoryPageCount}</span>
                                <button type="button" onClick={() => setDayHistoryPage(page => Math.min(dayHistoryPageCount, page + 1))} aria-label="Next page" disabled={visibleDayHistoryPage >= dayHistoryPageCount} className="rounded-xl border border-primary/20 bg-white/80 px-3 py-2 text-lg font-semibold leading-none text-primary transition hover:bg-white disabled:cursor-not-allowed disabled:opacity-40">›</button>
                            </div>}
                        </GlassCard>
                        <p className="mt-4 text-sm text-gray-500">Attendance is recorded by the on-site supervisor in Farm OS. This page shows the field records.</p>
                    </>
                ) : activeSection === 'Leave management' ? (
                    <>
                        <div className="mb-5">
                            <h2 className="text-2xl font-bold text-gray-900">Leave management</h2>
                            <p className="mt-1 text-sm text-gray-600">Odienné Farm · Requests, approvals and annual balances</p>
                        </div>
                        {leaveError && <div role="alert" className="mb-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">{readableLeaveError(leaveError)}</div>}

                        <GlassCard className="mb-5" bodyClassName="p-5 sm:p-6">
                            <h3 className="text-xl font-bold text-gray-900">Leave balances</h3>
                            <p className="mt-1 text-sm text-gray-500">Annual leave for {leaveYear}; medical leave does not reduce this balance.</p>
                            <div className="mt-4 overflow-x-auto">
                                <table className="w-full min-w-[620px] border-collapse text-left text-sm">
                                    <thead><tr className="border-b border-primary/10 text-xs font-bold uppercase tracking-wide text-gray-500"><th className="px-3 py-3">Employee</th><th className="px-3 py-3">Entitlement</th><th className="px-3 py-3">Annual used</th><th className="px-3 py-3">Balance</th></tr></thead>
                                    <tbody>
                                        {visibleLeaveEmployees.map(employee => {
                                            const entitlement = Math.max(0, Number(employee.leaveEntitlementDays) || 0);
                                            const used = annualUsedByEmployee.get(employee.employeeId) || 0;
                                            return <tr key={employee.employeeId} className="border-b border-primary/10 last:border-b-0"><td className="px-3 py-3 font-semibold text-gray-900">{employee.name}</td><td className="px-3 py-3 text-gray-700">{entitlement} days</td><td className="px-3 py-3 text-gray-700">{used} days</td><td className="px-3 py-3 font-semibold text-gray-900">{entitlement - used} days</td></tr>;
                                        })}
                                        {!activeEmployees.length && <tr><td colSpan={4} className="px-3 py-6 text-center text-sm text-gray-500">No active employees found.</td></tr>}
                                    </tbody>
                                </table>
                            </div>
                            <div className="mt-4 flex items-center justify-center gap-3" aria-label="Leave balances pagination">
                                <button type="button" onClick={() => setLeaveBalancesPage(page => Math.max(1, page - 1))} aria-label="Previous page" disabled={!activeEmployees.length || visibleLeaveBalancesPage <= 1} className="rounded-xl border border-primary/20 bg-white/80 px-3 py-2 text-lg font-semibold leading-none text-primary transition hover:bg-white disabled:cursor-not-allowed disabled:opacity-40">‹</button>
                                <span aria-live="polite" className="min-w-24 text-center text-sm font-semibold text-gray-800">Page {visibleLeaveBalancesPage} of {leaveBalancesPageCount}</span>
                                <button type="button" onClick={() => setLeaveBalancesPage(page => Math.min(leaveBalancesPageCount, page + 1))} aria-label="Next page" disabled={!activeEmployees.length || visibleLeaveBalancesPage >= leaveBalancesPageCount} className="rounded-xl border border-primary/20 bg-white/80 px-3 py-2 text-lg font-semibold leading-none text-primary transition hover:bg-white disabled:cursor-not-allowed disabled:opacity-40">›</button>
                            </div>
                        </GlassCard>

                        {canAddLeaveRequest && <GlassCard className="mb-5" bodyClassName="p-5 sm:p-6">
                            <h3 className="text-xl font-bold text-gray-900">Add leave request</h3>
                            <p className="mt-1 text-sm text-gray-500">Working days are calculated from the selected employee’s fixed schedule.</p>
                            <form onSubmit={submitLeaveRequest} className="mt-4 grid gap-4 md:grid-cols-2 xl:grid-cols-5">
                                <label className="block text-sm font-semibold text-gray-700">Employee<select className={`${inputClass} mt-1.5`} value={leaveEmployeeId || activeEmployees[0]?.employeeId || ''} onChange={event => setLeaveEmployeeId(event.target.value)} required disabled={!activeEmployees.length || leaveSaving}><option value="" disabled>Select employee</option>{activeEmployees.map(employee => <option key={employee.employeeId} value={employee.employeeId}>{employee.name}</option>)}</select></label>
                                <label className="block text-sm font-semibold text-gray-700">Type<select className={`${inputClass} mt-1.5`} value={leaveType} onChange={event => setLeaveType(event.target.value as 'ANNUAL' | 'MEDICAL')}><option value="ANNUAL">Annual</option><option value="MEDICAL">Medical</option></select></label>
                                <label className="block text-sm font-semibold text-gray-700">Start date<input className={`${inputClass} mt-1.5`} type="date" value={leaveStartDate} onChange={event => setLeaveStartDate(event.target.value)} required />{leaveType === 'ANNUAL' && <span className="mt-1.5 block text-xs font-normal text-gray-500">Annual leave must be requested at least 3 days before it starts.</span>}</label>
                                <label className="block text-sm font-semibold text-gray-700">End date<input className={`${inputClass} mt-1.5`} type="date" value={leaveEndDate} min={leaveStartDate || undefined} onChange={event => setLeaveEndDate(event.target.value)} required /></label>
                                <label className="block text-sm font-semibold text-gray-700">Reason (optional)<input className={`${inputClass} mt-1.5`} value={leaveReason} onChange={event => setLeaveReason(event.target.value)} placeholder="Add a note" /></label>
                                <div className="flex items-end justify-between gap-3 md:col-span-2 xl:col-span-5"><p aria-live="polite" className="text-sm text-gray-600">{leaveStartDate && leaveEndDate && leaveStartDate <= leaveEndDate ? <><span className="font-bold text-gray-900">{leaveWorkingDays}</span> working {leaveWorkingDays === 1 ? 'day' : 'days'} in this range</> : 'Choose a valid date range to preview working days.'}</p><button type="submit" disabled={leaveSaving || !activeEmployees.length} className="shrink-0 rounded-xl bg-primary px-5 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-60">{leaveSaving ? 'Saving…' : 'Add request'}</button></div>
                            </form>
                        </GlassCard>}

                        <GlassCard bodyClassName="p-5 sm:p-6">
                            <h3 className="text-xl font-bold text-gray-900">Leave requests</h3>
                            <div className="mt-4 overflow-x-auto">
                                {leaveLoading ? <p className="py-8 text-center text-sm text-gray-500">Loading leave requests…</p>
                                    : leaveRequests.length === 0 ? <p className="py-8 text-center text-sm text-gray-500">No leave requests yet.</p>
                                        : <table className="w-full min-w-[1050px] border-collapse text-left text-sm">
                                            <thead><tr className="border-b border-primary/10 text-xs font-bold uppercase tracking-wide text-gray-500"><th className="px-3 py-3">Dates</th><th className="px-3 py-3">Employee</th><th className="px-3 py-3">Type</th><th className="px-3 py-3">Days</th><th className="px-3 py-3">Status</th><th className="px-3 py-3">Requested by</th><th className="px-3 py-3">Decided by</th><th className="px-3 py-3">Action</th></tr></thead>
                                            <tbody>{visibleLeaveRequests.map(request => <tr id={`leave-request-${request.leaveId}`} key={request.leaveId} className={`border-b border-primary/10 last:border-b-0 ${request.leaveId === requestedLeaveId ? 'bg-amber-50 ring-2 ring-inset ring-amber-300' : ''}`}>
                                                <td className="whitespace-nowrap px-3 py-3 text-gray-700">{farmDateLabel(request.startDate)} – {farmDateLabel(request.endDate)}</td>
                                                <td className="px-3 py-3 font-semibold text-gray-900">{employeeById.get(request.employeeId)?.name || request.employeeId}</td>
                                                <td className="px-3 py-3 text-gray-700">{request.type === 'ANNUAL' ? 'Annual' : 'Medical'}</td>
                                                <td className="px-3 py-3 text-gray-700">{request.workingDays}</td>
                                                <td className="px-3 py-3"><span className={`inline-flex whitespace-nowrap rounded-full px-3 py-1 text-xs font-bold ${leaveStatusStyle(request.status)}`}>{request.status === 'PENDING' ? 'Pending' : request.status === 'APPROVED' ? 'Approved' : 'Rejected'}</span></td>
                                                <td className="px-3 py-3 text-gray-700">{request.requestedByName || request.requestedBy}</td>
                                                <td className="px-3 py-3 text-gray-700">{request.status === 'PENDING' ? '—' : request.approvedByName || request.approvedBy || '—'}</td>
                                                <td className="px-3 py-3">{request.status === 'PENDING' && canDecideLeave(request) ? <div className="flex gap-2"><button type="button" disabled={leaveSaving} onClick={() => requestLeaveDecision(request, 'APPROVED')} className="rounded-lg bg-green-100 px-3 py-1.5 text-xs font-bold text-green-800 transition hover:bg-green-200 disabled:opacity-50">Approve</button><button type="button" disabled={leaveSaving} onClick={() => requestLeaveDecision(request, 'REJECTED')} className="rounded-lg bg-red-100 px-3 py-1.5 text-xs font-bold text-red-800 transition hover:bg-red-200 disabled:opacity-50">Reject</button></div> : <span className="text-gray-400">—</span>}</td>
                                            </tr>)}</tbody>
                                        </table>}
                            </div>
                            <div className="mt-4 flex items-center justify-center gap-3" aria-label="Leave requests pagination">
                                <button type="button" onClick={() => setLeaveRequestsPage(page => Math.max(1, page - 1))} aria-label="Previous page" disabled={!leaveRequests.length || visibleLeaveRequestsPage <= 1} className="rounded-xl border border-primary/20 bg-white/80 px-3 py-2 text-lg font-semibold leading-none text-primary transition hover:bg-white disabled:cursor-not-allowed disabled:opacity-40">‹</button>
                                <span aria-live="polite" className="min-w-24 text-center text-sm font-semibold text-gray-800">Page {visibleLeaveRequestsPage} of {leaveRequestsPageCount}</span>
                                <button type="button" onClick={() => setLeaveRequestsPage(page => Math.min(leaveRequestsPageCount, page + 1))} aria-label="Next page" disabled={!leaveRequests.length || visibleLeaveRequestsPage >= leaveRequestsPageCount} className="rounded-xl border border-primary/20 bg-white/80 px-3 py-2 text-lg font-semibold leading-none text-primary transition hover:bg-white disabled:cursor-not-allowed disabled:opacity-40">›</button>
                            </div>
                        </GlassCard>
                    </>
                ) : activeSection === 'Monthly payroll' ? (
                    <>
                        <div className={`hidden ${payslipEmployee ? 'print:hidden' : 'print-keep'} mb-5 border-b border-gray-300 pb-4 text-black`}>
                            <h1 className="text-2xl font-bold">AfriNuts Export — Monthly Payroll</h1>
                            <p className="mt-1 text-sm">{payrollMonthLabel} · Printed {payrollPrintedDate}</p>
                        </div>
                        <div className="mb-5 flex flex-wrap items-end justify-between gap-4 print:hidden">
                            <div>
                                <h2 className="text-2xl font-bold text-gray-900">Monthly payroll</h2>
                                <p className="mt-1 text-sm text-gray-600">Odienné Farm · Gross payroll preview from recorded attendance</p>
                            </div>
                            <div className="flex flex-wrap items-center gap-3">
                                <div className="flex items-center gap-2" aria-label="Payroll month selector">
                                    <button type="button" onClick={() => setPayrollMonth(month => stepFarmMonth(month, -1))} aria-label="Previous month" className="rounded-xl border border-primary/20 bg-white/80 px-3 py-2 text-lg font-semibold leading-none text-primary transition hover:bg-white">‹</button>
                                    <span aria-live="polite" className="min-w-36 text-center text-sm font-semibold text-gray-800">{payrollMonthLabel}</span>
                                    <button type="button" onClick={() => setPayrollMonth(month => stepFarmMonth(month, 1))} aria-label="Next month" disabled={payrollMonth >= currentFarmMonth()} className="rounded-xl border border-primary/20 bg-white/80 px-3 py-2 text-lg font-semibold leading-none text-primary transition hover:bg-white disabled:cursor-not-allowed disabled:opacity-40">›</button>
                                </div>
                                <button type="button" onClick={() => { flushSync(() => setPayslipEmployee(null)); window.print(); }} className="inline-flex items-center gap-2 rounded-xl border border-primary/20 bg-white/80 px-4 py-2.5 text-sm font-semibold text-primary transition hover:bg-white"><FaPrint aria-hidden="true" /> Print payroll</button>
                            </div>
                        </div>
                        {attendanceError && <div role="alert" className="mb-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 print:hidden">{attendanceError}</div>}
                        <GlassCard className={payslipEmployee ? 'print:hidden' : ''} bodyClassName="p-5 sm:p-6">
                            <h3 className="text-xl font-bold text-gray-900 print:hidden">Payroll register</h3>
                            <p className="mt-1 text-sm text-gray-500 print:hidden">{payrollMonthLabel} · unauthorized-absence deductions are prorated over scheduled working days.</p>
                            <div className="mt-4 overflow-x-auto">
                                {attendanceLoading ? <p className="py-8 text-center text-sm text-gray-500">Loading attendance records…</p>
                                    : <>
                                        <table className="w-full min-w-[980px] border-collapse text-left text-sm print:hidden">
                                            <thead><tr className="border-b border-primary/10 text-xs font-bold uppercase tracking-wide text-gray-500"><th className="px-3 py-3">Employee</th><th className="px-3 py-3">Gross salary</th><th className="px-3 py-3">Scheduled</th><th className="px-3 py-3">Approved leave</th><th className="px-3 py-3">Unauthorized</th><th className="px-3 py-3">Deduction</th><th className="px-3 py-3">Net pay</th><th className="px-3 py-3">Payslip</th></tr></thead>
                                            <tbody>
                                                {visiblePayrollRows.map(row => { const { employee, counts, scheduled, salary, deduction, netPay } = row; return <tr key={employee.employeeId} className="border-b border-primary/10 last:border-b-0">
                                                    <td className="px-3 py-3 font-semibold text-gray-900">{employee.name}</td>
                                                    <td className="whitespace-nowrap px-3 py-3 text-gray-700">{formatSalary(salary)}</td>
                                                    <td className="px-3 py-3 text-gray-700">{scheduled}</td>
                                                    <td className="px-3 py-3 text-gray-700">{counts.leave}</td>
                                                    <td className="px-3 py-3 text-gray-700">{counts.unauthorized}</td>
                                                    <td className="whitespace-nowrap px-3 py-3 text-gray-700">{formatSalary(deduction)}</td>
                                                    <td className="whitespace-nowrap px-3 py-3 font-semibold text-gray-900">{formatSalary(netPay)}</td>
                                                    <td className="px-3 py-3"><button type="button" aria-label={`Print payslip for ${employee.name}`} disabled={salary === null} onClick={() => { flushSync(() => setPayslipEmployee(row)); window.print(); }} className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-primary/20 bg-white/80 px-2.5 py-1.5 text-xs font-semibold text-primary transition hover:bg-white disabled:cursor-not-allowed disabled:opacity-40"><FaPrint aria-hidden="true" /> Payslip</button></td>
                                                </tr>; })}
                                                {!activeEmployees.length && <tr><td colSpan={8} className="px-3 py-6 text-center text-sm text-gray-500">No active employees found.</td></tr>}
                                                {!!activeEmployees.length && <tr className="border-t-2 border-primary/20 bg-white/50 font-bold text-gray-900"><td className="px-3 py-3">Total</td><td className="whitespace-nowrap px-3 py-3">{formatSalary(payrollTotals.gross)}</td><td /><td /><td /><td className="whitespace-nowrap px-3 py-3">{formatSalary(payrollTotals.deduction)}</td><td className="whitespace-nowrap px-3 py-3">{formatSalary(payrollTotals.netPay)}</td><td /> </tr>}
                                            </tbody>
                                        </table>
                                        <div className="mt-4 flex items-center justify-center gap-3 print:hidden" aria-label="Payroll pagination">
                                            <button type="button" onClick={() => setPayrollPage(page => Math.max(1, page - 1))} aria-label="Previous page" disabled={!payrollRows.length || visiblePayrollPage <= 1} className="rounded-xl border border-primary/20 bg-white/80 px-3 py-2 text-lg font-semibold leading-none text-primary transition hover:bg-white disabled:cursor-not-allowed disabled:opacity-40">‹</button>
                                            <span aria-live="polite" className="min-w-24 text-center text-sm font-semibold text-gray-800">Page {visiblePayrollPage} of {payrollPageCount}</span>
                                            <button type="button" onClick={() => setPayrollPage(page => Math.min(payrollPageCount, page + 1))} aria-label="Next page" disabled={!payrollRows.length || visiblePayrollPage >= payrollPageCount} className="rounded-xl border border-primary/20 bg-white/80 px-3 py-2 text-lg font-semibold leading-none text-primary transition hover:bg-white disabled:cursor-not-allowed disabled:opacity-40">›</button>
                                        </div>
                                        <div className={`hidden ${payslipEmployee ? 'print:hidden' : 'print-keep'}`}>
                                            <table className="w-full border-collapse text-left text-sm">
                                                <thead><tr className="border-b border-gray-400 text-xs font-bold uppercase tracking-wide text-black"><th className="px-3 py-3">Employee</th><th className="px-3 py-3">Gross salary</th><th className="px-3 py-3">Scheduled</th><th className="px-3 py-3">Approved leave</th><th className="px-3 py-3">Unauthorized</th><th className="px-3 py-3">Deduction</th><th className="px-3 py-3">Net pay</th></tr></thead>
                                                <tbody>
                                                    {payrollRows.map(({ employee, counts, scheduled, salary, deduction, netPay }) => <tr key={`print-${employee.employeeId}`} className="border-b border-gray-300">
                                                        <td className="px-3 py-2 font-semibold text-black">{employee.name}</td>
                                                        <td className="whitespace-nowrap px-3 py-2 text-black">{formatSalary(salary)}</td>
                                                        <td className="px-3 py-2 text-black">{scheduled}</td>
                                                        <td className="px-3 py-2 text-black">{counts.leave}</td>
                                                        <td className="px-3 py-2 text-black">{counts.unauthorized}</td>
                                                        <td className="whitespace-nowrap px-3 py-2 text-black">{formatSalary(deduction)}</td>
                                                        <td className="whitespace-nowrap px-3 py-2 font-semibold text-black">{formatSalary(netPay)}</td>
                                                    </tr>)}
                                                    {!activeEmployees.length && <tr><td colSpan={7} className="px-3 py-6 text-center text-sm text-black">No active employees found.</td></tr>}
                                                    {!!activeEmployees.length && <tr className="border-t-2 border-gray-500 font-bold text-black"><td className="px-3 py-3">Total</td><td className="whitespace-nowrap px-3 py-3">{formatSalary(payrollTotals.gross)}</td><td /><td /><td /><td className="whitespace-nowrap px-3 py-3">{formatSalary(payrollTotals.deduction)}</td><td className="whitespace-nowrap px-3 py-3">{formatSalary(payrollTotals.netPay)}</td></tr>}
                                                </tbody>
                                            </table>
                                        </div>
                                    </>}
                            </div>
                            <div className="mt-4 space-y-2 rounded-xl bg-white/60 px-4 py-3 text-sm text-gray-600 print:hidden">
                                <p>All figures are gross. PAYE, CNPS and other deductions are handled outside Farm OS.</p>
                                {payrollHasUnsetSalary && <p>Some employees have no monthly salary set — set it on the Employees tab (Edit employee) before their payroll can be computed.</p>}
                                <p>Deduction applies only to recorded unauthorized absences. Approved leave is paid in full.</p>
                            </div>
                        </GlassCard>
                        <section className={payslipEmployee ? 'hidden print-keep mx-auto max-w-3xl bg-white p-8 text-black' : 'hidden'} aria-label="Employee payslip">
                            {payslipEmployee && <>
                                <header className="mb-8 border-b border-gray-400 pb-5">
                                    <h1 className="text-2xl font-bold">AfriNuts Export — Payslip</h1>
                                    <p className="mt-2 text-sm">{payrollMonthLabel} · Printed {payrollPrintedDate}</p>
                                </header>
                                <section className="mb-7">
                                    <h2 className="text-lg font-bold">{payslipEmployee.employee.name}</h2>
                                    <p className="mt-1 text-sm">{payslipEmployee.employee.role}</p>
                                    <p className="mt-1 text-sm">{payslipEmployee.employee.employeeId}</p>
                                </section>
                                <dl className="space-y-3 text-sm">
                                    <div className="flex justify-between gap-6 border-b border-gray-200 py-2"><dt>Gross salary</dt><dd>{formatSalary(payslipEmployee.salary)}</dd></div>
                                    <div className="flex justify-between gap-6 border-b border-gray-200 py-2"><dt>Scheduled days</dt><dd>{payslipEmployee.scheduled}</dd></div>
                                    <div className="flex justify-between gap-6 border-b border-gray-200 py-2"><dt>Approved leave days</dt><dd>{payslipEmployee.counts.leave}</dd></div>
                                    <div className="flex justify-between gap-6 border-b border-gray-200 py-2"><dt>Unauthorized absence days</dt><dd>{payslipEmployee.counts.unauthorized}</dd></div>
                                    <div className="flex justify-between gap-6 border-b border-gray-200 py-2"><dt>Unauthorized absence deduction — {payslipEmployee.counts.unauthorized} of {payslipEmployee.scheduled} scheduled days</dt><dd>{formatSalary(payslipEmployee.deduction)}</dd></div>
                                    <div className="flex justify-between gap-6 border-b-2 border-gray-500 py-3 text-base font-bold"><dt>Net pay</dt><dd>{formatSalary(payslipEmployee.netPay)}</dd></div>
                                </dl>
                                <p className="mt-7 text-xs">All figures are gross. PAYE, CNPS and other deductions are handled outside Farm OS.</p>
                            </>}
                        </section>
                    </>
                ) : activeSection === 'Overview' ? (
                    <div className="space-y-6">
                        <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
                            <InfoCard title="Active employees" icon={FaUsers} variant="primary" iconColor="text-primary" className="!min-h-0 !p-4">
                                <div className="text-3xl font-bold text-gray-900">{activeEmployees.length}</div>
                                <p className="mt-1 text-xs text-gray-600">Salary track</p>
                            </InfoCard>
                            <InfoCard title="On site today" icon={FaUserCheck} variant="accent" iconColor="text-green-700" className="!min-h-0 !p-4">
                                <div className="text-3xl font-bold text-gray-900">{overviewTodayCounts.present}</div>
                                <p className="mt-1 text-xs text-gray-600">Field attendance</p>
                            </InfoCard>
                            <InfoCard title="Approved leave today" icon={FaCheckCircle} variant="secondary" iconColor="text-amber-700" className="!min-h-0 !p-4">
                                <div className="text-3xl font-bold text-gray-900">{overviewTodayCounts.leave}</div>
                                <p className="mt-1 text-xs text-gray-600">Paid leave</p>
                            </InfoCard>
                            <InfoCard title="Unauthorized absence" icon={FaUserTimes} variant="primary" iconColor="text-red-700" className="!min-h-0 !p-4">
                                <div className="text-3xl font-bold text-gray-900">{overviewTodayCounts.unauthorized}</div>
                                <p className="mt-1 text-xs text-gray-600">Requires payroll review</p>
                            </InfoCard>
                        </div>

                        <div className="grid items-stretch gap-5 xl:grid-cols-[minmax(0,1.4fr)_minmax(340px,1fr)]">
                            <GlassCard className="h-full" bodyClassName="flex h-full flex-col p-5 sm:p-6">
                                <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                                    <h2 className="text-2xl font-bold text-gray-900">Today’s workforce</h2>
                                    <button type="button" onClick={() => setActiveSection('Employees')} className="rounded-xl border border-primary/20 bg-white/80 px-4 py-2.5 text-sm font-semibold text-gray-800 transition hover:bg-white">All employees</button>
                                </div>
                                {attendanceError && <p role="alert" className="mb-3 text-sm text-red-700">{attendanceError}</p>}
                                <div className="grid grid-cols-[minmax(0,1.2fr)_minmax(0,1.2fr)_auto] gap-3 border-b border-primary/15 px-2 py-3 text-xs font-bold uppercase tracking-wide text-gray-500">
                                    <span>Employee</span><span>Role</span><span>Today</span>
                                </div>
                                <div className="flex-1">
                                    {visibleOverviewEmployees.map(employee => {
                                        const record = todayAttendanceByEmployee.get(employee.employeeId);
                                        const status = record ? attendanceStatus(record.status) : { label: 'Not recorded yet', className: 'bg-gray-100 text-gray-700' };
                                        return <div key={employee.employeeId} className="grid grid-cols-[minmax(0,1.2fr)_minmax(0,1.2fr)_auto] items-center gap-3 border-b border-primary/10 px-2 py-4">
                                            <div className="min-w-0"><p className="truncate font-semibold text-gray-900">{employee.name}</p><p className="text-sm text-gray-500">{employee.employeeId}</p></div>
                                            <p className="text-sm text-gray-700">{employee.role}</p>
                                            <span className={`whitespace-nowrap rounded-full px-3 py-1.5 text-xs font-semibold ${status.className}`}>{status.label}</span>
                                        </div>;
                                    })}
                                    {!activeEmployees.length && <p className="py-8 text-center text-sm text-gray-500">No active employees found.</p>}
                                </div>
                                <div className="mt-4 flex items-center justify-center gap-3">
                                    <button type="button" onClick={() => setOverviewEmployeesPage(page => Math.max(1, page - 1))} aria-label="Previous workforce page" disabled={!activeEmployees.length || visibleOverviewEmployeesPage <= 1} className="rounded-xl border border-primary/20 bg-white/80 px-3 py-2 text-lg font-semibold leading-none text-primary transition hover:bg-white disabled:cursor-not-allowed disabled:opacity-40">‹</button>
                                    <span className="text-sm text-gray-600">Page {visibleOverviewEmployeesPage} of {overviewEmployeesPageCount}</span>
                                    <button type="button" onClick={() => setOverviewEmployeesPage(page => Math.min(overviewEmployeesPageCount, page + 1))} aria-label="Next workforce page" disabled={!activeEmployees.length || visibleOverviewEmployeesPage >= overviewEmployeesPageCount} className="rounded-xl border border-primary/20 bg-white/80 px-3 py-2 text-lg font-semibold leading-none text-primary transition hover:bg-white disabled:cursor-not-allowed disabled:opacity-40">›</button>
                                </div>
                            </GlassCard>

                            <InfoCard title="Attendance snapshot" icon={FaUserCheck} variant="accent" iconColor="text-green-700" className="!h-full !min-h-0 !p-5 sm:!p-6">
                                {attendanceLoading ? <p className="mt-4 text-sm text-gray-500">Loading today’s attendance…</p> : <>
                                    <div className="mt-5 flex h-3 overflow-hidden rounded-full bg-gray-200" aria-label="Today’s attendance breakdown">
                                        {([
                                            ['On site', overviewTodayCounts.present, 'bg-green-700'],
                                            ['Approved leave', overviewTodayCounts.leave, 'bg-amber-500'],
                                            ['Unauthorized absence', overviewTodayCounts.unauthorized, 'bg-red-600'],
                                            ['Not recorded', overviewTodayCounts.unrecorded, 'bg-gray-300'],
                                        ] as const).map(([label, count, color]) => count > 0 && <div key={label} title={`${count} ${label.toLowerCase()}`} className={color} style={{ width: `${activeEmployees.length ? (count / activeEmployees.length) * 100 : 0}%` }} />)}
                                    </div>
                                    <p className="mt-4 text-sm leading-relaxed text-gray-700">{overviewTodayCounts.present} on site · {overviewTodayCounts.leave} approved leave · {overviewTodayCounts.unauthorized} unauthorized absence · {overviewTodayCounts.unrecorded} not recorded</p>
                                </>}
                                <div className="mt-6 flex-1">
                                    <h3 className="text-lg font-bold text-gray-900">HR attention</h3>
                                    {overviewFlaggedEmployees.length || overviewPendingLeaveCount ? <div className="mt-3 space-y-2 text-sm text-gray-700">
                                        {overviewFlaggedEmployees.map(employee => <p key={employee.employeeId}><span className="font-semibold">{employee.name}</span> — 3 or more unauthorized absences this month</p>)}
                                        {overviewPendingLeaveCount > 0 && <p>{overviewPendingLeaveCount} pending leave {overviewPendingLeaveCount === 1 ? 'request' : 'requests'}</p>}
                                    </div> : <p className="mt-3 text-sm text-gray-700">Nothing needs attention.</p>}
                                </div>
                                {leaveError && <p role="alert" className="mb-3 text-sm text-red-700">{leaveError}</p>}
                                <button type="button" onClick={() => setActiveSection('Leave management')} className="mt-5 self-start rounded-xl border border-primary/20 bg-white/80 px-4 py-2.5 text-sm font-semibold text-gray-800 transition hover:bg-white">Review leave requests</button>
                            </InfoCard>
                        </div>

                        <GlassCard bodyClassName="p-5 sm:p-6">
                            <div className="flex flex-wrap items-end justify-between gap-5">
                                <div className="min-w-0 flex-1">
                                    <div className="mb-4 flex items-baseline gap-3"><h2 className="text-2xl font-bold text-gray-900">Monthly payroll preview</h2><span className="text-sm text-gray-500">{overviewMonthLabel}</span></div>
                                    <div className="grid gap-5 sm:grid-cols-3">
                                        <div><p className="text-sm text-gray-500">Gross salaries</p><p className="mt-2 text-2xl font-bold text-gray-900">{formatSalary(overviewPayrollTotals.gross)}</p></div>
                                        <div><p className="text-sm text-gray-500">Unauthorized absence deductions</p><p className="mt-2 text-2xl font-bold text-gray-900">{formatSalary(overviewPayrollTotals.deduction)}</p></div>
                                        <div><p className="text-sm text-gray-500">Net payable</p><p className="mt-2 text-2xl font-bold text-gray-900">{formatSalary(overviewPayrollTotals.netPay)}</p></div>
                                    </div>
                                </div>
                                <button type="button" onClick={() => setActiveSection('Monthly payroll')} className="rounded-xl border border-primary/20 bg-white/80 px-4 py-2.5 text-sm font-semibold text-gray-800 transition hover:bg-white">Open payroll</button>
                            </div>
                        </GlassCard>
                    </div>
                ) : activeSection === 'Contractor performance' ? (
                    <GlassCard bodyClassName="p-5 sm:p-6">
                        <div className="mb-5">
                            <h2 className="text-2xl font-bold text-gray-900">Contractor performance</h2>
                            <p className="mt-2 text-sm text-gray-600">Separate task-based track · sourced from task assignment history.</p>
                        </div>
                        {contractorsError && <div role="alert" className="mb-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{contractorsError}</div>}
                        {contractorsLoading ? <p className="py-8 text-center text-sm text-gray-500">Loading contractor task records…</p>
                            : contractors.length === 0 ? <p className="py-8 text-center text-sm text-gray-500">No contractor task records yet.</p>
                                : <div className="overflow-x-auto">
                                    <table className="w-full min-w-[760px] border-collapse text-left text-sm">
                                        <thead><tr className="border-b border-primary/15 text-xs font-bold uppercase tracking-wide text-gray-500">
                                            <th className="px-3 py-3">Contractor name</th><th className="px-3 py-3">Assigned tasks</th><th className="px-3 py-3">Completed</th><th className="px-3 py-3">Days of work</th><th className="px-3 py-3">Pay basis</th>
                                        </tr></thead>
                                        <tbody>{contractors.map(contractor => <tr key={contractor.contractorName} className="border-b border-primary/10 last:border-b-0">
                                            <td className="px-3 py-4 font-semibold text-gray-900">{contractor.contractorName}</td><td className="px-3 py-4 text-gray-700">{contractor.assignedTasks}</td><td className="px-3 py-4 text-gray-700">{contractor.completedTasks}</td><td className="px-3 py-4 text-gray-700">{contractor.daysOfWork}</td><td className="px-3 py-4 text-gray-700">{contractor.payBasis}</td>
                                        </tr>)}</tbody>
                                    </table>
                                </div>}
                        <p className="mt-5 rounded-xl bg-white/60 px-4 py-3 text-sm text-gray-600">Contractors are not salaried employees. No employee attendance or monthly salary deductions apply.</p>
                    </GlassCard>
                ) : activeSection !== 'Employees' ? (
                    <GlassCard className="min-h-[320px]">
                        <div className="flex min-h-[280px] flex-col items-center justify-center text-center">
                            <div className="mb-4 rounded-2xl bg-primary/10 p-4 text-primary"><FaUsers className="text-2xl" /></div>
                            <h2 className="text-xl font-bold text-gray-900">{activeSection}</h2>
                            <p className="mt-2 text-sm text-gray-500">Coming next</p>
                        </div>
                    </GlassCard>
                ) : (
                    <>
                        <div className="mb-6 grid grid-cols-2 gap-3 xl:grid-cols-4">
                            <InfoCard title="Total employees" icon={FaUsers} variant="primary" iconColor="text-primary" className="!min-h-0 !p-4">
                                <div className="text-3xl font-bold text-primary">{employees.length}</div>
                                <p className="mt-1 text-xs text-gray-600">All employee records</p>
                            </InfoCard>
                            <InfoCard title="Active" icon={FaUserCheck} variant="accent" iconColor="text-green-700" className="!min-h-0 !p-4">
                                <div className="text-3xl font-bold text-green-700">{activeCount}</div>
                                <p className="mt-1 text-xs text-gray-600">Currently employed</p>
                            </InfoCard>
                            <InfoCard title="Deactivated" icon={FaUserTimes} variant="secondary" iconColor="text-gray-600" className="!min-h-0 !p-4">
                                <div className="text-3xl font-bold text-gray-700">{deactivatedCount}</div>
                                <p className="mt-1 text-xs text-gray-600">Records retained</p>
                            </InfoCard>
                            <InfoCard title="Salary set" icon={FaMoneyBillWave} variant="primary" iconColor="text-amber-700" className="!min-h-0 !p-4">
                                <div className="text-3xl font-bold text-amber-700">{salarySetCount}</div>
                                <p className="mt-1 text-xs text-gray-600">Of {employees.length} employees</p>
                            </InfoCard>
                        </div>

                        {error && <div role="alert" className="mb-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>}
                        <div className="grid items-stretch gap-5 xl:grid-cols-[minmax(340px,0.85fr)_minmax(0,1.4fr)]">
                            <GlassCard className="h-full overflow-hidden" bodyClassName="!p-0 flex h-full flex-col">
                                <div className="border-b border-primary/10 p-5">
                                    <div className="mb-4 flex items-center justify-between gap-3">
                                        <div>
                                            <h2 className="text-lg font-bold text-gray-900">Employee register</h2>
                                            <p className="mt-1 text-xs text-gray-500">{employees.length} records · Odienné Farm</p>
                                        </div>
                                        <div className="flex shrink-0 items-center gap-2">
                                            <button onClick={openAddForm} className="inline-flex items-center gap-2 rounded-xl bg-primary px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-primary/90">
                                                <FaPlus aria-hidden="true" /> <span>Add Employee</span>
                                            </button>
                                        </div>
                                    </div>
                                    <label className="relative block">
                                        <FaSearch className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-400" />
                                        <input className={`${inputClass} pl-10`} value={search} onChange={event => setSearch(event.target.value)} placeholder="Search employees" aria-label="Search employees" />
                                    </label>
                                    <div className="mt-4 grid grid-cols-[minmax(0,1fr)_auto] gap-3 px-1 text-[11px] font-bold uppercase tracking-wide text-gray-500">
                                        <span>Employee</span><span>Today</span>
                                    </div>
                                </div>
                                <div className="min-h-[260px] flex-1 overflow-y-auto p-3">
                                    {loading ? <p className="p-6 text-center text-sm text-gray-500">Loading employee records…</p>
                                        : filteredEmployees.length === 0 ? <p className="p-6 text-center text-sm text-gray-500">{search ? 'No employees match this search.' : 'No employee records found.'}</p>
                                            : visibleRegisterEmployees.map(employee => {
                                                const active = employee.employeeId === selectedEmployee?.employeeId;
                                                const todayRecord = attendanceRecords.find(record => record.employeeId === employee.employeeId && farmDateKey(record.date) === todayKey);
                                                const todayStatus = todayRecord ? attendanceStatus(todayRecord.status) : undefined;
                                                return <button key={employee.employeeId} onClick={() => setSelectedId(employee.employeeId)}
                                                    className={`mb-1 grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-3 border-b border-primary/10 px-2 py-4 text-left transition last:border-b-0 ${active ? 'bg-primary/[0.08]' : 'bg-white/35 hover:bg-white/80'}`}>
                                                    <div className="flex min-w-0 items-center gap-3">
                                                        <div className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-primary/10 text-sm font-bold text-primary">{employee.name.trim().charAt(0).toUpperCase()}</div>
                                                        <div className="min-w-0">
                                                            <p className="whitespace-normal font-bold text-gray-900">{employee.name}</p>
                                                            <p className="mt-1 text-xs text-gray-500">{employee.employeeId}</p>
                                                        </div>
                                                    </div>
                                                    {attendanceLoading ? <span className="whitespace-nowrap text-sm text-gray-400" aria-label="Loading today attendance">…</span>
                                                        : todayStatus ? <span className={`inline-flex whitespace-nowrap rounded-full px-2.5 py-1 text-[11px] font-bold ${todayStatus.className}`}>{todayStatus.label}</span>
                                                            : <span className="whitespace-nowrap text-sm text-gray-500" aria-label="No attendance recorded for today">—</span>}
                                                </button>;
                                            })}
                                </div>
                                {!loading && filteredEmployees.length > 0 && <div className="flex items-center justify-center gap-3 border-t border-primary/10 px-3 py-3" aria-label="Employee register pagination">
                                    <button type="button" onClick={() => setEmployeeRegisterPage(page => Math.max(1, page - 1))} aria-label="Previous page" disabled={visibleEmployeeRegisterPage <= 1} className="rounded-xl border border-primary/20 bg-white/80 px-3 py-2 text-lg font-semibold leading-none text-primary transition hover:bg-white disabled:cursor-not-allowed disabled:opacity-40">‹</button>
                                    <span aria-live="polite" className="min-w-24 text-center text-sm font-semibold text-gray-800">Page {visibleEmployeeRegisterPage} of {employeeRegisterPageCount}</span>
                                    <button type="button" onClick={() => setEmployeeRegisterPage(page => Math.min(employeeRegisterPageCount, page + 1))} aria-label="Next page" disabled={visibleEmployeeRegisterPage >= employeeRegisterPageCount} className="rounded-xl border border-primary/20 bg-white/80 px-3 py-2 text-lg font-semibold leading-none text-primary transition hover:bg-white disabled:cursor-not-allowed disabled:opacity-40">›</button>
                                </div>}
                            </GlassCard>

                            <GlassCard className="h-full overflow-hidden" bodyClassName="!p-0 flex h-full flex-col">
                                {loading && !selectedEmployee ? <div className="p-8 text-sm text-gray-500">Loading employee details…</div>
                                    : !selectedEmployee ? <div className="flex min-h-[420px] items-center justify-center p-8 text-center text-gray-500">Choose an employee to view their details.</div>
                                        : <>
                                            <div className="flex flex-wrap items-center justify-between gap-4 border-b border-primary/10 p-6">
                                                <div className="flex min-w-0 items-center gap-4">
                                                    <div className="grid h-14 w-14 shrink-0 place-items-center rounded-full bg-primary/10 text-lg font-bold text-primary">{selectedEmployee.name.split(/\s+/).map(part => part[0]).slice(0, 2).join('').toUpperCase()}</div>
                                                    <div className="min-w-0">
                                                        <h2 className="truncate text-2xl font-bold text-gray-900">{selectedEmployee.name}</h2>
                                                        <p className="mt-1 text-sm text-gray-600">{selectedEmployee.role} · Started {formatDate(selectedEmployee.startDate)}</p>
                                                    </div>
                                                </div>
                                                <span className={`rounded-full px-3 py-1.5 text-xs font-bold ${selectedEmployee.status === 'ACTIVE' ? 'bg-green-100 text-green-800' : 'bg-gray-200 text-gray-600'}`}>{selectedEmployee.status}</span>
                                            </div>
                                            <div className="grid gap-5 p-6 md:grid-cols-2">
                                                <section>
                                                    <h3 className="mb-3 text-sm font-bold uppercase tracking-wide text-gray-500">Employment</h3>
                                                    <dl className="space-y-3">
                                                        <div className="flex justify-between gap-4 border-b border-primary/10 pb-3"><dt className="text-sm text-gray-500">Role</dt><dd className="text-right text-sm font-semibold text-gray-900">{selectedEmployee.role}</dd></div>
                                                        <div className="flex justify-between gap-4 border-b border-primary/10 pb-3"><dt className="text-sm text-gray-500">Monthly salary</dt><dd className="text-right text-sm font-semibold text-gray-900">{formatSalary(selectedEmployee.monthlySalary)}</dd></div>
                                                        <div className="flex justify-between gap-4 border-b border-primary/10 pb-3"><dt className="text-sm text-gray-500">Started</dt><dd className="text-right text-sm font-semibold text-gray-900">{formatDate(selectedEmployee.startDate)}</dd></div>
                                                        <div className="flex justify-between gap-4 border-b border-primary/10 pb-3"><dt className="text-sm text-gray-500">Site</dt><dd className="text-right text-sm font-semibold text-gray-900">{selectedEmployee.site || 'Odienné Farm'}</dd></div>
                                                        <div className="flex justify-between gap-4 border-b border-primary/10 pb-3"><dt className="text-sm text-gray-500">Work area</dt><dd className="text-right text-sm font-semibold text-gray-900">{selectedEmployee.workArea ?? 'FIELD'}</dd></div>
                                                        <div className="flex justify-between gap-4 border-b border-primary/10 pb-3"><dt className="text-sm text-gray-500">Senior team</dt><dd className="text-right text-sm font-semibold text-gray-900">{(selectedEmployee.isSeniorTeam ?? false) ? 'Yes' : 'No'}</dd></div>
                                                    </dl>
                                                </section>
                                                <section>
                                                    <h3 className="mb-3 text-sm font-bold uppercase tracking-wide text-gray-500">Fixed schedule</h3>
                                                    <div className="flex flex-wrap gap-2">
                                                        {weekDays.map(day => <span key={day} className={`rounded-lg px-3 py-2 text-xs font-semibold ${parsedDays(selectedEmployee.fixedDays).includes(day) ? 'bg-primary/10 text-primary' : 'bg-gray-100 text-gray-400'}`}>{day}</span>)}
                                                    </div>
                                                    <div className="mt-6 rounded-2xl bg-white/70 p-4">
                                                        <p className="text-xs font-semibold uppercase tracking-wide text-gray-500">Annual leave entitlement</p>
                                                        <p className="mt-2 text-2xl font-bold text-gray-900">{selectedEmployee.leaveEntitlementDays} <span className="text-sm font-medium text-gray-500">working days / year</span></p>
                                                        <div className="mt-3 flex justify-between border-t border-primary/10 pt-3 text-sm"><span className="text-gray-500">Balance</span><span className="font-bold text-primary">{selectedEmployee.leaveEntitlementDays} days</span></div>
                                                        <p className="mt-2 text-xs text-gray-500">No approved annual leave records yet.</p>
                                                    </div>
                                                </section>
                                                <section className="border-t border-primary/10 pt-5 md:col-span-2">
                                                    <h3 className="mb-3 text-sm font-bold uppercase tracking-wide text-gray-500">Attendance</h3>
                                                    <dl className="grid gap-x-8 md:grid-cols-2">
                                                        <div className="flex items-center justify-between gap-4 border-b border-primary/10 py-3"><dt className="text-sm text-gray-500">Today</dt><dd>{attendanceLoading ? <span className="text-sm text-gray-400">Loading…</span> : selectedEmployeeTodayStatus ? <span className={`inline-flex whitespace-nowrap rounded-full px-3 py-1 text-xs font-bold ${selectedEmployeeTodayStatus.className}`}>{selectedEmployeeTodayStatus.label}</span> : <span className="text-sm text-gray-500">Not recorded yet.</span>}</dd></div>
                                                        <div className="flex justify-between gap-4 border-b border-primary/10 py-3"><dt className="text-sm text-gray-500">Worked this month</dt><dd className="text-right text-sm font-semibold text-gray-900">{selectedEmployeeCounts.worked}</dd></div>
                                                        <div className="flex justify-between gap-4 border-b border-primary/10 py-3"><dt className="text-sm text-gray-500">Approved leave this month</dt><dd className="text-right text-sm font-semibold text-gray-900">{selectedEmployeeCounts.leave}</dd></div>
                                                        <div className="flex justify-between gap-4 border-b border-primary/10 py-3"><dt className="text-sm text-gray-500">Unauthorized this month</dt><dd className="text-right text-sm font-semibold text-gray-900">{selectedEmployeeCounts.unauthorized}</dd></div>
                                                    </dl>
                                                </section>
                                            </div>
                                            <div className="flex flex-wrap gap-3 border-t border-primary/10 p-5">
                                                <button onClick={() => openEditForm(selectedEmployee)} disabled={saving} className="inline-flex items-center gap-2 rounded-xl border border-primary/20 bg-white/80 px-4 py-2.5 text-sm font-semibold text-primary transition hover:bg-white disabled:opacity-50"><FaEdit /> Edit employee</button>
                                                <button onClick={() => void setEmployeeActive(selectedEmployee)} disabled={saving} className={`inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold transition disabled:opacity-50 ${selectedEmployee.status === 'ACTIVE' ? 'border border-red-200 bg-red-50 text-red-700 hover:bg-red-100' : 'bg-primary text-white hover:bg-primary/90'}`}>
                                                    {selectedEmployee.status === 'ACTIVE' ? <><FaUserTimes /> Deactivate</> : <><FaUserCheck /> Reactivate</>}
                                                </button>
                                            </div>
                                        </>}
                            </GlassCard>
                        </div>
                    </>
                )}
            </main>

            {formMode && (
                <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-gray-950/55 p-4 backdrop-blur-sm" onMouseDown={event => { if (event.target === event.currentTarget && !saving) setFormMode(null); }}>
                    <div role="dialog" aria-modal="true" aria-labelledby="employee-form-title" className="my-auto w-full max-w-2xl rounded-3xl border border-white/80 bg-[#f8faf8] p-5 shadow-2xl sm:p-7">
                        <div className="mb-5 flex items-start justify-between gap-4">
                            <div><h2 id="employee-form-title" className="text-2xl font-bold text-gray-900">{formMode === 'add' ? 'Add Employee' : 'Edit Employee'}</h2><p className="mt-1 text-sm text-gray-500">Employee records are managed by HR and farm managers.</p></div>
                            <button type="button" onClick={() => setFormMode(null)} disabled={saving} aria-label="Close form" className="rounded-full bg-white p-2 text-gray-600 shadow-sm hover:text-primary">×</button>
                        </div>
                        <form onSubmit={submitEmployee} className="space-y-4">
                            {formMode === 'add' && <label className="block text-sm font-semibold text-gray-700">Full name *<input className={`${inputClass} mt-1.5`} required value={formName} onChange={event => setFormName(event.target.value)} autoComplete="name" /></label>}
                            {formMode === 'edit' && <div className="rounded-xl bg-white/70 px-4 py-3 text-sm"><span className="text-gray-500">Employee</span><span className="ml-2 font-semibold text-gray-900">{formName}</span></div>}
                            <label className="block text-sm font-semibold text-gray-700">Role *<input className={`${inputClass} mt-1.5`} required value={formRole} onChange={event => setFormRole(event.target.value)} placeholder="e.g. Farm Director" /></label>
                            <label className="block text-sm font-semibold text-gray-700">Work area *<select className={`${inputClass} mt-1.5`} required value={formWorkArea} onChange={event => setFormWorkArea(event.target.value as 'FIELD' | 'NDC')}><option value="FIELD">FIELD</option><option value="NDC">NDC</option></select></label>
                            <div>
                                <label className={`inline-flex cursor-pointer items-center gap-3 rounded-xl border px-3.5 py-2.5 text-sm font-semibold transition ${formIsSeniorTeam ? 'border-primary bg-primary text-white' : 'border-primary/15 bg-white/80 text-gray-700'}`}>
                                    <input type="checkbox" checked={formIsSeniorTeam} onChange={event => setFormIsSeniorTeam(event.target.checked)} />
                                    Senior team member
                                </label>
                                <p className="mt-1.5 text-xs text-gray-500">Senior managers: leave is approved by the CEO, and the CEO records their attendance.</p>
                            </div>
                            <fieldset><legend className="mb-2 text-sm font-semibold text-gray-700">Fixed working days *</legend><div className="flex flex-wrap gap-2">{weekDays.map(day => <label key={day} className={`cursor-pointer rounded-xl border px-3.5 py-2 text-sm font-semibold transition ${formDays.includes(day) ? 'border-primary bg-primary text-white' : 'border-primary/15 bg-white/80 text-gray-600'}`}><input type="checkbox" className="sr-only" checked={formDays.includes(day)} onChange={() => toggleDay(day)} />{day}</label>)}</div></fieldset>
                            <div className="grid gap-4 sm:grid-cols-2">
                                <label className="block text-sm font-semibold text-gray-700">Monthly salary (FCFA) {formMode === 'add' ? '*' : ''}<input className={`${inputClass} mt-1.5`} type="number" min="0" step="1" required={formMode === 'add'} value={formSalary} onChange={event => setFormSalary(event.target.value)} placeholder={formMode === 'edit' ? 'Leave empty to keep current value' : '0'} /></label>
                                <label className="block text-sm font-semibold text-gray-700">Start date {formMode === 'add' ? '*' : ''}<input className={`${inputClass} mt-1.5`} type="date" required={formMode === 'add'} value={formStartDate} onChange={event => setFormStartDate(event.target.value)} /></label>
                            </div>
                            <label className="block text-sm font-semibold text-gray-700">Annual leave entitlement (working days/year) *<input className={`${inputClass} mt-1.5`} type="number" min="0" step="1" required value={formEntitlement} onChange={event => setFormEntitlement(event.target.value)} /></label>
                            {error && <p role="alert" className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
                            <div className="flex flex-col-reverse gap-3 pt-2 sm:flex-row sm:justify-end">
                                <button type="button" disabled={saving} onClick={() => setFormMode(null)} className="rounded-xl border border-primary/15 bg-white px-5 py-3 text-sm font-semibold text-gray-700 hover:bg-gray-50">Cancel</button>
                                <button type="submit" disabled={saving} className="inline-flex items-center justify-center gap-2 rounded-xl bg-primary px-5 py-3 text-sm font-semibold text-white shadow-sm hover:bg-primary/90 disabled:opacity-60">{formMode === 'add' ? <FaUserPlus /> : <FaCheckCircle />}{saving ? 'Saving…' : formMode === 'add' ? 'Add Employee' : 'Save changes'}</button>
                            </div>
                        </form>
                    </div>
                </div>
            )}
        </div>
    );
};

export default Workforce;
