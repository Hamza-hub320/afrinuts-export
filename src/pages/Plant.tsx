import React, { useEffect, useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import type { IconType } from 'react-icons';
import { Navigate } from 'react-router-dom';
import { FaIndustry, FaChartLine, FaClock, FaCoins, FaExclamationTriangle, FaLock, FaPercentage, FaBalanceScale } from 'react-icons/fa';
import Section from '@/components/Section/Section';
import DashboardNavbar from '@/components/DashboardNavbar/DashboardNavbar';
import { InfoCard } from '@/components/InfoCard/InfoCard';
import { useAuth } from '@/contexts/AuthContext';
import { callApi } from '@/services/api';
import { canViewPlant, canViewPlantManagement } from '@/lib/plantAccess';
import { CAUSES, STAGES, number, string, jsonObject, plantModel, batchProgramme, inventoryGroup, type PlantData, type PlantRange, type PlantTab } from '@/lib/plantModel';

// GlassCard styling supplied for the Plant page, matching AdminBuyers.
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

const PlantGlassCard: React.FC<{
    children: React.ReactNode;
    title?: string;
    subtitle?: string;
    icon?: IconType;
    variant?: 'primary' | 'accent' | 'secondary';
}> = ({ children, title, subtitle, icon: Icon, variant = 'primary' }) => (
    <GlassCard>
        {(Icon || title) && <div className="mb-3 flex items-center gap-2.5">
            {Icon && <span className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-lg bg-white/60 shadow-sm"><Icon className={variant === 'accent' ? 'text-accent' : 'text-primary'} /></span>}
            <div>{title && <h2 className="text-sm font-semibold text-gray-900">{title}</h2>}
                {subtitle && <p className="text-xs text-gray-500">{subtitle}</p>}</div>
        </div>}
        {children}
    </GlassCard>
);

const tabs: PlantTab[] = ['Overview', 'Line', 'Inventory', 'Machines', 'Warehouse', 'Compliance', 'Development'];
const ranges: PlantRange[] = ['Day', 'Week', 'Month', 'Season'];
const fmt = (n: number | null | undefined, unit = '', digits = 0) => n == null ? 'No data yet' :
    new Intl.NumberFormat('en-GB', { maximumFractionDigits: digits }).format(n) + (unit ? ' ' + (unit === 'days' && n === 1 ? 'day' : unit) : '');
const date = (v: unknown) => number(v) > 0 ? new Date(number(v)).toLocaleDateString('en-GB', { timeZone: 'Africa/Abidjan', day: 'numeric', month: 'short', year: 'numeric' }) : 'No data yet';
const label = (v: unknown) => string(v) || 'No data yet';
const shortLot = (v: unknown) => {
    const value = string(v);
    const hash = value.match(/([A-F0-9]{6})$/i)?.[1];
    const programme = /(?:^|-)ORG(?:-|$)/i.test(value) ? 'ORG' : /(?:^|-)CONV(?:-|$)/i.test(value) ? 'CONV' : '';
    return hash && programme ? 'LOT-' + programme + '-' + hash : value || 'No data yet';
};
const programme = batchProgramme;
const period = (r: PlantRange) => r === 'Day' ? 'Today' : r + ' to date';
const empty = <p className="py-5 text-sm text-gray-600">No data yet</p>;
const heading = (title: string, subtitle?: string) => <div className="mb-4"><h2 className="text-lg font-semibold text-text-dark">{title}</h2>{subtitle && <p className="mt-1 text-sm text-gray-600">{subtitle}</p>}</div>;

function usePlantData() {
    const [data, setData] = useState<PlantData | null>(null);
    const [error, setError] = useState(false);
    const [attempt, setAttempt] = useState(0);
    useEffect(() => {
        let active = true;
        setData(null);
        setError(false);
        (async () => {
            try {
                const result = await callApi('plantData', { action: 'getPlantData' }) as PlantData | null;
                const keys: Array<keyof PlantData> = ['rcn','kernel','stages','bins','parts','picks','moves','machines','downtime','costs','events','certifications'];
                if (!result || !keys.every(k => Array.isArray(result[k]))) throw new Error('Invalid data');
                if (active) setData(result);
            } catch { if (active) setError(true); }
        })();
        return () => { active = false; };
    }, [attempt]);
    return { data, error, retry: () => setAttempt(n => n + 1) };
}

const pillStyles = {
    green: 'bg-green-100 text-green-800',
    orange: 'bg-orange-100 text-orange-800',
    amber: 'bg-amber-100 text-amber-900',
    red: 'bg-red-100 text-red-800',
    gray: 'bg-gray-100 text-gray-700',
};
type PillTone = keyof typeof pillStyles;
function Pill({ children, tone = 'gray' }: { children: React.ReactNode; tone?: PillTone }) {
    return <span className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-semibold ${pillStyles[tone]}`}>
        <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-current" />{children}
    </span>;
}
function toneFor(value: string): PillTone {
    const v = value.toLowerCase();
    if (['org', 'running', 'pass', 'recorded', 'directed', 'finished kernels'].includes(v)) return 'green';
    if (['conv', 'power'].includes(v)) return 'orange';
    if (/blocked|fail|held|down|quarantine/.test(v)) return 'red';
    if (/idle|awaiting|conversion|pending/.test(v)) return 'amber';
    return 'gray';
}
function cellDisplay(column: string, cell: React.ReactNode) {
    if (typeof cell !== 'string') return cell;
    if (['Programme', 'Status', 'Kernel QC', 'State'].includes(column)) {
        if (cell === '—' || cell === 'No data yet') return cell;
        return <Pill tone={toneFor(cell)}>{cell}</Pill>;
    }
    if (column === 'Bay · programme') {
        const match = cell.match(/^(.* · )(ORG|CONV)$/);
        if (match) return <>{match[1]}<Pill tone={toneFor(match[2])}>{match[2]}</Pill></>;
    }
    return cell;
}
function Progress({ value, tone = 'green', label: name }: { value: number | null; tone?: PillTone; label: string }) {
    const percent = Math.max(0, Math.min(100, value ?? 0));
    const colors: Record<PillTone, string> = { green: 'bg-primary', orange: 'bg-accent', amber: 'bg-amber-500', red: 'bg-red-600', gray: 'bg-gray-400' };
    return <div className="mt-4 h-2.5 overflow-hidden rounded-full bg-gray-200/80" role="progressbar" aria-label={name}
        aria-valuemin={0} aria-valuemax={100} aria-valuenow={value == null ? undefined : percent} aria-valuetext={value == null ? 'No data yet' : undefined}>
        <div className={`h-full rounded-full ${colors[tone]}`} style={{ width: percent + '%' }} />
    </div>;
}

function Table({ columns, rows, emptyText = 'No data yet' }: { columns: string[]; rows: React.ReactNode[][]; emptyText?: string }) {
    const [page, setPage] = useState(0);
    useEffect(() => setPage(0), [rows.length]);
    const count = Math.max(1, Math.ceil(rows.length / 10));
    const current = Math.min(page, count - 1);
    if (!rows.length) return <p className="py-5 text-sm text-gray-600">{emptyText}</p>;
    return <>
        <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
                <thead><tr className="border-b border-primary/20 text-xs uppercase tracking-wide text-gray-600">{columns.map(c => <th key={c} scope="col" className="px-3 py-3">{c}</th>)}</tr></thead>
                <tbody>{rows.slice(current * 10, current * 10 + 10).map((row, i) => <tr key={i} className="border-b border-gray-200/70 last:border-0">{row.map((cell, j) => <td key={j} className="px-3 py-3 align-top">{cellDisplay(columns[j], cell)}</td>)}</tr>)}</tbody>
            </table>
        </div>
        {count > 1 && <div className="mt-4 flex flex-wrap items-center justify-end gap-3 text-sm">
            <span>Showing {current * 10 + 1}–{Math.min(rows.length, current * 10 + 10)} of {rows.length}</span>
            <button disabled={!current} onClick={() => setPage(current - 1)} className="rounded-lg border px-3 py-1 disabled:opacity-40">Previous</button>
            <span>Page {current + 1} of {count}</span>
            <button disabled={current + 1 >= count} onClick={() => setPage(current + 1)} className="rounded-lg border px-3 py-1 disabled:opacity-40">Next</button>
        </div>}
    </>;
}

function Bars({ items, suffix = '' }: { items: { label: string; value: number | null }[]; suffix?: string }) {
    const max = Math.max(1, ...items.map(x => Math.abs(x.value ?? 0)));
    return items.length ? <div className="space-y-3">{items.map(x => <div key={x.label} className="grid grid-cols-[minmax(0,1fr)_minmax(40px,1fr)_auto] items-center gap-3 text-sm">
        <span>{x.label}</span><span className="h-2 overflow-hidden rounded-full bg-primary/10"><span className={'block h-full rounded-full ' + ((x.value ?? 0) < 0 ? 'bg-accent' : 'bg-primary')} style={{ width: Math.abs(x.value ?? 0) / max * 100 + '%' }} /></span>
        <strong>{fmt(x.value, suffix, 1)}</strong>
    </div>)}</div> : empty;
}

type Model = ReturnType<typeof plantModel>;
function Overview({ model }: { model: Model }) {
    const blocked = model.tasks.filter(t => t.blocked === true);
    const oldest = model.stock.find(b => string(b.productType).toUpperCase() === 'RCN');
    return <div className="grid gap-4 lg:grid-cols-2">
        <PlantGlassCard title="Line now" icon={FaIndustry}>
            {model.inProcess.length ? <Table columns={['Stage', 'Lot', 'Recorded']} rows={model.inProcess.map(s => [
                STAGES[number(s.stage) - 1], label(model.rcnMap.get(string(s.batchId))?.batchNumber), date(s.date)
            ])} /> : empty}
        </PlantGlassCard>
        <PlantGlassCard title="Needs attention" icon={FaExclamationTriangle} variant={blocked.length ? 'accent' : 'primary'}>
            <div className="space-y-3 text-sm">
                <p>Blocked warehouse tasks · <strong>{blocked.length}</strong></p>
                <p>FIFO breaches · <strong>{model.breaches.length}</strong></p>
                <p>Oldest RCN in store · <strong>{oldest ? fmt(Math.max(0, Math.floor((Date.now() - number(oldest.processingDate)) / 86400000)), 'days') : 'No data yet'}</strong></p>
                <p>Held / quarantine · <strong>{model.evidence.filter(e => e.verdict === 'FAIL').length} lots</strong></p>
            </div>
        </PlantGlassCard>
    </div>;
}

function Line({ model }: { model: Model }) {
    const max = Math.max(1, ...model.trend.map(t => t.value ?? 0), model.kor ?? 0);
    const points = model.trend.map((t, i) => [20 + i * 360 / Math.max(1, model.trend.length - 1), 140 - (t.value ?? 0) / max * 120]);
    return <div className="space-y-4">
        <div className="grid gap-4 lg:grid-cols-2">
            <PlantGlassCard>{heading('Production KOR trend', 'Saleable kernel per kg of RCN, per packed lot. Lab KOR is excluded.')}
                {points.length ? <><svg viewBox="0 0 400 160" role="img" aria-label="Production KOR per packed lot" className="w-full">
                    {model.kor != null && <line x1="20" x2="380" y1={140 - model.kor / max * 120} y2={140 - model.kor / max * 120} stroke="#E04E00" strokeDasharray="5 4" />}
                    <polyline points={points.map(p => p.join(',')).join(' ')} fill="none" stroke="#5A7411" strokeWidth="3" />
                    {points.map((p, i) => <circle key={i} cx={p[0]} cy={p[1]} r="4" fill="#5A7411"><title>{model.trend[i].lot}: {fmt(model.trend[i].value, 'g/kg', 1)}</title></circle>)}
                </svg><p className="text-sm text-gray-600">Range average · {fmt(model.kor, 'g/kg', 1)}</p></> : empty}
            </PlantGlassCard>
            <PlantGlassCard>{heading('Loss by stage', 'Share of stage input. Humidification gains remain negative.')}<Bars items={model.loss.map(x => ({ label: x.stage + ' · ' + x.name, value: x.value }))} suffix="%" /></PlantGlassCard>
        </div>
        <PlantGlassCard>{heading('Lots in process now', 'Latest recorded stage for each lot in the selected range.')}
            <Table columns={['Lot', 'Programme', 'Stage', 'Machine', 'Age', 'Recorded', 'Input', 'Output so far']} rows={model.inProcess.map(s => {
                const b = model.rcnMap.get(string(s.batchId));
                return [shortLot(b?.batchNumber), b ? programme(b) : '—', STAGES[number(s.stage) - 1] || '—', label(s.machine), b && number(b.processingDate) ? fmt(Math.max(0, Math.floor((Date.now() - number(b.processingDate)) / 86400000)), 'days') : 'No data yet', date(s.date), fmt(number(s.inputWeightKg), 'kg'), fmt(number(s.outputWeightKg), 'kg')];
            })} emptyText="No lots in process yet" />
            <p className="mt-3 text-sm text-gray-600">{model.inProcess.length ? 'Oldest recorded stage: ' + date(Math.min(...model.inProcess.map(s => number(s.date)))) + '. Stage-age limits are not recorded.' : 'Batch ageing · No lots in process yet.'}</p>
        </PlantGlassCard>
        <PlantGlassCard>{heading('Throughput by stage', 'Recorded output divided by recorded stage time.')}
            <Table columns={['Stage', 'Throughput']} rows={model.stageThroughput.map(m => [number(m.stage) + ' · ' + STAGES[number(m.stage) - 1], fmt(m.throughput, 'kg/h', 1)])} />
        </PlantGlassCard>
    </div>;
}

function Inventory({ model }: { model: Model }) {
    const states = ['RCN', 'Work in progress', 'Finished kernels', 'Held / quarantine'];
    return <div className="space-y-4">
        <div className="grid gap-4 md:grid-cols-3">{states.map((s, i) => {
            const lots = model.stock.filter(b => inventoryGroup(b) === s);
            const kg = lots.reduce((a, b) => a + number(b.weightKg), 0);
            const total = model.stock.reduce((a, b) => a + number(b.weightKg), 0);
            const grades = lots.reduce<Record<string, number>>((acc, b) => {
                const grade = label(b.qualityGrade); acc[grade] = (acc[grade] || 0) + number(b.weightKg); return acc;
            }, {});
            return <PlantGlassCard key={s} title={s}>
                <p className="text-2xl font-bold text-text-dark">{fmt(kg, 'kg')}</p>
                <p className="mt-1 text-sm text-gray-600">{lots.length} lots in range</p>
                {s === 'Finished kernels' && lots.some(b => b.inventoryState === 'Packed · awaiting Kernel QC') &&
                    <p className="mt-1 text-xs text-gray-600">{lots.filter(b => b.inventoryState === 'Packed · awaiting Kernel QC').length} awaiting Kernel QC</p>}
                {Object.entries(grades).length > 0 && <p className="mt-2 text-xs text-gray-600">{Object.entries(grades).map(([grade, weight]) => grade + ' · ' + fmt(weight, 'kg')).join(' / ')}</p>}
                <Progress label={s + ' share of stock'} value={total ? kg / total * 100 : null} tone={i === 1 ? 'orange' : 'green'} />
            </PlantGlassCard>;
        })}</div>
        <PlantGlassCard>{heading('Stock by lot — oldest first', 'Lots received or packed in the selected range.')}
            <Table columns={['Lot', 'State', 'Grade', 'Programme', 'Stock date', 'Age', 'Weight', 'Location']} rows={model.stock.map(b => [
                shortLot(b.batchNumber), string(b.inventoryState), label(b.qualityGrade), programme(b), date(b.stockDate),
                number(b.stockDate) > 0 ? fmt(Math.max(0, Math.floor((Date.now() - number(b.stockDate)) / 86400000)), 'days') : 'No data yet', fmt(number(b.weightKg), 'kg'), label(b.stockLocation)
            ])} />
        </PlantGlassCard>
        <PlantGlassCard variant="accent">{heading('FIFO breaches', 'Recorded overrides in the selected range.')}
            <Table columns={['Lot', 'When', 'Reason', 'Picked by']} rows={model.breaches.map(b => [
                label(model.rcnMap.get(string(b.batchId))?.batchNumber ?? b.batchId), date(b.movedAt ?? b.createdAt ?? b.date), label(b.reason), label(b.who ?? b.requestedBy ?? b.movedBy)
            ])} emptyText="No recorded FIFO breaches in this range." />
        </PlantGlassCard>
    </div>;
}

function Machines({ model, range }: { model: Model; range: PlantRange }) {
    const total = model.causeTotals.reduce((a, b) => a + b, 0);
    return <div className="space-y-4">
        <div className="grid gap-4 lg:grid-cols-2">
            <PlantGlassCard>{heading('Downtime — by cause', period(range) + ' · ' + fmt(total, 'min'))}
                <Bars items={CAUSES.map((c, i) => ({ label: c + (total ? ' · ' + fmt(model.causeTotals[i] / total * 100, '%', 1) : ''), value: model.causeTotals[i] }))} suffix="min" />
            </PlantGlassCard>
            <PlantGlassCard>{heading('Uptime', 'Share of 480 scheduled minutes per day not down, ' + period(range).toLowerCase() + '.')}
                <Bars items={[...model.machineRows].sort((a, b) => (b.uptime ?? -1) - (a.uptime ?? -1)).map(m => ({ label: label(m.name), value: m.uptime }))} suffix="%" />
            </PlantGlassCard>
        </div>
        <PlantGlassCard>{heading('Machines — stages 3 to 9', 'Performance from recorded stages and downtime.')}
            <Table columns={['Machine', 'Stage', 'Status', 'Current lot', 'Throughput', 'Downtime', 'Top cause']} rows={model.machineRows.map(m => [
                label(m.name), number(m.stage) + ' · ' + STAGES[number(m.stage) - 1], <Pill tone={m.active ? 'green' : 'amber'}>{m.active ? 'Running' : 'Idle'}</Pill>,
                m.active ? label(m.active.batchNumber) : '—', fmt(m.throughput, 'kg/h', 1), fmt(m.minutes, 'min'), m.topCause || '—'
            ])} />
            <p className="mt-3 text-sm text-gray-600">Next maintenance · {model.machineRows.some(m => number(m.nextMaintenance) > 0) ? 'See recorded dates below' : 'No data yet'}</p>
            <Table columns={['Machine', 'Next maintenance']} rows={model.machineRows.map(m => [label(m.name), date(m.nextMaintenance)])} />
        </PlantGlassCard>
    </div>;
}

function Warehouse({ model }: { model: Model }) {
    const total = model.zoneRows.reduce((a, z) => a + z.total, 0);
    const occupied = model.zoneRows.reduce((a, z) => a + z.occupied, 0);
    return <div className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{model.zoneRows.map(z => <PlantGlassCard key={z.name} variant={z.name.startsWith('Held') ? 'accent' : 'primary'} title={z.name}>
            <p className="text-2xl font-bold text-text-dark">{z.total ? fmt(z.kg, 'kg') : 'No data yet'}</p>
            <p className="text-sm text-gray-600">{z.occupied} of {z.total} bins occupied</p>
            <Progress label={z.name + ' occupancy'} value={z.total ? z.occupied / z.total * 100 : null}
                tone={z.name.startsWith('Held') ? 'red' : z.name === 'Processing staging' ? 'orange' : 'green'} />
        </PlantGlassCard>)}
        <PlantGlassCard title="Whole warehouse"><p className="text-xl font-semibold">{total ? occupied + ' of ' + total + ' bins' : 'No data yet'}</p><p>{total ? fmt(model.zoneRows.every(z => z.kg != null) ? model.zoneRows.reduce((a, z) => a + (z.kg ?? 0), 0) : null, 'kg stored') : ''}</p></PlantGlassCard></div>
        <PlantGlassCard title="RCN programme segregation">
            <Table columns={['Bay · programme', 'Occupied', 'Empty']} rows={Object.entries(model.programmeZones).map(([key, z]) => [key, z.occupied, z.total - z.occupied])} />
        </PlantGlassCard>
        <PlantGlassCard>{heading('Warehouse tasks — state', 'Directed and confirmed in Farm OS. Tasks created in the selected range.')}
            <Table columns={['Task', 'Batch', 'Directed from / to', 'State', 'Waiting since']} rows={model.tasks.map(t => [
                label(t.type), label(t.lotName), label(t.from) + ' → ' + (t.blocked ? 'No bin yet' : label(t.to)),
                <Pill tone={t.blocked ? 'red' : 'amber'}>{t.blocked ? 'Blocked — ' + label(t.reason) : 'Awaiting confirmation'}</Pill>, date(t.createdAt)
            ])} />
        </PlantGlassCard>
    </div>;
}

function ComplianceEvidence({ model }: { model: Model }) {
    const rows = model.stages;
    const hasStage = (n: number) => rows.some(s => number(s.stage) === n);
    const hasDetail = (key: string) => rows.some(s => number(s.stage) === 9 && !!string(jsonObject(s.stageDataJson)[key]).trim());
    const evidence = [
        ['Intake records · Stage 1 · AFI', hasStage(1)],
        ['Stage production, loss and yield · HACCP / ISO 22000 / BRCGS', rows.length > 0],
        ['Moisture and lab · Stages 1, 5, 9 and kernel QC · AFI', rows.some(s => s.moisturePct != null) || model.evidence.some(e => e.batch.labRecorded === true || number(e.batch.korGPerKg) > 0 || !!number(e.batch.kernelQcDate))],
        ['Grading and packing by grade · AFI', hasStage(8) || hasStage(9)],
        ['Metal detection · Stage 9 · HACCP CCP', hasDetail('Metal detection result')],
        ['Fumigation log', false],
        ['Carton codes · Stage 9 · BRCGS', ['Lot code', 'Production code', 'Date code'].every(hasDetail)],
        ['Traceability test and mock recall · BRCGS', false],
    ] as const;
    const organic = model.certifications.filter(c => /organic|organi|\borg\b/i.test(string(c.certificationName) + ' ' + string(c.certificationId)));
    return <div className="space-y-4">
        <PlantGlassCard>{heading('Standards evidence', 'Evidence is read from the records for the selected period.')}
            <Table columns={['Evidence', 'State']} rows={evidence.map(([name, present]) => [name, present ? 'Recorded' : 'No data yet'])} />
        </PlantGlassCard>
        <PlantGlassCard>{heading('Organic segregation', 'Recorded programme and certification state.')}
            <p className="mb-3 text-sm">{organic.length ? organic.map(c => <React.Fragment key={string(c.certificationId)}><Pill tone="green">ORG</Pill> <span>{string(c.certificationId)} · {string(c.certificationId) === 'CERT-ORG-2026-001' ? 'In conversion' : label(c.status)}</span></React.Fragment>) : 'Certification · No data yet'}</p>
            <Table columns={['Bay · programme', 'Occupied', 'Empty']} rows={Object.entries(model.programmeZones).map(([k, z]) => [k, z.occupied, z.total - z.occupied])} />
            <p className="mt-3 text-sm text-gray-600">ORG lots on the line · {model.inProcess.filter(s => { const b = model.rcnMap.get(string(s.batchId)); return b && batchProgramme(b) === 'ORG'; }).length} recorded</p>
            <p className="mt-2 text-sm text-gray-600">Held / quarantine · {model.evidence.filter(e => e.verdict === 'FAIL').length} lots · segregated from saleable stock</p>
            <p className="mt-3 text-sm text-gray-600">Time-separated runs and wash-downs · No data yet</p>
        </PlantGlassCard>
        <PlantGlassCard>{heading('Evidence by lot', 'A held FAIL lot remains held and unsaleable.')}
            <Table columns={['Lot', 'State', 'Stage records', 'Kernel QC', 'Metal detection', 'Carton codes']} rows={model.evidence.map(e => [
                label(e.batch.batchNumber), e.verdict === 'FAIL' ? 'Held / quarantine' : e.packing ? 'Packed' : 'In process',
                e.records.length + ' of 9', <Pill tone={toneFor(e.verdict)}>{e.verdict}</Pill>, e.metal || 'Not yet', e.codes ? 'Recorded' : 'Not yet'
            ])} />
        </PlantGlassCard>
        <PlantGlassCard variant="accent">{heading('FIFO evidence · CO-O2', 'Decision pending. Recorded reasons remain visible in Farm OS.')}
            <Table columns={['Lot', 'When', 'Reason']} rows={model.breaches.map(b => [
                label(model.rcnMap.get(string(b.batchId))?.batchNumber), date(b.movedAt ?? b.createdAt ?? b.date), label(b.reason)
            ])} emptyText="No recorded FIFO breaches in this range." />
        </PlantGlassCard>
    </div>;
}

function Development({ model, management }: { model: Model; management: boolean }) {
    const total = model.causeTotals.reduce((a, b) => a + b, 0);
    const top = total ? model.causeTotals.indexOf(Math.max(...model.causeTotals)) : -1;
    const ranking = [
        ...model.loss.slice(0, 1).map(x => ({ title: STAGES[x.stage - 1] + ' loss', reading: fmt(x.value, '%', 1), source: 'Stage ' + x.stage })),
        ...(top >= 0 ? [{ title: CAUSES[top], reading: fmt(model.causeTotals[top] / total * 100, '%', 1), source: 'Downtime records' }] : []),
        ...model.loss.slice(1, 2).map(x => ({ title: STAGES[x.stage - 1] + ' loss', reading: fmt(x.value, '%', 1), source: 'Stage ' + x.stage })),
    ];
    const oldest = model.stock.find(b => string(b.productType).toUpperCase() === 'RCN' && string(b.locationCode).startsWith('RCN-'));
    return <div className="space-y-4">
        <PlantGlassCard>{heading('What to fix first', 'Computed ranking from recorded stage loss and downtime.')}
            <Table columns={['Priority', 'Reading', 'Record behind it']} rows={ranking.map((r, i) => [(i + 1) + ' · ' + r.title, r.reading, r.source])} />
        </PlantGlassCard>
        <PlantGlassCard>{heading('Diagnostic trends', 'Recorded measurements across the selected range.')}
            <Table columns={['Diagnostic', 'Trend', 'Direction']} rows={model.diagnostics.map(d => {
                const max = Math.max(1, ...d.readings), min = Math.min(0, ...d.readings);
                const stride = Math.max(1, Math.ceil((d.readings.length - 1) / 23));
                const points = d.readings.map((v, i) => [i / Math.max(1, d.readings.length - 1) * 100, 28 - (v - min) / (max - min) * 24])
                    .filter((_, i) => i % stride === 0 || i === d.readings.length - 1);
                return [d.label, d.readings.length ? <div><svg viewBox="0 0 100 32" className="h-8 w-24" role="img" aria-label={d.label + ' trend'}><polyline points={points.map(p => p.join(',')).join(' ')} fill="none" stroke="#5A7411" strokeWidth="2" /></svg>
                    <span className="text-xs">{fmt(d.readings[0], '%', 1)} → {fmt(d.readings[d.readings.length - 1], '%', 1)} · {d.readings.length} readings</span></div> : 'No data yet', d.readings.length ? d.direction : 'No data yet'];
            })} />
            <Bars items={CAUSES.map((c, i) => ({ label: c, value: total ? model.causeTotals[i] / total * 100 : null }))} suffix="%" />
        </PlantGlassCard>
        <PlantGlassCard>{heading('Breaches & ageing')}
            <Table columns={['Signal', 'Reading', 'Record behind it']} rows={[
                ['FIFO breaches', model.breaches.length, 'Inventory override records'],
                ['Oldest RCN in store', oldest ? fmt(Math.max(0, Math.floor((Date.now() - number(oldest.processingDate)) / 86400000)), 'days') : 'No data yet', oldest ? label(oldest.batchNumber) : 'No data yet'],
                ['Batch ageing', model.inProcess.length ? 'Stage-age limits not recorded' : 'No data yet', 'Latest stage records'],
                ['Held lots', model.evidence.filter(e => e.verdict === 'FAIL').length, 'Kernel QC FAIL']
            ]} />
            <Table columns={['Lot', 'When', 'Reason']} rows={model.breaches.map(b => [label(model.rcnMap.get(string(b.batchId))?.batchNumber), date(b.movedAt ?? b.createdAt ?? b.date), label(b.reason)])} />
        </PlantGlassCard>
        {management && <PlantGlassCard>{heading('Lab vs production KOR', 'Lab KOR is the intake cut-test estimate only.')}
            <p>Production · {fmt(model.kor, 'g/kg', 1)}</p><p>Intake cut-test estimate · {fmt(model.labKor, 'g/kg', 1)}</p>
        </PlantGlassCard>}
    </div>;
}

export function PlantView({ data, error = false, retry = () => {}, management = true }: { data: PlantData | null; error?: boolean; retry?: () => void; management?: boolean }) {
    const [range, setRange] = useState<PlantRange>('Season');
    const [tab, setTab] = useState<PlantTab>(management ? 'Overview' : 'Compliance');
    const visibleTabs = management ? tabs : tabs.filter(t => t === 'Compliance' || t === 'Development');
    const model = useMemo(() => data ? plantModel(data, range) : null, [data, range]);
    const kpis = [
        { title: 'Packed wholes', value: fmt(model?.wholeShare, '%', 1), icon: FaPercentage },
        { title: 'Production KOR', value: fmt(model?.kor == null ? null : model.kor / 10, 'kg / 100 kg', 1), icon: FaChartLine },
        { title: 'Capacity utilisation', value: fmt(model?.capacity, '%', 1), icon: FaClock },
        { title: 'RCN cost / kg saleable kernel', value: fmt(model?.rcnCost, 'FCFA/kg', 1), icon: FaCoins },
        { title: 'Conversion cost / tonne RCN', value: fmt(model?.conversionCost, 'FCFA/t', 1), icon: FaBalanceScale },
    ];
    return <div className="min-h-screen relative overflow-hidden pt-[72px]"><DashboardNavbar /><main>
        <Section fullHeight={false} animate={false} noContainer className="flex items-center justify-center min-h-[40vh] relative">
        <div className="mx-auto w-full max-w-6xl px-4 sm:px-6 lg:px-8">
        <div className="grid items-center gap-8 lg:grid-cols-2 lg:gap-12">
            <div>
                <p className="mb-3 text-sm font-semibold uppercase tracking-widest text-primary"><FaIndustry className="mr-2 inline text-accent" aria-hidden />Processing · Odienné</p>
                <h1 className="mb-3 font-display text-3xl leading-tight text-text-dark md:text-4xl lg:text-5xl" style={{ letterSpacing: '-0.03em' }}>The plant, in numbers</h1>
                <p className="mb-4 max-w-lg text-base text-text-dark lg:text-lg">{management ? 'What the line packed, what it yielded, where it stopped — read from the same records Farm OS collects on the line. Nothing is recorded here.' : 'Read standards evidence and diagnostics from Farm OS records.'}</p>
                <div className="flex flex-wrap gap-2 text-xs font-medium"><span className="rounded-full bg-accent/10 px-3 py-1 text-accent"><FaLock className="mr-1 inline" /> Read-only</span><span className="px-3 py-1 text-gray-600">Measured from records · Internal only</span></div>
            </div>
            <PlantGlassCard title="Plant at a glance" icon={FaIndustry}>
                <div className="space-y-2">{(management ? [
                    ['Line status', model ? (model.inProcess.length ? 'Running' : 'No active lot recorded') : '—'],
                    ['Lots in process', model ? String(model.inProcess.length) : '—'],
                    ['RCN in store', model ? fmt(model.zoneRows[0].kg, 'kg') : '—'],
                    ['Downtime in range', model ? fmt(model.causeTotals.reduce((a, b) => a + b, 0), 'min') : '—'],
                    ['Warehouse tasks open', model ? model.tasks.length + ' · ' + model.tasks.filter(t => t.blocked === true).length + ' blocked' : '—'],
                ] : [
                    ['Lots with evidence', model ? String(model.evidence.length) : '—'],
                    ['Held lots', model ? String(model.evidence.filter(e => e.verdict === 'FAIL').length) : '—'],
                    ['Recorded FIFO breaches', model ? String(model.breaches.length) : '—'],
                ]).map(([name, value]) => <div key={name} className="flex justify-between border-b border-gray-200/60 pb-2 text-sm last:border-0"><span>{name}</span><strong>{value}</strong></div>)}</div>
            </PlantGlassCard>
        </div></div></Section>
        <div className="mx-auto w-full max-w-6xl px-4 pb-12 sm:px-6 lg:px-8">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <h2 className="font-display text-2xl text-text-dark">{management ? 'Profit KPIs' : 'Evidence'} <span className="font-sans text-sm text-gray-600">· {period(range)}</span></h2>
            <div role="group" aria-label="Plant date range" className="flex flex-wrap gap-1 rounded-xl border border-primary/20 p-1">
                {ranges.map(r => <button key={r} aria-pressed={range === r} onClick={() => setRange(r)} className={'rounded-lg px-3 py-2 text-sm font-medium ' + (range === r ? 'bg-primary text-white' : 'text-gray-600 hover:bg-primary/10')}>{r}</button>)}
            </div>
        </div>
        {range === 'Season' && <p className="mb-3 text-xs text-gray-600">Season uses calendar year to date until a season boundary is recorded.</p>}
        {error ? <div role="alert" className="mb-5 rounded-xl border border-accent/30 p-4">Plant data unavailable. <button onClick={retry} className="font-semibold text-primary underline">Retry</button></div> :
            !data && <p role="status" className="mb-4 text-sm text-gray-600"><span className="mr-2 inline-block h-4 w-4 animate-spin rounded-full border-2 border-primary border-t-transparent" />Loading Plant data…</p>}
        {management && <div className="mb-7 grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-5">{kpis.map(k => <InfoCard key={k.title} title={data ? k.value : '—'} subtitle={k.title} icon={k.icon}
            className={'w-full min-w-0 aspect-square min-h-[220px] ' + (k.value === 'No data yet' ? 'border-dashed' : '')}>
            <p className="text-sm text-text-dark">{period(range)}</p>
            {data && k.title === 'Packed wholes' && model?.packedWholes != null && model.saleableKg != null && <p className="mt-2 text-xs text-gray-600">{fmt(model.packedWholes, 'kg', 1)} wholes of {fmt(model.saleableKg, 'kg', 1)} saleable kernel</p>}
            {data && k.value === 'No data yet' && <p className="mt-2 text-xs text-gray-600">{k.title.includes('cost') ? 'Linked cost records required' : 'Recorded measurements required'}</p>}
        </InfoCard>)}</div>}
        <div role="tablist" aria-label="Plant views" className="mb-5 flex overflow-x-auto border-b border-gray-300">
            {visibleTabs.map((t, i) => <button key={t} id={'plant-tab-' + t} role="tab" aria-selected={tab === t} aria-controls="plant-panel" tabIndex={tab === t ? 0 : -1}
                onKeyDown={e => { if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { e.preventDefault(); const next = visibleTabs[(i + (e.key === 'ArrowRight' ? 1 : visibleTabs.length - 1)) % visibleTabs.length]; setTab(next); document.getElementById('plant-tab-' + next)?.focus(); } }}
                onClick={() => setTab(t)} className={'whitespace-nowrap px-4 py-3 text-sm font-semibold ' + (tab === t ? 'border-b-2 border-primary text-primary' : 'text-gray-600')}>{t}</button>)}
        </div>
        <section key={tab + range} id="plant-panel" role="tabpanel" aria-labelledby={'plant-tab-' + tab}>
            {model && (tab === 'Overview' ? <Overview model={model} /> : tab === 'Line' ? <Line model={model} /> :
                tab === 'Inventory' ? <Inventory model={model} /> : tab === 'Machines' ? <Machines model={model} range={range} /> :
                tab === 'Warehouse' ? <Warehouse model={model} /> : tab === 'Compliance' ? <ComplianceEvidence model={model} /> : <Development model={model} management={management} />)}
        </section>
    </div></main></div>;
}

export default function Plant() {
    const { user, loading } = useAuth();
    if (loading) return <p role="status">Loading…</p>;
    if (!user) return <Navigate to="/login" replace />;
    if (!canViewPlant(user.role, user.businessRoles)) return <Navigate to="/dashboard" replace />;
    return <PlantContent />;
}

function PlantContent() {
    const { data, error, retry } = usePlantData();
    const { user } = useAuth();
    return <PlantView data={data} error={error} retry={retry} management={canViewPlantManagement(user?.role, user?.businessRoles)} />;
}
