/** Bulk child display weight. Match Farm OS stage ordering and fallbacks. */
export function resolveBulkWeightKg(batch: any, stages: any[] = [], trace?: any): number {
    const positive = (value: unknown) => {
        const n = Number(value);
        return Number.isFinite(n) && n > 0 ? n : 0;
    };
    const latest = stages.filter(s => Number(s.stage) === 9).reduce<any>((best, stage) =>
        !best || Number(stage.updatedAt || 0) > Number(best.updatedAt || 0)
        || Number(stage.updatedAt || 0) === Number(best.updatedAt || 0)
            && Number(stage.date || 0) > Number(best.date || 0) ? stage : best, null);
    return positive(latest?.outputWeightKg) || positive(batch?.kernelOutputKg)
        || positive(trace?.weightKg ?? batch?.weightKg);
}
