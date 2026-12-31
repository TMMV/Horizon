'use strict';
const path = require('path');
const { pathToFileURL } = require('url');

const APP_URL = pathToFileURL(path.resolve(__dirname, '../../index.html')).href;

// Opens the app with error and network tracking. Any page error fails the test via
// `assertClean`; any request that is not a local file is recorded as a privacy breach.
async function openApp(page, hash = '', opts = {}) {
  const problems = [];
  const external = [];
  page.on('pageerror', e => problems.push(`pageerror: ${e.message}`));
  page.on('console', m => { if (m.type() === 'error') problems.push(`console: ${m.text()}`); });
  page.on('request', r => { if (!/^(file|data|blob):/.test(r.url())) external.push(r.url()); });
  page.on('dialog', d => d.accept());
  // The app opens on Present; most tests start from Goals (the "home" view), so they ask for it.
  const start = hash || (opts.landing ? '' : 'home');
  await page.goto(APP_URL + (opts.setup || opts.quick ? '' : '?nosetup') + (start ? `#${start}` : ''));
  await page.waitForFunction(() => window.__horizon && window.__horizon.model);
  // A first visit opens the quick start; tests of the full guide go straight to that.
  if (opts.setup) await page.evaluate(() => { const d = document.querySelector('#quickDlg'); if (d.open) d.close(); window.__horizon.openSetup(0); });
  return { problems, external };
}

// A top-level tab: 'present', 'home' (Goals), 'advice'; 'finances' and 'scenarios' open those pages (goals have their own, see openGoal).
async function tab(page, name) {
  // Your figures and Scenarios are pages inside the sections now (figures under Present and Goals, Scenarios under Next steps).
  if (name === 'finances' || name === 'scenarios') await page.evaluate(n => window.__horizon.navigate(n === 'finances' ? 'finances/portfolio' : n), name);
  else await page.click(`.tab-list button[data-tab="${name}"]`);
  await page.waitForTimeout(150);
}

// Any page by its address: "finances/income", "goal/<id>", "scenarios"...
async function go(page, route) {
  const [top, sub] = route.split('/');
  if (top === 'finances' && sub) {
    // The pages of figures sit in their section's row of pages (Present or Future).
    await page.evaluate(r => window.__horizon.navigate(r), route);
    await page.waitForTimeout(150);
    return;
  }
  await page.evaluate(r => window.__horizon.navigate(r), route);
  await page.waitForTimeout(150);
}

// Open a goal's own tab from its badge on Home.
async function openGoal(page, text) {
  await tab(page, 'home');
  await page.locator('#ovGoalStrip .goal-tile', { hasText: text }).first().click();
  await page.waitForTimeout(150);
}

// Show a chart's numbers (its Chart/Table switch).
async function asTable(locator) {
  await locator.locator('.chart-tools button:has-text("Table")').first().click();
}

// Wait for the debounced recompute after an edit.
async function settle(page) {
  await page.waitForTimeout(400);
}

// Finances lists show each item as a line; open every one in a section for editing.
async function editAll(page, section) {
  const rows = page.locator(`#sec-${section} .sum-row`);
  for (let i = 0; i < 40 && await rows.count(); i++) { await rows.first().click(); await page.waitForTimeout(20); }
}

// Home portfolio: groups (available now, locked away…) start folded; open them all.
async function openGroups(page) {
  // The portfolio is on Present.
  if (!(await page.locator('#homePortfolio').isVisible())) await tab(page, 'present');
  const rows = page.locator('#homePortfolio .pf-row.access:not(.open)');
  for (let i = 0; i < 8 && await rows.count(); i++) { await rows.first().click(); await page.waitForTimeout(30); }
}

module.exports = { APP_URL, openApp, tab, go, openGoal, asTable, settle, editAll, openGroups };
