import React, { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { FaChartBar, FaLeaf, FaTint, FaSeedling, FaTree, FaCloud, FaRecycle } from 'react-icons/fa';
import { Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { InfoCard } from '@/components/InfoCard/InfoCard';
import DashboardNavbar from '@/components/DashboardNavbar/DashboardNavbar';
import Section from '@/components/Section/Section';
import { Typography } from '@/components/Typography/Typography';
import { getComplianceData } from '@/services/api';
import { fadeIn, staggerContainer } from '@/utils/animations';

type OrganicInputsAggregation = {
    compostUsedKg: number;
    neemOilUsedL: number;
    organicFertilizerKg: number;
    noChemicalInputs: boolean;
    organicCompliance: boolean;
};

type ProgrammeDetail = {
    programme?: { certificationId: string };
    inputsAggregation?: OrganicInputsAggregation;
};

type Metric = {
    name: string;
    section: string;
    icon: React.ComponentType<{ className?: string }>;
    target: string;
    needs: string;
};

const metrics: Metric[] = [
    {
        name: 'Water Usage', section: '§7.1', icon: FaTint,
        target: '30% of water recycled by 2030',
        needs: 'water-usage records (used, harvested, recycled, source, method)',
    },
    {
        name: 'Soil Health', section: '§7.5', icon: FaSeedling,
        target: '100% of blocks sampled each year (35 of 35)',
        needs: 'soil-sample records per block (pH, organic matter, microbial activity)',
    },
    {
        name: 'Biodiversity', section: '§7.6', icon: FaTree,
        target: 'Zero loss of native trees; buffer zones on all boundaries by 2027',
        needs: 'biodiversity records (native trees, buffer zones, corridors)',
    },
    {
        name: 'Carbon Footprint', section: '§7.4', icon: FaCloud,
        target: '20% reduction by 2030',
        needs: 'emissions records (fuel, energy, transport, other sources by scope)',
    },
    {
        name: 'Waste Management', section: '§7.3', icon: FaRecycle,
        target: '40% of waste reused by 2028',
        needs: 'waste records (generated, recycled, composted, landfill)',
    },
];

const targetRows = [
    { name: 'Water Usage', section: '§7.1', target: '30% of water recycled by 2030' },
    { name: 'Organic Inputs', section: '§7.2', target: 'Maintain 100% organic inputs (no chemical inputs) and 100% compliant; first compost application on the blocks by end of 2027' },
    { name: 'Waste Management', section: '§7.3', target: '40% of waste reused by 2028' },
    { name: 'Carbon Footprint', section: '§7.4', target: '20% reduction by 2030' },
    { name: 'Soil Health', section: '§7.5', target: '100% of blocks sampled each year (35 of 35)' },
    { name: 'Biodiversity', section: '§7.6', target: 'Zero loss of native trees; buffer zones on all boundaries by 2027; wildlife corridors maintained' },
];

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

const DashboardSustainability: React.FC = () => {
    const [aggregation, setAggregation] = useState<OrganicInputsAggregation | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        let cancelled = false;
        getComplianceData('getProgramme', { certificationId: 'CERT-ORG-2026-001' })
            .then((response: ProgrammeDetail | null) => {
                if (!response?.programme || !response.inputsAggregation) {
                    throw new Error('Could not load the Organic inputs totals. Please refresh and try again.');
                }
                if (!cancelled) setAggregation(response.inputsAggregation);
            })
            .catch((loadError: any) => {
                if (!cancelled) setError(loadError?.message || 'Could not load the Organic inputs totals.');
            })
            .finally(() => {
                if (!cancelled) setLoading(false);
            });
        return () => { cancelled = true; };
    }, []);

    const chartData = aggregation ? [
        { name: 'Neem oil used', value: aggregation.neemOilUsedL, unit: 'L', fill: '#5A7411' },
        { name: 'Organic fertilizer used', value: aggregation.organicFertilizerKg, unit: 'kg', fill: '#E04E00' },
        { name: 'Compost used', value: aggregation.compostUsedKg, unit: 'kg', fill: '#A0C800' },
    ] : [];

    return (
        <div className="min-h-screen relative overflow-hidden pt-[40px]">
            <DashboardNavbar />
            <Section className="relative py-8 sm:py-10">
                <div className="mx-auto w-full max-w-7xl px-4 sm:px-6 lg:px-8">
                    <motion.div
                        className="mb-8 text-center"
                        initial="hidden"
                        animate="visible"
                        variants={staggerContainer}
                    >
                        <motion.div variants={fadeIn}>
                            <Typography variant="subhead" className="uppercase tracking-widest text-primary mb-3">
                                <FaLeaf className="inline mr-2 text-accent" />Internal dashboard
                            </Typography>
                            <motion.h1
                                className="font-display text-3xl md:text-4xl lg:text-5xl text-text-dark mb-4 leading-tight"
                                variants={fadeIn}
                                style={{ letterSpacing: '-0.03em' }}
                            >
                                Sustainability
                            </motion.h1>
                            <Typography variant="lead" className="text-text-dark mb-6 text-base lg:text-lg max-w-3xl mx-auto">
                                How AfriNuts manages its farm and its processing — tracked honestly, against the goals it has set for itself.
                            </Typography>
                            <div className="flex flex-wrap justify-center gap-2">
                                <span className="inline-flex items-center gap-1.5 px-3 py-1 bg-primary/10 text-primary text-xs rounded-full font-medium">
                                    Internal — Owner, CEO, Compliance Officer, Manager
                                </span>
                                <span className="inline-flex items-center gap-1.5 px-3 py-1 bg-accent/10 text-accent text-xs rounded-full font-medium">
                                    Organic in conversion — not certified
                                </span>
                            </div>
                        </motion.div>
                    </motion.div>

                    <div className="space-y-8">
                        <section aria-label="Organic inputs totals">
                            <InfoCard
                                icon={FaChartBar}
                                title="Organic inputs — totals"
                                subtitle="All time · Measured data"
                                iconColor="text-primary"
                                showInfoBadge={false}
                                className="min-h-0"
                            >
                                {loading ? (
                                    <p className="py-12 text-center text-gray-500">Loading measured data…</p>
                                ) : error ? (
                                    <p role="alert" className="py-12 text-center text-red-700">{error}</p>
                                ) : aggregation ? (
                                    <>
                                        <div className="h-[300px] w-full" role="img" aria-label="Measured organic inputs: neem oil, organic fertilizer and compost">
                                            <ResponsiveContainer width="100%" height="100%">
                                                <BarChart data={chartData} margin={{ top: 10, right: 20, left: 0, bottom: 20 }}>
                                                    <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" />
                                                    <XAxis dataKey="name" stroke="#6b7280" interval={0} angle={-8} textAnchor="end" height={58} />
                                                    <YAxis stroke="#6b7280" allowDecimals={false} />
                                                    <Tooltip formatter={(value, _name, item) => [`${value} ${item.payload.unit}`, item.payload.name]} />
                                                    <Bar dataKey="value" name="Measured total" radius={[6, 6, 0, 0]}>
                                                        {chartData.map(item => <Cell key={item.name} fill={item.fill} />)}
                                                    </Bar>
                                                </BarChart>
                                            </ResponsiveContainer>
                                        </div>
                                        <p className="-mt-2 text-center text-sm text-gray-500">
                                            Trend over time will appear as inputs are logged across months.
                                        </p>
                                        <div className="mt-4 flex flex-wrap justify-center gap-3">
                                            <span className="rounded-full bg-primary/10 px-3 py-1.5 text-sm text-primary">
                                                No chemical inputs: {aggregation.noChemicalInputs ? 'Yes' : 'No'}
                                            </span>
                                            <span className="rounded-full bg-primary/10 px-3 py-1.5 text-sm text-primary">
                                                Organic compliant: {aggregation.organicCompliance ? 'Yes' : 'No'}
                                            </span>
                                        </div>
                                        <p className="mt-4 text-center text-xs text-gray-500">
                                            The Organic programme is in conversion (AUDIT_READY), not certified organic.
                                        </p>
                                    </>
                                ) : null}
                            </InfoCard>
                        </section>

                        <section aria-labelledby="other-metrics-heading">
                            <div className="mb-4">
                                <h2 id="other-metrics-heading" className="font-display text-2xl text-text-dark">The other metrics</h2>
                                <p className="mt-1 text-sm text-gray-600">Defined in catalogue §7 · Computed from operational records</p>
                                <p className="mt-2 text-sm text-gray-600">
                                    Each metric has no records behind it yet, so it shows its agreed target as a stated intention and what must be collected — never an estimated figure.
                                </p>
                            </div>
                            <div className="grid grid-cols-1 gap-5 md:grid-cols-2 xl:grid-cols-3">
                                {metrics.map(metric => {
                                    const Icon = metric.icon;
                                    return (
                                        <GlassCard key={metric.section}>
                                            <div className="flex items-start justify-between gap-3">
                                                <h3 className="font-semibold text-primary">{metric.name}</h3>
                                                <span className="shrink-0 rounded-full bg-primary/10 px-2.5 py-1 text-xs font-semibold text-primary">{metric.section}</span>
                                            </div>
                                            <div className="flex min-h-32 flex-col items-center justify-center py-5 text-center">
                                                <Icon className="mb-2 text-2xl text-gray-400" aria-hidden="true" />
                                                <p className="text-lg font-semibold text-gray-500">No data yet</p>
                                                <p className="mt-1 text-xs text-gray-500">No figure is shown until real records exist.</p>
                                            </div>
                                            <div className="space-y-3 border-t border-primary/10 pt-4 text-sm">
                                                <p><span className="font-semibold text-text-dark">Agreed target — stated intention:</span> {metric.target}</p>
                                                <p className="text-gray-600"><span className="font-semibold text-text-dark">To show this:</span> {metric.needs} must be collected first.</p>
                                            </div>
                                        </GlassCard>
                                    );
                                })}
                            </div>
                        </section>

                        <section aria-labelledby="targets-heading">
                            <GlassCard>
                                <h2 id="targets-heading" className="font-display text-2xl text-text-dark">Targets &amp; milestones</h2>
                                <p className="mt-2 text-sm text-gray-600">Targets and milestones are tracked per calendar year.</p>
                                <p className="mt-1 text-sm text-gray-600">
                                    Milestone values and dates are set by Hamza (CEO/Owner) and the Compliance Officer. They are placeholders until set.
                                </p>
                                <div className="mt-5 overflow-x-auto">
                                    <table className="w-full min-w-[900px] border-collapse text-left text-sm">
                                        <thead>
                                            <tr className="border-b border-primary/20 text-xs uppercase tracking-wide text-gray-600">
                                                <th className="px-3 py-3">Metric</th>
                                                <th className="px-3 py-3">Agreed target</th>
                                                <th className="px-3 py-3">Milestone — mid-point</th>
                                                <th className="px-3 py-3">Milestone — final checkpoint</th>
                                            </tr>
                                        </thead>
                                        <tbody>
                                            {targetRows.map(target => (
                                                <tr key={target.section} className="border-b border-primary/10 align-top last:border-0">
                                                    <th scope="row" className="px-3 py-4 font-semibold text-primary">
                                                        {target.name}<span className="mt-1 block text-xs font-normal text-gray-500">{target.section}</span>
                                                    </th>
                                                    <td className="px-3 py-4 text-gray-700">{target.target}</td>
                                                    <td className="px-3 py-4 text-gray-600">To be set by Hamza + Compliance Officer</td>
                                                    <td className="px-3 py-4 text-gray-600">To be set by Hamza + Compliance Officer</td>
                                                </tr>
                                            ))}
                                        </tbody>
                                    </table>
                                </div>
                            </GlassCard>
                        </section>
                    </div>
                </div>
            </Section>
        </div>
    );
};

export default DashboardSustainability;
