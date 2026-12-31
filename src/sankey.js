'use strict';

// Where this month's money goes, as a flow diagram (a Sankey): what comes in on the left, what is
// taken off before it reaches you (tax, pension), the take-home that is left, and where that goes.
//
// flows(plan, proj, E) -> { nodes, links, totals }   the money, from the projection's first year
// svg({ nodes, links }, { width, height, scale, fmt }) -> '<svg …>'   the picture, as SVG text
//
// A node is { id, label, col, color, value }; a link is { source, target, value }. Columns run left
// to right; a node's height is the larger of what flows in and what flows out. Pure functions:
// run in the browser as window.Sankey and under Node for tests.

(function (root) {
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const col = c => (c && c.startsWith('--') ? `var(${c})` : c);
  const r1 = v => Math.round(v * 10) / 10;

  // ---------------------------------------------------------------- the money

  // Small items are folded into one, so every label has room.
  function fold(items, total, minShare, maxItems, otherLabel) {
    const sorted = items.filter(x => x.value > 0.5).sort((a, b) => b.value - a.value);
    const keep = [], rest = [];
    for (const x of sorted) (keep.length < maxItems && x.value >= total * minShare ? keep : rest).push(x);
    const other = rest.reduce((acc, x) => acc + x.value, 0);
    if (other > 0.5) keep.push({ id: 'other', label: rest.length === 1 ? rest[0].label : otherLabel, value: other, parts: rest });
    return keep;
  }

  // o.now: as things stand today. Income that starts later in this year (Child Benefit from April)
  // is left out, and what it would have added to saving comes off saving: the year's average
  // would otherwise show money not yet coming in.
  function flows(plan, proj, E, o = {}) {
    const t = 0, r = proj.rows[t], pre = proj.pre;
    const people = plan.household.people;
    const named = people.length > 1;
    const nodes = [], links = [];
    const node = (id, label, c, color, extra = {}) => { const n = { id, label, col: c, color, value: 0, ...extra }; nodes.push(n); return n; };
    const link = (source, target, value) => { if (value > 0.5) links.push({ source, target, value }); };

    // Column 0: what comes in. Pay before tax (salary sacrifice included), then other income.
    const sources = [];
    people.forEach((x, i) => {
      const P = pre.people[i];
      const pay = (P.gross[t] || 0);
      if (pay > 0.5) sources.push({ id: `pay-${x.id}`, label: named ? `${x.name}’s pay` : 'Pay', value: pay, person: i });
      // Pay typed in as take-home: its tax is already off, so it goes straight to the take-home.
      const net = (P.netPay[t] || 0);
      if (net > 0.5) sources.push({ id: `net-${x.id}`, label: named ? `${x.name}’s take-home pay` : 'Take-home pay', value: net, person: i, net: true });
      const sp = P.statePension[t] || 0;
      if (sp > 0.5) sources.push({ id: `sp-${x.id}`, label: named ? `${x.name}’s State Pension` : 'State Pension', value: sp, person: i });
    });
    // Other income, item by item, scaled so the items add up to the projection's total.
    const otherTotal = r.otherIncome || 0;
    const others = plan.income.filter(i => i.kind !== 'salary' && i.kind !== 'self' && E.isActive(i, plan, t))
      .map(i => ({ item: i, value: Math.max(0, E.incomeAfterCosts(i, plan, t)) })).filter(x => x.value > 0.5);
    const rawOther = others.reduce((acc, x) => acc + x.value, 0);
    // Income that starts or stops part-way through the year: the box shows this year's average, so
    // say when it is paid and what a full year of it is (Child Benefit from April: 5 months of 12).
    const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const partOf = (item, value) => {
      const part = E.partYear ? E.partYear(item, plan, t) : 1;
      if (!(part > 0.01 && part < 0.99)) return {};
      const starts = item.startRef === 'year' && (item.fromMonth > 1 || item.fromJanuary) && E.partYear(item, plan, t - 1) < 0.01;
      const when = starts ? `from ${MON[item.fromMonth - 1]}` : item.endRef === 'year' && item.toMonth > 0 ? `until ${MON[item.toMonth - 1]}` : 'part of the year';
      return { part, full: value / part, when, months: Math.round(part * 12), starts };
    };
    const now = (E.todayISO ? E.todayISO() : new Date().toISOString()).slice(0, 7);
    const startsAfterToday = item => `${item.fromYear}-${String(item.fromMonth).padStart(2, '0')}` > now;
    const notYet = [];
    const kindLabel = { rental: 'Rent', dbpension: 'Pension', annuity: 'Annuity', dividends: 'Dividends', other: 'Other income' };
    if (otherTotal > 0.5) {
      if (rawOther > 0.5) {
        for (const x of others) {
          const value = otherTotal * x.value / rawOther;
          const pt = partOf(x.item, value);
          if (o.now && pt.starts && startsAfterToday(x.item)) { notYet.push({ label: x.item.name || kindLabel[x.item.kind] || 'Other income', value, full: pt.full, when: pt.when, year: x.item.fromYear }); continue; }
          sources.push({ id: `inc-${x.item.id}`, label: x.item.name || kindLabel[x.item.kind] || 'Other income', value, rental: x.item.kind === 'rental', ...partOf(x.item, value) });
        }
      } else sources.push({ id: 'inc-other', label: 'Other income', value: otherTotal });
    }
    // Self-employed profit (by business, named), and anything else counted as earnings but not pay.
    const payTotal = sources.filter(s => s.id.startsWith('pay-') || s.net).reduce((acc, s) => acc + s.value, 0);
    const restEarn = (r.earnings || 0) - payTotal;
    if (restEarn > 0.5) {
      const selfs = plan.income.filter(i => i.kind === 'self' && E.isActive(i, plan, t)).map(i => ({ item: i, value: Math.max(0, E.streamAt(i, plan, t)) })).filter(x => x.value > 0.5);
      const rawSelf = selfs.reduce((acc, x) => acc + x.value, 0);
      if (rawSelf > 0.5) {
        for (const x of selfs) {
          const who = people.findIndex(q => q.id === x.item.owner);
          sources.push({ id: `self-${x.item.id}`, label: x.item.name || (named && who >= 0 ? `${people[who].name}’s business` : 'Self-employed'), value: restEarn * x.value / rawSelf, person: who >= 0 ? who : undefined, self: true });
        }
      } else sources.push({ id: 'inc-earned', label: 'Other earnings', value: restEarn });
    }
    if ((r.withdrawals || 0) > 0.5) sources.push({ id: 'from-savings', label: 'From savings', value: r.withdrawals, savings: true });

    // Tax and pension taken off, by where they come from. Each person's income tax and NI; the
    // flat tax on rent; whatever is left of the projection's total goes with the largest pay.
    const taxTotal = Math.max(0, (r.taxes || 0) - (r.withdrawTax || 0));
    const employee = Math.max(0, r.saved - (r.extraPension || 0) - r.toCash - r.toIsa - r.toGia - (r.toLisa || 0) - (r.toPension || 0) - (r.sharesKept || 0));
    const tax = {}, pen = {};
    // A person's income tax and NI is shared between their pay and their business by size.
    people.forEach((x, i) => {
      const mine = sources.filter(s => s.person === i && (s.id.startsWith('pay-') || s.self));
      const sum = mine.reduce((acc, s) => acc + s.value, 0);
      const q = r.persons[i] || {};
      for (const s of mine) tax[s.id] = ((q.incomeTax || 0) + (q.ni || 0)) * s.value / Math.max(1, sum);
      const pay = mine.find(s => s.id.startsWith('pay-'));
      if (pay) pen[pay.id] = pre.people[i].employee[t] || 0;
    });
    const rentals = sources.filter(s => s.rental);
    const rentTotal = rentals.reduce((acc, s) => acc + s.value, 0);
    for (const s of rentals) tax[s.id] = (r.flatTax || 0) * s.value / rentTotal;
    const biggest = sources.filter(s => !s.savings && !s.net).sort((a, b) => b.value - a.value)[0];
    const settle = (map, total) => {
      const sum = Object.values(map).reduce((acc, v) => acc + v, 0);
      if (!biggest) return;
      if (sum > total + 0.5) { for (const k of Object.keys(map)) map[k] *= total / sum; } else map[biggest.id] = (map[biggest.id] || 0) + (total - sum);
    };
    settle(tax, taxTotal);
    settle(pen, employee);

    // Column 1: tax, pension, take-home. Column 2: where the take-home goes. Column 3: the detail.
    for (const s of sources) node(s.id, s.when ? `${s.label}, ${s.when}` : s.label, 0, s.savings ? '--s3' : '--s1', s.when ? { full: s.full, part: s.part, when: s.when, months: s.months } : {});
    const home = node('takehome', 'Take-home', 1, '--s6');
    // Pensions from pay, one per person (whose pay it comes out of), so each pot's share shows.
    const penOf = s => (s.person !== undefined && people[s.person] ? `pension-${people[s.person].id}` : 'pension');
    const penIds = [...new Set(sources.filter(s => (pen[s.id] || 0) > 0.5).map(penOf))];
    for (const id of penIds) {
      const who = people.find(x => `pension-${x.id}` === id);
      node(id, who && named ? `${who.name}’s pension` : 'Pension, from pay', 1, '--s4', { end: true, pension: true });
    }
    const taxN = taxTotal > 0.5 ? node('tax', 'Tax & NI', 1, '--muted', { end: true }) : null;
    let takeHome = 0;
    for (const s of sources) {
      const tx = Math.min(s.value, tax[s.id] || 0), pn = Math.min(s.value - tx, pen[s.id] || 0);
      if (taxN) link(s.id, 'tax', tx);
      link(s.id, penOf(s), pn);
      link(s.id, 'takehome', s.value - tx - pn);
      takeHome += s.value - tx - pn;
    }

    // Where the take-home goes.
    const mortgage = (r.debtRegular || 0) + (r.lumpOverpay || 0);
    const saving = [
      { id: 'isa', label: 'ISAs', value: r.toIsa || 0 },
      { id: 'lisa', label: 'Lifetime ISAs', value: r.toLisa || 0 },
      { id: 'ppension', label: 'Pensions, from take-home', value: r.toPension || 0 },
      { id: 'gia', label: 'General account', value: (r.toGia || 0) + (r.sharesKept || 0) },
      { id: 'cash', label: 'Cash savings', value: r.toCash || 0 },
      { id: 'overpay', label: 'Mortgage overpayments', value: (r.overpay || 0) + (r.hiDebtPay || 0) },
    ].filter(x => x.value > 0.5);
    let spending = r.spending || 0;
    // Income left out until it starts: the saving it would fund comes off saving, largest first in proportion.
    const later = notYet.reduce((acc, x) => acc + x.value, 0);
    if (later > 0.5) {
      const all = saving.reduce((acc, x) => acc + x.value, 0);
      const k = all > 0.5 ? Math.max(0, all - later) / all : 1;
      for (const x of saving) x.value *= k;
    }
    const saved = saving.reduce((acc, x) => acc + x.value, 0);
    // Anything not accounted for (rounding, money kept in the bank) is shown as such.
    const left = takeHome - spending - mortgage - saved;
    if (left > 0.5) saving.push({ id: 'kept', label: 'Kept in the bank', value: left });
    else if (left < -0.5) spending = Math.max(0, spending + left);

    const isMortgage = plan.accounts.some(a => a.type === 'debt' && a.balance > 0 && E.isMortgage(plan, a));
    const debtLabel = isMortgage ? 'Mortgage' : 'Loans';
    if (spending > 0.5) { node('spending', 'Spending', 2, '--s5'); link('takehome', 'spending', spending); }
    if (mortgage > 0.5) { node('mortgage', debtLabel, 2, '--s8'); link('takehome', 'mortgage', mortgage); }
    const savedAll = saving.reduce((acc, x) => acc + x.value, 0);
    if (savedAll > 0.5) { node('saving', 'Saving & investing', 2, '--s2'); link('takehome', 'saving', savedAll); }

    // The detail: every cost (folded only past 40), interest and what is paid off, and each kind of saving.
    const items = plan.expenses.filter(e => E.isActive(e, plan, t)).map(e => ({ id: `exp-${e.id}`, label: e.name || 'Spending', value: Math.max(0, E.streamAt(e, plan, t)) }));
    const oneOff = plan.events.filter(e => e.kind === 'expense' && e.year === r.year).reduce((acc, e) => acc + e.amount * (r.deflator || 1), 0) + (r.homeBuy || 0);
    if (oneOff > 0.5) items.push({ id: 'exp-oneoff', label: 'One-off costs', value: oneOff });
    const listed = items.reduce((acc, x) => acc + x.value, 0);
    if (spending > 0.5) {
      // The list is in today's money; the projection's total has this year's prices and extras.
      const k = listed > 0.5 ? spending / listed : 0;
      const scaled = k > 0 ? items.map(x => ({ ...x, value: x.value * k })) : [{ id: 'exp-all', label: 'Everything', value: spending }];
      for (const x of fold(scaled, takeHome, 0, 40, 'Smaller costs')) {
        node(`sp-${x.id}`, x.label, 3, '--s5', { end: true, parts: x.parts });
        link('spending', `sp-${x.id}`, x.value);
      }
    }
    if (mortgage > 0.5) {
      const interest = Math.min(mortgage, r.debtInterest || 0);
      if (interest > 0.5) { node('interest', 'Interest', 3, '--s8', { end: true }); link('mortgage', 'interest', interest); }
      if (mortgage - interest > 0.5) { node('repaid', 'Paid off', 3, '--s8', { end: true }); link('mortgage', 'repaid', mortgage - interest); }
    }
    const savers = people.filter(x => plan.accounts.some(a => a.type === 'isa' && a.owner === x.id) || people.length === 1);
    for (const x of saving) {
      const label = x.id === 'isa' && savers.length > 1 ? `ISAs (${savers.length === 2 ? 'half each' : `${savers.length} people`})` : x.label;
      node(`sv-${x.id}`, label, 3, '--s2', { end: true, each: x.id === 'isa' && savers.length > 1 ? x.value / savers.length : 0 });
      link('saving', `sv-${x.id}`, x.value);
    }

    // A node's value is what passes through it.
    for (const n of nodes) {
      const ins = links.filter(l => l.target === n.id).reduce((acc, l) => acc + l.value, 0);
      const outs = links.filter(l => l.source === n.id).reduce((acc, l) => acc + l.value, 0);
      n.value = Math.max(ins, outs);
    }
    const kept = new Set(links.flatMap(l => [l.source, l.target]));
    const used = nodes.filter(n => kept.has(n.id));
    return {
      nodes: used, links,
      totals: { coming: sources.reduce((acc, s) => acc + s.value, 0), tax: taxTotal, pension: employee, takeHome, spending, mortgage, saved: savedAll, year: r.year, notYet },
    };
  }

  // ---------------------------------------------------------------- the picture

  // Nodes stacked in their columns, scaled so the fullest column fills the height.
  // The height a diagram needs so each node in the fullest column has room for its label.
  function autoHeight(data, min = 470, per = 24) {
    const counts = {};
    for (const n of data.nodes) counts[n.col] = (counts[n.col] || 0) + 1;
    return Math.max(min, Math.max(0, ...Object.values(counts)) * per + 16);
  }

  function layout(data, o) {
    const W = o.width || 1000, H = o.height === 'auto' ? autoHeight(data, o.minHeight, o.per) : o.height || 460;
    const padL = o.padLeft == null ? 170 : o.padLeft, padR = o.padRight == null ? 210 : o.padRight;
    const nodeW = o.nodeWidth || 14, gap = o.gap || 12, top = 8, bottom = 8;
    const ncol = Math.max(...data.nodes.map(n => n.col)) + 1;
    const xs = Array.from({ length: ncol }, (_, c) => padL + (ncol > 1 ? c * (W - padL - padR - nodeW) / (ncol - 1) : 0));
    const cols = Array.from({ length: ncol }, (_, c) => data.nodes.filter(n => n.col === c));
    const usable = H - top - bottom;
    const k = Math.min(...cols.filter(cs => cs.length).map(cs => (usable - gap * (cs.length - 1)) / Math.max(1, cs.reduce((acc, n) => acc + n.value, 0))));
    const pos = {};
    cols.forEach((cs, c) => {
      let y = top;
      for (const n of cs) { const h = Math.max(1, n.value * k); pos[n.id] = { x: xs[c], y, h, n }; y += h + gap; }
    });
    // Where each link leaves its source and reaches its target, in node order.
    const outY = {}, inY = {};
    for (const id of Object.keys(pos)) { outY[id] = pos[id].y; inY[id] = pos[id].y; }
    const order = id => data.nodes.findIndex(n => n.id === id);
    const ls = data.links.slice().sort((a, b) => order(a.source) - order(b.source) || order(a.target) - order(b.target));
    const paths = [];
    for (const l of ls) {
      const s = pos[l.source], d = pos[l.target];
      if (!s || !d) continue;
      const w = l.value * k;
      const y0 = outY[l.source] + w / 2, y1 = inY[l.target] + w / 2;
      outY[l.source] += w; inY[l.target] += w;
      paths.push({ l, x0: s.x + nodeW, x1: d.x, y0, y1, w, color: s.n.color === '--muted' ? d.n.color : s.n.color });
    }
    return { W, H, pos, paths, nodeW, k };
  }

  // Room for the labels at each side, from the longest label there (about 7px a character), so the
  // diagram is not pushed in by empty margins: a box's name and amount sit on one line when it is thin.
  // o.measure(text, 'label' | 'value'), when given (a browser can measure), gives exact widths.
  function labelRoom(data, L, fmt, measure) {
    const lastCol = Math.max(...data.nodes.map(n => n.col));
    const m = measure || ((text, kind) => text.length * (kind === 'label' ? 7.4 : 6.9));
    const width = n => {
      const amount = n.each ? `${fmt(n.value)} (${fmt(n.each)} each)` : fmt(n.value);
      const h = L.pos[n.id] ? L.pos[n.id].h : 0;
      return h >= 30 ? Math.max(m(n.label, 'label'), m(amount, 'value')) : m(`${n.label} `, 'label') + m(amount, 'value');
    };
    const side = c => Math.ceil(Math.max(40, ...data.nodes.filter(n => n.col === c).map(width)) + (measure ? 12 : 18));
    return { padLeft: side(0), padRight: side(lastCol) };
  }

  function svg(data, o = {}) {
    const fmt = o.fmt || (v => `£${Math.round(v).toLocaleString('en-GB')}`);
    let L = layout(data, o);
    if (o.padLeft == null && o.padRight == null && data.nodes.length) L = layout(data, { ...o, ...labelRoom(data, L, fmt, o.measure) });
    const lastCol = Math.max(...data.nodes.map(n => n.col));
    const parts = [];
    parts.push(`<svg class="sankey" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${L.W} ${L.H}" width="100%" role="img" aria-label="${esc(o.label || 'Where the money goes')}">`);
    for (const p of L.paths) {
      const mx = (p.x0 + p.x1) / 2;
      const d = `M${r1(p.x0)},${r1(p.y0)} C${r1(mx)},${r1(p.y0)} ${r1(mx)},${r1(p.y1)} ${r1(p.x1)},${r1(p.y1)}`;
      const sl = data.nodes.find(n => n.id === p.l.source), tl = data.nodes.find(n => n.id === p.l.target);
      parts.push(`<path class="sk-link" data-from="${esc(p.l.source)}" data-to="${esc(p.l.target)}" d="${d}" fill="none" stroke="${col(p.color)}" stroke-width="${r1(Math.max(1, p.w))}"><title>${esc(`${sl.label} → ${tl.label}: ${fmt(p.l.value)}`)}</title></path>`);
    }
    for (const id of Object.keys(L.pos)) {
      const { x, y, h, n } = L.pos[id];
      const title = n.parts && n.parts.length > 1 ? `${n.label}: ${fmt(n.value)} (${n.parts.map(q => `${q.label} ${fmt(q.value)}`).join(', ')})` : `${n.label}: ${fmt(n.value)}`;
      parts.push(`<g class="sk-node" data-node="${esc(id)}" tabindex="0" role="button" aria-label="${esc(title)}"><rect x="${r1(x)}" y="${r1(y)}" width="${L.nodeW}" height="${r1(h)}" rx="3" fill="${col(n.color)}"><title>${esc(title)}</title></rect>`);
      // Labels: left of the first column, right of the others; the amount under the name when there is room.
      const left = n.col === 0;
      const tx = left ? x - 8 : x + L.nodeW + 8, anchor = left ? 'end' : 'start';
      const cy = y + h / 2;
      const two = h >= 30;
      const amount = n.each ? `${fmt(n.value)} (${fmt(n.each)} each)` : fmt(n.value);
      const halo = n.col > 0 && n.col < lastCol ? ' sk-halo' : '';
      if (two) {
        parts.push(`<text class="sk-label${halo}" x="${r1(tx)}" y="${r1(cy - 3)}" text-anchor="${anchor}">${esc(n.label)}</text>`);
        parts.push(`<text class="sk-value${halo}" x="${r1(tx)}" y="${r1(cy + 13)}" text-anchor="${anchor}">${esc(amount)}</text>`);
      } else {
        parts.push(`<text class="sk-label${halo}" x="${r1(tx)}" y="${r1(cy + 4)}" text-anchor="${anchor}">${esc(n.label)} <tspan class="sk-value">${esc(amount)}</tspan></text>`);
      }
      parts.push('</g>');
    }
    parts.push('</svg>');
    return parts.join('');
  }

  const api = { flows, layout, svg, fold, autoHeight };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Sankey = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
