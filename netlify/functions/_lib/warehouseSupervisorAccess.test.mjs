import test from 'node:test';
import assert from 'node:assert/strict';
import { canConfirmWarehouse, hasNdcSupervisorAccess, normalizedSupervisorBusinessRoles } from './warehouseSupervisorAccess.ts';

test('warehouse supervisor access accepts only NDC and parses both stored forms', () => {
    assert.equal(hasNdcSupervisorAccess('SUPERVISOR', ['NDC_SUPERVISOR']), true);
    assert.equal(hasNdcSupervisorAccess('SUPERVISOR', 'ndc-supervisor'), true);
    assert.equal(hasNdcSupervisorAccess('SUPERVISOR', ['FIELD_SUPERVISOR']), false);
    assert.equal(hasNdcSupervisorAccess('SUPERVISOR', []), false);
    assert.equal(hasNdcSupervisorAccess('SUPERVISOR', ['FIELD_SUPERVISOR', 'NDC_SUPERVISOR']), false);
    assert.equal(hasNdcSupervisorAccess('MANAGER', ['NDC_SUPERVISOR']), false);
    assert.deepEqual(normalizedSupervisorBusinessRoles('ndc supervisor, field-supervisor'), ['NDC_SUPERVISOR', 'FIELD_SUPERVISOR']);
});

test('warehouse confirmation preserves existing non-supervisor role doors', () => {
    for (const role of ['OWNER', 'CEO', 'MANAGER', 'OPERATOR', 'FORKLIFT_OPERATOR'])
        assert.equal(canConfirmWarehouse(role, []), true, role);
    assert.equal(canConfirmWarehouse('SUPERVISOR', ['NDC_SUPERVISOR']), true);
    for (const roles of [[], ['FIELD_SUPERVISOR'], ['FIELD_SUPERVISOR', 'NDC_SUPERVISOR']])
        assert.equal(canConfirmWarehouse('SUPERVISOR', roles), false);
});
