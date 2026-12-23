/* NSG ROYAL RESORT — staff-crm.js: the staff app's Leads and Guests screens (staff.html).
   Leads: grouped Today / Overdue / Upcoming / No date, status chips, detail sheet (edit, quick status, call,
   WhatsApp, follow-up, convert to a booking link), quick "Add lead" form. Guests: search by name or phone,
   cards with visits and spend, a sheet with their bookings and leads. docs/api.md "Leads", "staffGuests".
   Text: site.json "staff.leads" / "staff.guests". */
window.NSG = window.NSG || {};
(function () {
  'use strict';
  const S = window.NSG.Staff;
  if (!S) return;
  const t = S.t, tl = t.leads || {}, tg = t.guests || {}, api = S.api, esc = S.esc, fill = S.fill, icon = S.icon, inr = S.inr, st = S.state;
  const F = api.fmt;
  const $ = (id) => document.getElementById(id);
  const app = () => $('staff-app');
  const STATUSES = ['NEW', 'CONTACTED', 'QUOTED', 'BOOKED', 'LOST'];
  const LEAD_PILL = { NEW: ['pending', 'i-star'], CONTACTED: ['hold', 'i-phone'], QUOTED: ['special', 'i-rupee'], BOOKED: ['confirmed', 'i-check'], LOST: ['closed', 'i-cross'] };
  const INTEREST_ICON = { stay: 'i-home', event: 'i-party', food: 'i-star', other: 'i-chat' };
  const INTERESTS = ['stay', 'event', 'food', 'other'];
  const SOURCES = ['whatsapp', 'instagram', 'phone', 'walkin', 'referral', 'repeat', 'other']; // the backend's lead sources
  const isOpen = (l) => !['BOOKED', 'LOST'].includes(l.status);
  const dateText = (d) => (d ? `${F.dayLabel(d)}${d.slice(0, 4) !== F.today().slice(0, 4) ? ' ' + d.slice(0, 4) : ''}` : '');
  const leadPill = (status) => { const p = LEAD_PILL[status] || LEAD_PILL.NEW; return `<span class="st st--${p[0]}">${icon(p[1], 14)}${esc(tl.status[status] || status)}</span>`; };
  const waLink = (phone) => `https://wa.me/91${encodeURIComponent(phone)}`; // opens the chat only: no prefilled offer text
  const chips = (id, list, current, label) => `<div class="chip-group sf-chips" id="${id}" role="group">${list.map((k) => `<button type="button" class="chip${current === k ? ' is-active' : ''}" data-v="${esc(k)}" aria-pressed="${current === k}">${esc(label(k))}</button>`).join('')}</div>`;
  /** Single-choice chip group: tapping a chip selects it (and calls onPick) */
  function bindChips(host, id, onPick) {
    host.querySelectorAll(`#${id} .chip`).forEach((c) => c.addEventListener('click', () => {
      host.querySelectorAll(`#${id} .chip`).forEach((x) => { const on = x === c; x.classList.toggle('is-active', on); x.setAttribute('aria-pressed', on); });
      onPick(c.getAttribute('data-v'));
    }));
  }
  const picked = (host, id) => { const c = host.querySelector(`#${id} .chip.is-active`); return c ? c.getAttribute('data-v') : ''; };

  async function ensureLeads(force) {
    if (st.leads && !force) return true;
    const r = await S.call(() => api.staffLeads(), () => S.go('leads'));
    if (r.ok) st.leads = r.data.leads;
    return r.ok;
  }
  /** Replaces one lead in the in-memory list after a save */
  function upsert(lead) {
    const list = st.leads || (st.leads = []);
    const i = list.findIndex((x) => x.leadId === lead.leadId);
    if (i >= 0) list[i] = lead; else list.push(lead);
  }

  // ---- Leads list ----
  function leadRow(l) {
    const p = LEAD_PILL[l.status] || LEAD_PILL.NEW;
    const facts = [
      `<span class="sf-fact">${icon(INTEREST_ICON[l.interest] || 'i-chat', 14)}${esc(tl.interest[l.interest] || l.interest)}</span>`,
      l.preferredDate ? `<span class="sf-fact">${icon('i-calendar', 14)}${esc(dateText(l.preferredDate))}</span>` : '',
      l.guests ? `<span class="sf-fact">${icon('i-people', 14)}${l.guests}</span>` : ''
    ].filter(Boolean).join(' · ');
    const due = l.followUpDate && isOpen(l) && l.followUpDate < F.today();
    return `<button type="button" class="sf-rowbtn sf-row--${p[0]} sf-lead" data-lead="${esc(l.leadId)}">
      <div class="sf-row-top">${leadPill(l.status)}<strong>${esc(S.who(l.name, l.phoneLast4))}</strong></div>
      <div class="sf-row-mid">${facts}</div>
      <div class="sf-row-foot${due ? ' sf-err' : ''}"><span class="sf-fact">${icon('i-clock', 13)}${esc(l.followUpDate ? fill(tl.followUpOn, { date: dateText(l.followUpDate) }) : tl.noFollowUp)}</span>${l.source ? ' · ' + esc(tl.sources[l.source] || l.source) : ''}</div></button>`;
  }
  async function viewLeads() {
    if (!st.leads) { app().innerHTML = S.loading(t.home.loading); if (!(await ensureLeads())) return; }
    const f = st.leadFilter || 'open';
    const td = F.today();
    const rows = st.leads.filter((l) => (f === 'all' ? true : f === 'open' ? isOpen(l) : l.status === f));
    const groups = { today: [], overdue: [], upcoming: [], none: [] };
    rows.forEach((l) => groups[!l.followUpDate ? 'none' : l.followUpDate === td ? 'today' : l.followUpDate < td ? 'overdue' : 'upcoming'].push(l));
    groups.overdue.sort((a, b) => a.followUpDate.localeCompare(b.followUpDate));
    groups.upcoming.sort((a, b) => a.followUpDate.localeCompare(b.followUpDate));
    groups.none.sort((a, b) => String(b.enquiryDate).localeCompare(String(a.enquiryDate)));
    const list = ['today', 'overdue', 'upcoming', 'none'].filter((g) => groups[g].length)
      .map((g) => `<h3 class="sf-date${g === 'overdue' ? ' sf-err' : ''}">${esc(tl.groups[g])} <span class="sf-count">${groups[g].length}</span></h3>${groups[g].map(leadRow).join('')}`).join('');
    app().innerHTML = `<section class="sf-list sf-leads">
      <div class="sf-head"><button type="button" class="sf-back" data-go="home">${icon('i-back', 20)}${esc(t.nav.home)}</button><h2>${esc(tl.title)}</h2></div>
      <button type="button" class="btn btn-primary btn-lg sf-addlead" id="ld-add">${icon('i-plus', 20)}${esc(tl.add)}</button>
      ${chips('ld-filter', ['open', ...STATUSES, 'all'], f, (k) => (k === 'open' ? tl.open : k === 'all' ? tl.all : tl.status[k]))}
      <div class="sf-rows">${list || `<p class="sf-empty">${esc(tl.empty)}</p>`}</div></section>`;
    S.bindGo();
    $('ld-add').addEventListener('click', () => addLead());
    bindChips(app(), 'ld-filter', (v) => { st.leadFilter = v; viewLeads(); });
    app().querySelectorAll('[data-lead]').forEach((b) => b.addEventListener('click', () => openLead(st.leads.find((l) => l.leadId === b.getAttribute('data-lead')))));
  }

  // ---- Lead detail sheet ----
  async function save(lead, fields, msg) {
    const r = await S.call(() => api.staffLeadSave(lead.leadId, fields));
    if (!r.ok) return null;
    upsert(r.data.lead);
    if (msg) S.toast(r.data.warnings[0] || msg);
    if (st.view === 'leads') viewLeads();
    return r.data.lead;
  }
  function openLead(l) {
    if (!l) return;
    const followChips = [['today', F.today()], ['tomorrow', F.addDays(F.today(), 1)], ['plus3', F.addDays(F.today(), 3)]];
    S.sheet(`<div class="sf-detail sf-leadsheet">
      <div class="sf-row-top">${leadPill(l.status)}${l.source ? `<span class="st st--closed">${esc(tl.sources[l.source] || l.source)}</span>` : ''}</div>
      <h2>${esc(l.name)}</h2>
      <p class="sf-kv">${icon(l.phone ? 'i-phone' : 'i-chat', 16)}<span>${[esc(l.phone), S.mail(l.email), l.enquiryDate ? esc(fill(tl.enquired, { date: dateText(l.enquiryDate) })) : ''].filter(Boolean).join(' · ')}</span></p>
      ${l.phone ? `<div class="sf-row2"><a class="btn btn-secondary btn-md" href="tel:${esc(l.phone)}">${icon('i-phone', 18)}${esc(tl.call)}</a><a class="btn btn-secondary btn-md" href="${esc(waLink(l.phone))}" target="_blank" rel="noopener">${icon('i-wa', 18)}${esc(tl.whatsapp)}</a></div>` : ''}
      <div class="sf-quick" id="ld-status" role="group" aria-label="${esc(t.list.title)}">${STATUSES.map((s) => { const p = LEAD_PILL[s]; return `<button type="button" class="sf-qbtn sf-q--${p[0]}${l.status === s ? ' is-on' : ''}" data-s="${s}" aria-pressed="${l.status === s}">${icon(p[1], 16)}${esc(tl.status[s])}</button>`; }).join('')}</div>
      <section class="sf-sec"><h3>${esc(tl.followUp)}</h3>
        <div class="chip-group" id="ld-follow">${followChips.map(([k, d]) => `<button type="button" class="chip${l.followUpDate === d ? ' is-active' : ''}" data-d="${d}" aria-pressed="${l.followUpDate === d}">${esc(tl.quick[k])}</button>`).join('')}</div>
        <label class="form-label" for="ld-fdate">${esc(tl.quick.pick)}</label><input type="date" class="form-input" id="ld-fdate" value="${esc(l.followUpDate)}">
      </section>
      ${l.bookingId ? `<button type="button" class="btn btn-ghost btn-md" id="ld-booking">${icon('i-calendar', 18)}${esc(fill(tl.linkedBooking, { id: l.bookingId }))}</button>` : ''}
      ${l.status !== 'BOOKED' ? `<button type="button" class="btn btn-primary btn-lg" id="ld-convert">${icon('i-link')}${esc(tl.convert)}</button>` : ''}
      <section class="sf-sec">${leadFields(l)}<button type="button" class="btn btn-secondary btn-lg" id="ld-save">${icon('i-check', 18)}${esc(tl.save)}</button></section>
    </div>`, (host) => {
      host.querySelectorAll('#ld-status .sf-qbtn').forEach((b) => b.addEventListener('click', async () => {
        const s = b.getAttribute('data-s');
        const next = await save(l, { status: s }, fill(tl.statusSet, { status: tl.status[s] }));
        if (next) openLead(next);
      }));
      const setFollow = async (d) => { const next = await save(l, { followUpDate: d }, fill(tl.followUpOn, { date: dateText(d) })); if (next) openLead(next); };
      host.querySelectorAll('#ld-follow .chip').forEach((c) => c.addEventListener('click', () => setFollow(c.getAttribute('data-d'))));
      $('ld-fdate').addEventListener('change', (e) => { if (e.target.value) setFollow(e.target.value); });
      const bk = $('ld-booking');
      if (bk) bk.addEventListener('click', () => S.openDetail(l.bookingId));
      const cv = $('ld-convert');
      if (cv) cv.addEventListener('click', async () => {
        // The server turns the lead into create-link values; staffCreateLink then gets the leadId and marks it booked
        const r = await S.call(() => api.staffLeadConvert(l.leadId));
        if (r.ok) S.go('new', { fresh: true, fromLead: Object.assign({}, r.data.fields, { leadId: l.leadId, leadName: l.name, preferredDate: l.preferredDate }) });
      });
      bindLeadFields(host);
      $('ld-save').addEventListener('click', async () => {
        const v = readLeadFields(host);
        const changed = {};
        Object.keys(v).forEach((k) => { if (String(v[k] == null ? '' : v[k]) !== String(l[k] == null || l[k] === 0 ? '' : l[k])) changed[k] = v[k]; });
        if (!Object.keys(changed).length) return S.closeSheet();
        const next = await save(l, changed, tl.saved);
        if (next) S.closeSheet();
      });
    });
  }
  /** Shared editable fields (detail sheet and Add lead); phone is separate */
  function leadFields(l) {
    return `<label class="form-label" for="ld-name">${esc(tl.name)}</label><input class="form-input" id="ld-name" value="${esc(l.name || '')}" autocomplete="off">
      <label class="form-label">${esc(tl.interestLabel)}</label>${chips('ld-int', INTERESTS, l.interest || 'stay', (k) => tl.interest[k])}
      <div class="sf-row2"><label class="form-label">${esc(tl.preferredDate)}<input type="date" class="form-input" id="ld-pref" value="${esc(l.preferredDate || '')}"></label>
        <label class="form-label">${esc(tl.guests)}<input class="form-input" id="ld-guests" inputmode="numeric" value="${l.guests || ''}"></label></div>
      <label class="form-label" for="ld-budget">${esc(tl.budget)}</label><input class="form-input" id="ld-budget" inputmode="numeric" value="${l.budget == null ? '' : l.budget}">
      <label class="form-label">${esc(tl.source)}</label>${chips('ld-src', SOURCES, l.source || '', (k) => tl.sources[k])}
      <label class="form-label" for="ld-notes">${esc(tl.notes)}</label><textarea class="form-textarea" id="ld-notes" rows="2">${esc(l.notes || '')}</textarea>`;
  }
  function bindLeadFields(host) {
    bindChips(host, 'ld-int', () => {});
    bindChips(host, 'ld-src', () => {});
  }
  function readLeadFields(host) {
    const n = (id) => { const v = String($(id).value || '').replace(/\D/g, ''); return v ? Number(v) : null; };
    return {
      name: $('ld-name').value.trim(), interest: picked(host, 'ld-int') || 'stay', preferredDate: $('ld-pref').value || '',
      guests: n('ld-guests') || '', budget: n('ld-budget') === null ? '' : n('ld-budget'), source: picked(host, 'ld-src'), notes: $('ld-notes').value.trim()
    };
  }

  // ---- Add lead: phone first (returning-guest lookup), then the few fields that matter ----
  function addLead(prefill) {
    let lookupTimer = 0, busy = false;
    const pre = Object.assign({ interest: 'stay', source: 'whatsapp' }, prefill || {});
    S.sheet(`<div class="sf-detail"><h2>${esc(tl.addTitle)}</h2>
      <label class="form-label" for="ld-phone">${esc(tl.phone)}</label>
      <input class="form-input sf-amt" id="ld-phone" inputmode="tel" autocomplete="off" placeholder="${esc(tl.phoneFirst)}" value="${esc(pre.phone || '')}">
      <p class="sf-lookup" id="ld-lookup"></p>
      ${leadFields(pre)}
      <button type="button" class="btn btn-primary btn-lg" id="ld-create" disabled>${icon('i-check', 18)}${esc(tl.save)}</button></div>`, (host) => {
      bindLeadFields(host);
      const phone = $('ld-phone'), name = $('ld-name'), btn = $('ld-create');
      const valid = () => /^\d{10}$/.test(F.cleanPhone(phone.value)) && !!name.value.trim();
      const check = () => { btn.disabled = busy || !valid(); };
      phone.addEventListener('input', () => {
        $('ld-lookup').innerHTML = '';
        clearTimeout(lookupTimer);
        if (/^\d{10}$/.test(F.cleanPhone(phone.value))) lookupTimer = setTimeout(async () => {
          const r = await api.staffLookupPhone(phone.value);
          if (!r.ok || !$('ld-lookup')) return;
          if (r.data.found) {
            $('ld-lookup').innerHTML = `<span class="st st--confirmed">${icon('i-people', 12)}${esc(fill(tl.returning, { name: r.data.name, visits: r.data.visits }))}</span>`;
            if (!name.value.trim()) name.value = r.data.name;
          } else $('ld-lookup').innerHTML = `<span class="st st--closed">${esc(t.form.newGuest)}</span>`;
          check();
        }, 300);
        check();
      });
      name.addEventListener('input', check);
      btn.addEventListener('click', async () => {
        if (busy || !valid()) return;
        busy = true;
        check();
        btn.innerHTML = `<span class="sf-spin"></span>${esc(tl.save)}`;
        // A new lead follows up today, so it shows in Today until someone sets a date
        const r = await S.call(() => api.staffLeadSave('', Object.assign(readLeadFields(host), { phone: phone.value, followUpDate: F.today() })));
        busy = false;
        if (!r.ok) { if ($('ld-create')) { btn.innerHTML = icon('i-check', 18) + esc(tl.save); check(); } return; }
        upsert(r.data.lead);
        S.closeSheet();
        S.toast(r.data.warnings[0] || tl.saved); // e.g. the same contact was already saved today
        if (st.view === 'leads') viewLeads(); else if (st.view === 'home') S.go('home');
      });
      phone.focus();
      check();
    });
  }

  // ---- Guests ----
  function guestCard(g) {
    const badges = [g.visits >= 2 ? `<span class="st st--confirmed">${icon('i-star', 12)}${esc(tg.returning)}</span>` : '', g.marketingOk ? `<span class="st st--pending">${icon('i-check', 12)}${esc(tg.marketing)}</span>` : ''].join('');
    const visits = !g.visits ? tg.noVisits : g.visits === 1 ? tg.visitOne : fill(tg.visits, { n: g.visits });
    return `<button type="button" class="sf-rowbtn sf-guest" data-phone="${esc(g.phone)}">
      <div class="sf-row-top"><strong>${esc(g.name || '—')} · ${esc(g.phoneLast4)}</strong>${badges}</div>
      <div class="sf-row-mid"><span class="sf-fact">${icon('i-home', 14)}${esc(visits)}</span>${g.lastStay ? ' · ' + esc(fill(tg.lastStay, { date: dateText(g.lastStay) })) : ''}</div>
      <div class="sf-row-money"><span>${esc(fill(tg.spent, { amount: inr(g.totalSpent) }))}</span></div>
      <div class="sf-row-foot">${esc(tl.sources[g.source] || t.source[g.source] || g.source || '')}</div></button>`;
  }
  let searchTimer = 0, searchSeq = 0, found = [];
  function viewGuests() {
    const q = st.guestQuery || '';
    app().innerHTML = `<section class="sf-list sf-guests">
      <div class="sf-head"><button type="button" class="sf-back" data-go="home">${icon('i-back', 20)}${esc(t.nav.home)}</button><h2>${esc(tg.title)}</h2></div>
      <div class="sf-search">${icon('i-search', 20)}<input type="search" class="form-input" id="gs-q" value="${esc(q)}" placeholder="${esc(tg.search)}" aria-label="${esc(tg.search)}" autocomplete="off" enterkeyhint="search"></div>
      <p class="sf-hint">${esc(tg.searchHint)}</p>
      <div class="sf-rows" id="gs-list">${S.loading(tg.searching)}</div></section>`;
    S.bindGo();
    $('gs-q').addEventListener('input', (e) => {
      st.guestQuery = e.target.value;
      clearTimeout(searchTimer);
      searchTimer = setTimeout(search, 300);
    });
    search();
  }
  async function search() {
    const q = String(st.guestQuery || '').trim();
    const digits = q.replace(/\D/g, '');
    if (q && digits.length < 4 && q.replace(/[^a-z]/gi, '').length < 2) return;
    const seq = ++searchSeq; // only the newest reply is drawn
    const box = $('gs-list');
    if (box) box.innerHTML = S.loading(tg.searching);
    const r = await S.call(() => api.staffGuests(q), search);
    if (seq !== searchSeq || st.view !== 'guests' || !$('gs-list')) return;
    if (!r.ok) { $('gs-list').innerHTML = ''; return; }
    found = r.data.guests;
    $('gs-list').innerHTML = found.map(guestCard).join('') || `<p class="sf-empty">${esc(tg.empty)}</p>`;
    app().querySelectorAll('[data-phone]').forEach((b) => b.addEventListener('click', () => openGuest(found.find((g) => g.phone === b.getAttribute('data-phone')))));
  }
  /**
   * staffList with the guest's phone, in 400-day windows from the first visit to a year ahead (at most 4 calls).
   * An older server ignores the phone; its rows are then matched by the last 4 digits and first name.
   */
  async function guestBookings(g) {
    const first = String(g.name || '').trim().split(/\s+/)[0].toLowerCase();
    const end = F.addDays(F.today(), 366);
    let from = g.firstSeen && g.firstSeen < F.addDays(end, -1600) ? F.addDays(end, -1600) : g.firstSeen || F.addDays(F.today(), -365);
    const out = [];
    while (from < end) {
      const to = F.addDays(from, 400) < end ? F.addDays(from, 400) : end;
      const r = await api.staffList(from, to, g.phone);
      if (!r.ok) return null;
      const exact = r.data.phone === g.phone;
      r.data.bookings.forEach((b) => { if ((exact || (b.phoneLast4 === g.phoneLast4 && String(b.firstName).toLowerCase() === first)) && !out.some((x) => x.bookingId === b.bookingId)) out.push(b); });
      from = to;
    }
    return out.sort((a, b) => (a.checkIn < b.checkIn ? 1 : -1));
  }
  function openGuest(g) {
    if (!g) return;
    const visits = !g.visits ? tg.noVisits : g.visits === 1 ? tg.visitOne : fill(tg.visits, { n: g.visits });
    S.sheet(`<div class="sf-detail">
      <div class="sf-row-top">${g.visits >= 2 ? `<span class="st st--confirmed">${icon('i-star', 12)}${esc(tg.returning)}</span>` : ''}${g.marketingOk ? `<span class="st st--pending">${icon('i-check', 12)}${esc(tg.marketing)}</span>` : ''}</div>
      <h2>${esc(g.name)}</h2>
      <p class="sf-kv">${icon('i-phone', 16)}<span>${esc(g.phone)}${g.email ? ' · ' + esc(g.email) : ''}</span></p>
      <p class="sf-kv">${icon('i-home', 16)}<span>${esc(visits)}${g.lastStay ? ' · ' + esc(fill(tg.lastStay, { date: dateText(g.lastStay) })) : ''} · ${esc(fill(tg.spent, { amount: inr(g.totalSpent) }))}</span></p>
      ${g.notes ? `<p class="sf-kv">${icon('i-edit', 16)}<span>${esc(g.notes)}</span></p>` : ''}
      <div class="sf-row2"><a class="btn btn-secondary btn-md" href="tel:${esc(g.phone)}">${icon('i-phone', 18)}${esc(tg.call)}</a><a class="btn btn-secondary btn-md" href="${esc(waLink(g.phone))}" target="_blank" rel="noopener">${icon('i-wa', 18)}${esc(tg.whatsapp)}</a></div>
      <button type="button" class="btn btn-primary btn-lg" id="gs-new">${icon('i-link')}${esc(tg.newLink)}</button>
      <h3 class="sf-date">${esc(tg.bookings)}</h3><div class="sf-rows" id="gs-bookings">${S.loading(tg.searching)}</div>
      <h3 class="sf-date">${esc(tg.leads)}</h3><div class="sf-rows" id="gs-leads">${S.loading(tg.searching)}</div>
    </div>`, () => {
      $('gs-new').addEventListener('click', () => S.go('new', { fresh: true, prefill: { phone: g.phone, name: g.name } }));
      (async () => {
        const [bookings, leadsOk] = await Promise.all([guestBookings(g), ensureLeads()]);
        const bx = $('gs-bookings'), lx = $('gs-leads');
        if (!bx || !lx) return; // sheet closed meanwhile
        bx.innerHTML = bookings === null ? `<p class="sf-hint">${esc(t.errors.network)}</p>` : bookings.map(S.row).join('') || `<p class="sf-hint">${esc(tg.noBookings)}</p>`;
        const leads = leadsOk ? st.leads.filter((l) => l.phone === g.phone) : [];
        lx.innerHTML = leads.map(leadRow).join('') || `<p class="sf-hint">${esc(tg.noLeads)}</p>`;
        bx.querySelectorAll('.sf-rowbtn[data-id]').forEach((b) => b.addEventListener('click', () => S.openDetail(b.getAttribute('data-id'))));
        lx.querySelectorAll('[data-lead]').forEach((b) => b.addEventListener('click', () => openLead(leads.find((l) => l.leadId === b.getAttribute('data-lead')))));
      })();
    });
  }

  S.views.leads = viewLeads;
  S.views.guests = viewGuests;
  S.addLead = addLead;
})();
