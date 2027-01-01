'use strict';
// Everything can be found from the three sections by clicking what is on the page. Nothing here
// jumps to an address: a page whose link is missing, hidden or covered fails.
const { test, expect } = require('@playwright/test');
const { openApp, tab, settle } = require('./helpers');

const visibleRow = (page, id, name) => page.locator(`${id} button:visible, ${id} summary:visible`).filter({ hasText: name }).first();

// Click a card's pencil and choose a page from it.
async function viaPencil(page, section, card, target) {
  await tab(page, section);
  const pen = page.locator(`${card} > .pen-menu > summary`);
  await expect(pen).toBeVisible();
  const box = await pen.boundingBox(), of = await page.locator(card).boundingBox();
  expect(box.width).toBeGreaterThanOrEqual(24);
  expect(box.height).toBeGreaterThanOrEqual(24);
  expect(box.x + box.width).toBeLessThanOrEqual(of.x + of.width + 1);   // inside its card
  await pen.click();
  const link = page.locator(`${card} [data-pen="${target}"]`);
  await expect(link).toBeVisible();
  await link.click();
  await expect(page.locator(`#view-finances .money-page[data-page="${target.split('/')[1]}"]`)).toBeVisible();
}

test.describe('everything is on the page, with nothing hidden', () => {
  test('each page of figures opens from a pencil, its items can be edited and added to, and there is a way back', async ({ page }) => {
    test.setTimeout(120000);
    const t = await openApp(page, '', { landing: true });
    const pages = [
      ['present', '#presentFlow', 'finances/income', { edit: 'income', add: ['+ Salary', '+ Self-employed', '+ Rent', '+ Other income', '+ Defined benefit pension', '+ Annuity'] }],
      ['present', '#presentFlow', 'finances/spending', { edit: 'expenses', add: ['+ Add expense', '+ Add event', 'Spending check-up', 'Future costs'] }],
      ['present', '#presentFlow', 'finances/saving', { add: ['+ Emergency fund', '+ Saving up for a cost', '+ Yearly budget'] }],
      ['present', '#homePortfolio', 'finances/portfolio', { edit: 'accounts', add: ['Update balances', 'Yearly review', '+ Add an account'] }],
      ['present', '#homePortfolio', 'finances/history', { add: ['Start yearly review', 'Save a snapshot'] }],
      ['home', '#homeChartCard', 'finances/assumptions', { add: ['Use suggested values', 'More options'] }],
      ['home', '#homeChartCard', 'finances/cashflow', {}],
    ];
    for (const [section, card, target, has] of pages) {
      await viaPencil(page, section, card, target);
      for (const name of has.add || []) await expect(visibleRow(page, '#view-finances', name), `${target}: ${name}`).toBeVisible();
      if (has.edit) {
        const list = { income: 'income', expenses: 'expenses', accounts: 'accounts' }[has.edit];
        const ids = await page.evaluate(k => window.__horizon.ws.scenarios[0].plan[k].map(x => x.id), list);
        expect(ids.length).toBeGreaterThan(0);
        for (const id of ids) await expect(page.locator(`#view-finances .sum-row[data-item="${id}"]`), `${target}: a line to edit for each item`).toBeVisible();
        await page.locator(`#view-finances .sum-row[data-item="${ids[0]}"]`).click();
        await expect(page.locator('#view-finances .money-page:not([hidden]) input[type="text"]:visible').first()).toBeEditable();
      }
      const back = page.locator('#backLink');
      await expect(back).toBeVisible();
      await back.click();
      await expect(page.locator(`#view-${section}`)).toBeVisible();
    }
    expect(t.problems).toEqual([]);
  });

  test('goals, scenarios, every guide, the year-by-year plan and the Data menu open from what is on screen', async ({ page }) => {
    test.setTimeout(120000);
    const t = await openApp(page, '', { landing: true });
    // Goals: each has a card that opens it, and one can be added.
    await tab(page, 'home');
    const n = await page.evaluate(() => window.__horizon.ws.scenarios[0].plan.goals.length);
    await expect(page.locator('#ovGoalStrip .goal-tile:visible')).toHaveCount(n);
    for (let i = 0; i < n; i++) {
      await page.locator('#ovGoalStrip .goal-tile').nth(i).click();
      await expect(page.locator('#view-goal')).toBeVisible();
      await tab(page, 'home');
    }
    await page.click('#ovAddGoal');
    await expect(page.locator('#goalWiz')).toBeVisible();
    await page.click('#gwClose');
    // Next steps: Scenarios and every guide.
    await tab(page, 'advice');
    await page.click('#adviceScenOpen');
    await expect(page.locator('#dupScenario')).toBeVisible();
    await page.click('#backLink');
    const guides = ['spending', 'life', 'retire-plan', 'retire', 'saving', 'tax', 'questions', 'estate', 'protection', 'review'];
    for (const id of guides) {
      await tab(page, 'advice');
      const tile = page.locator(`#ovGuides [data-guide="${id}"]`);
      if (!(await tile.isVisible())) await page.locator('#view-advice summary', { hasText: 'All guides' }).click();
      await tile.click();
      if (id === 'saving') await expect(page.locator('#view-finances .money-page[data-page="saving"]')).toBeVisible();
      else {
        await expect(page.locator('dialog[open]'), id).toBeVisible();
        await page.locator('dialog[open] button[aria-label="Close"]').click();
        await expect(page.locator('dialog[open]')).toHaveCount(0);
      }
    }
    // The header: the plan year by year, reminders, and saving or opening a file.
    await page.click('#tabDossier');
    await expect(page.locator('#docPrint')).toBeVisible();
    await page.click('#docClose');
    await page.locator('#notifyMenu > summary').click();
    await expect(page.locator('#notifyPop')).toBeVisible();
    await page.keyboard.press('Escape');
    await page.locator('#dataMenu > summary').click();
    for (const id of ['#exportBtn', '#importBtn', '#quickBtn', '#setupBtn', '#blankBtn', '#resetBtn']) await expect(page.locator(id)).toBeVisible();
    expect(t.problems).toEqual([]);
  });
});

test.describe('set aside for this year', () => {
  const box = (page, name) => page.locator('#presentYear [data-pot]').filter({ has: page.locator('h3, h4', { hasText: name }) });
  const pounds = async l => +(await l.locator('.pot-big strong').textContent()).replace(/[^0-9]/g, '');
  const add = async (page, name, amount, from) => {
    await page.click('#potAdd');
    await page.getByLabel('What are you saving for?').fill(name);
    // A new projection redraws the page: what was typed stays, and so does the cursor.
    await page.evaluate(() => window.__horizon.refresh && window.__horizon.refresh());
    await settle(page);
    await expect(page.getByLabel('What are you saving for?')).toHaveValue(name);
    await expect(page.getByLabel('What are you saving for?')).toBeFocused();
    await page.getByLabel('How much').fill(amount);
    if (from) await page.getByLabel('Where does the money come from?').selectOption(from);
    await page.locator('#potNew').getByRole('button', { name: 'Add it' }).click();
    await settle(page);
  };

  test('a box for each holiday: saved so far, marked as done with one rough total, and the rest goes to the next', async ({ page }) => {
    const t = await openApp(page, '', { landing: true });
    const net = () => page.evaluate(() => window.__horizon.model.proj.rows[10].netWorth);
    const before = await net();
    await expect(box(page, 'Holidays')).toContainText('of £8,000');
    const saved = await pounds(box(page, 'Holidays'));
    expect(saved).toBeGreaterThanOrEqual(0);
    await add(page, 'Coast', '1500');
    await add(page, 'Lakes', '6,500');
    // All shared out: a box for each, and none for the whole.
    await expect(page.locator('#presentYear [data-pot]')).toHaveCount(2);
    expect(Math.abs(await pounds(box(page, 'Coast')) + await pounds(box(page, 'Lakes')) - saved)).toBeLessThanOrEqual(1);
    await expect(page.locator('#presentYear .pot-group')).toHaveCount(1);
    await expect(page.locator('#presentYear .pot-group .pot-all')).toContainText('of £8,000');
    // ISAs and the mortgage beside them, each with its way to the figures.
    await expect(page.locator('#presentYear [data-far="isa"]')).toContainText('Into ISAs');
    await expect(page.locator('#presentYear [data-far="debt"]')).toContainText('still to pay');
    await page.getByRole('button', { name: 'Edit Into ISAs' }).click();
    await expect(page).toHaveURL(/finances\/saving/);
    await page.goBack();
    // Done, for less than its budget.
    const edit = () => page.getByRole('button', { name: 'Edit Holidays' }).click();
    const save = () => page.locator('#potEdit').getByRole('button', { name: 'Save' }).click();
    await expect(page.locator('#presentYear .pot-group .pot-ic')).toHaveCount(1);   // one pencil for all of them
    await edit();
    await page.getByLabel('Coast: done').check();
    await page.getByLabel('Coast: spent so far').fill('');
    await save();
    await expect(page.locator('#potEdit').getByRole('alert')).toContainText('roughly what Coast cost');
    await page.getByLabel('Coast: spent so far').fill('1100');
    await page.keyboard.press('Enter');
    await expect(page.locator('#toast')).toContainText('£400 left over goes to Lakes');
    await expect(box(page, 'Coast')).toHaveClass(/done/);
    await expect(box(page, 'Coast')).toContainText('£1,100 spent');
    await expect(box(page, 'Coast').locator('.pot-tick')).toBeVisible();
    await expect(page.locator('#presentYear .pot-dot')).toHaveCount(2);
    await expect(box(page, 'Coast')).toContainText('£400 under');
    await expect(box(page, 'Lakes')).toContainText('+£400 from the last one');
    await expect(box(page, 'Lakes')).toContainText('of £6,900');
    await expect(page.locator('#presentYear .pot-all')).toContainText('of £8,000');
    await expect(page.locator('#presentYear [data-pot]').first()).toHaveClass(/done/);
    expect(await net()).toBe(before);
    // Kept after closing the page; changed; undone.
    await page.reload();
    await page.waitForFunction(() => window.__horizon && window.__horizon.model);
    await edit();
    await page.getByLabel('Coast: name').fill('Seaside');
    await page.getByLabel('Coast: spent so far').fill('1,650');
    await save();
    await expect(box(page, 'Seaside')).toContainText('£150 over');
    await expect(box(page, 'Lakes')).toContainText('of £6,350');
    await page.locator('#toast button', { hasText: 'Undo' }).click();
    await expect(box(page, 'Coast')).toContainText('£1,100 spent');
    // Too much for the year: it says so. Removed: the rest is there to plan again.
    await edit();
    await page.getByRole('button', { name: '+ Add another' }).click();
    await page.getByLabel('New one: name').fill('City');
    await page.getByLabel('New one: budget').fill('900');
    await save();
    await expect(page.locator('#presentYear .warn-hint')).toContainText('£900 more than the £8,000');
    await edit();
    await page.getByRole('button', { name: 'Remove Lakes' }).click();
    await save();
    await expect(box(page, 'Lakes')).toHaveCount(0);
    await expect(box(page, 'Not planned yet')).toHaveCount(1);
    await edit();
    await page.getByLabel('Budget for the year').fill('6000');
    await save();
    await settle(page);
    await expect(page.locator('#presentYear .pot-all')).toContainText('of £6,000');
    await page.locator('#toast button', { hasText: 'Undo' }).click();
    await settle(page);
    await expect(page.locator('#presentYear .pot-all')).toContainText('of £8,000');
    expect(t.problems).toEqual([]);
    expect(t.external).toEqual([]);
  });

  test('something new to save for is added on top, or taken out of a monthly figure it was inside', async ({ page }) => {
    const t = await openApp(page, '', { landing: true });
    const yearly = () => page.evaluate(() => window.__horizon.ws.scenarios[0].plan.expenses.reduce((a, e) => a + e.amount * (e.freq === 'month' ? 12 : 1), 0));
    const before = await yearly();
    await add(page, 'Christmas', '1200', { label: 'Every year, already inside “Everything else” (£1,900 a month)' });
    await expect(box(page, 'Christmas')).toContainText('of £1,200');
    expect(Math.abs(await yearly() - before)).toBeLessThan(0.5);
    await add(page, 'Car service', '400', { label: 'New: every year, on top of what the plan spends' });
    expect(Math.abs(await yearly() - before - 400)).toBeLessThan(0.5);
    await page.locator('#toast button', { hasText: 'Undo' }).click();
    await settle(page);
    await expect(box(page, 'Car service')).toHaveCount(0);
    // Its yearly amount changes from its own box.
    await box(page, 'Christmas').getByRole('button', { name: 'Edit Christmas' }).click();
    await page.getByLabel('Budget').fill('1000');
    await page.locator('#potEdit').getByRole('button', { name: 'Save' }).click();
    await settle(page);
    await expect(box(page, 'Christmas')).toContainText('of £1,000');
    expect(Math.abs(await yearly() - before + 200)).toBeLessThan(0.5);
    expect(t.problems).toEqual([]);
  });
});

test('under the diagram: the 50/30/20 rule, what counts as what can be switched, and money put aside is striped', async ({ page }) => {
  const t = await openApp(page, '', { landing: true });
  const pct = id => page.locator(`#flowRule [data-rule="${id}"] b`).textContent().then(x => +x.replace('%', ''));
  const all = async () => [await pct('need'), await pct('fun'), await pct('save')];
  const first = await all();
  expect(first.reduce((a, b) => a + b)).toBe(100);
  await expect(page.locator('#presentFlow .sk-link.sk-aside')).toHaveCount(1);   // Holidays
  // One big line hides the split: it says so until it is switched.
  await expect(page.locator('#ruleVague')).toContainText('Everything else');
  await page.getByRole('button', { name: 'Edit what counts as what' }).click();
  await page.locator('#ruleItems').getByRole('group', { name: 'Everything else counts as' }).getByRole('button', { name: 'Fun' }).click();
  await expect(page.locator('#ruleVague')).toHaveCount(0);
  const second = await all();
  expect(second[1]).toBeGreaterThan(first[1]);
  expect(second[2]).toBe(first[2]);
  // The whole mortgage payment is a need, unless only the interest is asked for.
  await page.locator('#ruleEquity').check();
  const third = await all();
  expect(third[0]).toBeLessThan(second[0]);
  expect(third[2]).toBeGreaterThan(second[2]);
  // Kept after closing the page, and shown under the table too.
  await page.reload();
  await page.waitForFunction(() => window.__horizon && window.__horizon.model);
  expect(await all()).toEqual(third);
  await page.locator('#presentFlow [data-flow-table="true"]').click();
  await expect(page.locator('#flowRule')).toBeVisible();
  expect(t.problems).toEqual([]);
  expect(t.external).toEqual([]);
});

test('the ISA box tells saving apart from money only kept there for a later cost', async ({ page }) => {
  const t = await openApp(page, '', { landing: true });
  await page.evaluate(() => {
    const ws = JSON.parse(localStorage.getItem('horizon-uk-v3')) || window.__horizon.ws;
    const plan = ws.scenarios.find(s => s.id === ws.activeId).plan;
    // Four months into the plan year, whatever today is.
    const d = new Date(); d.setMonth(d.getMonth() - 4);
    plan.asOf = d.toISOString().slice(0, 10);
    plan.startYear = d.getFullYear();
    plan.reserves = [...(plan.reserves || []), { id: 'car', name: 'New car', kind: 'saving', accountId: plan.accounts.find(a => a.type === 'isa').id, eventName: 'Replace car', saved: 0 }];
    localStorage.setItem('horizon-uk-v3', JSON.stringify(ws));
  });
  await page.reload();
  await page.waitForFunction(() => window.__horizon && window.__horizon.model);
  const isa = page.locator('#presentYear [data-far="isa"]');
  await expect(isa.locator('.pot-split li')).toHaveCount(2);
  await expect(isa.locator('.pot-split')).toContainText('Set aside');
  await expect(isa.locator('.pot-split [title*="New car"]')).toHaveCount(1);
  await expect(isa).toContainText('a month each');
  const n = async l => +(await l.textContent()).replace(/[^0-9]/g, '');
  const total = await n(isa.locator('.pot-big strong'));
  const parts = isa.locator('.pot-split strong');
  expect(total).toBeGreaterThan(0);
  expect(Math.abs(await n(parts.nth(0)) + await n(parts.nth(1)) - total)).toBeLessThanOrEqual(1);
  expect(t.problems).toEqual([]);
});

test('the year is said once: its dates are written out elsewhere only when asked for', async ({ page }) => {
  const t = await openApp(page, '', { landing: true });
  await expect(page.locator('#yearTitle')).toHaveText('This year so far');
  await page.evaluate(() => window.__horizon.navigate('finances/portfolio'));
  const said = page.getByLabel('My year runs September to September');
  await expect(said).toBeChecked();
  await said.uncheck();
  await expect(page.locator('#yearSaid')).not.toBeChecked();
  await page.click('#tabDossier');
  await expect(page.locator('#docBody .doc-year h2 small').first()).toContainText(/1 Sept? \d{4} to 31 Aug \d{4}/, { timeout: 20000 });
  await page.reload();   // kept
  await page.waitForFunction(() => window.__horizon && window.__horizon.model);
  await page.evaluate(() => window.__horizon.navigate('present'));
  await expect(page.locator('#yearTitle')).toContainText(/since 1 Sept? \d{4}/);
  expect(t.problems).toEqual([]);
});
