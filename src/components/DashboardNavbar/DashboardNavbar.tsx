import React, { useState, useRef, useEffect } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
    FaBars,
    FaTimes,
    FaSignOutAlt,
    FaTachometerAlt, FaBorderAll, FaClipboardList, FaChartPie, FaChartBar, FaMobile, FaBox, FaCog, FaUserShield, FaUsers, FaCertificate, FaShieldAlt, FaBell, FaChevronDown, FaChevronUp
} from 'react-icons/fa';
import { useAuth } from '../../contexts/AuthContext';
import { GiFarmer } from "react-icons/gi";
import NotificationsBell from './NotificationsBell';
import { canViewPlant } from '../../lib/plantAccess';
import { canViewPortalPath } from '../../lib/portalAccess';
import { FaIndustry } from 'react-icons/fa';

type DashboardNavLink = {
    path: string;
    icon: React.ComponentType<any>;
    label: string;
    roles?: string[];
};

type DashboardNavItem = DashboardNavLink | {
    label: string;
    icon: React.ComponentType<any>;
    children: DashboardNavLink[];
};

const DashboardNavbar: React.FC = () => {
    const { user, logout } = useAuth();
    const location = useLocation();
    const navigate = useNavigate();
    const [scrolled, setScrolled] = useState(false);
    const [mobileOpen, setMobileOpen] = useState(false);
    const [openDesktopDropdown, setOpenDesktopDropdown] = useState<string | null>(null);
    const [openMobileGroups, setOpenMobileGroups] = useState<Set<string>>(() => new Set());
    const menuRef = useRef<HTMLDivElement>(null);
    const dropdownRefs = useRef<Record<string, HTMLDivElement | null>>({});
    const navbarTop = 16;

    useEffect(() => {
        const handleScroll = () => setScrolled(window.scrollY > 10);
        window.addEventListener('scroll', handleScroll);
        return () => window.removeEventListener('scroll', handleScroll);
    }, []);

    useEffect(() => {
        const handleClickOutside = (e: MouseEvent) => {
            if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
                setMobileOpen(false);
            }
        };
        document.addEventListener('mousedown', handleClickOutside);
        return () => document.removeEventListener('mousedown', handleClickOutside);
    }, []);

    useEffect(() => {
        const handleDropdownClickOutside = (e: MouseEvent) => {
            if (openDesktopDropdown && !dropdownRefs.current[openDesktopDropdown]?.contains(e.target as Node)) {
                setOpenDesktopDropdown(null);
            }
        };
        document.addEventListener('mousedown', handleDropdownClickOutside);
        return () => document.removeEventListener('mousedown', handleDropdownClickOutside);
    }, [openDesktopDropdown]);

    const handleLogout = async () => {
        await logout();
        navigate('/');
    };

    const isActive = (path: string) => path === '/dashboard'
        ? location.pathname === path
        : location.pathname === path || location.pathname.startsWith(path + '/');

    const navItems: DashboardNavItem[] = [
        { path: '/dashboard', icon: FaTachometerAlt, label: 'Dashboard' },
        {
            label: 'Farm', icon: FaBorderAll, children: [
                { path: '/dashboard/blocks', icon: FaBorderAll, label: 'Map' },
                { path: '/dashboard/tasks', icon: FaClipboardList, label: 'Tasks' },
                { path: '/dashboard/suppliers', icon: GiFarmer, label: 'Suppliers' },
                { path: '/dashboard/batches', icon: FaBox, label: 'Batches' },
            ],
        },
        {
            label: 'People', icon: FaUsers, children: [
                { path: '/dashboard/workforce', icon: FaUsers, label: 'Workforce', roles: ['OWNER', 'CEO', 'COMPLIANCE_OFFICER', 'MANAGER'] },
                { path: '/dashboard/users', icon: FaUserShield, label: 'Users', roles: ['OWNER'] },
            ],
        },
        {
            label: 'Assurance', icon: FaShieldAlt, children: [
                { path: '/dashboard/compliance', icon: FaCertificate, label: 'Compliance', roles: ['OWNER', 'CEO', 'COMPLIANCE_OFFICER', 'MANAGER'] },
                { path: '/dashboard/integrity', icon: FaShieldAlt, label: 'Integrity', roles: ['OWNER', 'CEO', 'COMPLIANCE_OFFICER', 'MANAGER'] },
            ],
        },
        {
            label: 'Business', icon: FaChartBar, children: [
                { path: '/dashboard/financials', icon: FaChartPie, label: 'Financials' },
                { path: '/dashboard/buyers', icon: FaUsers, label: 'Buyers' },
                { path: '/investor', icon: FaChartBar, label: 'Investor' },
            ],
        },
        { path: '/dashboard/plant', icon: FaIndustry, label: 'Plant' },
        { path: '/farm-os', icon: FaMobile, label: 'AOS' },
        { path: '/dashboard/settings', icon: FaCog, label: 'Settings' },
    ];

    const canSeeLink = (link: DashboardNavLink) => link.path === '/dashboard/plant'
        ? canViewPlant(user?.role, user?.businessRoles)
        : ['/dashboard/financials', '/dashboard/buyers', '/investor'].includes(link.path)
            ? canViewPortalPath(link.path, user?.role, user?.businessRoles, user?.investorTier)
            : !link.roles || link.roles.includes(user?.role || '');
    const filteredItems: DashboardNavItem[] = navItems.flatMap((item): DashboardNavItem[] => 'children' in item
        ? (() => {
            const children = item.children.filter(canSeeLink);
            return children.length ? [{ ...item, children }] : [];
        })()
        : canSeeLink(item) ? [item] : []);
    const isGroupActive = (children: Array<{ path: string }>) => children.some(child => isActive(child.path));
    const toggleMobileGroup = (label: string) => setOpenMobileGroups(current => {
        const next = new Set(current);
        if (next.has(label)) next.delete(label);
        else next.add(label);
        return next;
    });

    return (
        <nav
            ref={menuRef}
            className="fixed left-1/2 -translate-x-1/2 z-40 transition-all duration-300 w-full max-w-full sm:max-w-fit sm:w-auto px-3 sm:px-0"
            style={{ top: `${navbarTop}px` }}
        >
            <div className={`relative bg-white/60 backdrop-blur-md border-2 border-white/40 shadow-lg mx-auto transition-all duration-300 rounded-2xl ${
                scrolled ? 'shadow-xl bg-white/80 backdrop-blur-lg scale-[0.97]' : ''
            }`}>
                {/* Desktop: compact pill */}
                <div className="hidden sm:flex justify-center items-center min-h-[44px] py-1 px-2 gap-0.5">
                    {filteredItems.map((item) => 'children' in item ? (
                        <div key={item.label} className="relative" ref={element => { dropdownRefs.current[item.label] = element; }}>
                            <button
                                type="button"
                                onClick={() => setOpenDesktopDropdown(current => current === item.label ? null : item.label)}
                                title={item.label}
                                aria-expanded={openDesktopDropdown === item.label}
                                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium transition-all duration-300 ${
                                    isGroupActive(item.children)
                                        ? 'bg-primary text-white shadow-md'
                                        : 'text-gray-500 hover:bg-white/70 hover:text-primary'
                                }`}
                            >
                                <item.icon size={14} />
                                <span>{item.label}</span>
                                {openDesktopDropdown === item.label ? <FaChevronUp className="ml-1 text-xs" /> : <FaChevronDown className="ml-1 text-xs" />}
                            </button>
                            {openDesktopDropdown === item.label && (
                                <div className="absolute left-1/2 top-full z-50 mt-2 min-w-[180px] -translate-x-1/2 rounded-2xl border border-white/50 bg-white/80 p-2 shadow-lg backdrop-blur-md">
                                    {item.children.map(child => (
                                        <button
                                            key={child.path}
                                            type="button"
                                            onClick={() => { navigate(child.path); setOpenDesktopDropdown(null); }}
                                            className={`flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-xs font-medium transition-colors ${
                                                isActive(child.path) ? 'bg-primary text-white' : 'text-gray-600 hover:bg-white/70 hover:text-primary'
                                            }`}
                                        >
                                            <child.icon size={14} />
                                            <span>{child.label}</span>
                                        </button>
                                    ))}
                                </div>
                            )}
                        </div>
                    ) : (
                        <button
                            key={item.path}
                            onClick={() => { navigate(item.path); setOpenDesktopDropdown(null); }}
                            title={item.label}
                            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium transition-all duration-300 ${
                                isActive(item.path)
                                    ? 'bg-primary text-white shadow-md'
                                    : 'text-gray-500 hover:bg-white/70 hover:text-primary'
                            }`}
                        >
                            <item.icon size={14} />
                            <span>{item.label}</span>
                        </button>
                    ))}

                    {/* Divider + Role + Logout */}
                    <div className="flex items-center gap-1.5 ml-1 pl-1.5 border-l border-gray-200/60">
                        <span className="text-[10px] text-gray-400 bg-white/50 backdrop-blur-sm px-2 py-0.5 rounded-full font-medium">
                            {user?.role || 'User'}
                        </span>
                        <NotificationsBell icon={FaBell} />
                        <button
                            onClick={handleLogout}
                            className="flex items-center gap-1 px-2 py-1 rounded-full text-xs text-gray-400 hover:text-red-500 hover:bg-white/60 transition-all"
                            title="Logout"
                        >
                            <FaSignOutAlt size={12} />
                        </button>
                    </div>
                </div>

                {/* Mobile */}
                <div className="sm:hidden">
                    <div className="flex items-center justify-between px-4 py-2.5">
                        <button
                            onClick={() => { navigate('/dashboard'); setMobileOpen(false); }}
                            className="flex items-center gap-1.5 text-sm font-medium text-gray-700 hover:text-primary transition-colors"
                        >
                            <FaTachometerAlt size={16} className="text-primary" />
                            <span>Dashboard</span>
                        </button>
                        <div className="flex items-center gap-2">
                            <span className="text-[10px] text-gray-400 bg-white/40 backdrop-blur-sm px-2 py-0.5 rounded-full">
                                {user?.role || 'User'}
                            </span>
                            <NotificationsBell icon={FaBell} />
                            <button
                                onClick={() => setMobileOpen(!mobileOpen)}
                                className="p-1.5 rounded-lg text-gray-600 hover:text-primary hover:bg-white/60 transition-colors"
                                aria-label={mobileOpen ? 'Close menu' : 'Open menu'}
                            >
                                {mobileOpen ? <FaTimes size={16} /> : <FaBars size={16} />}
                            </button>
                        </div>
                    </div>

                    {mobileOpen && (
                        <div className="pb-3 px-3 space-y-0.5">
                            {filteredItems.map((item) => 'children' in item ? (
                                <div key={item.label}>
                                    <button
                                        type="button"
                                        onClick={() => toggleMobileGroup(item.label)}
                                        aria-expanded={openMobileGroups.has(item.label)}
                                        className={`flex items-center gap-2 w-full px-3 py-2 rounded-xl text-sm font-medium transition-all ${
                                            isGroupActive(item.children) ? 'bg-primary text-white' : 'text-gray-700 hover:bg-white/60'
                                        }`}
                                    >
                                        <item.icon size={16} />
                                        <span className="flex-1 text-left">{item.label}</span>
                                        <span aria-hidden="true">{openMobileGroups.has(item.label) ? '−' : '+'}</span>
                                    </button>
                                    {openMobileGroups.has(item.label) && (
                                        <div className="ml-5 mt-1 space-y-0.5 border-l border-gray-200/70 pl-2">
                                            {item.children.map(child => (
                                                <button
                                                    key={child.path}
                                                    onClick={() => { navigate(child.path); setMobileOpen(false); }}
                                                    className={`flex items-center gap-2 w-full px-3 py-2 rounded-xl text-sm font-medium transition-all ${
                                                        isActive(child.path) ? 'bg-primary text-white' : 'text-gray-700 hover:bg-white/60'
                                                    }`}
                                                >
                                                    <child.icon size={16} />
                                                    <span>{child.label}</span>
                                                </button>
                                            ))}
                                        </div>
                                    )}
                                </div>
                            ) : (
                                <button
                                    key={item.path}
                                    onClick={() => { navigate(item.path); setMobileOpen(false); }}
                                    className={`flex items-center gap-2 w-full px-3 py-2 rounded-xl text-sm font-medium transition-all ${
                                        isActive(item.path)
                                            ? 'bg-primary text-white'
                                            : 'text-gray-700 hover:bg-white/60'
                                    }`}
                                >
                                    <item.icon size={16} />
                                    <span>{item.label}</span>
                                </button>
                            ))}
                            <div className="pt-2 mt-1 border-t border-gray-200/50">
                                <button
                                    onClick={() => { handleLogout(); setMobileOpen(false); }}
                                    className="flex items-center gap-2 w-full px-3 py-2 rounded-xl text-sm text-red-500 hover:bg-red-50 transition-colors"
                                >
                                    <FaSignOutAlt size={16} />
                                    Logout
                                </button>
                            </div>
                        </div>
                    )}
                </div>
            </div>
        </nav>
    );
};

export default DashboardNavbar;
