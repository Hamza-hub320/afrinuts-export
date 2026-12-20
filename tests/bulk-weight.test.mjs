import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveBulkWeightKg } from '../netlify/functions/_lib/bulkWeight.ts';

test('bulk child uses latest packed output by updatedAt then date', () => {
    assert.equal(resolveBulkWeightKg({ weightKg: 2000 }, [
        { stage: 9, updatedAt: 2, date: 1, outputWeightKg: 530 },
        { stage: 9, updatedAt: 1, date: 9, outputWeightKg: 600 }
    ]), 530);
});
test('bulk child falls back to kernel or raw trace weight', () => {
    assert.equal(resolveBulkWeightKg({ kernelOutputKg: 530, weightKg: 2000 },
        [{ stage: 9, outputWeightKg: 0 }]), 530);
    assert.equal(resolveBulkWeightKg({ weightKg: 3000 }, [], { weightKg: 2000 }), 2000);
});
