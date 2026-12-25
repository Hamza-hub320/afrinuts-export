import React from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import type { InvestorTier } from '../contexts/AuthContext';
import DashboardNavbar from './DashboardNavbar/DashboardNavbar';
import Section from './Section/Section';
import { InfoCard } from './InfoCard/InfoCard';
import { Typography } from './Typography/Typography';
import { FaUserShield } from 'react-icons/fa';

type RoleAccessCheck = (role: string, businessRoles: unknown, investorTier?: string | null) => boolean;

interface ProtectedRouteProps {
    children: React.ReactNode;
    allowedRoles?: Array<'OWNER' | 'CEO' | 'COMPLIANCE_OFFICER' | 'MANAGER' | 'FIELD_OFFICER' | 'WORKER' | 'INVESTOR'>;
    accessCheck?: RoleAccessCheck;
    allowedInvestorTiers?: InvestorTier[];
    investorTierRedirects?: Partial<Record<InvestorTier | 'NONE', string>>;
}

export const ProtectedRoute: React.FC<ProtectedRouteProps> = ({ children, allowedRoles, accessCheck, allowedInvestorTiers, investorTierRedirects }) => {
    const { user, loading } = useAuth();
    const navigate = useNavigate();

    if (loading) {
        return (
            <div className="flex items-center justify-center min-h-screen">
                <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-primary"></div>
            </div>
        );
    }

    if (!user) {
        return <Navigate to="/login" replace />;
    }

    if (user.role === 'INVESTOR' && allowedInvestorTiers && (!user.investorTier || !allowedInvestorTiers.includes(user.investorTier))) {
        const tierKey: InvestorTier | 'NONE' = user.investorTier ?? 'NONE';
        return <Navigate to={investorTierRedirects?.[tierKey] ?? '/login'} replace />;
    }

    if ((allowedRoles && !allowedRoles.includes(user.role)) || (accessCheck && !accessCheck(user.role, user.businessRoles, user.investorTier))) {
        return (
            <div className="min-h-screen relative overflow-hidden pt-[72px]">
                <DashboardNavbar />
                <Section className="py-12">
                    <div className="max-w-md mx-auto">
                        <InfoCard icon={FaUserShield} title="Not part of your role" variant="accent" showInfoBadge={false}>
                            <Typography variant="body" className="text-gray-700 mb-4 text-sm">
                                This page isn't shown for your role. If you need it for your work, ask Hamza.
                            </Typography>
                            <button onClick={() => navigate('/dashboard')} className="bg-primary text-white px-6 py-2 rounded-full text-sm font-medium">
                                Go to Dashboard
                            </button>
                        </InfoCard>
                    </div>
                </Section>
            </div>
        );
    }

    return <>{children}</>;
};
