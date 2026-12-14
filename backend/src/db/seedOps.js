// Demo data for appointments, patient record lists, staffing/scheduling and radiology.
// Idempotent: does nothing when the tenant already has service locations. Called by seed.js (fresh seed and re-runs).
import bcrypt from 'bcryptjs';

/**
 * One demo login per department role (RBAC Phase A, A7). Password convention: every demo user shares
 * SEED_ADMIN_PASSWORD from backend/.env (same as the original physician/nurse/pharmacist/billing
 * users); the local part of the email is the department (lab@, radiology@, him@, charge@, beds@,
 * evs@, quality@, registration@) on the admin's domain. Idempotent: existing emails are skipped, so
 * re-running `npm run db:seed` on an already-seeded database adds the roles introduced later.
 */
export const ROLE_DEMO_USERS = [
    ['charge', 'charge_nurse', 'Maria', 'Okafor'],
    ['lab', 'lab_tech', 'Dev', 'Raman'],
    ['radiology', 'radiology_tech', 'Lena', 'Fischer'],
    ['him', 'him', 'Grace', 'Mwangi'],
    ['registration', 'staff', 'Tom', 'Alvarez'],
    ['beds', 'bed_manager', 'Nadia', 'Hussain'],
    ['evs', 'evs', 'Luis', 'Ortega'],
    ['quality', 'quality', 'Hana', 'Sato'],
];

export async function seedRoleUsers(db, tenantId, { password, domain }) {
    const hash = await bcrypt.hash(password, 10);
    let added = 0;
    for (const [local, role, first, last] of ROLE_DEMO_USERS) {
        const email = `${local}@${domain}`;
        const exists = await db.query('SELECT 1 FROM users WHERE lower(email) = lower($1)', [email]);
        if (exists.rowCount) continue;
        await db.query(
            'INSERT INTO users (tenant_id,email,username,password_hash,first_name,last_name,role) VALUES ($1,$2,$3,$4,$5,$6,$7)',
            [tenantId, email, local, hash, first, last, role],
        );
        added += 1;
    }
    return added;
}

/**
 * RBAC Phase D2 demo: a nursing department covering the ICU and medical wards, `nurse@` and
 * `charge@` assigned to it, and today's staffing assignment giving `nurse@` the ICU bed patient 1
 * occupies — so the nursing worklist demonstrates every step of the scope chain (assigned beds for
 * nurse@, department wards for charge@, unit switching for the charge nurse). Idempotent: skipped
 * when the department already exists; the staffing row is re-created for today on every run so the
 * demo always has an assignment dated today.
 */
export async function seedNursingDepartment(db, tenantId) {
    const t = tenantId;
    const one = async (sql, params) => (await db.query(sql, params)).rows[0];
    const wards = Object.fromEntries((await db.query('SELECT id, code FROM wards WHERE tenant_id = $1', [t])).rows.map((w) => [w.code, w.id]));
    const wardIds = [wards.ICU, wards['3E']].filter(Boolean);
    if (!wardIds.length) return false;
    let dept = await one(`SELECT id FROM departments WHERE tenant_id = $1 AND lower(name) = lower($2)`, [t, 'Inpatient Nursing']);
    let created = false;
    if (!dept) {
        dept = await one(`INSERT INTO departments (tenant_id, name, type, ward_ids) VALUES ($1, 'Inpatient Nursing', 'nursing', $2::jsonb) RETURNING id`, [t, JSON.stringify(wardIds)]);
        created = true;
    }
    // nurse@ by address (not "first nurse without a department" — on a re-run that would pull one
    // more nurse into the department each time).
    const nurse = await one(`SELECT id FROM users WHERE tenant_id = $1 AND role = 'nurse' AND (department_id IS NULL OR department_id = $2) ORDER BY (lower(username) = 'nurse' OR lower(email) LIKE 'nurse@%') DESC, created_at LIMIT 1`, [t, dept.id]);
    const charge = await one(`SELECT id FROM users WHERE tenant_id = $1 AND role = 'charge_nurse' ORDER BY created_at LIMIT 1`, [t]);
    if (nurse) await db.query('UPDATE users SET department_id = $1 WHERE id = $2 AND department_id IS NULL', [dept.id, nurse.id]);
    if (charge) await db.query('UPDATE users SET department_id = $1 WHERE id = $2 AND department_id IS NULL', [dept.id, charge.id]);
    // Today's staffing assignment on the ICU (day shift): charge@ charges it, nurse@ has the bed
    // patient 1 occupies. UNIQUE (ward_id, assignment_date, shift) makes this idempotent per day.
    const icuBed = await one(
        `SELECT e.bed_id FROM encounters e JOIN beds b ON b.id = e.bed_id JOIN rooms r ON r.id = b.room_id
         WHERE e.tenant_id = $1 AND e.status <> 'discharged' AND r.ward_id = $2 ORDER BY e.admitted_at LIMIT 1`,
        [t, wards.ICU],
    );
    if (wards.ICU && nurse) {
        const a = await one(
            `INSERT INTO staffing_assignments (tenant_id, ward_id, assignment_date, shift, charge_nurse_id)
             VALUES ($1, $2, CURRENT_DATE, 'day', $3)
             ON CONFLICT (ward_id, assignment_date, shift) DO UPDATE SET charge_nurse_id = COALESCE(staffing_assignments.charge_nurse_id, EXCLUDED.charge_nurse_id)
             RETURNING id`,
            [t, wards.ICU, charge?.id ?? null],
        );
        await db.query(
            `INSERT INTO staffing_nurse_assignments (assignment_id, nurse_id, assigned_bed_ids) VALUES ($1, $2, $3::jsonb)
             ON CONFLICT (assignment_id, nurse_id) DO NOTHING`,
            [a.id, nurse.id, JSON.stringify(icuBed ? [icuBed.bed_id] : [])],
        );
    }
    return created;
}

export async function seedOpsDemo(db, tenantId, { password }) {
    if ((await db.query('SELECT 1 FROM service_locations WHERE tenant_id = $1', [tenantId])).rowCount) return false;
    const one = async (sql, params) => (await db.query(sql, params)).rows[0];
    const t = tenantId;

    const admin = await one(`SELECT email FROM users WHERE tenant_id = $1 AND role = 'admin' ORDER BY created_at LIMIT 1`, [t]);
    const domain = admin.email.split('@')[1];
    const physician = await one(`SELECT id FROM users WHERE tenant_id = $1 AND role = 'physician' ORDER BY created_at LIMIT 1`, [t]);
    const nurse1 = await one(`SELECT id FROM users WHERE tenant_id = $1 AND role = 'nurse' ORDER BY created_at LIMIT 1`, [t]);
    const labTech = await one(`SELECT id FROM users WHERE tenant_id = $1 AND role = 'lab_tech' ORDER BY created_at LIMIT 1`, [t]);
    const pharmacist = await one(`SELECT id FROM users WHERE tenant_id = $1 AND role = 'pharmacist' ORDER BY created_at LIMIT 1`, [t]);
    const wards = Object.fromEntries((await db.query('SELECT id, code FROM wards WHERE tenant_id = $1', [t])).rows.map((w) => [w.code, w.id]));
    const patients = (await db.query('SELECT id FROM patients WHERE tenant_id = $1 ORDER BY mrn', [t])).rows.map((p) => p.id);
    const enc = await one(`SELECT id FROM encounters WHERE tenant_id = $1 AND patient_id = $2 AND status <> 'discharged'`, [t, patients[0]]);
    // Phase D5: the second admitted patient carries the imaging-report and rejected-order demos so
    // each department's walkthrough has its own row (plan §3 D5); falls back to patient 1's encounter.
    const enc2 = (await one(`SELECT id FROM encounters WHERE tenant_id = $1 AND patient_id = $2 AND status <> 'discharged'`, [t, patients[1]])) ?? enc;
    const p1 = enc2 === enc ? patients[0] : patients[1];

    // --- appointments / calendar
    const loc = {};
    for (const [name, address] of [['Main Clinic', '1 Hospital Way'], ['Telehealth', 'Virtual']]) {
        loc[name] = (await one('INSERT INTO service_locations (tenant_id, name, address) VALUES ($1,$2,$3) RETURNING id', [t, name, address])).id;
    }
    const vt = {};
    for (const [name, mins] of [['Consultation', 30], ['Follow-up', 15], ['Initial Visit', 60]]) {
        vt[name] = (await one('INSERT INTO visit_types (tenant_id, visit_reason_name, duration) VALUES ($1,$2,$3) RETURNING id', [t, name, mins])).id;
    }
    const hours = Object.fromEntries(['monday', 'tuesday', 'wednesday', 'thursday', 'friday'].map((d) => [d, { start: '09:00', end: '17:00' }]));
    for (const l of Object.values(loc)) {
        await db.query('INSERT INTO provider_calendar_settings (tenant_id, provider_id, service_location_id, weekly_hours) VALUES ($1,$2,$3,$4)', [t, physician.id, l, JSON.stringify(hours)]);
    }
    const appts = [
        [0, 1, '09:00', 'Consultation', 'Main Clinic', 'Scheduled'],
        [1, 2, '10:30', 'Follow-up', 'Telehealth', 'Confirmed'],
        [2, 3, '14:00', 'Initial Visit', 'Main Clinic', 'Scheduled'],
        [-2, 4, '11:00', 'Follow-up', 'Main Clinic', 'Completed'],
        [3, 5, '15:30', 'Consultation', 'Telehealth', 'Scheduled'],
    ];
    for (const [dayOffset, pi, time, v, l, status] of appts) {
        await db.query(
            `INSERT INTO appointments (tenant_id, patient_id, provider_id, service_location_id, visit_type_id, start_date, start_time, duration, status, visit_reason_msg, created_by)
             VALUES ($1,$2,$3,$4,$5, CURRENT_DATE + $6::int, $7::time, (SELECT duration FROM visit_types WHERE id = $5), $8, $9, $3)`,
            [t, patients[pi], physician.id, loc[l], vt[v], dayOffset, time, status, v],
        );
    }

    // --- patient record lists (patient 0)
    const p0 = patients[0];
    await db.query(`INSERT INTO patient_allergies (tenant_id, patient_id, allergen, allergy_type, reaction, severity, onset_date) VALUES ($1,$2,'Penicillin','Drug','Hives','Moderate','2015-04-01'), ($1,$2,'Latex','Ingredient','Rash','Mild','2019-09-12')`, [t, p0]);
    await db.query(
        `INSERT INTO patient_immunizations (tenant_id, patient_id, vaccine_name, vaccine_type, dose, unit, route, number_in_series, consent_obtained, ordered_date, ordered_time, provider, service_location)
         VALUES ($1,$2,'Influenza (seasonal)','Inactivated','0.5','mL','IM',1,'["Verbal"]', CURRENT_DATE - 30, '09:15 AM','Sarah Chen','Main Clinic'),
                ($1,$2,'Pneumococcal PCV20','Conjugate','0.5','mL','IM',1,'["Written"]', CURRENT_DATE - 400, '10:00 AM','Sarah Chen','Main Clinic')`,
        [t, p0],
    );
    const cat = {};
    for (const n of ['Medical', 'Surgical', 'Family', 'Social', 'Obstetric']) {
        cat[n] = (await one('INSERT INTO history_categories (tenant_id, name) VALUES ($1,$2) ON CONFLICT (tenant_id, name) DO UPDATE SET name = EXCLUDED.name RETURNING id', [t, n])).id;
    }
    // K4: medical conditions are problem-list rows (uncoded, source='history' — the ICD-10 catalog is
    // seeded separately by db:seed:icd10); History keeps the surgical row only.
    await db.query(
        `INSERT INTO problems (tenant_id, patient_id, icd10_code, icd10_description, status, chronicity, onset_date, source) VALUES
         ($1,$2,NULL,'Hypertension','active','chronic','2010-06-15','history'), ($1,$2,NULL,'Type 2 diabetes','active','chronic','2014-02-20','history')`,
        [t, p0],
    );
    await db.query(
        `INSERT INTO patient_history (tenant_id, patient_id, category_id, conditions, diagnosis_date, notes) VALUES ($1,$2,$3,'Cholecystectomy','2003-11-05','Uncomplicated')`,
        [t, p0, cat.Surgical],
    );
    await db.query(
        `INSERT INTO lab_orders (tenant_id, patient_id, encounter_id, lab_tests, order_status, priority, ordering_provider_name, office_notes)
         VALUES ($1,$2,$3,'[{"name":"CBC"},{"name":"Basic metabolic panel"}]','Resulted','Routine','Sarah Chen','Admission labs'),
                ($1,$2,$3,'[{"name":"Blood cultures x2"}]','In Progress','STAT','Sarah Chen','Rule out bacteremia')`,
        [t, p0, enc.id],
    );
    await db.query(
        `INSERT INTO patient_documents (tenant_id, patient_id, name, document_type, notes, mime_type, content) VALUES ($1,$2,'Admission summary.txt','Clinical summary','Seed document','text/plain',$3)`,
        [t, p0, Buffer.from('Admission summary (demo document).\nCommunity-acquired pneumonia, admitted to ICU.\n')],
    );

    // --- staffing & scheduling
    await db.query(`UPDATE wards SET care_model = 'ICU' WHERE id = $1`, [wards.ICU]);
    await db.query(`UPDATE wards SET care_model = 'Step-Down' WHERE id = $1`, [wards['2W']]);
    const hash = await bcrypt.hash(password, 10);
    const nurses = [nurse1.id];
    for (const [local, first, last] of [['nurse.lee', 'Jordan', 'Lee'], ['nurse.float', 'Sam', 'Patel']]) {
        nurses.push((await one(`INSERT INTO users (tenant_id,email,username,password_hash,first_name,last_name,role) VALUES ($1,$2,$3,$4,$5,$6,'nurse') RETURNING id`, [t, `${local}@${domain}`, local, hash, first, last])).id);
    }
    await db.query(
        `INSERT INTO staff_profiles (user_id, tenant_id, clinical_role, credentials, certifications, badges, home_ward_id, is_float_pool) VALUES
         ($1,$4,'RN','RN','["ACLS","BLS"]','["ICU Certified"]',$5,false),
         ($2,$4,'RN','RN','["BLS","TNCC"]','[]',$6,false),
         ($3,$4,'RN','RN','["ACLS","BLS","CCRN"]','["ICU Certified"]',null,true)`,
        [nurses[0], nurses[1], nurses[2], t, wards.ICU, wards['3E']],
    );
    for (const [ward, type, min] of [[wards.ICU, 'st-day', 2], [wards.ICU, 'st-night', 2], [wards['3E'], 'st-day', 2]]) {
        await db.query('INSERT INTO staff_coverage_rules (tenant_id, ward_id, shift_type_id, min_staff) VALUES ($1,$2,$3,$4)', [t, ward, type, min]);
    }
    // UTC day boundaries: day 07-19, night 19-07(+1). nurse0: ICU day, nurse1: ICU night, nurse2 (float): 3E day.
    const shiftSql = `INSERT INTO staff_shifts (tenant_id, staff_id, ward_id, shift_type_id, start_at, end_at, status, notes)
                      VALUES ($1,$2,$3,$4,(date_trunc('day', now() AT TIME ZONE 'UTC') + $5::int * interval '1 day' + $6::interval) AT TIME ZONE 'UTC',
                              (date_trunc('day', now() AT TIME ZONE 'UTC') + $5::int * interval '1 day' + $7::interval) AT TIME ZONE 'UTC', $8, $9)`;
    for (let d = -3; d <= 10; d++) {
        await db.query(shiftSql, [t, nurses[0], wards.ICU, 'st-day', d, '7 hours', '19 hours', 'scheduled', null]);
        await db.query(shiftSql, [t, nurses[1], wards.ICU, 'st-night', d, '19 hours', '31 hours', 'scheduled', null]);
        await db.query(shiftSql, [t, nurses[2], wards['3E'], 'st-day', d, '7 hours', '19 hours', 'scheduled', null]);
    }
    await db.query(shiftSql, [t, null, wards.ICU, 'st-day', 0, '7 hours', '19 hours', 'open', 'Coverage needed']);
    await db.query(shiftSql, [t, null, wards['3E'], 'st-night', 1, '19 hours', '31 hours', 'open', 'Coverage needed']);

    // --- radiology
    await db.query(
        `INSERT INTO radiology_orders (tenant_id, patient_id, encounter_id, modality, body_region, laterality, clinical_indication, icd10_codes, priority, ordered_by, ordered_by_name)
         VALUES ($1,$2,$3,'X-Ray','Chest','N/A','Pneumonia follow-up','["J18.9"]','Routine',$4,'Sarah Chen')`,
        [t, p0, enc.id, physician.id],
    );

    // --- RBAC Phase C: one row per demo flow, so every portal and the results inbox show
    // something on first login (plan §3 C6). Guarded on the department roles that produce them
    // existing — `seedRoleUsers` runs before this on a fresh seed; on a re-seed of an
    // already-initialized tenant `seedOpsDemo` returns early above and never reaches here.
    if (labTech) {
        const prelimOrder = (await one(
            `INSERT INTO lab_orders (tenant_id, patient_id, encounter_id, lab_tests, order_status, priority, ordering_provider_name, office_notes, accession_number, specimen_type, collected_at, collected_by)
             VALUES ($1,$2,$3,'[{"name":"Troponin"}]','In Progress','Urgent','Sarah Chen','Chest pain work-up','ACC-DEMO-0001','Blood', now() - interval '20 minutes', $4) RETURNING id`,
            [t, p0, enc.id, labTech.id],
        ));
        // Phase D3: the preliminary Troponin is also a critical value resulted 70 minutes ago, so the
        // first escalation sweep after seeding fires both steps (charge nurse, then attending) and
        // the results inbox / provider worklist show the "Escalated" pill in the demo.
        await db.query(
            `INSERT INTO lab_results (tenant_id, lab_order_id, patient_id, test_name, value_num, unit, ref_low, ref_high, abnormal_flag, is_critical, status, resulted_by, resulted_at)
             VALUES ($1,$2,$3,'Troponin',0.08,'ng/mL',0,0.04,'HH',true,'preliminary',$4, now() - interval '70 minutes')`,
            [t, prelimOrder.id, p0, labTech.id],
        );
    }
    {
        const report = await one(
            `INSERT INTO patient_documents (tenant_id, patient_id, name, document_type, mime_type, content, created_by)
             VALUES ($1,$2,'CT Head report (demo).txt','imaging_report','text/plain',$3,$4) RETURNING id`,
            [t, p1, Buffer.from('CT Head — awaiting radiologist read (demo document).\n'), labTech?.id ?? physician.id],
        );
        await db.query(
            `INSERT INTO radiology_orders (tenant_id, patient_id, encounter_id, modality, body_region, laterality, clinical_indication, icd10_codes, priority, ordered_by, ordered_by_name, status, performed_at, report_document_id)
             VALUES ($1,$2,$3,'CT','Head','N/A','Fall, rule out bleed','["R41.82"]','Urgent',$4,'Sarah Chen','Preliminary', now() - interval '15 minutes', $5)`,
            [t, p1, enc2.id, physician.id, report.id],
        );
    }
    await db.query(
        `INSERT INTO record_requests (tenant_id, patient_id, encounter_id, requested_by, request_type, notes, status)
         VALUES ($1,$2,$3,$4,'outside_records','Prior cardiology records from City General','open')`,
        [t, p0, enc.id, nurse1.id],
    );
    if (pharmacist) {
        const rejMed = await one(
            `INSERT INTO medications (tenant_id, patient_id, encounter_id, name, dose, route, frequency, next_scheduled_time)
             VALUES ($1,$2,$3,'Ketorolac','30 mg','IV','Q6H', now() + interval '2 hours') RETURNING id`,
            [t, p1, enc2.id],
        );
        await db.query(
            `INSERT INTO orders (tenant_id, patient_id, encounter_id, order_type, ref_table, ref_id, ordered_by, verification_status, rejection_reason, verified_by, verified_at)
             VALUES ($1,$2,$3,'medication','medications',$4,$5,'rejected','allergy: NSAID allergy on file',$6, now() - interval '10 minutes')`,
            [t, p1, enc2.id, rejMed.id, physician.id, pharmacist.id],
        );
    }
    return true;
}
