/* NSG ROYAL RESORT — staff-import.js: the staff app's "Import data" screen (staff.html), 4 steps:
   choose + paste/upload, match columns, preview (staffImportPreview in chunks of 200), import (one
   staffImportCommit, checked against staffImportBatches if the reply is lost) with undo and history. The parser and normaliser at the top have no DOM access
   (Node can require this file to test them). Text: site.json "staff.import". */
(function (root) {
  'use strict';

  // =========================================================================
  // Parser and normaliser (pure)
  // =========================================================================

  /** Rows of cells from delimited text; quoted cells may hold the delimiter, newlines and "" (Sheets and CSV both do this) */
  function parseTable(text, delim) {
    const rows = [];
    let row = [], cell = '', quoted = false, i = 0;
    const s = String(text || '').replace(/^\uFEFF/, '');
    const endCell = () => { row.push(cell); cell = ''; };
    const endRow = () => { endCell(); if (row.some((c) => c.trim() !== '')) rows.push(row.map((c) => c.trim())); row = []; };
    while (i < s.length) {
      const c = s[i];
      if (quoted) {
        if (c === '"' && s[i + 1] === '"') { cell += '"'; i += 2; continue; }
        if (c === '"') { quoted = false; i++; continue; }
        cell += c; i++; continue;
      }
      if (c === '"' && cell.trim() === '') { quoted = true; cell = ''; i++; continue; }
      if (c === delim) { endCell(); i++; continue; }
      if (c === '\r') { i++; continue; }
      if (c === '\n') { endRow(); i++; continue; }
      cell += c; i++;
    }
    endRow();
    return rows;
  }
  /** First row = headers (blank or repeated names get "Column N"); every data row padded to the header width */
  function toTable(rows) {
    if (!rows.length) return { headers: [], rows: [] };
    const seen = {};
    const headers = rows[0].map((h, i) => {
      let name = String(h || '').trim() || `Column ${i + 1}`;
      if (seen[name.toLowerCase()]) name = `${name} (${i + 1})`;
      seen[name.toLowerCase()] = true;
      return name;
    });
    const data = rows.slice(1).map((r) => headers.map((h, i) => (r[i] === undefined ? '' : r[i])));
    return { headers: headers, rows: data };
  }
  /** Pasted text from Google Sheets is tab-separated; anything without a tab in the header line is read as CSV */
  const parsePaste = (text) => toTable(parseTable(text, String(text || '').split('\n')[0].includes('\t') ? '\t' : ','));
  const parseCSV = (text) => toTable(parseTable(text, ','));

  // Target fields per kind; type drives normalising. Aliases are header names with case and punctuation removed.
  const FIELDS = {
    bookings: [
      ['name', 'text', true], ['phone', 'phone', true], ['email', 'text'], ['checkIn', 'date', true], ['checkOut', 'date', true], ['package', 'text'],
      ['guests', 'int'], ['totalAmount', 'amount'], ['advancePaid', 'amount'], ['balancePaid', 'amount'], ['status', 'status'], ['source', 'text'], ['notes', 'text']
    ],
    leads: [
      ['name', 'text', true], ['phone', 'phone', true], ['email', 'text'], ['enquiryDate', 'date'], ['interest', 'interest'], ['preferredDate', 'date'],
      ['guests', 'int'], ['budget', 'amount'], ['followUpDate', 'date'], ['status', 'status'], ['source', 'text'], ['notes', 'text']
    ]
  };
  const ALIASES = {
    name: ['name', 'guest', 'guestname', 'customer', 'customername', 'client', 'clientname', 'fullname', 'person', 'bookedby'],
    phone: ['phone', 'mobile', 'mobileno', 'mobilenumber', 'phno', 'phoneno', 'phonenumber', 'ph', 'contact', 'contactno', 'contactnumber', 'cell', 'whatsapp', 'whatsappno', 'number', 'mob'],
    email: ['email', 'emailid', 'mail', 'emailaddress'],
    checkIn: ['checkin', 'checkindate', 'from', 'fromdate', 'arrival', 'arrivaldate', 'date', 'startdate', 'in', 'datefrom', 'bookingdate', 'stayfrom'],
    checkOut: ['checkout', 'checkoutdate', 'to', 'todate', 'departure', 'departuredate', 'enddate', 'out', 'dateto', 'till', 'until', 'stayto'],
    package: ['package', 'pkg', 'packagename', 'plan', 'room', 'rooms', 'roomtype', 'property', 'type', 'unit'],
    guests: ['guests', 'pax', 'noofguests', 'guestcount', 'people', 'persons', 'members', 'adults', 'count', 'heads'],
    totalAmount: ['total', 'amount', 'amt', 'totalamount', 'totalamt', 'price', 'rent', 'tariff', 'bill', 'billamount', 'value', 'cost', 'charges'],
    advancePaid: ['advancepaid', 'advance', 'adv', 'advanceamount', 'paid', 'amountpaid', 'deposit', 'token', 'tokenamount', 'booking amount'],
    balancePaid: ['balancepaid', 'balance', 'bal', 'balanceamount', 'balamt', 'remainingpaid', 'paidatresort', 'secondpayment'],
    status: ['status', 'bookingstatus', 'state', 'stage', 'leadstatus'],
    source: ['source', 'channel', 'via', 'platform', 'referral', 'referredby', 'leadsource', 'bookedvia'],
    notes: ['notes', 'note', 'remarks', 'remark', 'comments', 'comment', 'details', 'description', 'info', 'special requests'],
    enquiryDate: ['enquirydate', 'inquirydate', 'enquiry', 'inquiry', 'enquiredon', 'date', 'leaddate', 'createdon', 'received', 'receivedon', 'timestamp'],
    interest: ['interest', 'interestedin', 'for', 'purpose', 'occasion', 'event', 'eventtype', 'requirement', 'lookingfor', 'type', 'enquiryfor'],
    preferredDate: ['preferreddate', 'eventdate', 'functiondate', 'preferred', 'datewanted', 'when', 'checkin', 'from', 'traveldate', 'bookingdate'],
    budget: ['budget', 'amount', 'amt', 'expectedbudget', 'expected', 'price'],
    followUpDate: ['followupdate', 'followup', 'nextfollowup', 'followupon', 'callback', 'callbackdate', 'nextcall', 'reminder', 'next', 'nextdate']
  };
  const normHeader = (h) => String(h || '').toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]/g, '');

  /**
   * Picks a header for each field. A saved mapping (header names per field, last import of this kind) wins when
   * that header is still there; then exact alias matches, then prefix/contains matches. Each header is used once.
   * Returns { field: headerIndex } with -1 for "not in my sheet".
   */
  function guessMapping(kind, headers, saved) {
    const fields = FIELDS[kind].map((f) => f[0]);
    const hs = headers.map(normHeader);
    const map = {};
    const used = new Set();
    fields.forEach((f) => {
      const i = saved && saved[f] ? headers.indexOf(saved[f]) : -1;
      if (i >= 0 && !used.has(i)) { map[f] = i; used.add(i); }
    });
    const cands = [];
    fields.forEach((f, fi) => {
      if (map[f] !== undefined) return;
      (ALIASES[f] || []).forEach((alias, ai) => {
        const a = normHeader(alias);
        hs.forEach((h, hi) => {
          if (!h) return;
          let score = 0;
          if (h === a) score = 1000 - ai;
          else if (a.length >= 3 && (h.startsWith(a) || (h.length >= 3 && a.startsWith(h)))) score = 500 - ai;
          else if (a.length >= 4 && h.includes(a)) score = 200 - ai;
          if (score) cands.push([score, fi, f, hi]);
        });
      });
    });
    cands.sort((x, y) => y[0] - x[0] || x[1] - y[1]);
    cands.forEach(([, , f, hi]) => { if (map[f] === undefined && !used.has(hi)) { map[f] = hi; used.add(hi); } });
    fields.forEach((f) => { if (map[f] === undefined) map[f] = -1; });
    return map;
  }

  // ---- values ----
  const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12 };
  const pad = (n) => String(n).padStart(2, '0');
  function isoOf(y, m, d) {
    if (y < 100) y += 2000;
    const dt = new Date(Date.UTC(y, m - 1, d));
    return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d && y >= 2000 && y <= 2100 ? `${y}-${pad(m)}-${pad(d)}` : '';
  }
  /** "dmy" or "mdy" for a column of numeric dates: a first part over 12 means day first, a second part over 12 means month first; else day first (India) */
  function detectDateOrder(values) {
    let dmy = false, mdy = false;
    (values || []).forEach((v) => {
      const m = /^\s*(\d{1,2})[/.\-\s](\d{1,2})(?:[/.\-\s](\d{2,4}))?\s*$/.exec(String(v || ''));
      if (!m) return;
      if (Number(m[1]) > 12) dmy = true;
      if (Number(m[2]) > 12) mdy = true;
    });
    return mdy && !dmy ? 'mdy' : 'dmy';
  }
  /**
   * One date cell -> { date: 'YYYY-MM-DD' | '', error, noYear }. order: 'dmy' | 'mdy' for numeric dates.
   * Reads 2026-01-05, 05/01/2026, 5-1-26, 5.1.2026, 5 Jan 2026, 05-Jan-26, Jan 5, 2026, 5th January, Sheets serial numbers.
   */
  function parseDate(value, order, today) {
    const v = String(value == null ? '' : value).trim();
    if (!v) return { date: '', error: false, noYear: false };
    const year = Number(String(today || new Date().toISOString()).slice(0, 4));
    let m = /^(\d{4})[/.\-](\d{1,2})[/.\-](\d{1,2})(?:[ T].*)?$/.exec(v);
    if (m) { const d = isoOf(+m[1], +m[2], +m[3]); return { date: d, error: !d, noYear: false }; }
    m = /^(\d{1,2})[/.\-\s](\d{1,2})(?:[/.\-\s](\d{2}|\d{4}))?(?:\s+\d{1,2}:\d{2}.*)?$/.exec(v);
    if (m) {
      const a = +m[1], b = +m[2];
      const [d, mo] = order === 'mdy' ? [b, a] : [a, b];
      const iso = isoOf(m[3] ? +m[3] : year, mo, d);
      return { date: iso, error: !iso, noYear: !m[3] && !!iso };
    }
    const words = v.toLowerCase().replace(/,/g, ' ').replace(/(\d)(st|nd|rd|th)\b/g, '$1').split(/[\s/.\-]+/).filter(Boolean);
    if (words.length >= 2 && words.length <= 4) {
      let d = 0, mo = 0, y = 0;
      words.forEach((w) => {
        const mon = MONTHS[w.slice(0, 4)] || MONTHS[w.slice(0, 3)];
        if (/^[a-z]+$/.test(w) && mon) mo = mon;
        else if (/^\d{4}$/.test(w)) y = +w;
        else if (/^\d{1,2}$/.test(w)) { if (!d) d = +w; else y = +w; }
      });
      if (mo && d) {
        const iso = isoOf(y || year, mo, d);
        return { date: iso, error: !iso, noYear: !y && !!iso };
      }
    }
    // Spreadsheet serial day number (1900 date system), e.g. 46027 = 2026-01-05
    if (/^\d{5}$/.test(v) && +v > 36000 && +v < 73000) {
      return { date: new Date(Date.UTC(1899, 11, 30) + +v * 864e5).toISOString().slice(0, 10), error: false, noYear: false };
    }
    return { date: '', error: true, noYear: false };
  }
  /** "₹12,000", "Rs. 12000/-", "12k", "1.5 lakh" -> number (scaled: a k/lakh suffix was read); blank -> null */
  function parseAmount(value) {
    const raw = String(value == null ? '' : value).trim();
    if (!raw) return { value: null, error: false };
    let s = raw.toLowerCase().replace(/₹|rs\.?|inr|\/-|,|\s/g, '');
    let mult = 1;
    if (/(lakhs?|lacs?|l)$/.test(s)) { mult = 100000; s = s.replace(/(lakhs?|lacs?|l)$/, ''); } else if (/k$/.test(s)) { mult = 1000; s = s.replace(/k$/, ''); }
    if (!/^\d+(\.\d+)?$/.test(s)) return { value: null, error: true };
    return { value: Math.round(Number(s) * mult), error: false, scaled: mult > 1 };
  }
  /** First Indian mobile in the cell -> { phone, error, several } */
  function parsePhone(value) {
    const raw = String(value == null ? '' : value).trim();
    const parts = raw.split(/[/,;|]|\bor\b|&/i).map((p) => p.replace(/\D/g, '')).filter((p) => p.length >= 10);
    let p = parts[0] || raw.replace(/\D/g, '');
    if (p.length === 12 && p.startsWith('91')) p = p.slice(2);
    if (p.length === 11 && p.startsWith('0')) p = p.slice(1);
    return { phone: /^[6-9]\d{9}$/.test(p) ? p : '', error: !/^[6-9]\d{9}$/.test(p), several: parts.length > 1 };
  }
  const BOOKING_STATUS = [[/cancel|refund|no.?show|void/, 'CANCELLED'], [/confirm|book|paid|done|complet|check(ed)?.?out|stay(ed)?|advance|success/, 'CONFIRMED']];
  const LEAD_STATUS = [[/lost|not.?interest|cancel|dead|drop|closed|no$|reject/, 'LOST'], [/book|convert|won|confirm|paid/, 'BOOKED'], [/quot|price|sent|negotia|proposal/, 'QUOTED'], [/contact|call|spoke|talk|follow|replied|pending|wip|progress/, 'CONTACTED'], [/^new$|fresh|open|^$/, 'NEW']];
  /** Status text -> code; blank is CONFIRMED (bookings) or NEW (leads) without a note, anything unclear is noted as fixed */
  function mapStatus(kind, value) {
    const v = String(value || '').trim().toLowerCase();
    const table = kind === 'leads' ? LEAD_STATUS : BOOKING_STATUS;
    const dflt = kind === 'leads' ? 'NEW' : 'CONFIRMED';
    if (!v) return { value: dflt, fixed: false };
    const hit = table.find(([re]) => re.test(v));
    const code = hit ? hit[1] : dflt;
    return { value: code, fixed: !hit || v !== code.toLowerCase() };
  }
  /** Interest text -> stay | event | other */
  function mapInterest(value) {
    const v = String(value || '').trim().toLowerCase();
    if (!v) return { value: 'stay', fixed: false };
    if (/wed|marri|birth|party|event|function|corporate|haldi|engage|sangeet|mehendi|reception|anniversar|celebrat|get.?together|reunion|meet/.test(v)) return { value: 'event', fixed: v !== 'event' };
    if (/stay|room|villa|night|getaway|weekend|holiday|vacation|family|trip|resort|staycation|pool/.test(v)) return { value: 'stay', fixed: v !== 'stay' };
    return { value: 'other', fixed: v !== 'other' };
  }

  /**
   * Maps and normalises every pasted row. Returns [{ row, raw, norm, fixes, problems }] where row is the sheet row
   * number (header = row 1), norm holds clean values ready for the API, and fixes/problems are { code, ...vars }.
   * dateFormat: 'auto' (per column, see detectDateOrder) | 'dmy' | 'mdy'.
   */
  function normalizeRows(kind, table, mapping, dateFormat, today) {
    const fields = FIELDS[kind];
    const col = (r, f) => (mapping[f] >= 0 ? String(r[mapping[f]] || '').trim() : '');
    const orders = {};
    fields.filter((f) => f[1] === 'date').forEach(([f]) => {
      orders[f] = dateFormat === 'mdy' || dateFormat === 'dmy' ? dateFormat : detectDateOrder(table.rows.map((r) => col(r, f)));
    });
    const seen = {};
    return table.rows.map((r, idx) => {
      const out = { row: idx + 2, raw: r, norm: {}, fixes: [], problems: [] };
      fields.forEach(([f, type, required]) => {
        const v = col(r, f);
        if (type === 'phone') {
          const p = parsePhone(v);
          out.norm.phone = p.phone;
          if (p.error) out.problems.push({ code: 'INVALID_PHONE', value: v || '—' });
          else if (p.several) out.fixes.push({ code: 'firstPhone', to: p.phone });
        } else if (type === 'date') {
          const d = parseDate(v, orders[f], today);
          out.norm[f] = d.date;
          if (!v) { if (required) out.problems.push({ code: 'MISSING_DATE', field: f }); } else if (d.error) out.problems.push({ code: 'INVALID_DATE', field: f, value: v });
          else if (d.noYear) out.fixes.push({ code: 'year', field: f, year: d.date.slice(0, 4) });
        } else if (type === 'amount') {
          const a = parseAmount(v);
          out.norm[f] = a.value;
          if (a.error) out.problems.push({ code: 'INVALID_AMOUNT', field: f, value: v });
          else if (a.scaled) out.fixes.push({ code: 'amount', field: f, from: v, to: a.value });
        } else if (type === 'int') {
          const n = parseInt(String(v).replace(/\D/g, ''), 10);
          out.norm[f] = isFinite(n) ? n : 0;
        } else if (type === 'status') {
          const s = mapStatus(kind, v);
          out.norm.status = s.value;
          if (s.fixed) out.fixes.push({ code: 'status', from: v, to: s.value });
        } else if (type === 'interest') {
          const s = mapInterest(v);
          out.norm.interest = s.value;
          if (s.fixed) out.fixes.push({ code: 'interest', from: v, to: s.value });
        } else {
          out.norm[f] = v;
          if (required && !v) out.problems.push({ code: 'MISSING_NAME' });
        }
      });
      const n = out.norm;
      if (kind === 'bookings') {
        if (n.checkIn && n.checkOut && n.checkOut <= n.checkIn) out.problems.push({ code: 'INVALID_RANGE' });
        const paid = (n.advancePaid || 0) + (n.balancePaid || 0);
        if (n.totalAmount !== null && n.totalAmount !== undefined && paid > n.totalAmount) out.problems.push({ code: 'PAID_MORE', paid: paid, total: n.totalAmount });
      }
      // The same guest twice in this paste: same phone (+ same check-in for bookings)
      const key = n.phone ? n.phone + (kind === 'bookings' ? '|' + n.checkIn : '') : '';
      if (key && seen[key]) out.problems.push({ code: 'DUPLICATE_IN_PASTE', n: seen[key] });
      else if (key) seen[key] = out.row;
      return out;
    });
  }
  /**
   * How each mapped date column will be read: [{ field, order, example, date }] for numeric columns where the order
   * was a guess (Auto, and no value like 13/01 to prove it), so the preview can say "read 05/01/2026 as 5 Jan".
   */
  function dateNotes(kind, table, mapping, dateFormat, today) {
    if (dateFormat !== 'auto') return [];
    return FIELDS[kind].filter((f) => f[1] === 'date' && mapping[f[0]] >= 0).map(([f]) => {
      const vals = table.rows.map((r) => String(r[mapping[f]] || '').trim());
      const re = /^\s*(\d{1,2})[/.\-\s](\d{1,2})(?:[/.\-\s](\d{2,4}))?\s*$/;
      if (vals.some((v) => { const m = re.exec(v); return m && (+m[1] > 12 || +m[2] > 12); })) return null;
      const example = vals.find((v) => { const m = re.exec(v); return m && m[1] !== m[2]; });
      if (!example) return null;
      const order = detectDateOrder(vals);
      return { field: f, order: order, example: example, date: parseDate(example, order, today).date };
    }).filter(Boolean);
  }
  /** Raw cell text per mapped field, as the server's staffImportPreview reads it */
  const rawFields = (kind, rowCells, mapping) => Object.fromEntries(FIELDS[kind].filter(([f]) => mapping[f] >= 0).map(([f]) => [f, String(rowCells[mapping[f]] || '').trim()]));
  const rowStatus = (r) => (r.problems.length ? 'problem' : r.fixes.length ? 'fixed' : 'ready');
  /** CSV text (comma, quoted where needed) of the problem rows with their original columns plus a Problem column */
  function problemsCsv(headers, rows, describe, problemHeader) {
    const q = (v) => { const s = String(v == null ? '' : v); return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
    const lines = [headers.concat(problemHeader || 'Problem').map(q).join(',')];
    rows.forEach((r) => lines.push(r.raw.concat(r.problems.map(describe).join('; ')).map(q).join(',')));
    return lines.join('\r\n') + '\r\n';
  }

  const P = { parseTable: parseTable, parsePaste: parsePaste, parseCSV: parseCSV, FIELDS: FIELDS, guessMapping: guessMapping, detectDateOrder: detectDateOrder, parseDate: parseDate, parseAmount: parseAmount, parsePhone: parsePhone, mapStatus: mapStatus, mapInterest: mapInterest, normalizeRows: normalizeRows, dateNotes: dateNotes, rawFields: rawFields, rowStatus: rowStatus, problemsCsv: problemsCsv };
  if (typeof module === 'object' && module.exports) module.exports = P;
  if (!root || !root.document) return;
  root.NSG = root.NSG || {};
  root.NSG.StaffImport = P;

  // =========================================================================
  // Import screen (docs/api.md "Import old bookings and leads")
  // =========================================================================
  const S = root.NSG.Staff;
  if (!S) return;
  const t = S.t, ti = t.import || {}, api = S.api, esc = S.esc, fill = S.fill, icon = S.icon, inr = S.inr, st = S.state;
  const F = api.fmt;
  const $ = (id) => document.getElementById(id);
  const app = () => $('staff-app');
  const CHUNK = 200; // rows per staffImportPreview call (the server takes up to 500)
  const MAX_ROWS = 500; // the server's limit for one import, so one paste is one batch with one Undo
  const MAP_KEY = 'nsg_import_map_';
  const SERVER_DF = { auto: 'auto', dmy: 'DMY', mdy: 'MDY' };
  // rows: [{ row, cells, fields (raw text per field), state, fixes, errors, normalized }]
  const blank = () => ({ step: 1, kind: '', text: '', table: { headers: [], rows: [] }, mapping: {}, dateFormat: 'auto', rows: [], warnings: [], filter: 'all', checked: 0, previewErr: false, busy: false, known: null, result: null, undo: null });
  const im = () => st.imp || (st.imp = blank());
  const kindWord = (kind) => (ti.kindWords || {})[kind] || kind;
  const fieldLabel = (f) => (ti.fields || {})[f] || f;
  const statusLabel = (code) => (t.leads.status || {})[String(code).toUpperCase()] || t.status[String(code).toUpperCase()] || code;
  const uiState = (r) => (r.state === 'error' ? 'problem' : r.state === 'fixed' ? 'fixed' : 'ready');
  const dateText = (d) => (d ? `${F.dayLabel(d)} ${String(d).slice(0, 4)}` : '');
  /** A server message (string) as is; an app check ({ code, …vars }) through site.json staff.import */
  function describe(item) {
    if (typeof item === 'string') return item;
    const v = Object.assign({}, item);
    if (v.field) v.field = fieldLabel(v.field);
    if (item.code === 'status') v.to = statusLabel(item.to);
    if (item.code === 'interest') v.to = (t.leads.interest || {})[item.to] || item.to;
    if (item.code === 'amount') v.to = inr(item.to);
    if (item.code === 'PAID_MORE') { v.paid = inr(item.paid); v.total = inr(item.total); }
    if (item.code === 'DATES_CLASH') v.dates = `${F.dayLabel(item.checkIn)} – ${F.dayLabel(item.checkOut)}${String(item.checkOut).slice(0, 4) !== F.today().slice(0, 4) ? ' ' + String(item.checkOut).slice(0, 4) : ''}`;
    const tpl = (ti.fixes || {})[item.code] || (ti.problems || {})[item.code];
    return tpl ? fill(tpl, v) : item.message || item.code;
  }
  P.describe = describe; // the mock server words its messages the same way

  function steps(n) {
    return `<div class="im-steps" role="progressbar" aria-valuemin="1" aria-valuemax="4" aria-valuenow="${n}" aria-label="${esc(fill(ti.stepOf, { n: n }))}">${(ti.steps || []).map((x, i) => `<span class="${i + 1 < n ? 'is-done' : i + 1 === n ? 'is-on' : ''}"><i></i>${esc(x)}</span>`).join('')}</div>`;
  }
  function head(n) {
    return `<div class="sf-head"><button type="button" class="sf-back" id="im-back">${icon('i-back', 20)}${esc(n === 1 ? t.nav.home : ti.back)}</button><h2>${esc(ti.title)}</h2></div>${steps(n)}`;
  }
  function bindBack(n) {
    $('im-back').addEventListener('click', () => {
      const s = im();
      if (n === 1 || s.busy) return S.go('home');
      if (n === 4 && s.result) { st.imp = blank(); return view(); }
      s.step = n - 1;
      view();
    });
  }

  // ---- step 1: kind, paste or CSV, import history ----
  function step1() {
    const s = im();
    const count = s.table.rows.length;
    const countText = !s.text.trim() ? ti.noRows : count > MAX_ROWS ? fill(ti.errors.tooBig, { max: MAX_ROWS }) : count === 1 ? ti.rowsFoundOne : fill(ti.rowsFound, { n: count });
    app().innerHTML = `<div class="sf-import">${head(1)}
      <div class="im-kinds" role="group">${['bookings', 'leads'].map((k) => `<button type="button" class="im-kind${s.kind === k ? ' is-on' : ''}" data-kind="${k}" aria-pressed="${s.kind === k}">${icon(k === 'bookings' ? 'i-calendar' : 'i-chat', 30)}<strong>${esc(ti.kinds[k])}</strong><span>${esc(ti.kindHints[k])}</span></button>`).join('')}</div>
      <section class="sf-sec${s.kind ? '' : ' is-locked'}">
        <h3><label for="im-text">${esc(ti.pasteLabel)}</label></h3>
        <p class="sf-hint">${esc(ti.pasteHint)}</p>
        <textarea class="form-textarea im-text" id="im-text" rows="8" spellcheck="false" autocomplete="off" wrap="off">${esc(s.text)}</textarea>
        <div class="im-paste-foot"><strong class="im-count${count && count <= MAX_ROWS ? ' is-ok' : ''}" id="im-count" aria-live="polite">${esc(countText)}</strong>
          <button type="button" class="btn btn-secondary btn-md im-upload" id="im-upload">${icon('i-upload', 18)}${esc(ti.upload)}</button><input type="file" id="im-file" accept=".csv,text/csv" hidden></div>
      </section>
      <button type="button" class="btn btn-primary btn-lg" id="im-next1"${s.kind && count && count <= MAX_ROWS ? '' : ' disabled'}>${esc(ti.next)}${icon('i-next', 18)}</button>
      <section class="im-history"><h3>${esc(ti.historyTitle)}</h3><div id="im-hist">${S.loading(t.home.loading)}</div></section></div>`;
    bindBack(1);
    app().querySelectorAll('.im-kind').forEach((b) => b.addEventListener('click', () => { s.kind = b.getAttribute('data-kind'); s.mapping = {}; step1(); }));
    let timer = 0;
    const update = () => {
      const n = s.table.rows.length;
      $('im-count').textContent = !s.text.trim() ? ti.noRows : n > MAX_ROWS ? fill(ti.errors.tooBig, { max: MAX_ROWS }) : n === 1 ? ti.rowsFoundOne : fill(ti.rowsFound, { n: n });
      $('im-count').classList.toggle('is-ok', n > 0 && n <= MAX_ROWS);
      $('im-next1').disabled = !(s.kind && n && n <= MAX_ROWS);
    };
    $('im-text').addEventListener('input', (e) => {
      s.text = e.target.value;
      clearTimeout(timer);
      timer = setTimeout(() => { s.table = parsePaste(s.text); s.mapping = {}; update(); }, 150);
    });
    $('im-upload').addEventListener('click', () => $('im-file').click());
    $('im-file').addEventListener('change', (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => { s.text = String(reader.result || ''); s.table = parseCSV(s.text); s.mapping = {}; $('im-text').value = s.text; update(); };
      reader.onerror = () => S.toast(ti.errors.fileRead);
      reader.readAsText(file);
    });
    $('im-next1').addEventListener('click', () => { s.step = 2; view(); });
    history();
  }
  async function history() {
    const r = await api.staffImportBatches();
    const box = $('im-hist');
    if (!box) return;
    if (!r.ok) { box.innerHTML = `<p class="sf-hint">${esc(r.code === 'NETWORK' ? t.errors.network : r.detail || r.error)}</p>`; return; }
    const list = r.data.batches;
    box.innerHTML = list.length ? list.map((b) => `<div class="im-batch${b.remaining ? '' : ' is-undone'}">
      <div><strong>${esc(b.label || b.batchId)}</strong>${b.remaining ? '' : ` <span class="st st--closed">${esc(ti.undoneTag)}</span>`}
        <span class="sf-muted">${esc(fill(ti.historyRow, { count: b.count, kind: kindWord(b.kind), when: S.when(b.at), by: b.by || '—' }))}${b.remaining && b.remaining !== b.count ? ' · ' + esc(fill(ti.remainingN, { n: b.remaining })) : ''}${b.edited ? ' · ' + esc(fill(ti.editedN, { n: b.edited })) : ''}</span></div>
      ${b.remaining ? `<div class="im-batch-acts"><button type="button" class="btn btn-ghost btn-sm" data-view="${esc(b.kind)}">${esc(b.kind === 'leads' ? ti.viewLeads : ti.viewBookings)}</button><button type="button" class="btn btn-ghost btn-sm sf-danger" data-undo="${esc(b.batchId)}" data-n="${b.remaining}" data-kind="${esc(b.kind)}">${icon('i-undo', 16)}${esc(ti.undo)}</button></div>` : ''}
    </div>`).join('') : `<p class="sf-hint">${esc(ti.historyEmpty)}</p>`;
    box.querySelectorAll('[data-undo]').forEach((b) => b.addEventListener('click', () => undo(b.getAttribute('data-undo'), Number(b.getAttribute('data-n')), b.getAttribute('data-kind'), history)));
    box.querySelectorAll('[data-view]').forEach((b) => b.addEventListener('click', () => viewImported(b.getAttribute('data-view'), null)));
  }

  // ---- step 2: match columns, date format ----
  function savedMapping(kind) { try { return JSON.parse(localStorage.getItem(MAP_KEY + kind)) || null; } catch (e) { return null; } }
  function saveMapping(s) {
    const byName = {};
    Object.keys(s.mapping).forEach((f) => { if (s.mapping[f] >= 0) byName[f] = s.table.headers[s.mapping[f]]; });
    try { localStorage.setItem(MAP_KEY + s.kind, JSON.stringify(byName)); } catch (e) {}
  }
  const samples = (s, f) => (s.mapping[f] >= 0 ? s.table.rows.map((r) => r[s.mapping[f]]).filter((v) => String(v).trim()).slice(0, 3) : []);
  const missing = (s) => FIELDS[s.kind].filter((x) => x[2] && !(s.mapping[x[0]] >= 0)).map((x) => fieldLabel(x[0]));
  function step2() {
    const s = im();
    if (!Object.keys(s.mapping).length) s.mapping = guessMapping(s.kind, s.table.headers, savedMapping(s.kind));
    const sampleHtml = (f) => { const v = samples(s, f); return v.length ? `<small>${esc(ti.samples)}</small> ${v.map((x) => `<span>${esc(x)}</span>`).join('')}` : `<small>${esc(ti.noSamples)}</small>`; };
    app().innerHTML = `<div class="sf-import">${head(2)}
      <p class="sf-hint">${esc(ti.matchHint)}</p>
      <div class="im-fields">${FIELDS[s.kind].map(([f, , req]) => `<div class="im-field${req ? ' is-req' : ''}">
        <label class="form-label" for="im-f-${f}">${esc(fieldLabel(f))}${req ? ` <span class="im-req">${esc(ti.required)}</span>` : ''}</label>
        <select class="form-input" id="im-f-${f}" data-f="${f}"><option value="-1">${esc(ti.notInSheet)}</option>${s.table.headers.map((h, i) => `<option value="${i}"${s.mapping[f] === i ? ' selected' : ''}>${esc(h)}</option>`).join('')}</select>
        <p class="im-samples" id="im-s-${f}">${sampleHtml(f)}</p></div>`).join('')}</div>
      <section class="sf-sec"><h3>${esc(ti.dateFormat)}</h3><div class="chip-group" id="im-datefmt">${[['auto', ti.dateAuto], ['dmy', ti.dateDMY], ['mdy', ti.dateMDY]].map(([k, l]) => `<button type="button" class="chip${s.dateFormat === k ? ' is-active' : ''}" data-df="${k}" aria-pressed="${s.dateFormat === k}">${esc(l)}</button>`).join('')}</div><p class="sf-hint">${esc(ti.dateHint)}</p></section>
      <p class="sf-err" id="im-missing" role="alert"></p>
      <button type="button" class="btn btn-primary btn-lg" id="im-next2">${esc(ti.next)}${icon('i-next', 18)}</button></div>`;
    bindBack(2);
    const check = () => { const m = missing(s); $('im-missing').textContent = m.length ? fill(ti.missingRequired, { fields: m.join(', ') }) : ''; $('im-next2').disabled = m.length > 0; };
    app().querySelectorAll('.im-fields select').forEach((sel) => sel.addEventListener('change', () => {
      const f = sel.getAttribute('data-f');
      const i = Number(sel.value);
      // A header belongs to one field: taking it here clears it elsewhere
      if (i >= 0) Object.keys(s.mapping).forEach((k) => { if (k !== f && s.mapping[k] === i) { s.mapping[k] = -1; const o = $('im-f-' + k); if (o) { o.value = '-1'; $('im-s-' + k).innerHTML = sampleHtml(k); } } });
      s.mapping[f] = i;
      $('im-s-' + f).innerHTML = sampleHtml(f);
      check();
    }));
    app().querySelectorAll('#im-datefmt .chip').forEach((c) => c.addEventListener('click', () => {
      s.dateFormat = c.getAttribute('data-df');
      app().querySelectorAll('#im-datefmt .chip').forEach((x) => { const on = x === c; x.classList.toggle('is-active', on); x.setAttribute('aria-pressed', on); });
    }));
    $('im-next2').addEventListener('click', () => { saveMapping(s); s.step = 3; s.rows = []; s.checked = 0; s.warnings = []; view(); });
    check();
  }

  // ---- step 3: preview (the server reads every cell; the app only adds "same as row N" across chunks) ----
  /** The server counts rows from 1 in the list it was sent; staff see their sheet's row numbers (header = row 1) */
  const sheetRows = (text, sent) => String(text).replace(/\b(as|with|e\.g\.) row (\d+)/g, (m, w, n) => (sent[n - 1] ? `${w} row ${sent[n - 1].row}` : m));
  /**
   * Raw cells of one row for the server. Bookings have no column for an old source, so it goes into the notes. A lead's
   * "Birthday party" is also sent as the event type: the server reads it, or keeps the wording in the notes.
   */
  function serverFields(kind, cells, mapping) {
    const f = rawFields(kind, cells, mapping);
    if (kind === 'bookings' && f.source) f.notes = [f.notes, `${fieldLabel('source')}: ${f.source}`].filter(Boolean).join(' | ');
    if (kind === 'leads' && f.interest && !/^events?$/i.test(f.interest) && mapInterest(f.interest).value === 'event') f.eventType = f.interest;
    return f;
  }
  async function runPreview() {
    const s = im();
    s.busy = true;
    s.previewErr = false;
    if (!s.rows.length) s.rows = s.table.rows.map((cells, i) => ({ row: i + 2, cells: cells, fields: serverFields(s.kind, cells, s.mapping), state: '', fixes: [], errors: [], normalized: {} }));
    const keyOf = (v) => (v.phone || v.email ? `${v.phone || v.email}|${s.kind === 'bookings' ? v.checkIn : v.enquiryDate}` : '');
    const n = s.rows.length;
    for (let from = s.checked; from < n; from += CHUNK) {
      const chunk = s.rows.slice(from, from + CHUNK);
      const msg = $('im-progress');
      if (msg) msg.innerHTML = S.loading(fill(ti.checking, { from: from + 1, to: Math.min(n, from + CHUNK), n: n }));
      const r = await S.call(() => api.staffImportPreview(s.kind, chunk.map((x) => x.fields), SERVER_DF[s.dateFormat]), runPreview);
      if (!r.ok) { s.busy = false; s.previewErr = r.code !== 'AUTH'; if (st.view === 'import') step3(); return; }
      r.data.warnings.map((w) => sheetRows(w, chunk)).forEach((w) => { if (!s.warnings.includes(w)) s.warnings.push(w); });
      const earlier = {};
      s.rows.slice(0, from).forEach((x) => { const k = x.state !== 'error' && keyOf(x.normalized); if (k && !earlier[k]) earlier[k] = x.row; });
      r.data.rows.forEach((x) => {
        const row = chunk[x.index];
        if (!row) return;
        Object.assign(row, { state: x.state, fixes: x.fixes, errors: x.errors.map((e) => sheetRows(e, chunk)), normalized: x.normalized });
        // The server checks duplicates inside one call; a twin in an earlier chunk is caught here
        const twin = row.state !== 'error' && earlier[keyOf(row.normalized)];
        if (twin) { row.errors.push(describe({ code: 'DUPLICATE_IN_PASTE', n: twin })); row.state = 'error'; }
      });
      s.checked = from + chunk.length;
    }
    s.busy = false;
    if (st.view === 'import' && im().step === 3) step3();
  }
  function rowCard(r) {
    const n = r.normalized || {}, status = uiState(r);
    const fact = (ic, html) => (html ? `<span class="sf-fact">${ic ? icon(ic, 13) : ''}${html}</span>` : '');
    const facts = im().kind === 'leads'
      ? [fact('', n.interest ? esc((t.leads.interest || {})[n.interest] || n.interest) : ''), fact('i-calendar', n.preferredDate ? esc(dateText(n.preferredDate)) : ''), fact('i-people', n.guests || ''), fact('i-clock', n.followUpDate ? esc(dateText(n.followUpDate)) : '')]
      : [fact('i-calendar', n.checkIn && n.checkOut ? esc(`${F.dayLabel(n.checkIn)} – ${F.dayLabel(n.checkOut)} ${String(n.checkIn).slice(0, 4)}`) : ''), fact('i-people', n.guests || ''), fact('', n.totalAmount !== '' && n.totalAmount != null ? inr(n.totalAmount) : ''), fact('', n.status && n.status !== 'CONFIRMED' ? esc(statusLabel(n.status)) : '')];
    const name = n.name || r.fields.name || '—', phone = String(n.phone || '');
    return `<div class="im-row im-row--${status}">
      <span class="st st--${status === 'ready' ? 'confirmed' : status === 'fixed' ? 'hold' : 'err'}">${icon(status === 'ready' ? 'i-check' : status === 'fixed' ? 'i-edit' : 'i-cross', 12)}${esc(ti.badge[status])}</span>
      <span class="im-rownum">${esc(fill(ti.rowN, { n: r.row }))}</span>
      <strong class="im-who">${esc(name)}${phone ? ' · ' + esc(phone.slice(-4)) : ''}</strong>
      <span class="im-facts">${facts.filter(Boolean).join(' · ')}</span>
      ${r.fixes.length ? `<p class="im-note im-note--fix"><b>${esc(ti.fixedLabel)}</b> ${r.fixes.map((x) => esc(describe(x))).join('; ')}</p>` : ''}
      ${r.errors.length ? `<p class="im-note im-note--bad"><b>${esc(ti.problemLabel)}</b> ${r.errors.map((x) => esc(describe(x))).join('; ')}</p>` : ''}
    </div>`;
  }
  /** "72 ready · 9 fixed · 3 problems" with each number coloured; the wording and order stay in site.json */
  const totals = (c) => esc(ti.totals).replace('{ready}', `<b class="im-t--ready">${c.ready}</b>`).replace('{fixed}', `<b class="im-t--fixed">${c.fixed}</b>`).replace('{problems}', `<b class="im-t--bad">${c.problem}</b>`);
  const goodRows = () => im().rows.filter((r) => r.state === 'ok' || r.state === 'fixed');
  function step3() {
    const s = im();
    const done = !s.busy && !s.previewErr && s.rows.length > 0 && s.checked >= s.rows.length;
    const count = { ready: 0, fixed: 0, problem: 0 };
    s.rows.slice(0, s.checked).forEach((r) => { count[uiState(r)]++; });
    const good = count.ready + count.fixed;
    const shown = s.rows.slice(0, s.checked).filter((r) => s.filter === 'all' || uiState(r) === s.filter);
    const notes = done ? dateNotes(s.kind, s.table, s.mapping, s.dateFormat, F.today()).map((d) => fill(ti.dateOrderNote, { field: fieldLabel(d.field), example: d.example, date: dateText(d.date), order: d.order === 'mdy' ? ti.dateMDY : ti.dateDMY })).concat(s.warnings) : [];
    app().innerHTML = `<div class="sf-import">${head(3)}
      ${notes.map((w) => `<p class="sf-warn im-datenote">${icon('i-calendar', 14)}${esc(w)}</p>`).join('')}
      <div id="im-progress">${s.busy ? S.loading(fill(ti.checking, { from: s.checked + 1, to: Math.min(s.rows.length || s.table.rows.length, s.checked + CHUNK), n: s.rows.length || s.table.rows.length })) : ''}</div>
      ${s.previewErr ? `<button type="button" class="btn btn-secondary btn-lg" id="im-retry">${icon('i-refresh', 18)}${esc(t.nav.retry)}</button>` : ''}
      ${done ? `<p class="im-totals">${totals(count)}</p>
      <div class="chip-group sf-chips" id="im-filter">${['all', 'ready', 'fixed', 'problem'].map((k) => `<button type="button" class="chip${s.filter === k ? ' is-active' : ''}" data-fl="${k}" aria-pressed="${s.filter === k}">${esc(ti.filters[k])}${k === 'all' ? '' : ` (${count[k]})`}</button>`).join('')}</div>
      ${count.problem ? `<button type="button" class="btn btn-ghost btn-md im-dl" id="im-dl">${icon('i-download', 18)}${esc(ti.downloadProblems)}</button>` : ''}
      <div class="im-rows">${shown.map(rowCard).join('') || `<p class="sf-empty">${esc(ti.noneToShow)}</p>`}</div>
      <div class="sf-sticky im-sticky"><button type="button" class="btn btn-primary btn-lg" id="im-next3"${good ? '' : ' disabled'}>${esc(good ? (good === 1 ? ti.importOne : fill(ti.importN, { n: good })) : ti.nothingToImport)}</button></div>` : ''}
    </div>`;
    bindBack(3);
    const retry = $('im-retry');
    if (retry) retry.addEventListener('click', () => { s.previewErr = false; step3(); });
    app().querySelectorAll('#im-filter .chip').forEach((c) => c.addEventListener('click', () => { s.filter = c.getAttribute('data-fl'); step3(); }));
    const dl = $('im-dl');
    if (dl) dl.addEventListener('click', () => {
      const bad = s.rows.filter((r) => r.state === 'error').map((r) => ({ raw: r.cells, problems: r.errors }));
      const csv = problemsCsv(s.table.headers, bad, describe, ti.problemColumn);
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8' })); // BOM: Excel opens ₹ and names correctly
      a.download = `import-problems-${F.today()}.csv`;
      document.body.appendChild(a);
      a.click();
      setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
    });
    const next = $('im-next3');
    if (next) next.addEventListener('click', () => { s.step = 4; s.result = null; view(); });
    if (!s.busy && !s.previewErr && s.checked < (s.rows.length || s.table.rows.length)) runPreview();
  }

  // ---- step 4: import (one staffImportCommit), result, undo ----
  async function runImport() {
    const s = im();
    if (s.busy || s.result) return; // no double submit: one commit per preview
    s.busy = true;
    step4();
    const finish = () => { s.busy = false; if (st.view === 'import' && im().step === 4) step4(); };
    const rows = goodRows();
    const label = fill(ti.batchLabel, { kind: ti.kinds[s.kind], date: dateText(F.today()), n: rows.length });
    if (!s.known) { // batches that were there before the first try
      const b = await S.call(() => api.staffImportBatches(), runImport);
      if (!b.ok) return finish();
      s.known = b.data.batches.map((x) => x.batchId);
    }
    const r = await api.staffImportCommit(s.kind, rows.map((x) => x.normalized), label);
    const skipped = r.ok ? r.data.skipped.map((x) => ({ row: rows[x.index] ? rows[x.index].row : x.index + 1, reason: sheetRows(x.reason, rows) })) : [];
    // The connection can drop after the server has saved: then a repeat finds only duplicates. A new batch with our label is this import.
    const doubt = r.ok ? !r.data.imported && skipped.length > 0 : r.code === 'NETWORK';
    const again = doubt ? await api.staffImportBatches() : null;
    const saved = again && again.ok && again.data.batches.find((x) => !s.known.includes(x.batchId) && x.kind === s.kind && x.label === label && x.by === st.me);
    if (saved) {
      const real = skipped.filter((x) => x.reason.indexOf('duplicate') !== 0);
      s.result = { batchId: saved.batchId, imported: saved.count, blocking: 0, skipped: real, recovered: true, unknown: Math.max(0, rows.length - saved.count - real.length) };
    } else if (r.ok) s.result = Object.assign({}, r.data, { skipped: skipped });
    else await S.call(() => Promise.resolve(r), runImport); // banner with Retry
    if (s.result) S.refresh(true);
    finish();
  }
  function step4() {
    const s = im();
    const n = goodRows().length;
    const res = s.result;
    if (res) {
      app().innerHTML = `<div class="sf-import">${head(4)}
        <div class="sf-result im-result">
          <span class="pay-state-icon sf-ok">${icon('i-check', 36)}</span>
          <h2>${esc(ti.doneTitle)}</h2>
          <p class="im-big">${esc(fill(ti.importedN, { n: res.imported }))}</p>
          ${res.recovered ? `<p class="sf-hint">${esc(ti.recovered)}${res.unknown ? ' ' + esc(fill(ti.recoveredRest, { n: res.unknown })) : ''}</p>` : ''}
          ${s.kind === 'bookings' && res.blocking ? `<p class="sf-kv"><span>${esc(fill(ti.blockingN, { n: res.blocking }))}</span></p>` : ''}
          ${res.skipped.length ? `<p class="sf-err">${esc(fill(ti.skippedN, { n: res.skipped.length }))}</p><ul class="im-skipped">${res.skipped.map((x) => `<li><b>${esc(fill(ti.rowN, { n: x.row }))}</b> ${esc(x.reason)}</li>`).join('')}</ul>` : ''}
          ${res.batchId ? `<p class="sf-muted">${esc(fill(ti.batch, { id: res.batchId }))}</p>` : ''}
          ${s.undo ? `<span class="st st--closed">${esc(fill(ti.undone, { n: s.undo.removed }))}</span>${s.undo.kept.length ? `<ul class="im-skipped">${s.undo.kept.map((k) => `<li><b>${esc(k.name || k.id)}</b> ${esc(k.reason)}</li>`).join('')}</ul>` : ''}`
            : res.batchId ? `<button type="button" class="btn btn-primary btn-lg" id="im-view">${icon(s.kind === 'leads' ? 'i-chat' : 'i-calendar')}${esc(s.kind === 'leads' ? ti.viewLeads : ti.viewBookings)}</button>
          <button type="button" class="btn btn-ghost btn-md sf-danger" id="im-undo">${icon('i-undo', 18)}${esc(ti.undo)}</button>` : ''}
          <button type="button" class="btn btn-secondary btn-lg" id="im-more">${esc(ti.more)}</button>
        </div></div>`;
      bindBack(4);
      const v = $('im-view');
      if (v) v.addEventListener('click', () => viewImported(s.kind, goodRows().map((x) => x.normalized)));
      const u = $('im-undo');
      if (u) u.addEventListener('click', () => undo(res.batchId, res.imported, s.kind, (d) => { s.undo = d; step4(); }));
      $('im-more').addEventListener('click', () => { st.imp = blank(); view(); });
      return;
    }
    app().innerHTML = `<div class="sf-import">${head(4)}
      <section class="sf-sec im-go">
        <p class="im-big">${esc(n === 1 ? ti.importOne : fill(ti.importN, { n: n }))}</p>
        <div class="sf-bar im-progress-bar${s.busy ? ' is-busy' : ''}" aria-hidden="true"><span></span></div>
        <p class="sf-hint" aria-live="polite">${esc(s.busy ? fill(ti.importingAll, { n: n }) : ti.importHint)}</p>
        <button type="button" class="btn btn-primary btn-lg" id="im-go"${s.busy || !n ? ' disabled' : ''}>${s.busy ? `<span class="sf-spin"></span>${esc(fill(ti.importingAll, { n: n }))}` : esc(n === 1 ? ti.importOne : fill(ti.importN, { n: n }))}</button>
      </section></div>`;
    bindBack(4);
    $('im-go').addEventListener('click', runImport);
  }
  async function undo(batchId, n, kind, after) {
    if (!(await S.confirm(fill(ti.undoAsk, { n: n, kind: kindWord(kind) }), ti.undo))) { if (st.view === 'import' && im().step === 4) step4(); return; }
    const r = await S.call(() => api.staffImportUndo(batchId));
    if (!r.ok) return;
    S.toast(fill(ti.undone, { n: r.data.removed }));
    if (r.data.kept.length) S.banner(fill(ti.undoKept, { n: r.data.kept.length, names: r.data.kept.map((k) => k.name || k.id).join(', ') }));
    S.refresh(true);
    if (after) after(r.data);
  }

  // ---- imported bookings: staffList over the imported dates (400-day windows), matched by phone and check-in ----
  async function viewImported(kind, rows) {
    if (kind === 'leads') return S.go('leads');
    if (!rows || !rows.length) return S.go('list', { filter: { status: '', source: 'import' }, dayPick: '' }); // from history: the imported rows in the usual range
    S.go('imported', { impRows: rows });
  }
  async function imported() {
    const rows = st.impRows || [];
    app().innerHTML = S.loading(t.home.loading);
    const want = new Set(rows.map((x) => String(x.phone).slice(-4) + '|' + x.checkIn));
    const dates = rows.map((x) => x.checkIn).concat(rows.map((x) => x.checkOut)).filter(Boolean).sort();
    const found = [];
    for (let from = dates[0]; from && from < dates[dates.length - 1]; from = F.addDays(from, 400)) {
      const to = F.addDays(from, 400) < dates[dates.length - 1] ? F.addDays(from, 400) : F.addDays(dates[dates.length - 1], 1);
      const r = await S.call(() => api.staffList(from, to), imported);
      if (!r.ok) return;
      r.data.bookings.forEach((b) => { if (b.source === 'import' && want.has(b.phoneLast4 + '|' + b.checkIn) && !found.some((x) => x.bookingId === b.bookingId)) found.push(b); });
    }
    found.sort((a, b) => (a.checkIn < b.checkIn ? -1 : 1));
    app().innerHTML = `<section class="sf-list">
      <div class="sf-head"><button type="button" class="sf-back" id="im-back2">${icon('i-back', 20)}${esc(ti.title)}</button><h2>${esc(ti.importedTitle)}</h2></div>
      <div class="sf-rows">${found.map(S.row).join('') || `<p class="sf-empty">${esc(t.list.empty)}</p>`}</div></section>`;
    $('im-back2').addEventListener('click', () => S.go('import'));
    app().querySelectorAll('.sf-rowbtn').forEach((b) => b.addEventListener('click', () => S.openDetail(b.getAttribute('data-id'))));
  }

  function view() {
    const s = im();
    ({ 1: step1, 2: step2, 3: step3, 4: step4 }[s.step] || step1)();
  }
  S.views.import = view;
  S.views.imported = imported;
})(typeof window !== 'undefined' ? window : null);
