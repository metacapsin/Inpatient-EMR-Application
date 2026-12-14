// K4 hardening: an uncoded problem (migrated from History) must not emit a FHIR Coding with an empty code.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toFhirCondition } from '../src/lib/fhir/condition.js';

test('fhir Condition: uncoded problem emits code.text only; coded problem keeps the ICD-10 coding', () => {
    const base = { id: 'p1', patient_id: 'pt', status: 'inactive', created_at: new Date(), updated_at: new Date() };
    const uncoded = toFhirCondition({ ...base, icd10_code: null, icd10_description: 'Hypertension — Controlled on lisinopril', source: 'history' });
    assert.deepEqual(uncoded.code, { text: 'Hypertension — Controlled on lisinopril' });
    const coded = toFhirCondition({ ...base, icd10_code: 'I10', icd10_description: 'Essential hypertension' });
    assert.equal(coded.code.coding[0].code, 'I10');
    assert.ok(coded.code.coding[0].code.length > 0);
});
