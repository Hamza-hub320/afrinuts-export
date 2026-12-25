import React, { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import {
    FaUsers,
    FaUserPlus,
    FaUserShield,
    FaUserSlash,
    FaCrown,
    FaCheckCircle,
    FaTimes,
    FaHistory, FaUser
} from 'react-icons/fa';
import { Typography } from '@/components/Typography/Typography';
import { InfoCard } from '@/components/InfoCard/InfoCard';
import DashboardNavbar from '@/components/DashboardNavbar/DashboardNavbar';
import Section from '@/components/Section/Section';
import { fadeIn, staggerContainer } from '@/utils/animations';
import { auth } from '../services/firebase';
import {GiFarmer} from "react-icons/gi";

const GlassCard: React.FC<{ children: React.ReactNode }> = ({ children }) => (
    <motion.div className="group relative overflow-hidden rounded-2xl border-2 border-primary/20 bg-gradient-to-br from-primary/5 to-accent/5 shadow-xl">
        <div className="absolute inset-0 bg-gradient-to-b from-white/15 to-transparent opacity-40" />
        <div className="relative z-10 p-6">{children}</div>
    </motion.div>
);

interface UserRecord {
    uid: string;
    email: string;
    displayName: string;
    role: string;
    businessRoles?: string[];
    investorTier?: string | null;
    disabled: boolean;
    lastSignIn: string;
    createdAt: string;
    title?: string;
    lastLoginDevice?: string;
    company?: string;
}

const ROLES = ['OWNER', 'CEO', 'COMPLIANCE_OFFICER', 'MANAGER', 'SUPERVISOR', 'QC_OFFICER', 'FIELD_OFFICER', 'INVESTOR'];
const INVESTOR_TIERS = ['PROSPECT', 'NDA_SIGNED', 'INVESTED'];
const KNOWN_BUSINESS_ROLES = new Set(['CFO', 'COO', 'FARM_DIRECTOR', 'NDC_MANAGER', 'COMMERCIAL_DIRECTOR', 'CTO', 'COMPLIANCE_OFFICER', 'OWNER', 'CEO', 'QC_OFFICER', 'SUPERVISOR', 'HR', 'FIELD_SUPERVISOR', 'NDC_SUPERVISOR']);
const normalizeBusinessRoles = (value: string) => [...new Set(value.split(',').map(role => role.trim().toUpperCase().replace(/[ -]+/g, '_')).filter(Boolean))];

const AdminUsers: React.FC = () => {
    const [users, setUsers] = useState<UserRecord[]>([]);
    const [usersLoaded, setUsersLoaded] = useState(false);
    const [loading, setLoading] = useState(true);
    const [message, setMessage] = useState('');
    const [businessRoleDrafts, setBusinessRoleDrafts] = useState<Record<string, string>>({});

    const fetchUsers = async () => {
        try {
            const token = await auth.currentUser?.getIdToken();
            const response = await fetch('/.netlify/functions/manageUsers', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
                body: JSON.stringify({ action: 'listUsers' }),
            });
            const data = await response.json();
            if (data.users) {
                setUsers(data.users);
                setUsersLoaded(Array.isArray(data.users));
                setBusinessRoleDrafts(Object.fromEntries(data.users.map((user: UserRecord) => [user.uid, (user.businessRoles || []).join(', ')])));
            }
        } catch (error) {
            console.error('Error fetching users:', error);
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => { fetchUsers(); }, []);

    const handleRoleChange = async (uid: string, role: string) => {
        const token = await auth.currentUser?.getIdToken();
        const response = await fetch('/.netlify/functions/manageUsers', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
            body: JSON.stringify({ action: 'setRole', uid, role }),
        });
        const data = await response.json();
        if (data.success) {
            setMessage(`Role updated to ${role}`);
            fetchUsers();
        }
    };

    const handleBusinessRolesChange = async (uid: string) => {
        const businessRoles = normalizeBusinessRoles(businessRoleDrafts[uid] || '');
        const token = await auth.currentUser?.getIdToken();
        const response = await fetch('/.netlify/functions/manageUsers', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
            body: JSON.stringify({ action: 'setBusinessRoles', uid, businessRoles }),
        });
        const data = await response.json();
        if (data.success) {
            setMessage('Business roles updated');
            await fetchUsers();
        }
    };

    const businessRolesInput = (user: UserRecord) => {
        const value = businessRoleDrafts[user.uid] ?? (user.businessRoles || []).join(', ');
        const unknownRoles = normalizeBusinessRoles(value).filter(role => !KNOWN_BUSINESS_ROLES.has(role));
        return (
            <div>
                <input
                    value={value}
                    onChange={event => setBusinessRoleDrafts(previous => ({ ...previous, [user.uid]: event.target.value }))}
                    onBlur={() => void handleBusinessRolesChange(user.uid)}
                    placeholder="Comma-separated, e.g. CFO, COO"
                    aria-label={`Business roles for ${user.displayName || user.email}`}
                    className="w-full min-w-[190px] rounded-lg border border-gray-200 bg-white/70 px-2 py-1.5 text-xs focus:outline-none focus:ring-1 focus:ring-primary"
                />
                {unknownRoles.length > 0 && <p className="mt-1 text-[10px] text-amber-700">Unknown role(s): {unknownRoles.join(', ')} — these roles cannot be saved.</p>}
                {user.role === 'SUPERVISOR' && normalizeBusinessRoles(value).includes('FIELD_SUPERVISOR') && normalizeBusinessRoles(value).includes('NDC_SUPERVISOR') && <p className="mt-1 text-[10px] text-red-700">Conflict: choose Field or NDC, not both.</p>}
                {user.role !== 'SUPERVISOR' && normalizeBusinessRoles(value).some(role => role === 'FIELD_SUPERVISOR' || role === 'NDC_SUPERVISOR') && <p className="mt-1 text-[10px] text-red-700">Supervisor area roles require the Supervisor login role.</p>}
            </div>
        );
    };

    const handleTierChange = async (uid: string, tier: string) => {
        const token = await auth.currentUser?.getIdToken();
        const response = await fetch('/.netlify/functions/manageUsers', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
            body: JSON.stringify({ action: 'setInvestorTier', uid, investorTier: tier }),
        });
        const data = await response.json();
        if (data.success) {
            setMessage(`Investor tier updated to ${tier}`);
            fetchUsers();
        }
    };

    const handleToggleUser = async (uid: string, disable: boolean) => {
        const token = await auth.currentUser?.getIdToken();
        const response = await fetch('/.netlify/functions/manageUsers', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
            body: JSON.stringify({ action: disable ? 'disableUser' : 'enableUser', uid }),
        });
        const data = await response.json();
        if (data.success) {
            setMessage(disable ? 'User disabled' : 'User enabled');
            fetchUsers();
        }
    };

    if (loading) {
        return (
            <main>
                <Section className="flex items-center justify-center min-h-[60vh]">
                    <div className="text-center">
                        <DashboardNavbar />
                        <div className="relative w-24 h-24 mx-auto mb-4">
                            <div className="absolute inset-0 rounded-full border-b-2 border-primary animate-spin"></div>
                            <div className="absolute inset-0 flex items-center justify-center">
                                <GiFarmer className="text-primary text-3xl" />
                            </div>
                        </div>
                    </div>
                </Section>
            </main>
        );
    }

    return (
        <div className="min-h-screen relative overflow-hidden pt-[72px]">
            <DashboardNavbar />

            {/* Hero */}
            <Section className="flex items-center justify-center min-h-[40vh] relative">
                <div className="max-w-6xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-8 lg:py-12">
                <motion.div className="grid grid-cols-1 lg:grid-cols-2 gap-8 lg:gap-12 items-center" initial="hidden" animate="visible" variants={staggerContainer}>
                    <motion.div className="text-center lg:text-left" variants={fadeIn}>
                        <Typography variant="subhead" className="uppercase tracking-widest text-primary mb-4">
                            <FaUserShield className="inline mr-3 text-accent" />
                            Admin Panel
                        </Typography>
                    <motion.h1 className="font-display text-3xl md:text-4xl lg:text-5xl text-text-dark mb-4 leading-tight" variants={fadeIn} style={{ letterSpacing: '-0.03em' }}>
                        User Management
                    </motion.h1>
                    <Typography variant="lead" className="text-text-dark mb-6 text-base lg:text-lg max-w-lg mx-auto lg:mx-0">Manage user accounts, roles and access.</Typography>
                    <div className="flex flex-wrap justify-center lg:justify-start gap-2 mb-2">
                        <span className="inline-flex items-center gap-1.5 px-3 py-1 bg-primary/10 text-primary text-xs rounded-full font-medium"><FaUserShield aria-hidden="true" />Roles &amp; access</span>
                        <span className="inline-flex items-center gap-1.5 px-3 py-1 bg-accent/10 text-accent text-xs rounded-full font-medium"><FaCheckCircle aria-hidden="true" />Live data</span>
                    </div>
                    </motion.div>
                    <motion.div className="mx-auto w-full max-w-md lg:ml-auto" variants={fadeIn}>
                        <GlassCard>
                            <div className="mb-5 flex items-center justify-between gap-4"><h2 className="text-2xl font-semibold text-text-dark">Users at a glance</h2><FaUsers className="text-xl text-accent/70" aria-hidden="true" /></div>
                            <div className="space-y-3">{[
                                { label: 'Total users', value: users.length },
                                { label: 'Owners', value: users.filter(u => u.role === 'OWNER').length },
                                { label: 'Active', value: users.length - users.filter(u => u.disabled).length },
                                { label: 'Disabled', value: users.filter(u => u.disabled).length },
                            ].map(item => <div key={item.label} className="flex items-center justify-between gap-4 border-b border-gray-200/60 pb-3 last:border-b-0 last:pb-0"><span className="text-sm text-gray-600">{item.label}</span><span className="text-lg font-semibold text-text-dark">{usersLoaded ? item.value : '—'}</span></div>)}</div>
                        </GlassCard>
                    </motion.div>
                </motion.div>
                </div>
            </Section>

            <div className="max-w-6xl mx-auto px-4 sm:px-6 pb-16">
                {/* Toast Message */}
                {message && (
                    <div className="mb-4 p-3 bg-green-50 text-green-700 rounded-xl text-sm flex items-center gap-2">
                        <FaCheckCircle /> {message}
                        <button onClick={() => setMessage('')} className="ml-auto"><FaTimes className="text-xs" /></button>
                    </div>
                )}

                {/* KPI Stats Row */}
                <motion.div className="grid grid-cols-3 gap-4 mb-6" initial="hidden" whileInView="visible" viewport={{ once: true }} variants={staggerContainer}>
                    <motion.div variants={fadeIn}><InfoCard icon={FaUsers} title={String(users.length)} subtitle="Total Users" iconColor="text-accent" showInfoBadge={false} /></motion.div>
                    <motion.div variants={fadeIn} transition={{ delay: 0.1 }}><InfoCard icon={FaCrown} title={String(users.filter(u => u.role === 'OWNER').length)} subtitle="Owners" iconColor="text-yellow-500" showInfoBadge={false} /></motion.div>
                    <motion.div variants={fadeIn} transition={{ delay: 0.2 }}><InfoCard icon={FaUserSlash} title={String(users.filter(u => u.disabled).length)} subtitle="Disabled" iconColor="text-red-500" showInfoBadge={false} /></motion.div>
                </motion.div>

                {/* Role Distribution + Recent Activity */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-6 mb-6">
                    <InfoCard icon={FaUserShield} title="Role Distribution" iconColor="text-primary" showInfoBadge={false}>
                        <div className="space-y-3 mt-3">
                            {[
                                { role: 'OWNER', icon: FaCrown, color: 'text-yellow-500', bar: 'bg-yellow-500' },
                                { role: 'MANAGER', icon: FaUserShield, color: 'text-blue-500', bar: 'bg-blue-500' },
                                { role: 'INVESTOR', icon: FaUser, color: 'text-gray-500', bar: 'bg-gray-400' },
                            ].map(({ role, icon: Icon, color, bar }) => {
                                const count = users.filter(u => u.role === role).length;
                                const pct = users.length > 0 ? (count / users.length) * 100 : 0;
                                return (
                                    <div key={role}>
                                        <div className="flex justify-between text-xs mb-1">
                                            <span className="flex items-center gap-1"><Icon className={color} /> {role}</span>
                                            <span className="font-medium">{count}</span>
                                        </div>
                                        <div className="w-full bg-gray-200 rounded-full h-2.5">
                                            <motion.div className={`${bar} h-2.5 rounded-full`} initial={{ width: 0 }} animate={{ width: `${pct}%` }} transition={{ duration: 1 }} />
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    </InfoCard>

                    <InfoCard icon={FaHistory} title="Recent Activity" iconColor="text-blue-500" showInfoBadge={false}>
                        <div className="space-y-2 mt-3">
                            {users.filter(u => u.lastSignIn).sort((a, b) => new Date(b.lastSignIn).getTime() - new Date(a.lastSignIn).getTime()).slice(0, 5).map(user => (
                                <div key={user.uid} className="flex items-center justify-between bg-white/30 rounded-lg px-3 py-2 text-sm">
                                    <span className="font-medium truncate">{user.displayName || user.email}</span>
                                    <div className="flex items-center gap-2 text-xs">
                                        <span className={`px-1.5 py-0.5 rounded-full ${user.role === 'OWNER' ? 'bg-yellow-100 text-yellow-700' : user.role === 'MANAGER' ? 'bg-blue-100 text-blue-700' : 'bg-gray-100 text-gray-600'}`}>{user.role}</span>
                                        <span className="text-gray-500">{new Date(user.lastSignIn).toLocaleDateString()}</span>
                                    </div>
                                </div>
                            ))}
                            {users.filter(u => u.lastSignIn).length === 0 && <p className="text-center text-gray-400 text-sm py-4">No recent activity</p>}
                        </div>
                    </InfoCard>
                </div>

                {/* User Table */}
                <InfoCard icon={FaUsers} title={`All Users (${users.length})`} iconColor="text-accent" showInfoBadge={false}>
                    {users.length === 0 ? (
                        <div className="text-center py-8 text-gray-400">
                            <FaUsers className="text-3xl mx-auto mb-2" />
                            <Typography variant="small">No users found</Typography>
                        </div>
                    ) : (
                        <>
                            {/* Desktop Table */}
                            <div className="hidden md:block overflow-x-auto mt-3">
                                <table className="w-full text-sm">
                                    <thead>
                                    <tr className="border-b border-gray-200 text-left">
                                        <th className="pb-2 font-medium text-gray-600">User</th>
                                        <th className="pb-2 font-medium text-gray-600">Role</th>
                                        <th className="pb-2 font-medium text-gray-600">Business roles</th>
                                        <th className="pb-2 font-medium text-gray-600">Tier</th>
                                        <th className="pb-2 font-medium text-gray-600">Status</th>
                                        <th className="pb-2 font-medium text-gray-600">Last Sign In</th>
                                        <th className="pb-2 font-medium text-gray-600">Actions</th>
                                    </tr>
                                    </thead>
                                    <tbody>
                                    {users.map(user => (
                                        <tr key={user.uid} className="border-b border-gray-100 last:border-0 hover:bg-white/20 transition-colors">
                                            <td className="py-3">
                                                <div className="flex items-center gap-3">
                                                    <div className={`w-10 h-10 rounded-full flex items-center justify-center flex-shrink-0 ${
                                                        user.role === 'OWNER' ? 'bg-yellow-100' :
                                                            user.role === 'MANAGER' ? 'bg-blue-100' : 'bg-gray-100'
                                                    }`}>
                                                        {user.role === 'OWNER' ? (
                                                            <FaCrown className="text-yellow-600 text-sm" />
                                                        ) : user.role === 'MANAGER' ? (
                                                            <FaUserShield className="text-blue-600 text-sm" />
                                                        ) : (
                                                            <FaUser className="text-gray-500 text-sm" />
                                                        )}
                                                    </div>
                                                    <div>
                                                        <div className="font-medium">{user.displayName || '—'}</div>
                                                        <div className="text-xs text-gray-500">{user.email}</div>
                                                        {user.title && <div className="text-[10px] text-gray-500 italic">{user.title}</div>}
                                                        {user.company && <div className="text-[10px] text-gray-400">{user.company}</div>}
                                                    </div>
                                                </div>
                                            </td>
                                            <td className="py-3">
                                                <select value={user.role} onChange={e => handleRoleChange(user.uid, e.target.value)}
                                                        className={`px-3 py-1.5 rounded-lg border text-xs font-medium focus:outline-none focus:ring-2 focus:ring-primary transition-colors ${
                                                            user.role === 'OWNER' ? 'bg-yellow-50 border-yellow-200 text-yellow-700' :
                                                                user.role === 'MANAGER' ? 'bg-blue-50 border-blue-200 text-blue-700' :
                                                                    'bg-gray-50 border-gray-200 text-gray-600'
                                                        }`}>
                                                    {ROLES.map(role => <option key={role} value={role}>{role}</option>)}
                                                </select>
                                            </td>
                                            <td className="py-3 pr-3">{businessRolesInput(user)}</td>
                                            <td className="py-3">
                                                {user.role === 'INVESTOR' ? (
                                                    <select value={user.investorTier ?? ''} onChange={e => handleTierChange(user.uid, e.target.value)}
                                                            className="px-3 py-1.5 rounded-lg border text-xs font-medium focus:outline-none focus:ring-2 focus:ring-primary transition-colors bg-gray-50 border-gray-200 text-gray-600">
                                                        <option value="" disabled>— not set —</option>
                                                        {INVESTOR_TIERS.map(tier => <option key={tier} value={tier}>{tier}</option>)}
                                                    </select>
                                                ) : '—'}
                                            </td>
                                            <td className="py-3">
                                                <div className="flex items-center gap-2">
                                                    <span className={`w-2 h-2 rounded-full ${user.disabled ? 'bg-red-400' : 'bg-green-400'}`} />
                                                    <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${user.disabled ? 'bg-red-50 text-red-700' : 'bg-green-50 text-green-700'}`}>
                                        {user.disabled ? 'Disabled' : 'Active'}
                                    </span>
                                                </div>
                                                {user.disabled && (
                                                    <div className="text-[10px] text-gray-400 mt-0.5">Account deactivated</div>
                                                )}
                                            </td>
                                            <td className="py-3">
                                                {user.lastSignIn ? (
                                                    <div>
                                                        <div className="text-xs font-medium text-gray-700">
                                                            {new Date(user.lastSignIn).toLocaleDateString('en-US', {
                                                                month: 'short', day: 'numeric', year: 'numeric'
                                                            })}
                                                        </div>
                                                        <div className="text-xs text-gray-500">
                                                            {new Date(user.lastSignIn).toLocaleTimeString('en-US', {
                                                                hour: '2-digit', minute: '2-digit'
                                                            })}
                                                        </div>
                                                        {user.lastLoginDevice && (
                                                            <div className="text-[10px] text-gray-400 mt-0.5 truncate max-w-[140px]" title={user.lastLoginDevice}>
                                                                {user.lastLoginDevice}
                                                            </div>
                                                        )}
                                                    </div>
                                                ) : (
                                                    <span className="text-xs text-gray-400 italic">Never signed in</span>
                                                )}
                                            </td>
                                            <td className="py-3">
                                                <div className="flex items-center gap-2">
                                                    <button onClick={() => handleToggleUser(user.uid, !user.disabled)}
                                                            className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-all hover:shadow-sm ${
                                                                user.disabled
                                                                    ? 'bg-green-50 text-green-700 hover:bg-green-100 border border-green-200'
                                                                    : 'bg-red-50 text-red-700 hover:bg-red-100 border border-red-200'
                                                            }`}>
                                                        {user.disabled ? 'Enable' : 'Disable'}
                                                    </button>
                                                </div>
                                            </td>
                                        </tr>
                                    ))}
                                    </tbody>
                                </table>
                            </div>

                            {/* Mobile Cards */}
                            <div className="md:hidden space-y-3 mt-3">
                                {users.map(user => (
                                    <motion.div
                                        key={user.uid}
                                        className="bg-white/40 backdrop-blur-sm rounded-xl p-4 border border-white/30"
                                        whileHover={{ y: -1 }}
                                    >
                                        <div className="flex items-center gap-3 mb-3">
                                            <div className={`w-10 h-10 rounded-full flex items-center justify-center flex-shrink-0 ${
                                                user.role === 'OWNER' ? 'bg-yellow-100' :
                                                    user.role === 'MANAGER' ? 'bg-blue-100' : 'bg-gray-100'
                                            }`}>
                                                {user.role === 'OWNER' ? <FaCrown className="text-yellow-600 text-sm" /> :
                                                    user.role === 'MANAGER' ? <FaUserShield className="text-blue-600 text-sm" /> :
                                                        <FaUser className="text-gray-500 text-sm" />}
                                            </div>
                                            <div className="flex-1 min-w-0">
                                                <div className="font-medium text-gray-900 truncate">{user.displayName || '—'}</div>
                                                <div className="text-xs text-gray-500 truncate">{user.email}</div>
                                                {user.title && <div className="text-[10px] text-gray-400">{user.title}</div>}
                                            </div>
                                            <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${user.disabled ? 'bg-red-50 text-red-700' : 'bg-green-50 text-green-700'}`}>
                                {user.disabled ? 'Disabled' : 'Active'}
                            </span>
                                        </div>

                                        <div className="grid grid-cols-2 gap-3 text-xs">
                                            <div>
                                                <span className="text-gray-500">Role</span>
                                                <select value={user.role} onChange={e => handleRoleChange(user.uid, e.target.value)}
                                                        className="mt-1 w-full px-2 py-1.5 rounded-lg border border-gray-200 bg-white/60 text-xs focus:outline-none focus:ring-1 focus:ring-primary">
                                                    {ROLES.map(role => <option key={role} value={role}>{role}</option>)}
                                                </select>
                                            </div>
                                            <div>
                                                <span className="text-gray-500">Tier</span>
                                                {user.role === 'INVESTOR' ? (
                                                    <select value={user.investorTier ?? ''} onChange={e => handleTierChange(user.uid, e.target.value)}
                                                            className="mt-1 w-full px-2 py-1.5 rounded-lg border border-gray-200 bg-white/60 text-xs focus:outline-none focus:ring-1 focus:ring-primary">
                                                        <option value="" disabled>— not set —</option>
                                                        {INVESTOR_TIERS.map(tier => <option key={tier} value={tier}>{tier}</option>)}
                                                    </select>
                                                ) : <div className="mt-1 text-gray-500">—</div>}
                                            </div>
                                            <div className="col-span-2">
                                                <span className="text-gray-500">Business roles</span>
                                                <div className="mt-1">{businessRolesInput(user)}</div>
                                            </div>
                                            <div>
                                                <span className="text-gray-500">Last Sign In</span>
                                                <div className="mt-1 font-medium">
                                                    {user.lastSignIn
                                                        ? new Date(user.lastSignIn).toLocaleDateString()
                                                        : <span className="text-gray-400 italic">Never</span>}
                                                </div>
                                            </div>
                                        </div>

                                        <div className="mt-3 pt-3 border-t border-gray-100">
                                            <button onClick={() => handleToggleUser(user.uid, !user.disabled)}
                                                    className={`w-full py-2 rounded-lg text-xs font-medium transition-all ${
                                                        user.disabled
                                                            ? 'bg-green-50 text-green-700 hover:bg-green-100'
                                                            : 'bg-red-50 text-red-700 hover:bg-red-100'
                                                    }`}>
                                                {user.disabled ? 'Enable Account' : 'Disable Account'}
                                            </button>
                                        </div>
                                    </motion.div>
                                ))}
                            </div>
                        </>
                    )}
                </InfoCard>
            </div>
        </div>
    );
};

export default AdminUsers;
