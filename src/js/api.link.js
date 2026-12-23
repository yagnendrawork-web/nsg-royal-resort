/* NSG ROYAL RESORT — api.link.js: pay-link and staff actions (docs/api.md: "Guest pay page", "Staff app").
   Loaded only by pay.html and staff.html; extends window.NSG.api from api.js.
   Rules: every call resolves (never throws) with { ok, data } or { ok:false, code, error, detail, ...extras };
   the staff token travels in the JSON body only; on AUTH the token is dropped and the window event
   'nsg:staff-auth' fires so the staff app can return to its PIN screen.
   Mock mode (CONFIG.USE_MOCK): PIN 246810 logs in as "Demo Staff"; token "DEMO" opens a HOLD on pay.html. */
window.NSG = window.NSG || {};
(function () {
  'use strict';

  const api = window.NSG.api = window.NSG.api || {};
  const M = api._mock || {};
  /* MOCK:START */
  // ?mock=1 on pay.html / staff.html switches to mock data for this page view only (config.json untouched)
  const MOCK_PARAM = typeof location !== 'undefined' && /[?&]mock=1\b/.test(location.search);
  if (MOCK_PARAM && window.NSG.CONFIG) window.NSG.CONFIG.USE_MOCK = true;
  /* MOCK:END */
  const TOKEN_KEY = 'nsg_staff_token';
  const TIMEOUT_MS = 15000; // Apps Script cold starts are slow; same reason getInfo/addons use 15 s
  const IMPORT_TIMEOUT_MS = 60000; // hundreds of rows are read and written in one call
  const cfg = () => window.NSG.CONFIG || { USE_MOCK: true, API_URL: '' };
  const errText = (code) => {
    const e = (window.NSG.UI && window.NSG.UI.errors) || {};
    return e[code] || e.GENERIC_ERROR || 'Something went wrong. Please try again.';
  };
  const fail = (code, extra) => Object.assign({ ok: false, code: code, error: errText(code), detail: '' }, extra || {});
  const num = (v) => { const n = Number(v); return isFinite(n) ? n : 0; };
  const inr = (n) => '₹' + Number(n || 0).toLocaleString('en-IN');
  const ls = {
    get: (k) => { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set: (k, v) => { try { v === null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch (e) {} }
  };

  // ---- Date helpers: YYYY-MM-DD strings only (never new Date("YYYY-MM-DD") for display) ----
  const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const MONS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const isDateStr = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ''));
  function utc(s) { const p = String(s).split('-').map(Number); return Date.UTC(p[0], p[1] - 1, p[2]); }
  /** "2027-01-09" -> "Sat 9 Jan" */
  function dayLabel(s) {
    if (!isDateStr(s)) return '';
    const d = new Date(utc(s));
    return `${DAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONS[d.getUTCMonth()]}`;
  }
  const nightsBetween = (a, b) => Math.max(0, Math.round((utc(b) - utc(a)) / 864e5));
  function eachNight(a, b) {
    const out = [];
    for (let i = 0, n = nightsBetween(a, b); i < n; i++) out.push(M.addDays(a, i));
    return out;
  }
  function cleanPhone(v) {
    let p = String(v || '').replace(/\D/g, '');
    if (p.length === 12 && p.startsWith('91')) p = p.slice(2);
    if (p.length === 11 && p.startsWith('0')) p = p.slice(1);
    return p;
  }

  // ---- Staff token (localStorage; sent in the body only) ----
  let staffToken = ls.get(TOKEN_KEY) || '';
  function setStaffToken(t) { staffToken = t || ''; ls.set(TOKEN_KEY, staffToken || null); }
  function authLost(code) {
    setStaffToken('');
    try { window.dispatchEvent(new CustomEvent('nsg:staff-auth', { detail: { code: code } })); } catch (e) {}
  }

  // ---- Live transport ----
  async function request(url, init, timeoutMs) {
    const c = new AbortController();
    const id = setTimeout(() => c.abort(), timeoutMs || TIMEOUT_MS);
    let json;
    try {
      const res = await fetch(url, Object.assign({ signal: c.signal }, init || {}));
      json = await res.json();
    } catch (e) {
      return fail('NETWORK');
    } finally {
      clearTimeout(id);
    }
    if (!json || typeof json !== 'object') return fail('NETWORK');
    if (!json.ok) {
      const code = json.code || 'GENERIC_ERROR';
      if (code === 'AUTH') authLost(code);
      return Object.assign({}, json, { ok: false, code: code, error: errText(code), detail: json.error || '' });
    }
    const data = Object.assign({}, json);
    delete data.ok;
    return { ok: true, data: data };
  }
  const post = (body, timeoutMs) => request(cfg().API_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify(body) }, timeoutMs);

  function staffCall(action, payload, timeoutMs) {
    /* MOCK:START */
    if (cfg().USE_MOCK) return Promise.resolve().then(() => mockStaff(action, payload || {}));
    /* MOCK:END */
    if (action !== 'staffLogin' && !staffToken) { authLost('AUTH'); return Promise.resolve(fail('AUTH')); }
    const body = Object.assign({ action: action }, payload || {});
    if (action !== 'staffLogin') body.staffToken = staffToken;
    return post(body, timeoutMs);
  }

  // Numbers from the Sheet may arrive as strings
  function normBooking(b) {
    b = Object.assign({}, b || {});
    ['total', 'advance', 'advancePaid', 'balance', 'balancePaid', 'remaining', 'guests', 'nights', 'addonsTotal', 'baseTotal'].forEach((k) => {
      if (b[k] !== undefined && b[k] !== null && b[k] !== '') b[k] = num(b[k]);
    });
    b.isSpecialPrice = b.isSpecialPrice === true || String(b.isSpecialPrice).toLowerCase() === 'true';
    b.addons = Array.isArray(b.addons) ? b.addons : [];
    return b;
  }

  // -------------------------------------------------------------------------
  // Public: GET getByToken&t=
  // -------------------------------------------------------------------------
  async function getByToken(token) {
    const t = String(token || '').trim();
    if (!t) return fail('NOT_FOUND');
    /* MOCK:START */
    if (cfg().USE_MOCK) return mockGetByToken(t);
    /* MOCK:END */
    const r = await request(`${cfg().API_URL}?action=getByToken&t=${encodeURIComponent(t)}`);
    if (!r.ok) return r;
    return { ok: true, data: { booking: normBooking(r.data.booking), payment: r.data.payment || null } };
  }

  // -------------------------------------------------------------------------
  // Staff actions (all POST with staffToken in the body)
  // -------------------------------------------------------------------------
  async function staffLogin(pin, deviceId) {
    const r = await staffCall('staffLogin', { pin: String(pin || ''), deviceId: String(deviceId || '') });
    if (r.ok) setStaffToken(r.data.token);
    else if (r.code === 'LOCKED') r.lockedMinutes = num(r.minutes || r.retryAfterMinutes) || 15;
    return r;
  }
  async function staffLogout() {
    const r = await staffCall('staffLogout', {});
    setStaffToken('');
    return r;
  }
  const staffMe = () => staffCall('staffMe', {});
  const staffLookupPhone = (phone) => staffCall('staffLookupPhone', { phone: cleanPhone(phone) });
  const staffQuote = (q) => staffCall('staffQuote', q);
  const staffCreateLink = (p) => staffCall('staffCreateLink', Object.assign({}, p, { phone: cleanPhone(p && p.phone) }));
  const staffUpdateLink = (bookingId, fields) => staffCall('staffUpdateLink', { bookingId: bookingId, fields: fields || {} });
  const staffExtendHold = (bookingId, hours) => staffCall('staffExtendHold', { bookingId: bookingId, hours: num(hours) });
  const staffConfirm = (bookingId, amountReceived) => staffCall('staffConfirm', amountReceived === undefined || amountReceived === '' ? { bookingId: bookingId } : { bookingId: bookingId, amountReceived: num(amountReceived) });
  const staffReject = (bookingId) => staffCall('staffReject', { bookingId: bookingId });
  const staffCollectBalance = (bookingId, amount, method) => staffCall('staffCollectBalance', { bookingId: bookingId, amount: num(amount), method: String(method || 'cash') });
  const staffCancel = (bookingId, reason) => staffCall('staffCancel', { bookingId: bookingId, reason: String(reason || '') });
  const staffBlock = (dates, note) => staffCall('staffBlock', { dates: dates || [], note: String(note || '') });
  const staffUnblock = (dates) => staffCall('staffUnblock', { dates: dates || [] });
  /** phone (optional): only that guest's bookings; the reply repeats the phone when the server applied it */
  async function staffList(from, to, phone) {
    const r = await staffCall('staffList', phone ? { from: from, to: to, phone: cleanPhone(phone) } : { from: from, to: to });
    if (r.ok) { r.data.bookings = (r.data.bookings || []).map(normBooking); r.data.blocks = r.data.blocks || []; }
    return r;
  }
  async function staffCalendar(from, to) {
    const r = await staffCall('staffCalendar', { from: from, to: to });
    if (r.ok) r.data.days = r.data.days || [];
    return r;
  }
  async function staffBooking(bookingId) {
    const r = await staffCall('staffBooking', { bookingId: bookingId });
    if (r.ok) r.data.booking = normBooking(r.data.booking);
    return r;
  }
  const staffResendMessage = (bookingId) => staffCall('staffResendMessage', { bookingId: bookingId });
  const staffReviewMessage = (bookingId) => staffCall('staffReviewMessage', { bookingId: bookingId });

  // -------------------------------------------------------------------------
  // Import, leads, guests and past bookings (docs/api.md "Import old bookings and leads", "Leads", "staffGuests")
  // -------------------------------------------------------------------------
  const LEAD_STATUS = ['NEW', 'CONTACTED', 'QUOTED', 'BOOKED', 'LOST'];
  const dateOrBlank = (v) => (isDateStr(v) ? String(v) : '');
  /** Leads arrive with lowercase status; the app uses NEW … LOST internally and sends lowercase back */
  function normLead(l) {
    l = l || {};
    const status = String(l.status || 'new').toUpperCase();
    const interest = String(l.interest || '').toLowerCase();
    const phone = cleanPhone(l.phone);
    return {
      leadId: String(l.leadId || ''), name: String(l.name || ''), phone: phone, phoneLast4: phone.slice(-4), email: String(l.email || ''),
      enquiryDate: dateOrBlank(l.enquiryDate), interest: ['stay', 'event', 'food'].includes(interest) ? interest : 'other', eventType: String(l.eventType || ''),
      packageId: String(l.packageId || ''), packageName: String(l.packageName || ''), preferredDate: dateOrBlank(l.preferredDate), guests: num(l.guests) || 0,
      budget: l.budget === '' || l.budget == null ? null : num(l.budget), followUpDate: dateOrBlank(l.followUpDate),
      status: LEAD_STATUS.includes(status) ? status : 'NEW', source: String(l.source || '').toLowerCase(), notes: String(l.notes || ''),
      bookingId: String(l.bookingId || ''), assignedTo: String(l.assignedTo || '')
    };
  }
  function normGuest(g) {
    g = g || {};
    const phone = cleanPhone(g.phone);
    return {
      phone: phone, phoneLast4: phone.slice(-4), name: String(g.name || ''), email: String(g.email || ''), firstSeen: dateOrBlank(g.firstSeen),
      lastStay: dateOrBlank(g.lastStay), visits: num(g.visits), totalSpent: num(g.totalSpent), source: String(g.source || '').toLowerCase(),
      marketingOk: g.marketingOk === true || String(g.marketingOk).toLowerCase() === 'true', notes: String(g.notes || '')
    };
  }
  /** rows: { field: raw cell text } as mapped by staff-import.js; dateFormat 'auto' | 'DMY' | 'MDY'; at most 500 rows */
  async function staffImportPreview(kind, rows, dateFormat) {
    const r = await staffCall('staffImportPreview', { kind: kind, rows: rows || [], dateFormat: dateFormat || 'auto' }, IMPORT_TIMEOUT_MS);
    if (r.ok) {
      r.data.warnings = r.data.warnings || [];
      r.data.rows = (r.data.rows || []).map((x) => ({ index: num(x.index), state: ['ok', 'fixed', 'error'].includes(x.state) ? x.state : 'error', fixes: x.fixes || [], errors: x.errors || [], normalized: x.normalized || {} }));
    }
    return r;
  }
  /** rows: the `normalized` objects of ok and fixed preview rows */
  async function staffImportCommit(kind, rows, batchLabel) {
    const r = await staffCall('staffImportCommit', { kind: kind, rows: rows || [], batchLabel: String(batchLabel || '') }, IMPORT_TIMEOUT_MS);
    if (r.ok) { r.data.imported = num(r.data.imported); r.data.blocking = num(r.data.blocking); r.data.skipped = r.data.skipped || []; }
    return r;
  }
  async function staffImportBatches() {
    const r = await staffCall('staffImportBatches', {});
    if (r.ok) r.data.batches = (r.data.batches || []).map((b) => Object.assign({}, b, { count: num(b.count), remaining: num(b.remaining), edited: num(b.edited) }));
    return r;
  }
  async function staffImportUndo(batchId) {
    const r = await staffCall('staffImportUndo', { batchId: String(batchId || '') }, IMPORT_TIMEOUT_MS);
    if (r.ok) { r.data.removed = num(r.data.removed); r.data.kept = r.data.kept || []; }
    return r;
  }
  /**
   * fields: name, phone, email, checkIn, checkOut, package | eventType, bookingType, guests, totalAmount, advancePaid, balancePaid, status, notes.
   * leadId (optional): the server marks that lead booked with the new bookingId; leadDone is false on an older server that ignores it.
   */
  async function staffAddPastBooking(fields, leadId) {
    const f = Object.assign({}, fields || {});
    if (f.phone !== undefined) f.phone = cleanPhone(f.phone);
    const r = await staffCall('staffAddPastBooking', leadId ? { fields: f, leadId: String(leadId) } : { fields: f });
    if (r.ok) { r.data.booking = normBooking(r.data.booking); r.data.fixes = r.data.fixes || []; r.data.leadDone = Array.isArray(r.data.warnings); r.data.warnings = r.data.warnings || []; }
    return r;
  }
  async function staffLeads(filters) {
    const r = await staffCall('staffLeads', Object.assign({}, filters || {}));
    if (r.ok) r.data.leads = (r.data.leads || []).map(normLead);
    return r;
  }
  /** No leadId: creates a lead. With leadId: changes only the fields sent ("" clears one). Status goes lowercase. */
  async function staffLeadSave(leadId, fields) {
    const f = Object.assign({}, fields || {});
    if (f.status) f.status = String(f.status).toLowerCase();
    if (f.phone !== undefined) f.phone = cleanPhone(f.phone);
    const body = { fields: f };
    if (leadId) body.leadId = String(leadId);
    const r = await staffCall('staffLeadSave', body);
    if (r.ok) { r.data.lead = normLead(r.data.lead); r.data.warnings = r.data.warnings || []; }
    return r;
  }
  /** Writes nothing: create-link form values for the lead (send its leadId with staffCreateLink) */
  const staffLeadConvert = (leadId) => staffCall('staffLeadConvert', { leadId: String(leadId || '') });
  async function staffGuests(query) {
    const q = String(query || '').trim();
    const r = await staffCall('staffGuests', q ? { query: q } : {});
    if (r.ok) r.data.guests = (r.data.guests || []).map(normGuest);
    return r;
  }

  Object.assign(api, {
    getByToken: getByToken,
    setStaffToken: setStaffToken,
    getStaffToken: () => staffToken,
    staffLogin: staffLogin, staffMe: staffMe, staffLogout: staffLogout, staffLookupPhone: staffLookupPhone,
    staffQuote: staffQuote, staffCreateLink: staffCreateLink, staffUpdateLink: staffUpdateLink,
    staffExtendHold: staffExtendHold, staffConfirm: staffConfirm, staffReject: staffReject,
    staffCollectBalance: staffCollectBalance, staffCancel: staffCancel, staffBlock: staffBlock, staffUnblock: staffUnblock,
    staffList: staffList, staffCalendar: staffCalendar, staffBooking: staffBooking, staffResendMessage: staffResendMessage,
    staffReviewMessage: staffReviewMessage,
    staffImportPreview: staffImportPreview, staffImportCommit: staffImportCommit, staffImportBatches: staffImportBatches, staffImportUndo: staffImportUndo,
    staffAddPastBooking: staffAddPastBooking, staffLeads: staffLeads, staffLeadSave: staffLeadSave, staffLeadConvert: staffLeadConvert, staffGuests: staffGuests,
    // display helpers shared by pay.js and staff.js
    fmt: { dayLabel: dayLabel, inr: inr, nights: nightsBetween, cleanPhone: cleanPhone, today: () => M.today(), addDays: (d, n) => M.addDays(d, n) }
  });

  /* MOCK:START */
  // =========================================================================
  // MOCK MODE (mirrors the server rules in docs/api.md; data in localStorage nsg_mock_*)
  // =========================================================================
  const DEMO_PIN = '246810';
  const DEMO_NAME = 'Demo Staff';
  const MIN_ADV = 1000;
  const ACTIVE = ['HOLD', 'PAYMENT_SUBMITTED', 'CONFIRMED'];
  const SESSION_KEY = 'nsg_mock_staff';
  const PINFAIL_KEY = 'nsg_mock_pinfail';
  const TEMPLATE = 'Hi {name}! Your {package} at NSG Royal Resort is ready.\n{dates} · {guests} guests\nTotal ₹{total}\nPay advance ₹{advance} here: {link}\nBalance ₹{balance} at the resort.\nDates held till {holdUntil}.';
  const TEMPLATE_CONFIRMED = 'Hi {name}! Your {package} at NSG Royal Resort is confirmed.\n{dates} · {guests} guests\nTotal ₹{total}, to pay at the resort.\nYour booking: {link}';

  const firstName = (n) => String(n || '').trim().split(/\s+/)[0] || '';
  const rand = (n) => { let s = ''; while (s.length < n) s += Math.random().toString(16).slice(2); return s.slice(0, n); };
  const store = () => (M.bookings ? M.bookings() : {});
  const save = (all) => { if (M.save) M.save(all); };
  const blocks = () => (M.blocks ? M.blocks() : []);
  const now = () => Date.now();
  const pkgOf = (id) => (M.info.packages || []).find((p) => p.id === id);
  const evOf = (id) => (M.info.eventTypes || []).find((e) => e.id === id);

  /** One balance rule for everything: total - advance received (CONFIRMED) or - agreed advance */
  function balanceOf(b) {
    const adv = b.status === 'CONFIRMED' ? num(b.advancePaid) : num(b.amount);
    return Math.max(0, num(b.total) - adv);
  }
  const remainingOf = (b) => Math.max(0, balanceOf(b) - num(b.balancePaid));

  /** Time moves the mock on: HOLD past expiry -> EXPIRED; submitted payments confirm after 20 s */
  function tick(b) {
    if (!b) return b;
    if (b.status === 'HOLD' && b.holdExpiresAt && new Date(b.holdExpiresAt).getTime() <= now()) b.status = 'EXPIRED';
    if (b.status === 'PAYMENT_SUBMITTED' && b.autoConfirmAt && now() >= b.autoConfirmAt) {
      b.status = 'CONFIRMED';
      b.advancePaid = num(b.amount);
      b.confirmedAt = new Date().toISOString();
      delete b.autoConfirmAt;
    }
    b.balance = balanceOf(b);
    return b;
  }

  function payBase() {
    try { return location.origin + location.pathname.replace(/[^/]*$/, '') + 'pay.html'; } catch (e) { return 'pay.html'; }
  }
  const payUrlOf = (b) => payBase() + '?t=' + b.linkToken + (MOCK_PARAM ? '&mock=1' : '');

  function guestMessage(b) {
    const until = b.holdExpiresAt ? new Date(b.holdExpiresAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : '';
    const vars = {
      name: firstName(b.name), package: b.packageName || (evOf(b.eventType) || {}).name || 'booking',
      dates: `${dayLabel(b.checkIn)} – ${dayLabel(b.checkOut)}`, guests: b.guests,
      total: num(b.total).toLocaleString('en-IN'), advance: num(b.amount).toLocaleString('en-IN'),
      balance: balanceOf(b).toLocaleString('en-IN'), link: payUrlOf(b), holdUntil: until
    };
    return (b.source === 'walkin' ? TEMPLATE_CONFIRMED : TEMPLATE).replace(/\{(\w+)\}/g, (m, k) => (vars[k] !== undefined ? String(vars[k]) : m));
  }
  const waUrlOf = (b, msg) => `https://wa.me/91${b.phone}?text=${encodeURIComponent(msg)}`;

  function linkResult(b) {
    const msg = guestMessage(b);
    return {
      bookingId: b.bookingId, token: b.linkToken, payUrl: payUrlOf(b), guestMessage: msg, waUrl: waUrlOf(b, msg),
      status: b.status, total: num(b.total), advance: num(b.amount), balance: balanceOf(b), holdExpiresAt: b.holdExpiresAt || null, warnings: []
    };
  }

  /** What holds a night: a manual block or an active booking (excluding one booking id) */
  function conflictFor(checkIn, checkOut, excludeId) {
    const all = store();
    const blk = blocks();
    for (const night of eachNight(checkIn, checkOut)) {
      const bl = blk.find((x) => x.date === night);
      if (bl) return { date: night, name: '', source: 'block', status: 'BLOCKED', bookingId: '' };
      const hit = Object.values(all).find((b) => b.bookingId !== excludeId && ACTIVE.includes(tick(b).status) && b.checkIn <= night && b.checkOut > night);
      if (hit) return { date: night, name: firstName(hit.name), source: hit.source || 'web', status: hit.status, bookingId: hit.bookingId };
    }
    return null;
  }

  function seedRow(id, o) {
    const today = M.today();
    const b = Object.assign({
      bookingId: id, createdAt: new Date(now() - 2 * 864e5).toISOString(), email: '', bookingType: 'stay', packageId: 'whole', packageName: (pkgOf('whole') || {}).name || '', eventType: null,
      nights: 2, guests: 6, addons: [], addonsTotal: 0, baseTotal: null, isSpecialPrice: false, priceNote: '', staffNote: '', source: 'link', createdBy: DEMO_NAME,
      advancePaid: null, balancePaid: 0, balanceMethod: '', confirmedAt: null, utr: null, requestId: '', holdExpiresAt: null, notes: ''
    }, o);
    b.checkIn = M.addDays(today, o.from);
    b.checkOut = M.addDays(today, o.from + (o.nights || 2));
    b.nights = o.nights || 2;
    b.balance = balanceOf(b);
    return b;
  }

  /** Mock bookings in every status (added once; the HOLD demo is kept alive so pay.html?t=DEMO always works) */
  function ensureSeed() {
    const all = store();
    let changed = false;
    if (!all['BK-LINK-HOLD']) {
      const biryani = { id: 'food-biryani', name: 'Mock Biryani package', qty: 8, unitPrice: 250, lineTotal: 2000, confirmRequired: true };
      [
        seedRow('BK-LINK-HOLD', { name: 'Ravi Kumar', phone: '9876511111', from: 12, status: 'HOLD', linkToken: 'DEMO', amount: 5000, total: 42000, baseTotal: 90000, addons: [biryani], addonsTotal: 2000, isSpecialPrice: true, priceNote: 'Repeat guest', holdExpiresAt: new Date(now() + 23 * 36e5).toISOString() }),
        seedRow('BK-LINK-PEND', { name: 'Priya Sharma', phone: '9876522222', from: 7, status: 'PAYMENT_SUBMITTED', linkToken: 'DEMO2', packageId: 'penthouse', packageName: (pkgOf('penthouse') || {}).name || '', guests: 4, amount: 5000, total: 35000, utr: 'UTR123456789012', holdExpiresAt: new Date(now() + 6 * 36e5).toISOString() }),
        seedRow('BK-LINK-CONF', { name: 'Arjun Reddy', phone: '9876533333', from: 25, status: 'CONFIRMED', linkToken: 'DEMO3', amount: 10000, advancePaid: 10000, total: 90000, confirmedAt: new Date(now() - 864e5).toISOString() }),
        seedRow('BK-LINK-EXP', { name: 'Meena Rao', phone: '9876544444', from: 2, status: 'EXPIRED', linkToken: 'DEMO4', amount: 5000, total: 80000, holdExpiresAt: new Date(now() - 36e5).toISOString() }),
        seedRow('BK-LINK-REJ', { name: 'Suresh Babu', phone: '9876555555', from: 30, status: 'REJECTED', linkToken: 'DEMO5', amount: 5000, total: 80000, utr: 'UTR000011112222' }),
        seedRow('BK-LINK-CAN', { name: 'Lakshmi Devi', phone: '9876566666', from: 33, status: 'CANCELLED', linkToken: 'DEMO6', amount: 5000, total: 80000 }),
        seedRow('BK-WALK-0001', { name: 'Kiran Varma', phone: '9876577777', from: 40, status: 'CONFIRMED', source: 'walkin', linkToken: 'DEMO7', amount: 0, advancePaid: 0, total: 80000, staffNote: 'Trusted guest, pays at the resort', confirmedAt: new Date(now() - 864e5).toISOString() }),
        seedRow('BK-DEMO-TODAY', { name: 'Anita Joseph', phone: '9876588888', from: 0, status: 'CONFIRMED', source: 'web', createdBy: '', linkToken: '', amount: 10000, advancePaid: 10000, total: 80000, confirmedAt: new Date(now() - 5 * 864e5).toISOString() })
      ].forEach((b) => { all[b.bookingId] = b; });
      changed = true;
    } else if (all['BK-LINK-HOLD'].status === 'HOLD' && new Date(all['BK-LINK-HOLD'].holdExpiresAt).getTime() <= now()) {
      all['BK-LINK-HOLD'].holdExpiresAt = new Date(now() + 23 * 36e5).toISOString();
      changed = true;
    }
    // A finished stay, so "Ask for review" can be tried (added once, also to older mock data)
    if (!all['BK-DEMO-PAST']) {
      all['BK-DEMO-PAST'] = seedRow('BK-DEMO-PAST', { name: 'Neha Gupta', phone: '9876599999', from: -6, status: 'CONFIRMED', source: 'web', createdBy: '', linkToken: '', amount: 10000, advancePaid: 10000, total: 80000, balancePaid: 70000, balanceMethod: 'cash', confirmedAt: new Date(now() - 10 * 864e5).toISOString() });
      changed = true;
    }
    if (changed) save(all);
    return all;
  }

  function mockGetByToken(t) {
    const all = ensureSeed();
    const b = Object.values(all).find((x) => x.linkToken && x.linkToken === t && (x.source === 'link' || x.source === 'walkin'));
    if (!b) return fail('NOT_FOUND');
    const before = b.status;
    tick(b);
    if (b.status !== before) save(all);
    const booking = {
      bookingId: b.bookingId, firstName: firstName(b.name), status: b.status, bookingType: b.bookingType,
      packageName: b.packageName || '', eventType: b.eventType || '', checkIn: b.checkIn, checkOut: b.checkOut, nights: b.nights, guests: b.guests,
      addons: (b.addons || []).map((l) => ({ name: l.name, qty: l.qty, line: l.lineTotal })),
      total: num(b.total), advance: num(b.amount), advancePaid: b.status === 'CONFIRMED' ? num(b.advancePaid) : null, balance: balanceOf(b),
      isSpecialPrice: !!b.isSpecialPrice, holdExpiresAt: b.holdExpiresAt || null, checkInTime: M.info.checkInTime, checkOutTime: M.info.checkOutTime
    };
    const upiId = 'nsgresort@upi';
    const payment = b.status !== 'HOLD' ? null : {
      mode: 'upi', upiId: upiId, payeeName: 'NSG Royal Resort', amount: num(b.amount),
      upiLink: `upi://pay?pa=${encodeURIComponent(upiId)}&pn=${encodeURIComponent('NSG Royal Resort')}&am=${num(b.amount)}&cu=INR&tn=Booking+${b.bookingId}&tr=${b.bookingId}`,
      note: `Booking ${b.bookingId}`
    };
    return { ok: true, data: { booking: booking, payment: payment } };
  }

  // ---- Mock staff session and lockout ----
  function session() { try { return JSON.parse(ls.get(SESSION_KEY)) || null; } catch (e) { return null; } }
  function requireAuth() {
    const s = session();
    if (!s || !staffToken || s.token !== staffToken) { authLost('AUTH'); return fail('AUTH'); }
    return null;
  }
  function mockLogin(p) {
    let f = { count: 0, lockedUntil: 0 };
    try { f = Object.assign(f, JSON.parse(ls.get(PINFAIL_KEY)) || {}); } catch (e) {}
    if (f.lockedUntil > now()) return fail('LOCKED', { minutes: Math.ceil((f.lockedUntil - now()) / 60000) });
    if (String(p.pin) !== DEMO_PIN) {
      f.count += 1;
      if (f.count >= 5) { f = { count: 0, lockedUntil: now() + 15 * 60000 }; ls.set(PINFAIL_KEY, JSON.stringify(f)); return fail('LOCKED', { minutes: 15 }); }
      ls.set(PINFAIL_KEY, JSON.stringify(f));
      return fail('AUTH');
    }
    ls.set(PINFAIL_KEY, null);
    const s = { token: rand(40), name: DEMO_NAME, deviceId: p.deviceId || '' };
    ls.set(SESSION_KEY, JSON.stringify(s));
    return { ok: true, data: { token: s.token, name: s.name } };
  }

  /** Standard total, final total, default advance and warnings for a stay or event */
  async function quoteFor(p) {
    const isEvent = p.bookingType === 'event';
    const ci = p.checkIn;
    const co = p.checkOut || (isEvent && isDateStr(ci) ? M.addDays(ci, 1) : '');
    if (!isDateStr(ci) || !isDateStr(co)) return fail('INVALID_DATE');
    if (co <= ci) return fail('INVALID_RANGE');
    const nights = nightsBetween(ci, co);
    const guests = Math.max(1, Math.round(num(p.guests)) || 1);
    let pkg = null, ev = null, base = null, lines = [], addonsTotal = 0, standard = null, breakdown = [];
    if (isEvent) {
      ev = evOf(p.eventType);
      if (!ev) return fail('INVALID_EVENT_TYPE');
      const pr = M.price(p.addons, guests, nights);
      if (pr.error) return fail('INVALID_ADDON', { detail: 'Check the add-on quantities (minimum and maximum).' });
      lines = pr.lines; addonsTotal = pr.total;
      if (!(num(p.specialTotal) > 0)) return fail('SPECIAL_TOTAL_REQUIRED');
    } else {
      pkg = pkgOf(p.package);
      if (!pkg) return fail('INVALID_PACKAGE');
      const cap = pkg.maxGuests + (pkg.extraGuestFee ? pkg.maxExtraGuests : 0);
      if (guests > cap) return fail('MAX_GUESTS', { detail: `Maximum ${cap} guests for ${pkg.name}.` });
      if (nights < M.info.minNights) return fail('MIN_NIGHTS');
      const q = await api.getQuote(pkg.id, ci, co, guests, p.addons);
      if (!q.ok) return q;
      base = q.data.baseTotal; lines = q.data.addonsBreakdown; addonsTotal = q.data.addonsTotal; standard = q.data.total; breakdown = q.data.breakdown;
    }
    const special = p.specialTotal === '' || p.specialTotal === null || p.specialTotal === undefined ? null : Math.round(num(p.specialTotal));
    if (special !== null && special <= 0) return fail('INVALID_PRICE');
    const finalTotal = special !== null ? special : standard;
    const defAdv = isEvent ? ev.advance : pkg.advance;
    const advance = p.advance === undefined || p.advance === '' || p.advance === null ? defAdv : Math.round(num(p.advance));
    const warnings = [];
    if (advance < MIN_ADV) warnings.push(`Advance is below minimum ${inr(MIN_ADV)}`);
    if (advance > finalTotal) warnings.push(`Advance is more than the total ${inr(finalTotal)}`);
    if (special !== null && standard) {
      const pct = Math.round(Math.abs(special - standard) / standard * 100);
      if (pct) warnings.push(`Special price is ${pct}% ${special < standard ? 'below' : 'above'} standard (${inr(standard)})`);
    }
    return { ok: true, data: {
      bookingType: isEvent ? 'event' : 'stay', package: pkg ? pkg.id : '', packageName: pkg ? pkg.name : '', eventType: ev ? ev.id : '',
      checkIn: ci, checkOut: co, nights: nights, guests: guests, breakdown: breakdown, baseTotal: base, addonsBreakdown: lines, addonsTotal: addonsTotal,
      standardTotal: standard, finalTotal: finalTotal, isSpecialPrice: special !== null, advance: advance, minAdvance: MIN_ADV,
      balance: Math.max(0, finalTotal - advance), warnings: warnings
    } };
  }

  async function mockCreateLink(p) {
    const all = ensureSeed();
    if (p.requestId) {
      const dup = Object.values(all).find((b) => b.requestId && b.requestId === p.requestId);
      if (dup) return { ok: true, data: Object.assign(linkResult(tick(dup)), { duplicate: true }) };
    }
    const phone = cleanPhone(p.phone);
    if (!/^\d{10}$/.test(phone)) return fail('INVALID_PHONE');
    if (!String(p.name || '').trim()) return fail('MISSING_FIELD', { detail: 'Guest name is required.' });
    if (isDateStr(p.checkIn) && p.checkIn < M.today()) return fail('PAST_DATE');
    const q = await quoteFor(p);
    if (!q.ok) return q;
    const d = q.data;
    const hold = p.holdHours === undefined || p.holdHours === '' ? 24 : num(p.holdHours);
    if (![6, 12, 24, 48].includes(hold)) return fail('INVALID_HOLD_HOURS');
    const noAdv = !!p.confirmWithoutAdvance;
    if (noAdv && !String(p.note || '').trim()) return fail('NOTE_REQUIRED');
    if (!noAdv && (!Number.isInteger(d.advance) || d.advance < MIN_ADV || d.advance > d.finalTotal)) {
      return fail('INVALID_ADVANCE', { minAdvance: MIN_ADV, maxAdvance: d.finalTotal, detail: `Advance must be from ${inr(MIN_ADV)} to ${inr(d.finalTotal)}.` });
    }
    const c = conflictFor(d.checkIn, d.checkOut);
    if (c) return fail('DATES_UNAVAILABLE', { conflict: c });
    const id = 'BK-' + rand(6).toUpperCase();
    const ts = new Date().toISOString();
    const b = {
      bookingId: id, createdAt: ts, name: String(p.name).trim(), phone: phone, email: '', bookingType: d.bookingType,
      packageId: d.package || null, packageName: d.packageName, eventType: d.eventType || null, guests: d.guests,
      checkIn: d.checkIn, checkOut: d.checkOut, nights: d.nights, amount: noAdv ? 0 : d.advance, total: d.finalTotal, baseTotal: d.baseTotal,
      addons: d.addonsBreakdown, addonsTotal: d.addonsTotal, isSpecialPrice: d.isSpecialPrice, priceNote: String(p.priceNote || ''), staffNote: String(p.note || ''),
      status: noAdv ? 'CONFIRMED' : 'HOLD', source: noAdv ? 'walkin' : 'link', linkToken: rand(32), createdBy: session().name,
      holdExpiresAt: noAdv ? null : new Date(now() + hold * 36e5).toISOString(), advancePaid: noAdv ? 0 : null, balancePaid: 0, balanceMethod: '',
      confirmedAt: noAdv ? ts : null, utr: null, requestId: String(p.requestId || ''), notes: ''
    };
    b.balance = balanceOf(b);
    all[id] = b;
    save(all);
    const warnings = d.warnings.slice();
    if (p.leadId) {
      const list = leadsStore();
      const lead = list.find((l) => l.leadId === p.leadId);
      if (lead) { Object.assign(lead, { status: 'booked', bookingId: id }); saveLeads(list); } else warnings.push('Lead ' + p.leadId + ' not found; the booking still stands');
    }
    return { ok: true, data: Object.assign(linkResult(b), { warnings: warnings }) };
  }

  async function mockUpdateLink(p) {
    const all = ensureSeed();
    const b = all[p.bookingId];
    if (!b) return fail('NOT_FOUND');
    tick(b);
    if (b.source !== 'link') return fail('NOT_A_LINK');
    if (!['HOLD', 'PAYMENT_SUBMITTED'].includes(b.status)) return fail('INVALID_STATUS');
    const f = p.fields || {};
    const has = (k) => f[k] !== undefined;
    const next = {
      bookingType: b.bookingType, package: has('package') ? f.package : b.packageId, eventType: has('eventType') ? f.eventType : b.eventType,
      checkIn: has('checkIn') ? f.checkIn : b.checkIn, checkOut: has('checkOut') ? f.checkOut : b.checkOut, guests: has('guests') ? f.guests : b.guests,
      addons: has('addons') ? f.addons : (b.addons || []).map((l) => ({ id: l.id, qty: l.qty })),
      specialTotal: has('specialTotal') ? (f.specialTotal === '' ? null : f.specialTotal) : (b.isSpecialPrice ? b.total : null),
      advance: has('advance') && b.status === 'HOLD' ? f.advance : b.amount
    };
    const q = await quoteFor(next);
    if (!q.ok) return q;
    const d = q.data;
    if (b.status === 'HOLD' && (d.advance < MIN_ADV || d.advance > d.finalTotal)) return fail('INVALID_ADVANCE', { minAdvance: MIN_ADV, maxAdvance: d.finalTotal });
    if (d.checkIn !== b.checkIn || d.checkOut !== b.checkOut) {
      const c = conflictFor(d.checkIn, d.checkOut, b.bookingId);
      if (c) return fail('DATES_UNAVAILABLE', { conflict: c });
    }
    const before = { checkIn: b.checkIn, checkOut: b.checkOut, guests: b.guests, package: b.packageId, eventType: b.eventType, addons: JSON.stringify(b.addons), specialTotal: b.isSpecialPrice ? b.total : null, advance: b.amount, name: b.name, note: b.staffNote, total: b.total };
    Object.assign(b, {
      checkIn: d.checkIn, checkOut: d.checkOut, nights: d.nights, guests: d.guests, packageId: d.package || null, packageName: d.packageName, eventType: d.eventType || null,
      addons: d.addonsBreakdown, addonsTotal: d.addonsTotal, baseTotal: d.baseTotal, total: d.finalTotal, isSpecialPrice: d.isSpecialPrice, amount: d.advance,
      name: has('name') && String(f.name).trim() ? String(f.name).trim() : b.name, staffNote: has('note') ? String(f.note) : b.staffNote,
      priceNote: has('priceNote') ? String(f.priceNote) : b.priceNote, updatedBy: session().name, updatedAt: new Date().toISOString()
    });
    b.balance = balanceOf(b);
    const after = { checkIn: b.checkIn, checkOut: b.checkOut, guests: b.guests, package: b.packageId, eventType: b.eventType, addons: JSON.stringify(b.addons), specialTotal: b.isSpecialPrice ? b.total : null, advance: b.amount, name: b.name, note: b.staffNote, total: b.total };
    const changed = Object.keys(before).filter((k) => before[k] !== after[k]);
    save(all);
    return { ok: true, data: Object.assign(linkResult(b), { changed: changed, warnings: d.warnings }) };
  }

  function listRow(b) {
    return {
      bookingId: b.bookingId, firstName: firstName(b.name), phoneLast4: String(b.phone || '').slice(-4), checkIn: b.checkIn, checkOut: b.checkOut,
      nights: b.nights, guests: b.guests, bookingType: b.bookingType, package: b.packageId || '', packageName: b.packageName || '', eventType: b.eventType || '',
      status: b.status, source: b.source || 'web', total: num(b.total), advance: num(b.amount), advancePaid: b.advancePaid === null || b.advancePaid === undefined ? null : num(b.advancePaid),
      balance: balanceOf(b), balancePaid: num(b.balancePaid), remaining: remainingOf(b), isSpecialPrice: !!b.isSpecialPrice, createdBy: b.createdBy || '',
      holdExpiresAt: b.holdExpiresAt || null, token: b.linkToken || ''
    };
  }

  // ---- Mock import, leads, guests and past bookings (localStorage nsg_mock_leads / nsg_mock_imports) ----
  const LEADS_KEY = 'nsg_mock_leads';
  const IMPORTS_KEY = 'nsg_mock_imports';
  const readJson = (k, dflt) => { try { return JSON.parse(ls.get(k)) || dflt; } catch (e) { return dflt; } };
  const OPEN_LEAD = (l) => !['booked', 'lost'].includes(l.status);
  function leadsStore() {
    let list = readJson(LEADS_KEY, null);
    if (!list || (list[0] && /[A-Z]/.test(list[0].status))) { // re-seed data saved by an older mock (uppercase status)
      const d = (n) => M.addDays(M.today(), n);
      const mk = (id, o) => Object.assign({ leadId: id, email: '', enquiryDate: d(-3), interest: 'stay', eventType: '', packageId: '', preferredDate: '', guests: 0, budget: null, followUpDate: '', status: 'new', source: 'whatsapp', notes: '', bookingId: '', assignedTo: '', marketingOk: false }, o);
      list = [
        mk('LD-0001', { name: 'Sanjay Patel', phone: '9876512345', interest: 'event', eventType: 'birthday', preferredDate: d(40), guests: 60, budget: 60000, followUpDate: d(0), status: 'contacted', source: 'instagram', notes: 'Birthday party, wants DJ', marketingOk: true }),
        mk('LD-0002', { name: 'Divya Menon', phone: '9876523456', preferredDate: d(14), guests: 12, followUpDate: d(-2), status: 'quoted', source: 'phone', notes: 'Sent the Ground Floor price' }),
        mk('LD-0003', { name: 'Rahul Verma', phone: '9876534567', preferredDate: d(21), guests: 8, followUpDate: d(3), source: 'other' }),
        mk('LD-0004', { name: 'Fatima Shaikh', phone: '9876545678', interest: 'other', notes: 'Asked about day visits' }),
        // Same phone as the confirmed mock stay, so Guests shows a guest with a stay and a lead
        mk('LD-0005', { name: 'Arjun Reddy', phone: '9876533333', preferredDate: d(25), guests: 10, status: 'booked', bookingId: 'BK-LINK-CONF', source: 'referral', marketingOk: true })
      ];
      ls.set(LEADS_KEY, JSON.stringify(list));
    }
    return list;
  }
  const saveLeads = (list) => ls.set(LEADS_KEY, JSON.stringify(list));
  const importsStore = () => readJson(IMPORTS_KEY, { batches: [] });
  const saveImports = (s) => ls.set(IMPORTS_KEY, JSON.stringify(s));
  const pkgByText = (v) => {
    const s = String(v || '').trim().toLowerCase().replace(/\s+/g, '');
    if (!s) return null;
    const plain = (p) => p.name.toLowerCase().replace(/\s*\(mock\)/, '').replace(/\s+/g, '');
    return (M.info.packages || []).find((p) => p.id === s || plain(p) === s) || (M.info.packages || []).find((p) => plain(p).startsWith(s)) || null;
  };
  const clashText = (c) => `dates not free: clashes with ${c.status} ${c.bookingId ? 'booking ' + c.bookingId + ' ' : ''}(${c.name || 'blocked date'})`;
  const SI = () => window.NSG.StaffImport || null; // the app's own parser (staff-import.js) does the mock server's reading
  const say = (item) => (SI() && SI().describe ? SI().describe(item) : item.code);

  /** Server side of a preview: read raw cells, then package, status by date, clashes and duplicates */
  function mockImportPreview(p) {
    if (!['bookings', 'leads'].includes(p.kind)) return fail('INVALID_KIND', { detail: 'kind must be bookings or leads' });
    const rows = p.rows || [];
    if (rows.length > 500) return fail('TOO_MANY_ROWS', { detail: 'At most 500 rows per preview.' });
    const P = SI();
    if (!P) return fail('GENERIC_ERROR', { detail: 'Mock preview needs staff-import.js' });
    const fields = P.FIELDS[p.kind].map((f) => f[0]);
    const table = { headers: fields, rows: rows.map((r) => fields.map((f) => (r[f] == null ? '' : String(r[f])))) };
    const df = { DMY: 'dmy', MDY: 'mdy' }[String(p.dateFormat || '').toUpperCase()] || 'auto';
    const read = P.normalizeRows(p.kind, table, Object.fromEntries(fields.map((f, i) => [f, i])), df, M.today());
    const all = ensureSeed();
    const leads = leadsStore();
    const out = read.map((r, index) => {
      const n = r.norm, fixes = r.fixes.map(say);
      // Like the real server, a duplicate names the row by its place in the list sent (from 1)
      const errors = r.problems.map((x) => (x.code === 'DUPLICATE_IN_PASTE' ? `duplicate: same phone and ${p.kind === 'leads' ? 'enquiry date' : 'check-in'} as row ${x.n - 1}` : say(x)));
      let normalized;
      if (p.kind === 'leads') {
        if (n.phone && leads.some((l) => l.phone === n.phone && l.enquiryDate === (n.enquiryDate || M.today()))) errors.push('duplicate: this lead is already in Leads');
        normalized = { name: n.name, phone: n.phone, email: n.email, enquiryDate: n.enquiryDate || M.today(), interest: n.interest, preferredDate: n.preferredDate, guests: n.guests || '', budget: n.budget == null ? '' : n.budget, source: String(n.source || 'other').toLowerCase(), status: String(n.status || 'NEW').toLowerCase(), followUpDate: n.followUpDate, notes: n.notes };
      } else {
        const pk = pkgByText(n.package);
        if (n.package && !pk) fixes.push(say({ code: 'package', from: n.package }));
        let status = n.status;
        if (status === 'CONFIRMED' && n.checkOut && n.checkOut <= M.today()) status = 'COMPLETED';
        const total = n.totalAmount == null ? (n.advancePaid || 0) + (n.balancePaid || 0) : n.totalAmount;
        if (n.checkIn && n.checkOut && n.checkOut > n.checkIn) {
          const dup = Object.values(all).find((b) => b.phone === n.phone && b.checkIn === n.checkIn && !['EXPIRED', 'REJECTED'].includes(b.status));
          if (dup) errors.push(`duplicate: already in Bookings as ${dup.bookingId}`);
          else if (status === 'CONFIRMED') {
            const c = conflictFor(n.checkIn < M.today() ? M.today() : n.checkIn, n.checkOut);
            if (c) {
              const hit = all[c.bookingId];
              errors.push(say({ code: 'DATES_CLASH', name: c.name || 'Blocked date', checkIn: hit ? hit.checkIn : c.date, checkOut: hit ? hit.checkOut : M.addDays(c.date, 1) }));
            }
          }
        }
        normalized = { name: n.name, phone: n.phone, email: n.email, checkIn: n.checkIn, checkOut: n.checkOut, nights: n.checkIn && n.checkOut ? nightsBetween(n.checkIn, n.checkOut) : '', guests: n.guests || '', package: pk ? pk.id : '', bookingType: 'stay', eventType: '', totalAmount: total, advancePaid: n.advancePaid || 0, balancePaid: n.balancePaid || 0, balanceMethod: '', status: status, notes: n.notes };
      }
      return { index: index, state: errors.length ? 'error' : fixes.length ? 'fixed' : 'ok', errors: errors, fixes: fixes, normalized: normalized };
    });
    const summary = { ok: out.filter((r) => r.state === 'ok').length, fixed: out.filter((r) => r.state === 'fixed').length, error: out.filter((r) => r.state === 'error').length };
    return { ok: true, data: { kind: p.kind, dateFormat: p.dateFormat || 'auto', summary: summary, warnings: [], rows: out } };
  }

  function mockImportCommit(p) {
    if (!['bookings', 'leads'].includes(p.kind)) return fail('INVALID_KIND');
    const s = importsStore();
    const batchId = 'IMP-' + M.today().replace(/-/g, '') + '-' + rand(4);
    const all = ensureSeed();
    const leads = leadsStore();
    let imported = 0, blocking = 0;
    const skipped = [];
    (p.rows || []).forEach((r, index) => {
      if (p.kind === 'leads') {
        if (!r.name || !/^\d{10}$/.test(r.phone || '')) return skipped.push({ index: index, reason: 'name and a 10-digit phone are needed' });
        leads.push(Object.assign({ leadId: 'LD-' + rand(6).toUpperCase(), eventType: '', packageId: '', bookingId: '', assignedTo: '', marketingOk: false, createdAt: new Date().toISOString(), importBatch: batchId }, r));
        return imported++;
      }
      if (!isDateStr(r.checkIn) || !isDateStr(r.checkOut) || r.checkOut <= r.checkIn) return skipped.push({ index: index, reason: 'check-in and check-out dates are needed' });
      if (r.status === 'CONFIRMED') {
        const c = conflictFor(r.checkIn < M.today() ? M.today() : r.checkIn, r.checkOut);
        if (c) return skipped.push({ index: index, reason: clashText(c) });
      }
      if (Object.values(all).some((b) => b.phone === r.phone && b.checkIn === r.checkIn && !['EXPIRED', 'REJECTED'].includes(b.status))) return skipped.push({ index: index, reason: 'duplicate: already in Bookings' });
      const pk = pkgOf(r.package);
      const id = 'BK-' + rand(6).toUpperCase();
      const adv = num(r.advancePaid), bal = num(r.balancePaid);
      all[id] = {
        bookingId: id, createdAt: new Date().toISOString(), name: r.name, phone: r.phone, email: r.email || '', bookingType: 'stay',
        packageId: pk ? pk.id : null, packageName: pk ? pk.name : '', eventType: null, guests: num(r.guests) || 1,
        checkIn: r.checkIn, checkOut: r.checkOut, nights: nightsBetween(r.checkIn, r.checkOut), amount: adv, total: num(r.totalAmount), baseTotal: null,
        addons: [], addonsTotal: 0, isSpecialPrice: false, priceNote: '', staffNote: r.notes || '', status: r.status, source: 'import', linkToken: '',
        createdBy: session().name, holdExpiresAt: null, advancePaid: adv, balancePaid: bal, balanceMethod: bal ? 'other' : '', confirmedAt: new Date().toISOString(),
        utr: null, requestId: '', notes: '', importBatch: batchId
      };
      all[id].balance = balanceOf(all[id]);
      imported++;
      if (r.status === 'CONFIRMED' && r.checkOut > M.today()) blocking++;
    });
    save(all);
    saveLeads(leads);
    if (imported) {
      s.batches.unshift({ batchId: batchId, kind: p.kind, label: String(p.batchLabel || ''), count: imported, by: session().name, at: new Date().toISOString() });
      saveImports(s);
    }
    return { ok: true, data: { batchId: imported ? batchId : null, imported: imported, blocking: blocking, skipped: skipped } };
  }

  function mockImportBatches() {
    const all = ensureSeed();
    const leads = leadsStore();
    const batches = importsStore().batches.map((b) => Object.assign({}, b, {
      remaining: b.kind === 'leads' ? leads.filter((l) => l.importBatch === b.batchId).length : Object.values(all).filter((x) => x.importBatch === b.batchId).length,
      edited: 0
    }));
    return { ok: true, data: { batches: batches } };
  }

  function mockImportUndo(p) {
    const batch = importsStore().batches.find((b) => b.batchId === p.batchId);
    if (!batch) return fail('NOT_FOUND');
    let removed = 0;
    if (batch.kind === 'leads') {
      const list = leadsStore();
      const keep = list.filter((l) => l.importBatch !== batch.batchId);
      removed = list.length - keep.length;
      saveLeads(keep);
    } else {
      const all = ensureSeed();
      Object.keys(all).forEach((id) => { if (all[id].importBatch === batch.batchId) { delete all[id]; removed++; } });
      save(all);
    }
    return { ok: true, data: { batchId: batch.batchId, removed: removed, kept: [] } };
  }

  /** One past or future booking without a pay link: same rules as one import row */
  function mockAddPastBooking(p) {
    const f = p.fields || {};
    const all = ensureSeed();
    const errors = [];
    const phone = cleanPhone(f.phone);
    if (!String(f.name || '').trim()) errors.push('name is missing');
    if (!/^[6-9]\d{9}$/.test(phone) && !f.email) errors.push('phone is not a 10-digit mobile');
    const ci = f.checkIn, co = f.checkOut || (f.bookingType === 'event' && isDateStr(ci) ? M.addDays(ci, 1) : '');
    if (!isDateStr(ci) || !isDateStr(co) || co <= ci) errors.push('check-in and check-out are needed, check-out after check-in');
    const isEvent = f.bookingType === 'event';
    const pk = isEvent ? null : pkgOf(f.package) || pkgByText(f.package);
    const evt = isEvent ? evOf(f.eventType) : null;
    if (!isEvent && !pk) errors.push('package not found');
    if (isEvent && !evt) errors.push('event type not found');
    const adv = Math.round(num(f.advancePaid)), bal = Math.round(num(f.balancePaid));
    const total = f.totalAmount === '' || f.totalAmount == null ? adv + bal : Math.round(num(f.totalAmount));
    if (!(total > 0)) errors.push('total is missing');
    if (adv + bal > total) errors.push('advance and balance paid add up to more than the total');
    if (errors.length) return fail('INVALID_ROW', { errors: errors, detail: errors.join('; ') });
    const dup = Object.values(all).find((b) => b.phone === phone && b.checkIn === ci && !['EXPIRED', 'REJECTED'].includes(b.status));
    if (dup) return fail('DUPLICATE', { detail: `duplicate: already in Bookings as ${dup.bookingId}` });
    if (co > M.today()) {
      const c = conflictFor(ci < M.today() ? M.today() : ci, co);
      if (c) return fail('DATES_UNAVAILABLE', { conflict: c });
    }
    const id = 'BK-' + rand(6).toUpperCase();
    const ts = new Date().toISOString();
    all[id] = {
      bookingId: id, createdAt: ts, name: String(f.name).trim(), phone: phone, email: f.email || '', bookingType: isEvent ? 'event' : 'stay',
      packageId: pk ? pk.id : null, packageName: pk ? pk.name : '', eventType: evt ? evt.id : null, guests: Math.max(1, Math.round(num(f.guests)) || 1),
      checkIn: ci, checkOut: co, nights: nightsBetween(ci, co), amount: adv, total: total, baseTotal: null, addons: [], addonsTotal: 0,
      isSpecialPrice: false, priceNote: '', staffNote: String(f.notes || ''), status: co > M.today() ? 'CONFIRMED' : 'COMPLETED', source: 'walkin', linkToken: '',
      createdBy: session().name, holdExpiresAt: null, advancePaid: adv, balancePaid: bal, balanceMethod: bal ? 'other' : '', confirmedAt: ts, utr: null, requestId: '', notes: ''
    };
    all[id].balance = balanceOf(all[id]);
    save(all);
    const list = leadsStore();
    const lead = p.leadId && list.find((l) => l.leadId === p.leadId);
    if (lead) { Object.assign(lead, { status: 'booked', bookingId: id }); saveLeads(list); }
    return { ok: true, data: { booking: bookingOut(all[id]), fixes: [], warnings: p.leadId && !lead ? ['Lead ' + p.leadId + ' not found; the booking still stands'] : [] } };
  }

  function mockLeadSave(p) {
    const list = leadsStore();
    const f = Object.assign({}, p.fields || {});
    const bad = [];
    if (f.status !== undefined && !['new', 'contacted', 'quoted', 'booked', 'lost'].includes(String(f.status))) bad.push('status must be new, contacted, quoted, booked or lost');
    if (f.interest !== undefined && f.interest !== '' && !['stay', 'event', 'food', 'other'].includes(String(f.interest))) bad.push('interest must be stay, event, food or other');
    if (f.phone !== undefined && f.phone !== '' && !/^\d{10}$/.test(f.phone)) bad.push('phone is not a 10-digit mobile');
    if (bad.length) return fail('INVALID_ROW', { errors: bad, detail: bad.join('; ') });
    if (p.leadId) {
      const cur = list.find((x) => x.leadId === p.leadId);
      if (!cur) return fail('NOT_FOUND');
      Object.assign(cur, f, { updatedAt: new Date().toISOString(), updatedBy: session().name });
      saveLeads(list);
      return { ok: true, data: { created: false, warnings: [], lead: cur } };
    }
    if (!f.phone && !f.email) return fail('INVALID_ROW', { errors: ['a lead needs a phone or an email'], detail: 'a lead needs a phone or an email' });
    const same = list.find((l) => l.phone === f.phone && l.email === (f.email || '') && l.enquiryDate === (f.enquiryDate || M.today()));
    const lead = Object.assign({ leadId: 'LD-' + rand(6).toUpperCase(), name: '', phone: '', email: '', enquiryDate: M.today(), interest: 'stay', eventType: '', packageId: '', preferredDate: '', guests: 0, budget: null, followUpDate: '', status: 'new', source: 'other', notes: '', bookingId: '', assignedTo: '', marketingOk: false, createdAt: new Date().toISOString(), createdBy: session().name }, f);
    list.push(lead);
    saveLeads(list);
    return { ok: true, data: { created: true, warnings: same ? [`${same.leadId} already has the same contact and enquiry date`] : [], lead: lead } };
  }

  function mockGuests(p) {
    const all = ensureSeed();
    const by = {};
    const get = (phone, name) => (by[phone] = by[phone] || { phone: phone, name: name, email: '', firstSeen: '', lastStay: '', visits: 0, totalSpent: 0, source: '', marketingOk: false, notes: '' });
    Object.values(all).map(tick).sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1)).forEach((b) => {
      if (!b.phone) return;
      const g = get(b.phone, b.name);
      g.name = b.name;
      if (!g.firstSeen || b.checkIn < g.firstSeen) g.firstSeen = b.checkIn;
      if (!g.source) g.source = b.source === 'import' || b.source === 'walkin' || b.source === 'link' || b.source === 'web' ? (b.source === 'walkin' ? 'walkin' : 'other') : b.source;
      if (['CONFIRMED', 'COMPLETED'].includes(b.status)) {
        g.totalSpent += num(b.advancePaid) + num(b.balancePaid);
        if (b.checkIn <= M.today()) { g.visits++; if (b.checkIn > g.lastStay) g.lastStay = b.checkIn; }
      }
    });
    leadsStore().forEach((l) => { const g = get(l.phone, l.name); if (!g.firstSeen || l.enquiryDate < g.firstSeen) g.firstSeen = l.enquiryDate; if (l.source && (!g.source || g.source === 'other')) g.source = l.source; if (l.marketingOk) g.marketingOk = true; });
    const q = String(p.query || '').trim().toLowerCase();
    const digits = q.replace(/\D/g, '');
    const rows = Object.values(by).filter((g) => !q || (digits && g.phone.includes(digits)) || g.name.toLowerCase().includes(q))
      .sort((a, b) => (b.lastStay || '').localeCompare(a.lastStay || '') || a.name.localeCompare(b.name));
    return { ok: true, data: { total: rows.length, guests: rows.slice(0, 50) } };
  }

  function bookingOut(b) {
    return Object.assign(listRow(b), {
      name: b.name, phone: b.phone, email: b.email || '', utr: b.utr || '', notes: b.notes || '', staffNote: b.staffNote || '', priceNote: b.priceNote || '',
      createdAt: b.createdAt, confirmedAt: b.confirmedAt || null, updatedBy: b.updatedBy || '', updatedAt: b.updatedAt || null,
      balanceMethod: b.balanceMethod || '', settledAt: b.settledAt || null, settledBy: b.settledBy || '', addons: b.addons || [], addonsTotal: num(b.addonsTotal),
      baseTotal: b.baseTotal, payUrl: b.linkToken ? payUrlOf(b) : '', requestId: b.requestId || ''
    });
  }

  async function mockStaff(action, p) {
    if (action === 'staffLogin') return mockLogin(p);
    const denied = requireAuth();
    if (denied) return denied;
    const all = ensureSeed();
    const me = session().name;
    const find = () => { const b = all[p.bookingId]; if (b) tick(b); return b; };
    const invalidDates = () => (!isDateStr(p.from) || !isDateStr(p.to) || p.to <= p.from ? fail('INVALID_DATE') : null);
    switch (action) {
      case 'staffMe': return { ok: true, data: { name: me } };
      case 'staffLogout': ls.set(SESSION_KEY, null); return { ok: true, data: { message: 'Logged out.' } };
      case 'staffLookupPhone': {
        const phone = cleanPhone(p.phone);
        const rows = Object.values(all).filter((b) => b.phone === phone).map(tick);
        if (!rows.length) return { ok: true, data: { found: false } };
        const conf = rows.filter((b) => b.status === 'CONFIRMED').sort((a, b) => (a.checkIn < b.checkIn ? 1 : -1));
        const last = conf[0] ? new Date(utc(conf[0].checkIn)) : null;
        return { ok: true, data: { found: true, name: rows[rows.length - 1].name, visits: conf.length, lastStay: last ? `${MONS[last.getUTCMonth()]} ${last.getUTCFullYear()}` : '' } };
      }
      case 'staffQuote': return quoteFor(p);
      case 'staffCreateLink': return mockCreateLink(p);
      case 'staffUpdateLink': return mockUpdateLink(p);
      case 'staffExtendHold': {
        const b = find();
        if (!b) return fail('NOT_FOUND');
        if (![6, 24].includes(num(p.hours))) return fail('INVALID_HOLD_HOURS');
        if (b.status === 'HOLD') b.holdExpiresAt = new Date(new Date(b.holdExpiresAt).getTime() + num(p.hours) * 36e5).toISOString();
        else if (b.status === 'EXPIRED') {
          const c = conflictFor(b.checkIn, b.checkOut, b.bookingId);
          if (c) return fail('DATES_UNAVAILABLE', { conflict: c });
          b.status = 'HOLD';
          b.holdExpiresAt = new Date(now() + num(p.hours) * 36e5).toISOString();
          save(all);
          return { ok: true, data: { bookingId: b.bookingId, status: 'HOLD', holdExpiresAt: b.holdExpiresAt, revived: true } };
        } else return fail('INVALID_STATUS');
        save(all);
        return { ok: true, data: { bookingId: b.bookingId, status: b.status, holdExpiresAt: b.holdExpiresAt, revived: false } };
      }
      case 'staffConfirm': {
        const b = find();
        if (!b) return fail('NOT_FOUND');
        if (b.status === 'CONFIRMED') return { ok: true, data: { bookingId: b.bookingId, status: 'CONFIRMED', already: true, advancePaid: num(b.advancePaid), balance: balanceOf(b), warnings: [] } };
        if (!(b.status === 'PAYMENT_SUBMITTED' || (b.status === 'EXPIRED' && b.utr))) return fail('INVALID_STATUS');
        if (b.status === 'EXPIRED') { const c = conflictFor(b.checkIn, b.checkOut, b.bookingId); if (c) return fail('DATES_TAKEN', { conflict: c }); }
        const received = p.amountReceived === undefined ? num(b.amount) : Math.round(num(p.amountReceived));
        if (received < 0) return fail('INVALID_AMOUNT');
        const warnings = received !== num(b.amount) ? [`Received ${inr(received)} but the agreed advance was ${inr(b.amount)}`] : [];
        Object.assign(b, { status: 'CONFIRMED', advancePaid: received, confirmedAt: new Date().toISOString(), updatedBy: me });
        delete b.autoConfirmAt;
        b.balance = balanceOf(b);
        save(all);
        return { ok: true, data: { bookingId: b.bookingId, status: 'CONFIRMED', already: false, advancePaid: received, balance: b.balance, warnings: warnings } };
      }
      case 'staffReject': {
        const b = find();
        if (!b) return fail('NOT_FOUND');
        if (b.status === 'REJECTED') return { ok: true, data: { bookingId: b.bookingId, status: 'REJECTED', already: true } };
        if (b.status !== 'PAYMENT_SUBMITTED') return fail('INVALID_STATUS');
        Object.assign(b, { status: 'REJECTED', updatedBy: me });
        delete b.autoConfirmAt;
        save(all);
        return { ok: true, data: { bookingId: b.bookingId, status: 'REJECTED', already: false } };
      }
      case 'staffCollectBalance': {
        const b = find();
        if (!b) return fail('NOT_FOUND');
        if (!['CONFIRMED', 'COMPLETED'].includes(b.status)) return fail('INVALID_STATUS');
        if (!['cash', 'upi', 'other'].includes(String(p.method))) return fail('INVALID_METHOD');
        const amt = Math.round(num(p.amount));
        const remaining = remainingOf(b);
        if (!(amt > 0) || amt > remaining) return fail('INVALID_AMOUNT', { remaining: remaining });
        Object.assign(b, { balancePaid: num(b.balancePaid) + amt, balanceMethod: p.method, settledAt: new Date().toISOString(), settledBy: me });
        save(all);
        return { ok: true, data: { bookingId: b.bookingId, balancePaid: b.balancePaid, balanceMethod: b.balanceMethod, remaining: remainingOf(b) } };
      }
      case 'staffCancel': {
        if (!String(p.reason || '').trim()) return fail('MISSING_FIELD', { detail: 'reason is required' });
        const b = find();
        if (!b) return fail('NOT_FOUND');
        if (b.status === 'CANCELLED') return { ok: true, data: { bookingId: b.bookingId, status: 'CANCELLED', already: true } };
        if (!['HOLD', 'PAYMENT_SUBMITTED', 'CONFIRMED', 'EXPIRED'].includes(b.status)) return fail('INVALID_STATUS');
        Object.assign(b, { status: 'CANCELLED', updatedBy: me, staffNote: [b.staffNote, `Cancelled by ${me}: ${p.reason}`].filter(Boolean).join(' | ') });
        save(all);
        return { ok: true, data: { bookingId: b.bookingId, status: 'CANCELLED', already: false } };
      }
      case 'staffBlock': {
        const dates = (p.dates || []).filter(isDateStr);
        if (!dates.length || dates.length > 60) return fail('INVALID_DATE');
        for (const d of dates) {
          const hit = Object.values(all).find((b) => ACTIVE.includes(tick(b).status) && b.checkIn <= d && b.checkOut > d);
          if (hit) return fail('DATES_UNAVAILABLE', { conflict: { date: d, name: firstName(hit.name), source: hit.source || 'web', status: hit.status, bookingId: hit.bookingId } });
        }
        const list = blocks();
        const already = [], blocked = [];
        dates.forEach((d) => {
          if (list.some((x) => x.date === d)) already.push(d);
          else { list.push({ date: d, reason: String(p.note || ''), addedBy: me }); blocked.push(d); }
        });
        M.saveBlocks(list);
        return { ok: true, data: { blocked: blocked, alreadyBlocked: already } };
      }
      case 'staffUnblock': {
        const dates = (p.dates || []).filter(isDateStr);
        const list = blocks();
        const un = [], not = [];
        dates.forEach((d) => (list.some((x) => x.date === d) ? un.push(d) : not.push(d)));
        M.saveBlocks(list.filter((x) => !un.includes(x.date)));
        return { ok: true, data: { unblocked: un, notBlocked: not } };
      }
      case 'staffList': {
        const bad = invalidDates();
        if (bad) return bad;
        const rows = Object.values(all).map(tick).filter((b) => b.checkIn < p.to && b.checkOut > p.from && (!p.phone || b.phone === p.phone)).sort((a, b) => (a.checkIn < b.checkIn ? -1 : 1)).map(listRow);
        const blk = blocks().filter((x) => x.date >= p.from && x.date < p.to).map((x) => ({ blockId: 'BLOCK-' + x.date, date: x.date, reason: x.reason || '', addedBy: x.addedBy || '' }));
        save(all);
        return { ok: true, data: Object.assign({ from: p.from, to: p.to, bookings: rows, blocks: blk }, p.phone ? { phone: p.phone } : {}) };
      }
      case 'staffCalendar': {
        const bad = invalidDates();
        if (bad) return bad;
        const rank = { free: 0, blocked: 1, hold: 2, pending: 3, confirmed: 4 };
        const byStatus = { HOLD: 'hold', PAYMENT_SUBMITTED: 'pending', CONFIRMED: 'confirmed' };
        const active = Object.values(all).map(tick).filter((b) => ACTIVE.includes(b.status));
        const blk = new Set(blocks().map((x) => x.date));
        const days = eachNight(p.from, p.to).map((d) => {
          let state = blk.has(d) ? 'blocked' : 'free';
          active.forEach((b) => { if (b.checkIn <= d && b.checkOut > d && rank[byStatus[b.status]] > rank[state]) state = byStatus[b.status]; });
          return { date: d, state: state };
        });
        return { ok: true, data: { from: p.from, to: p.to, days: days } };
      }
      case 'staffBooking': {
        const b = find();
        if (!b) return fail('NOT_FOUND');
        return { ok: true, data: { booking: bookingOut(b) } };
      }
      case 'staffResendMessage': {
        const b = find();
        if (!b) return fail('NOT_FOUND');
        if (!b.linkToken) return fail('NOT_A_LINK');
        const msg = guestMessage(b);
        return { ok: true, data: { bookingId: b.bookingId, status: b.status, payUrl: payUrlOf(b), guestMessage: msg, waUrl: waUrlOf(b, msg) } };
      }
      case 'staffReviewMessage': {
        const b = find();
        if (!b) return fail('NOT_FOUND');
        if (!['CONFIRMED', 'COMPLETED'].includes(b.status)) return fail('INVALID_STATUS');
        const msg = `Hi ${firstName(b.name)}! Thank you for choosing NSG Royal Resort. We hope you had a wonderful time with us.\nIf you have a minute, a Google review would mean a lot to us: https://example.com/MOCK-review-link\nThank you!`;
        return { ok: true, data: { bookingId: b.bookingId, message: msg, waUrl: waUrlOf(b, msg) } };
      }
      case 'staffImportPreview': return mockImportPreview(p);
      case 'staffImportCommit': return mockImportCommit(p);
      case 'staffImportBatches': return mockImportBatches();
      case 'staffImportUndo': return mockImportUndo(p);
      case 'staffAddPastBooking': return mockAddPastBooking(p);
      case 'staffLeadSave': return mockLeadSave(p);
      case 'staffLeads': {
        const rows = leadsStore().filter((l) => (!p.status || l.status === String(p.status).toLowerCase()) && (!p.from || l.enquiryDate >= p.from) && (!p.to || l.enquiryDate <= p.to))
          .sort((a, b) => (a.followUpDate || '9') .localeCompare(b.followUpDate || '9') || String(b.enquiryDate).localeCompare(String(a.enquiryDate)));
        return { ok: true, data: { total: rows.length, leads: rows } };
      }
      case 'staffLeadConvert': {
        const l = leadsStore().find((x) => x.leadId === p.leadId);
        if (!l) return fail('NOT_FOUND');
        const ev = l.interest === 'event';
        const d = l.preferredDate && l.preferredDate >= M.today() ? l.preferredDate : '';
        return { ok: true, data: { leadId: l.leadId, warnings: [], fields: { leadId: l.leadId, bookingType: ev ? 'event' : 'stay', package: ev ? '' : l.packageId || '', eventType: ev ? l.eventType || '' : '', checkIn: d, checkOut: ev && d ? M.addDays(d, 1) : '', guests: l.guests || '', name: l.name, phone: l.phone, note: l.notes || '' } } };
      }
      case 'staffGuests': return mockGuests(p);
      default: return fail('GENERIC_ERROR', { detail: 'Unknown action ' + action });
    }
  }
  /* MOCK:END */
})();
