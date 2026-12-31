'use strict';
const test = require('node:test');
const assert = require('node:assert');
const E = require('../../src/engine');
const P = require('../../src/pots');
const RV = require('../../src/review');

function household() {
  const plan = E.defaultPlan(2026);   // figures as at 1 September 2026
  const isa = plan.accounts.find(a => a.type === 'isa'), cash = plan.accounts.find(a => a.type === 'cash');
  const hol = plan.expenses.find(e => e.name === 'Holidays');
  hol.amount = 3000;
  plan.expenses.push(...E.normalizePlan({ ...plan, expenses: [{ name: 'Christmas', amount: 600, freq: 'year', inflationLinked: true }] }).expenses);
  plan.events = [{ name: 'Home repairs', kind: 'expense', year: 2030, amount: 9000 }, { name: 'New sofa', kind: 'expense', year: 2026, amount: 1200 }];
  plan.reserves = [
    { id: 'b1', name: 'Holidays', kind: 'budget', accountId: cash.id, expenseId: hol.id, left: 200 },
    { id: 's1', name: 'Home repairs', kind: 'saving', accountId: isa.id, eventName: 'Home repairs' },
  ];
  return { plan: E.normalizePlan(plan), hol };
}
const rec = o => E.normalizeSetAside([{ id: 'x' + Math.random(), on: '2026-10-01', name: 'Holidays', amount: 0, ...o }])[0];
const near = (a, b, d = 1) => assert.ok(Math.abs(a - b) <= d, `${a} is not about ${b}`);

test('set aside for this year: a box for each cost that is not monthly, with what is saved by the date', () => {
  const { plan } = household();
  const v = P.yearPots(plan, [], '2027-03-02', E);   // halfway through the plan year
  assert.deepEqual([v.from, v.to, v.year], ['2026-09-01', '2027-08-31', 2026]);
  assert.deepEqual(v.boxes.map(b => b.name).sort(), ['Christmas', 'Holidays', 'Home repairs', 'New sofa']);
  const by = n => v.boxes.find(b => b.name === n);
  assert.equal(by('Holidays').amount, 3200);   // with what was kept from last year
  near(by('Holidays').saved, 1700, 10);
  near(by('Christmas').saved, 300, 2);
  // The repairs: all that is saved towards the whole cost, as in the portfolio, less what was taken out.
  const held = E.reservesAt(plan, RV.estimateAt(plan, '2027-03-02').years).find(r => r.id === 's1');
  near(by('Home repairs').saved, held.held, 0.01);
  assert.equal(by('Home repairs').amount, held.target);
  assert.equal(by('Home repairs').dueYear, 2030);
  const used = P.yearPots(plan, [rec({ ref: 'cost:Home repairs', name: 'Home repairs', spent: 300 })], '2027-03-02', E).boxes.find(b => b.name === 'Home repairs');
  near(used.saved, held.held - 300, 0.01);
  // A year on: a clean sheet, and last year's one-off is gone.
  const next = P.yearPots(plan, [rec({ spent: 900 })], '2027-09-01', E);
  assert.equal(next.boxes.find(b => b.name === 'Holidays').spent, 0);
  assert.ok(!next.boxes.some(b => b.name === 'New sofa'));
});

test('a holiday that is done passes on what it came in under; what is saved goes to the next one', () => {
  const { plan, hol } = household();
  plan.reserves[0].left = 0;   // £3,000 for the year, £1,500 saved halfway
  const h = (label, amount, o = {}) => rec({ id: label, ref: hol.id, label, amount, ...o });
  const at = recs => P.yearPots(plan, recs, '2027-03-02', E).boxes.filter(b => b.item === 'Holidays');
  const list = at([h('Coast', 800, { spent: 600, done: true }), h('Lakes', 1000), h('City', 1200)]);
  assert.deepEqual(list.map(b => b.name), ['Coast', 'Lakes', 'City']);   // in the order they happen
  assert.deepEqual(at([h('Lakes', 1000), h('Coast', 800, { spent: 600, done: true })]).map(b => b.name).slice(0, 2), ['Coast', 'Lakes']);
  const [coast, lakes, city] = list;
  assert.equal(lakes.carry, 200);
  assert.equal(lakes.amount, 1200);
  near(lakes.saved, 900, 10);
  assert.equal(city.saved, 0);
  assert.equal(coast.saved, 600);
  // Over budget: it comes off the next one, so the year still adds up.
  const over = at([h('Coast', 800, { spent: 950, done: true }), h('Lakes', 1000), h('City', 1200)]);
  assert.equal(over[1].amount, 850);
  assert.equal(over.reduce((a, b) => a + (b.done ? b.spent : b.amount), 0), 3000);
  // A deposit already paid counts as saved for that one, before the next gets any.
  const dep = at([h('Lakes', 1400), h('City', 1600, { spent: 400 })]);
  near(dep[0].saved, 1100, 10);
  assert.equal(dep[1].saved, 400);
  // Not all shared out: the rest has its own box. Too much: it says so.
  const some = at([h('Lakes', 1000)]);
  assert.deepEqual(some.map(b => [b.name, b.amount, !!b.rest]), [['Lakes', 1000, false], ['Holidays', 2000, true]]);
  assert.equal(P.yearPots(plan, [h('Lakes', 3500)], '2027-03-02', E).over[0].by, 500);
});

test('the year a cost is due, all of it should be there once it is', () => {
  const { plan } = household();
  const x = d => P.yearPots(plan, [], d, E).boxes.find(i => i.name === 'Home repairs');
  assert.ok(x('2030-10-01').saved < x('2030-10-01').amount);
  assert.equal(x('2031-04-01').saved, x('2031-04-01').amount);
});

test('records follow the cost by name in another scenario, carry over when not done, and survive a file', () => {
  const { plan } = household();
  const city = rec({ id: 'c', ref: 'another-id', label: 'City', amount: 700 }), coast = rec({ id: 'd', ref: 'another-id', label: 'Coast', amount: 500, spent: 480, done: true });
  assert.deepEqual(P.yearPots(plan, [city, coast], '2027-09-10', E).boxes.filter(b => b.part).map(b => b.name), ['City']);
  assert.equal(P.yearPots(plan, [city, coast], '2028-09-10', E).boxes.filter(b => b.part).length, 0);
  const ws = E.defaultWorkspace();
  ws.setAside = [city, { id: 'bad', on: 'soon', label: 'x' }];
  const back = E.normalizeWorkspace(JSON.parse(JSON.stringify(E.normalizeWorkspace(ws))));
  assert.deepEqual(back.setAside, [city]);
  // Opened again: the later of two versions of the same one, and those only in the browser.
  const m = P.merge([{ ...city, at: '2026-10-01' }], [{ ...city, at: '2026-11-01', amount: 900 }, coast], E);
  assert.deepEqual(m.map(r => [r.id, r.amount]), [['c', 900], ['d', 500]]);
});

test('recording what was spent changes no projection, and the yearly review starts from it', () => {
  const { plan, hol } = household();
  const ws = E.normalizeWorkspace({ scenarios: [{ id: 's', name: 'My plan', plan }], activeId: 's' });
  const start = () => RV.start(ws, { date: '2027-10-01', year: 2027, today: new Date('2027-10-01T12:00:00Z') });
  const before = start();
  assert.equal(before.reserveInputs.b1.spent, 3200);
  assert.equal(before.plan.reserves.find(r => r.id === 'b1').left, 0);
  const net = E.project(ws.scenarios[0].plan).rows[5].netWorth;
  ws.setAside = [rec({ ref: hol.id, label: 'Coast', amount: 1500, spent: 1400, done: true }), rec({ ref: hol.id, label: 'City', amount: 1500, spent: 1100, done: true }), rec({ ref: 'cost:Home repairs', name: 'Home repairs', spent: 300 })];
  assert.equal(E.project(ws.scenarios[0].plan).rows[5].netWorth, net);
  const d = start();
  assert.equal(d.reserveInputs.b1.spent, 2500);
  assert.equal(d.plan.reserves.find(r => r.id === 'b1').left, 700);
  assert.equal(d.reserveInputs.s1.saved, before.reserveInputs.s1.saved - 300);
  // What is typed in the review still wins, also after its date changes.
  RV.setReserve(d, 'b1', { spent: 3000 });
  RV.setDate(d, '2027-10-05');
  assert.equal(d.reserveInputs.b1.spent, 3000);
});

test('into ISAs and off the mortgage so far: the year’s figure, as much of it as the year has run', () => {
  const plan = E.clonePlan(E.normalizePlan(E.defaultPlan()));
  plan.startYear = 2026;
  plan.asOf = '2026-09-01';
  const p = E.normalizePlan(plan), proj = E.project(p), r = proj.rows[0];
  const at = d => P.soFar(p, proj, d, E);
  assert.equal(at('2026-09-01').isa.saved, 0);
  const half = at('2027-03-02');
  near(half.isa.year, r.toIsa + (r.toLisa || 0), 1);
  near(half.isa.saved, half.isa.year / 2, half.isa.year * 0.01);
  // What is paid off, not the interest; what is left is the balance less that.
  const paid = r.debtRegular - r.debtInterest + (r.overpay || 0) + (r.lumpOverpay || 0) + (r.hiDebtPay || 0);
  near(half.debt.year, paid, 1);
  near(half.debt.left, r.debt - half.debt.saved, 1);
  // The next plan year starts again from nothing.
  assert.equal(at('2027-09-01').debt.saved, 0);
  // No debt, no box.
  const none = E.normalizePlan({ ...p, accounts: p.accounts.filter(a => a.type !== 'debt') });
  assert.equal(P.soFar(none, E.project(none), '2027-03-02', E).debt, null);
});
