'use strict';

// Set aside for this year: the costs that come once a year or now and then (each holiday, the
// house, a one-off), and what the plan has saved for each by a date.
//
// yearPots(plan, records, date, E) -> { from, to, boxes, over }
//
// One box for each thing saved for. A yearly cost of the plan (Holidays) can be shared out: each
// holiday is a record with a budget of its own, and what is not shared out stays as a box. What is
// saved goes to them in order, the next one first. A holiday marked as done keeps only what it cost;
// what it came in under (or went over) its budget moves to the next one.
//
// Records (workspace.setAside) sit beside the plan, shared by every scenario:
//   { id, on, at, ref, name, label, amount, spent, done }
// ref and name say which yearly cost; label '' is about the whole of it. `spent` is a rough total.
// The plan already counts these costs as spent, so a record never changes a projection. The yearly
// review starts from them.
//
// Pure functions: run in the browser as window.Pots and under Node for tests.

(function (root) {
  const norm = s => String(s || '').trim().toLowerCase();

  // The same day `n` years later (29 February becomes the 28th).
  function addYears(date, n) {
    const md = date.slice(5) === '02-29' && n % 4 ? '02-28' : date.slice(5);
    return `${+date.slice(0, 4) + n}-${md}`;
  }
  function dayBefore(date) {
    const d = new Date(`${date}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() - 1);
    return d.toISOString().slice(0, 10);
  }

  // The plan year a date falls in: twelve months from the figures date, or from its anniversary.
  function yearOf(plan, date, E) {
    const start = E.asOfDate(plan);
    let t = 0;
    while (t < 80 && addYears(start, t + 1) <= date) t++;
    return { t, from: addYears(start, t), to: dayBefore(addYears(start, t + 1)) };
  }

  // Is this record about this cost? By its id, or by name when it has another id (another scenario).
  const isFor = (r, item) => (r.ref && r.ref === item.ref) || norm(r.name) === norm(item.name);
  // Records of the plan year starting `from`; a holiday not done yet carries over from the year before.
  const inYear = (r, from, to) => r.on <= to && (r.on >= from || (!!r.label && !r.done && r.on >= addYears(from, -1)));

  function yearPots(plan, records, date, E) {
    const { t, from, to } = yearOf(plan, date, E);
    const years = t + Math.max(0, (Date.parse(date) - Date.parse(from)) / (Date.parse(addYears(from, 1)) - Date.parse(from)));
    const start = E.reservesAt(plan, t), now = E.reservesAt(plan, years);
    const year = plan.startYear + t;
    const items = [];
    const followed = new Set(), saving = new Set();

    start.forEach((r, i) => {
      const own = plan.reserves[i];
      if (r.kind === 'budget') {
        followed.add(own.expenseId);
        if (r.amount >= 0.5) items.push({ ref: own.expenseId, name: r.name, kind: 'yearly', amount: r.amount, saved: r.left + (r.amount - r.left) * (years - t), accountId: r.accountId });
      } else if (r.kind === 'saving' && r.dueYear) {
        // Building up over years: the whole of it, not this year's share.
        saving.add(own.eventName);
        const due = r.dueYear === year && now[i].dueYear !== year;
        items.push({ ref: `cost:${own.eventName}`, name: r.name, kind: 'saving', amount: r.target, saved: due ? r.target : now[i].amount, dueYear: r.dueYear, accountId: r.accountId });
      }
    });
    for (const e of plan.expenses) {
      if (e.freq !== 'year' || followed.has(e.id)) continue;
      const v = E.streamAt(e, plan, t);
      if (v >= 0.5) items.push({ ref: e.id, name: e.name, kind: 'yearly', amount: v, saved: v * (years - t), accountId: '' });
    }
    for (const e of plan.events) {
      if (e.kind !== 'expense' || e.year !== year || saving.has(e.name) || !(e.amount > 0)) continue;
      const v = e.amount * Math.pow(1 + plan.assumptions.inflation / 100, t);
      items.push({ ref: `cost:${e.name}`, name: e.name, kind: 'oneoff', amount: v, saved: v * (years - t), dueYear: year, accountId: '' });
    }

    const mine = (records || []).filter(r => inYear(r, from, to));
    const boxes = [], over = [];
    for (const it of items) {
      const recs = mine.filter(r => isFor(r, it));
      const whole = recs.filter(r => !r.label).pop();
      const parts = it.kind === 'yearly' ? recs.filter(r => r.label) : [];
      const base = { ref: it.ref, item: it.name, kind: it.kind, accountId: it.accountId, dueYear: it.dueYear };
      const list = parts.map(r => ({ ...base, id: r.id, name: r.label, part: true, budget: r.amount, amount: r.amount, carry: 0, spent: r.spent, done: r.done }));
      const rest = it.amount - parts.reduce((a, r) => a + r.amount, 0);
      if (!parts.length || rest >= 1 || (whole && whole.spent > 0)) {
        const amount = Math.max(0, rest);
        list.push({ ...base, id: it.ref, name: it.name, part: false, rest: parts.length > 0, budget: amount, amount, carry: 0, spent: whole ? whole.spent : 0, done: !!whole && whole.done });
      }
      if (rest <= -1) over.push({ ref: it.ref, name: it.name, by: -rest, amount: it.amount });

      if (it.kind === 'saving') {
        // What was spent out of the pot this year is no longer in it.
        const b = list[0];
        b.saved = Math.max(0, it.saved - b.spent);
      } else {
        const next = list.find(b => !b.done);
        if (next) {
          next.carry = list.filter(b => b.done).reduce((a, b) => a + b.budget - b.spent, 0);
          next.amount = Math.max(0, next.budget + next.carry);
        }
        // What was paid already came out of the saving first; the rest goes to the next one, then the one after.
        let pool = it.saved;
        for (const b of list) { b.saved = Math.min(pool, b.spent); pool -= b.saved; }
        for (const b of list) {
          if (b.done) continue;
          const more = Math.min(pool, Math.max(0, b.amount - b.saved));
          b.saved += more;
          pool -= more;
        }
      }
      // In the order they happen: what is done, then the next ones.
      boxes.push(...list.filter(b => b.done), ...list.filter(b => !b.done));
    }
    // This year's first, then what is building up for later years.
    const rank = b => (b.kind === 'saving' ? 1 : 0);
    boxes.sort((a, b) => rank(a) - rank(b));
    return { t, year, from, to, boxes, over };
  }

  // What went into ISAs and came off debts since the plan year began, by the plan: the year's figure
  // for each, and as much of it as the year has run. (Not what was actually paid: that is only known
  // when balances are updated, and the year starts again from there.)
  // { isa: { saved, year, pots: [{ name, value }] } | null, debt: { saved, year, left } | null }
  function soFar(plan, proj, date, E) {
    const { t, from } = yearOf(plan, date, E);
    const r = proj.rows[t];
    if (!r) return { isa: null, debt: null };
    const part = Math.max(0, Math.min(1, (Date.parse(date) - Date.parse(from)) / (Date.parse(addYears(from, 1)) - Date.parse(from))));
    const isaYear = (r.toIsa || 0) + (r.toLisa || 0);
    const inIsa = id => (plan.accounts.find(a => a.id === id) || {}).type === 'isa';
    const pots = E.reservesAt(plan, t).filter(x => x.kind === 'saving' && x.dueYear && inIsa(x.accountId) && x.perYear * part >= 0.5)
      .map(x => ({ name: x.name, value: Math.min(isaYear, x.perYear) * part }));
    const paid = Math.max(0, (r.debtRegular || 0) - (r.debtInterest || 0)) + (r.lumpOverpay || 0) + (r.overpay || 0) + (r.hiDebtPay || 0);
    return {
      isa: isaYear >= 0.5 ? { saved: isaYear * part, year: isaYear, pots } : null,
      debt: paid >= 0.5 && r.debt > 0 ? { saved: Math.min(r.debt, paid * part), year: Math.min(r.debt, paid), left: Math.max(0, r.debt - paid * part) } : null,
    };
  }

  // What the records say was spent of one pot set aside, in the plan year from `from`: { count, spent }.
  function recorded(reserve, records, from, to) {
    const item = { ref: reserve.kind === 'budget' ? reserve.expenseId : `cost:${reserve.eventName}`, name: reserve.name };
    const list = (records || []).filter(r => inYear(r, from, to) && isFor(r, item) && (r.spent > 0 || r.done));
    return { count: list.length, spent: list.reduce((a, r) => a + r.spent, 0) };
  }

  // Opening a saved file of the same plan: a record only in the browser is kept, and of one in both the later is.
  function merge(a, b, E) {
    const by = new Map();
    for (const r of [...(a || []), ...(b || [])]) if (!by.has(r.id) || r.at > by.get(r.id).at) by.set(r.id, r);
    return E.normalizeSetAside([...by.values()]);
  }

  const api = { yearPots, soFar, yearOf, recorded, merge };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Pots = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
