'use strict';

// Present: where this month's money goes, as a flow diagram. Every pound that comes in must end
// up somewhere, and the figures must be the projection's own.

const test = require('node:test');
const assert = require('node:assert/strict');
const E = require('../../src/engine');
const S = require('../../src/sankey');
const Q = require('../../src/quick-start');

const near = (a, b, tol = 1) => assert.ok(Math.abs(a - b) <= tol, `${a} is not within ${tol} of ${b}`);
const flowIn = (f, id) => f.links.filter(l => l.target === id).reduce((a, l) => a + l.value, 0);
const flowOut = (f, id) => f.links.filter(l => l.source === id).reduce((a, l) => a + l.value, 0);

function balanced(plan) {
  const proj = E.project(plan);
  const f = S.flows(plan, proj, E);
  const r = proj.rows[0];
  // Every node passes on what reaches it, except where money ends (tax, pensions, the detail).
  for (const n of f.nodes) {
    if (n.col === 0) { near(flowOut(f, n.id), n.value); continue; }
    if (n.end) { near(flowIn(f, n.id), n.value); continue; }
    near(flowIn(f, n.id), flowOut(f, n.id));
  }
  const T = f.totals;
  near(T.coming, T.tax + T.pension + T.takeHome);
  near(T.takeHome, T.spending + T.mortgage + T.saved);
  // Rent with a flat rate of its own comes in as what arrives, so that part is not in the tax box.
  near(T.tax + T.flatOff, r.taxes - (r.withdrawTax || 0));
  near(T.saved, r.toIsa + (r.toLisa || 0) + r.toGia + r.toCash + r.overpay + (r.toPension || 0) + (r.sharesKept || 0) + (r.hiDebtPay || 0), 2);
  return { f, proj };
}

test('the example household: pay and rent in, tax and pensions off, take-home out to spending, the mortgage and saving', () => {
  const plan = E.normalizePlan(E.defaultPlan());
  const { f, proj } = balanced(plan);
  const ids = f.nodes.map(n => n.id);
  for (const id of ['takehome', 'tax', 'spending', 'mortgage', 'saving']) assert.ok(ids.includes(id), id);
  // Pay is before tax, salary sacrifice included: the projection's earnings.
  const pay = f.nodes.filter(n => n.col === 0 && /^(pay|net|self)-/.test(n.id)).reduce((a, n) => a + n.value, 0);
  near(pay, proj.rows[0].earnings);
  // Pay typed in as take-home goes straight to the take-home, with no tax taken off it.
  const net = f.nodes.find(n => n.id.startsWith('net-'));
  assert.ok(net && net.label.endsWith('take-home pay'));
  assert.deepEqual(f.links.filter(l => l.source === net.id).map(l => l.target), ['takehome']);
  const flat = plan.income.find(i => i.tax === 'flat');
  assert.deepEqual(f.links.filter(l => l.source === `inc-${flat.id}`).map(l => l.target), ['takehome']);
  near(f.nodes.find(n => n.id === `inc-${flat.id}`).value, E.incomeAfterCosts(flat, plan, 0) * (1 - flat.taxRate / 100));
  // The mortgage splits into interest and what is paid off.
  near(flowOut(f, 'mortgage'), f.totals.mortgage);
  assert.ok(ids.includes('interest') && ids.includes('repaid'));
});

test('pensions from pay are one box per person, and every cost has its own box', () => {
  const plan = E.normalizePlan(E.defaultPlan());
  // Alex's pension comes out of Alex's pay (Sam's pay is typed in as take-home, its pension already off).
  const { f } = balanced(plan);
  const pens = f.nodes.filter(n => n.pension);
  assert.ok(pens.length >= 1);
  for (const n of pens) {
    assert.match(n.id, /^pension-/);
    assert.match(n.label, /’s pension$/);
  }
  near(pens.reduce((a, n) => a + n.value, 0), f.totals.pension);
  // No "Smaller costs": each spending item is listed (under 40 of them).
  const costs = f.nodes.filter(n => n.id.startsWith('sp-'));
  assert.ok(!costs.some(n => n.label === 'Smaller costs'));
  assert.equal(costs.length, plan.expenses.filter(e => E.isActive(e, plan, 0) && E.streamAt(e, plan, 0) > 0.5).length);
  // A couple both paying in from pay: one pension box each, named, out of their own pay.
  const a = Q.blank('scotland');
  a.partner = true;
  Object.assign(a.people[0], { name: 'Ann', age: 40, pay: 'salary', amount: 55000, workPension: 'yes', eePct: 5, erPct: 3, pot: 10000 });
  Object.assign(a.people[1], { name: 'Bob', age: 41, pay: 'salary', amount: 40000, workPension: 'yes', eePct: 5, erPct: 3, pot: 10000 });
  Object.assign(a, { cash: 5000, home: 'rent', rent: 900, spending: 2000 });
  const couple = E.normalizePlan(Q.build(a, { startYear: 2026, asOf: '2026-11-13' }));
  const { f: g } = balanced(couple);
  const two = g.nodes.filter(n => n.pension).map(n => n.label).sort();
  assert.deepEqual(two, ['Ann’s pension', 'Bob’s pension']);
  for (const x of couple.household.people) assert.deepEqual(g.links.filter(l => l.target === `pension-${x.id}`).map(l => l.source), [`pay-${x.id}`]);
  // A diagram with many boxes in a column gets taller so each label has room.
  assert.equal(S.autoHeight({ nodes: Array.from({ length: 30 }, (_, i) => ({ col: 3, id: String(i) })) }, 470, 24), 30 * 24 + 16);
  assert.equal(S.autoHeight({ nodes: [{ col: 0 }] }, 470, 24), 470);
});

test('a single renter with no mortgage, and a household drawing on savings', () => {
  const a = Q.blank('scotland');
  Object.assign(a.people[0], { name: '', age: 27, pay: 'takehome', amount: 1850, workPension: 'unsure', pot: 2000 });
  Object.assign(a, { cash: 1400, home: 'rent', rent: 475, spending: 1000 });
  const { f } = balanced(E.normalizePlan(Q.build(a, { startYear: 2026, asOf: '2026-11-13' })));
  assert.ok(!f.nodes.some(n => n.id === 'mortgage'));
  assert.ok(f.nodes.some(n => n.label === 'Take-home pay' || n.label === 'Pay'), 'one person: no name');
  // Spending more than comes in: the gap is taken from savings, shown as coming in.
  const tight = E.clonePlan(E.normalizePlan(E.defaultPlan()));
  tight.expenses.push({ id: 'big', name: 'Big costs', amount: 9000, freq: 'month', inflationLinked: true, growth: 0, startRef: 'now', endRef: 'end' });
  const { f: g } = balanced(E.normalizePlan(tight));
  assert.ok(g.nodes.some(n => n.id === 'from-savings'));
});

test('small costs are folded together, so every label has room', () => {
  const items = [{ label: 'A', value: 500 }, { label: 'B', value: 300 }, { label: 'C', value: 10 }, { label: 'D', value: 5 }];
  const out = S.fold(items, 1000, 0.05, 7, 'Smaller costs');
  assert.deepEqual(out.map(x => x.label), ['A', 'B', 'Smaller costs']);
  near(out[2].value, 15);
});

test('the picture: one band per flow, every node labelled with its amount', () => {
  const plan = E.normalizePlan(E.defaultPlan());
  const f = S.flows(plan, E.project(plan), E);
  const svg = S.svg(f, { fmt: v => `£${Math.round(v / 12)}` });
  assert.equal((svg.match(/class="sk-link[ "]/g) || []).length, f.links.length);
  for (const n of f.nodes) assert.ok(svg.includes(n.label.replace(/&/g, '&amp;')), n.label);
  assert.ok(svg.startsWith('<svg') && svg.endsWith('</svg>'));
});

test('as things stand now: income that starts later this year is left out, and so is the saving it funds', () => {
  const plan = E.defaultWorkspace().scenarios[0].plan;
  const now = new Date(E.todayISO() + 'T00:00:00');
  // Figures as at today; a benefit from four months on, paid for most of this plan year.
  plan.asOf = E.todayISO();
  plan.startYear = now.getFullYear();
  const start = new Date(now.getFullYear(), now.getMonth() + 4, 1);
  plan.income.push({ id: 'cb', name: 'Child Benefit', kind: 'other', owner: 'p1', tax: 'none', amount: 1200, freq: 'year', startRef: 'year', fromYear: start.getFullYear(), fromMonth: start.getMonth() + 1, endRef: 'end' });
  const norm = E.normalizeWorkspace({ version: 3, scenarios: [{ id: 's', name: 'x', plan }], activeId: 's' }).scenarios[0].plan;
  const proj = E.project(norm);
  const avg = S.flows(norm, proj, E), now0 = S.flows(norm, proj, E, { now: true });
  const cb = avg.nodes.find(n => n.label.startsWith('Child Benefit'));
  assert.ok(cb, 'the year’s average shows it');
  assert.match(cb.label, /, from [A-Z][a-z]{2}$/);
  near(cb.full, 1200, 2);
  assert.ok(!now0.nodes.some(n => n.label.startsWith('Child Benefit')), 'now: not shown until it starts');
  assert.equal(now0.totals.notYet.length, 1);
  near(now0.totals.notYet[0].value, cb.value);
  near(avg.totals.saved - now0.totals.saved, cb.value, 1);
  near(avg.totals.spending, now0.totals.spending);
  near(now0.totals.takeHome, now0.totals.spending + now0.totals.mortgage + now0.totals.saved);
});

test('a fixed rate that ends in a given month: the new rate applies from the plan year nearest it', () => {
  const ws = E.defaultWorkspace();
  const plan = ws.scenarios[0].plan;
  plan.asOf = `${plan.startYear}-09-01`;
  const debt = plan.accounts.find(a => a.type === 'debt');
  Object.assign(debt, { fixedUntil: plan.startYear + 1, rateAfterFix: debt.rate + 3 });
  const run = m => { debt.fixedMonth = m; const p = E.normalizeWorkspace(JSON.parse(JSON.stringify(ws))).scenarios[0].plan; return E.project(p).rows.map(r => Math.round(r.debtInterest || 0)); };
  const yearOnly = run(0), sept = run(9);
  // "Until next year" alone: the new rate from the year after; "until September next year" with
  // plan years from September: from next year's plan year, a year sooner.
  assert.ok(sept[1] > yearOnly[1] + 100, `${sept[1]} vs ${yearOnly[1]}`);
  near(sept[0], yearOnly[0]);
});

test('money put aside is marked, and what is kept in an ISA for a planned cost is split from the rest', () => {
  const plan = E.clonePlan(E.normalizePlan(E.defaultPlan()));
  const isa = plan.accounts.find(a => a.type === 'isa');
  const before = S.flows(plan, E.project(plan), E);
  assert.ok(before.nodes.find(n => n.label === 'Holidays').aside);
  assert.ok(!before.nodes.find(n => n.label === 'Groceries').aside);
  assert.deepEqual(before.totals.split, []);
  // Yearly costs are listed after the monthly ones.
  const costs = before.nodes.filter(n => n.id.startsWith('sp-'));
  assert.equal(costs[costs.length - 1].label, 'Holidays');
  plan.reserves.push({ id: 'car', name: 'New car fund', kind: 'saving', accountId: isa.id, eventName: 'Replace car', saved: 0 });
  const p = E.normalizePlan(plan), proj = E.project(p);
  const f = S.flows(p, proj, E);
  const pot = f.nodes.find(n => n.id === 'sv-pot-car');
  assert.equal(pot.label, 'New car fund, in the ISA');
  assert.ok(pot.aside);
  const into = E.reservesAt(p, 0).find(r => r.id === 'car').perYear;
  near(pot.value, Math.min(into, proj.rows[0].toIsa));
  const rest = f.nodes.find(n => n.id === 'sv-isa');
  near(pot.value + (rest ? rest.value : 0), proj.rows[0].toIsa);
  near(f.totals.saved, flowIn(f, 'saving'));
  // Striped, with ids of its own for each picture on the page.
  const svg = S.svg(f, { uid: 'one' });
  assert.ok(svg.includes('<pattern id="one-stripe-0"') && svg.includes('url(#one-stripe-0)'));
});

test('the 50/30/20 rule: every pound counts once, and pensions are saving on both sides', () => {
  const plan = E.normalizePlan(E.defaultPlan());
  const f = S.flows(plan, E.project(plan), E);
  const r = S.rule(f);
  const part = id => r.parts.find(x => x.id === id);
  near(r.base, f.totals.takeHome + f.totals.pension);
  near(r.parts.reduce((a, x) => a + x.value, 0), r.base);
  const paid = f.nodes.find(n => n.id === 'repaid').value;
  near(part('save').value, f.totals.saved + f.totals.pension);
  assert.equal(r.parts.reduce((a, x) => a + x.pct, 0), 100);
  assert.deepEqual(part('fun').items.map(x => x.label), ['Holidays']);
  // The whole mortgage payment is a need, as the rule has it; only its interest when asked.
  assert.ok(['Mortgage interest', 'Mortgage paid off'].every(l => part('need').items.some(x => x.label === l)));
  const own = S.rule(f, { equity: true });
  near(own.parts[2].value, part('save').value + paid);
  near(own.parts[0].value, part('need').value - paid);
  // One big line called "Everything else" is pointed out, until it is switched by hand.
  assert.equal(r.vague.label, 'Everything else');
  const moved = S.rule(f, { kinds: { 'everything else': 'fun' } });
  assert.equal(moved.vague, null);
  assert.ok(moved.parts[1].items.some(x => x.label === 'Everything else'));
  for (const [name, kind] of [['Eating out & coffee', 'fun'], ['Travel insurance', 'need'], ['Bus, train & taxis', 'need'], ['Birthdays, Christmas & gifts', 'fun'], ['School clubs', 'need'], ['Rent', 'need']]) assert.equal(S.kindOf(name), kind, name);
  // No one is paid any more: the rule does not apply.
  assert.equal(S.rule({ ...f, nodes: f.nodes.filter(n => n.col !== 0) }), null);
});
