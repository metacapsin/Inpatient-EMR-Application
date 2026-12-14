#!/usr/bin/env node
/**
 * Headless role walk (RBAC Phase D5, plan §3 D5): logs in as every seed user through the real login
 * page, captures each landing page, then the Phase C/D screens, into
 * docs/healthcare-audit/rbac/screenshots/. Uses puppeteer-core against the installed Chrome — no
 * bundled browser download.
 *
 *   node scripts/role-walk.mjs                 # frontend http://localhost:5173, password from backend/.env
 *   BASE_URL=http://localhost:5273 node scripts/role-walk.mjs
 *   CHROME=/usr/bin/chromium node scripts/role-walk.mjs
 *   ONLY=nurse,admin node scripts/role-walk.mjs  # subset of roles
 *
 * Seed users: admin@<domain> plus one per role (backend/src/db/seedOps.js ROLE_DEMO_USERS); every
 * demo user shares SEED_ADMIN_PASSWORD. The script never prints the password. Exit code 1 if any
 * login failed, a landing page did not render its <h1>, or a request from a landing page returned 403.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(root, 'docs', 'healthcare-audit', 'rbac', 'screenshots');
const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const CHROME = process.env.CHROME || '/usr/bin/google-chrome';

function readEnv(name) {
    if (process.env[name]) return process.env[name];
    const envFile = path.join(root, 'backend', '.env');
    if (!fs.existsSync(envFile)) return '';
    const line = fs.readFileSync(envFile, 'utf8').split('\n').find((l) => l.startsWith(`${name}=`));
    return line ? line.slice(name.length + 1).trim() : '';
}
const adminEmail = readEnv('SEED_ADMIN_EMAIL') || 'admin@example.com';
const password = readEnv('SEED_ADMIN_PASSWORD');
if (!password) {
    console.error('SEED_ADMIN_PASSWORD not set (backend/.env or the environment).');
    process.exit(1);
}
const domain = adminEmail.split('@')[1];

/** role -> [email local part, landing route]. Mirrors ROLE_HOME in backend/src/lib/permissions.js. */
const ROLES = [
    ['admin', adminEmail.split('@')[0], '/app/dashboard'],
    ['physician', 'physician', '/app/worklist/provider'],
    ['nurse', 'nurse', '/app/worklist/nursing'],
    ['charge_nurse', 'charge', '/app/worklist/nursing'],
    ['pharmacist', 'pharmacist', '/app/pharmacy/queue'],
    ['lab_tech', 'lab', '/app/lab/worklist'],
    ['radiology_tech', 'radiology', '/app/imaging/worklist'],
    ['him', 'him', '/app/him/queue'],
    ['staff', 'registration', '/app/front-desk'],
    ['bed_manager', 'beds', '/app/bed-board'],
    ['billing', 'billing', '/app/billing/denials'],
    ['evs', 'evs', '/app/operations/evs-queue'],
    ['quality', 'quality', '/app/quality/infection-dashboard'],
];

/** Extra screens per role (Phase C/D): [file suffix, path, optional selector to click/wait]. */
const EXTRA = {
    admin: [
        ['roles-permissions', '/app/settings?tab=roles', { wait: '#settings-roles input[type=checkbox]' }],
        ['audit-denied', '/app/settings?tab=auditTrail', { click: 'button[aria-pressed]', wait: 'table' }],
        ['users-departments', '/app/settings?tab=users', { wait: '#settings-users table' }],
    ],
    physician: [['results-inbox', '/app/worklist/results', { wait: 'h1' }]],
    nurse: [
        ['results-inbox', '/app/worklist/results', { wait: 'h1' }],
        ['documents', null, { facesheet: 'documents', wait: 'h1, h2' }],
    ],
    charge_nurse: [['unit-switch', '/app/worklist/nursing', { wait: 'select[aria-label="Unit"]' }]],
    pharmacist: [['rejected-tab', '/app/pharmacy/queue', { clickText: 'Rejected', wait: 'table' }]],
    him: [['requests-tab', '/app/him/queue', { clickText: 'Requests', wait: 'table' }]],
};

const only = (process.env.ONLY || '').split(',').map((s) => s.trim()).filter(Boolean);
const failures = [];

async function login(page, email) {
    await page.goto(`${BASE}/login`, { waitUntil: 'networkidle2' });
    await page.waitForSelector('input[type=email]', { timeout: 15000 });
    await page.type('input[type=email]', email);
    await page.type('input[type=password]', password);
    await Promise.all([page.waitForNavigation({ waitUntil: 'networkidle2', timeout: 30000 }).catch(() => {}), page.click('button[type=submit]')]);
    await page.waitForFunction(() => !location.pathname.startsWith('/login'), { timeout: 30000 });
}

async function capture(page, file, opts = {}) {
    if (opts.clickText) {
        await page.evaluate((text) => {
            const el = [...document.querySelectorAll('button, a')].find((e) => (e.textContent || '').trim().startsWith(text));
            el?.click();
        }, opts.clickText);
    } else if (opts.click) {
        await page.$(opts.click).then((el) => el?.click()).catch(() => {});
    }
    if (opts.wait) await page.waitForSelector(opts.wait, { timeout: 15000 }).catch(() => {});
    await new Promise((r) => setTimeout(r, 800));
    await page.screenshot({ path: path.join(outDir, file), fullPage: false });
    console.log(`  saved ${file}`);
}

const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox', '--disable-gpu'] });
fs.mkdirSync(outDir, { recursive: true });
try {
    for (const [role, local, landing] of ROLES) {
        if (only.length && !only.includes(role)) continue;
        const context = await browser.createBrowserContext();
        const page = await context.newPage();
        await page.setViewport({ width: 1440, height: 900 });
        const forbidden = [];
        page.on('response', (res) => { if (res.status() === 403) forbidden.push(res.url()); });
        const email = `${local}@${domain}`;
        process.stdout.write(`${role} (${email}) `);
        try {
            await login(page, email);
            const url = new URL(page.url());
            if (url.pathname !== landing) failures.push(`${role}: landed on ${url.pathname}, expected ${landing}`);
            await page.waitForSelector('h1', { timeout: 15000 }).catch(() => failures.push(`${role}: landing page rendered no <h1>`));
            await new Promise((r) => setTimeout(r, 1200));
            await page.screenshot({ path: path.join(outDir, `${role}.png`) });
            console.log(`-> ${url.pathname}`);
            if (forbidden.length) failures.push(`${role}: 403 from landing page: ${forbidden.join(', ')}`);
            for (const [suffix, route, opts] of EXTRA[role] ?? []) {
                let target = route;
                if (opts.facesheet) {
                    // The first chart link on the patient list (the API lives on another origin, so
                    // the page's own links are the reliable way to find a patient id headlessly).
                    await page.goto(`${BASE}/app/patients/list`, { waitUntil: 'networkidle2' }).catch(() => {});
                    await page.waitForSelector('a[href*="/app/facesheet/"]', { timeout: 15000 }).catch(() => {});
                    const pid = await page.evaluate(() => {
                        const a = document.querySelector('a[href*="/app/facesheet/"]');
                        const m = a && /\/app\/facesheet\/([^/?#]+)/.exec(a.getAttribute('href') || '');
                        return m ? m[1] : null;
                    });
                    if (!pid) { console.log(`  skip ${suffix}: no chart link on the patient list`); continue; }
                    target = `/app/facesheet/${pid}/${opts.facesheet}`;
                }
                await page.goto(`${BASE}${target}`, { waitUntil: 'networkidle2' }).catch(() => {});
                await capture(page, `${role}-${suffix}.png`, opts);
            }
        } catch (e) {
            failures.push(`${role}: ${e.message}`);
            console.log(`FAILED: ${e.message}`);
        } finally {
            await context.close();
        }
    }
} finally {
    await browser.close();
}
if (failures.length) {
    console.error('\nRole walk failures:');
    for (const f of failures) console.error(`  - ${f}`);
    process.exit(1);
}
console.log('\nRole walk complete: every seed user landed on its portal.');
