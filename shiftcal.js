/* Curse & Calendar – jurnalul zilnic al șoferului (calendar) și, pentru administrator,
   rezumat + calendar + istoric complet al modificărilor. Folosește tabelele shift_runs și shift_run_history. */
(() => {
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const nf = (n) => Number(n).toLocaleString('de-DE');
  const pad = (n) => String(n).padStart(2, '0');
  const ymd = (y, m, d) => `${y}-${pad(m + 1)}-${pad(d)}`;
  const MONTHS = ['ianuarie', 'februarie', 'martie', 'aprilie', 'mai', 'iunie', 'iulie', 'august', 'septembrie', 'octombrie', 'noiembrie', 'decembrie'];
  const WEEK = ['Lu', 'Ma', 'Mi', 'Jo', 'Vi', 'Sâ', 'Du'];
  const WEEKDAYS = ['duminică', 'luni', 'marți', 'miercuri', 'joi', 'vineri', 'sâmbătă'];
  const parseD = (s) => { const [y, m, d] = String(s).split('-').map(Number); return new Date(y, m - 1, d); };
  const dayLong = (s) => { const d = parseD(s); return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}, ${WEEKDAYS[d.getDay()]}`; };
  const dayShort = (s) => { const d = parseD(s); return `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()}`; };
  const fmtDT = (iso) => {
    const x = new Date(iso);
    return x.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' }) + ' ' + x.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
  };
  const todayStr = () => { const n = new Date(); return ymd(n.getFullYear(), n.getMonth(), n.getDate()); };
  const nameOf = (email) => (email ? String(email).split('@')[0] : 'necunoscut');
  const FIELD = { run_date: 'Data', location: 'Locație', shift_code: 'Tura', packages_delivered: 'Pachete livrate', notes: 'Observații' };
  const FIELD_ORDER = ['run_date', 'location', 'shift_code', 'packages_delivered', 'notes'];
  const showVal = (k, v) => (v == null || v === '' ? '–' : k === 'run_date' ? dayShort(v) : k === 'packages_delivered' ? nf(v) : String(v));
  const needsSql = (detail) => `<p class="rounded-lg bg-amber-50 text-slate-700 px-4 py-3 text-sm">Modulul nu este activat încă. Rulează în Supabase (SQL Editor) scriptul <strong>009_shift_runs.sql</strong>, apoi reîncarcă pagina.<br><span class="text-slate-400">${esc(detail)}</span></p>`;

  // Grila lunii (luni = prima zi a săptămânii). cell(dateString, dayNumber) întoarce HTML-ul unei zile.
  function gridHtml(year, month, cell) {
    const offset = (new Date(year, month, 1).getDay() + 6) % 7;
    const days = new Date(year, month + 1, 0).getDate();
    let cells = '';
    for (let i = 0; i < offset; i++) cells += '<div></div>';
    for (let d = 1; d <= days; d++) cells += cell(ymd(year, month, d), d);
    return `<div class="grid grid-cols-7 gap-1 mb-1 text-center text-xs font-medium text-slate-500">${WEEK.map((w) => `<div>${w}</div>`).join('')}</div>
            <div class="grid grid-cols-7 gap-1">${cells}</div>`;
  }

  function openModal(html, wide) {
    const modal = document.createElement('div');
    modal.className = 'fixed inset-0 z-50 bg-slate-900/50 flex items-end md:items-center justify-center p-0 md:p-6';
    modal.innerHTML = `<div class="bg-white w-full ${wide ? 'md:max-w-2xl' : 'md:max-w-lg'} rounded-t-2xl md:rounded-2xl p-5 md:p-6 max-h-[92vh] overflow-y-auto" data-box>${html}</div>`;
    document.body.appendChild(modal);
    const close = () => { modal.remove(); document.removeEventListener('keydown', onKey); };
    const onKey = (e) => { if (e.key === 'Escape') close(); };
    document.addEventListener('keydown', onKey);
    modal.addEventListener('mousedown', (e) => { if (e.target === modal) close(); });
    return { modal, close };
  }

  // Cardul unei înregistrări, cu istoricul complet (folosit de administrator)
  function recordCard(r, hist, email) {
    const ins = hist.find((h) => h.action === 'INSERT');
    const upds = hist.filter((h) => h.action === 'UPDATE');
    const vals = (d) => FIELD_ORDER.map((k) => `<span class="text-slate-500">${FIELD[k]}:</span> ${esc(showVal(k, d && d[k]))}`).join(' · ');
    return `
      <article class="rounded-xl border border-slate-200 bg-white p-4">
        <div class="flex flex-wrap items-baseline gap-x-2">
          <h3 class="font-semibold text-navy-900">${esc(nameOf(email))}</h3>
          <span class="text-sm text-slate-500">${dayLong(r.run_date)}</span>
        </div>
        <p class="mt-2 text-sm text-ink"><span class="font-medium">Acum:</span> ${vals(r)}</p>
        <p class="mt-1 text-xs text-slate-500">Scris prima dată: <strong>${fmtDT(r.created_at)}</strong>${r.edit_count ? ` · Modificat de ${r.edit_count} ${r.edit_count === 1 ? 'dată' : 'ori'}, ultima dată ${fmtDT(r.last_changed_at)}` : ' · Nemodificat'}</p>
        <div class="mt-3 border-t border-slate-100 pt-3">
          <h4 class="text-sm font-semibold text-navy-900">Istoric modificări</h4>
          ${ins ? `<div class="mt-2 text-sm"><span class="font-medium">${fmtDT(ins.changed_at)}</span> · scris prima dată<div class="text-slate-600">${vals(ins.new_data)}</div></div>` : ''}
          ${upds.length ? upds.map((h) => `
            <div class="mt-2 text-sm">
              <span class="font-medium">${fmtDT(h.changed_at)}</span> · modificat${h.changed_by_email ? ' de ' + esc(nameOf(h.changed_by_email)) : ''}
              ${(h.changed_fields || []).map((k) => `
                <div class="pl-3 mt-1 border-l-2 border-amber-300">
                  <span class="text-slate-500">${esc(FIELD[k] || k)}:</span>
                  <span class="line-through text-signal-red">${esc(showVal(k, h.old_data && h.old_data[k]))}</span>
                  → <span class="text-signal-green font-medium">${esc(showVal(k, h.new_data && h.new_data[k]))}</span>
                </div>`).join('')}
            </div>`).join('') : '<p class="mt-2 text-sm text-slate-500">Nicio modificare după prima salvare.</p>'}
        </div>
      </article>`;
  }

  /* ================= Șofer: calendar + formular + rezumat ================= */
  function mountDriver(el, { sb, profile }) {
    const me = profile.id;
    const now = new Date();
    let year = now.getFullYear(), month = now.getMonth();
    let runs = [], loadError = '', destroyed = false;
    const box = 'bg-white rounded-2xl shadow-sm border border-slate-100';

    async function load() {
      const r = await sb.from('shift_runs').select('*').eq('user_id', me).order('run_date', { ascending: false }).limit(2000);
      if (destroyed) return;
      loadError = r.error ? r.error.message : '';
      runs = r.data || [];
      paint();
    }

    function paint() {
      if (destroyed) return;
      if (loadError) { el.innerHTML = '<h1 class="text-2xl font-semibold text-navy-900">Curse & Calendar</h1><div class="mt-4">' + needsSql(loadError) + '</div>'; return; }
      const byDate = {};
      runs.forEach((r) => { byDate[r.run_date] = r; });
      const prefix = `${year}-${pad(month + 1)}`;
      const monthRuns = runs.filter((r) => r.run_date.startsWith(prefix)).sort((a, b) => (a.run_date < b.run_date ? -1 : 1));
      const monthPk = monthRuns.reduce((s, r) => s + r.packages_delivered, 0);
      const totalPk = runs.reduce((s, r) => s + r.packages_delivered, 0);
      const today = todayStr();

      const cell = (ds, d) => {
        const r = byDate[ds];
        const cls = r ? 'bg-green-50 border-signal-green' : 'bg-white border-slate-200 hover:bg-slate-50';
        return `<button data-date="${ds}" class="relative rounded-lg border ${cls} ${ds === today ? 'ring-2 ring-navy-700' : ''} py-1.5 min-h-[3.4rem] flex flex-col items-center justify-start">
          <span class="text-sm font-medium text-ink">${d}</span>
          ${r ? `<span class="mt-0.5 text-[10px] leading-tight font-semibold text-signal-green">${nf(r.packages_delivered)} pach.</span>` : ''}
          ${r && r.edit_count ? '<span class="absolute top-1 right-1 w-1.5 h-1.5 rounded-full bg-signal-yellow"></span>' : ''}
        </button>`;
      };
      const tile = (label, value) => `<div class="${box} p-4"><div class="text-xl font-semibold text-ink">${value}</div><div class="text-xs text-slate-500">${label}</div></div>`;

      el.innerHTML = `
        <h1 class="text-2xl font-semibold text-navy-900">Curse & Calendar</h1>
        <p class="text-slate-500">Apasă pe o zi din calendar ca să notezi unde ai lucrat, tura și pachetele livrate. Vezi doar înregistrările tale.</p>

        <section class="mt-4 ${box} p-4">
          <div class="flex items-center justify-between mb-3">
            <button data-prev class="px-3 py-1.5 rounded-lg border border-slate-300 hover:bg-slate-50" aria-label="Luna anterioară">‹</button>
            <div class="text-center">
              <div class="font-semibold text-navy-900 capitalize">${MONTHS[month]} ${year}</div>
              <button data-today class="text-xs text-signal-green font-medium">Mergi la azi</button>
            </div>
            <button data-next class="px-3 py-1.5 rounded-lg border border-slate-300 hover:bg-slate-50" aria-label="Luna următoare">›</button>
          </div>
          ${gridHtml(year, month, cell)}
          <p class="mt-3 text-xs text-slate-500 flex flex-wrap gap-x-4 gap-y-1">
            <span><i class="inline-block w-3 h-3 rounded bg-green-50 border border-signal-green align-middle"></i> zi cu înregistrare</span>
            <span><i class="inline-block w-3 h-3 rounded border-2 border-navy-700 align-middle"></i> azi</span>
            <span><i class="inline-block w-2 h-2 rounded-full bg-signal-yellow align-middle"></i> înregistrare modificată</span>
          </p>
        </section>

        <div class="mt-4 grid grid-cols-2 md:grid-cols-4 gap-3">
          ${tile('Zile cu înregistrare luna aceasta', monthRuns.length)}
          ${tile('Pachete livrate luna aceasta', nf(monthPk))}
          ${tile('Medie pachete pe zi', monthRuns.length ? nf(Math.round(monthPk / monthRuns.length)) : '–')}
          ${tile('Total pachete (toate lunile)', nf(totalPk))}
        </div>

        <h2 class="mt-6 mb-3 font-semibold text-slate-600">Rezumat · ${MONTHS[month]} ${year}</h2>
        <div class="space-y-2">
          ${monthRuns.length ? monthRuns.map((r) => `
            <button data-date="${r.run_date}" class="w-full text-left ${box} px-4 py-3 text-sm hover:bg-slate-50">
              <div class="flex items-center justify-between gap-2">
                <span class="font-medium text-navy-900">${dayLong(r.run_date)}</span>
                <span class="font-semibold text-signal-green whitespace-nowrap">${nf(r.packages_delivered)} pachete</span>
              </div>
              <div class="text-slate-600">${esc(r.location)} · Tura ${esc(r.shift_code)}</div>
              ${r.notes ? `<div class="text-slate-400 break-words">${esc(r.notes)}</div>` : ''}
              ${r.edit_count ? '<div class="mt-1 text-xs text-signal-yellow">Modificată după prima salvare</div>' : ''}
            </button>`).join('') : '<p class="text-sm text-slate-400">Nicio înregistrare în această lună.</p>'}
        </div>`;

      el.querySelector('[data-prev]').addEventListener('click', () => { month -= 1; if (month < 0) { month = 11; year -= 1; } paint(); });
      el.querySelector('[data-next]').addEventListener('click', () => { month += 1; if (month > 11) { month = 0; year += 1; } paint(); });
      el.querySelector('[data-today]').addEventListener('click', () => { const n = new Date(); year = n.getFullYear(); month = n.getMonth(); paint(); });
      el.querySelectorAll('[data-date]').forEach((b) => b.addEventListener('click', () => openForm(b.dataset.date, byDate[b.dataset.date])));
    }

    function openForm(ds, existing) {
      const places = [...new Set(runs.map((r) => r.location))].slice(0, 30);
      const { modal, close } = openModal(`
        <form novalidate>
          <h2 class="text-xl font-semibold text-navy-900">${existing ? 'Modifică înregistrarea' : 'Înregistrare nouă'}</h2>
          <p class="text-sm text-slate-500 capitalize">${dayLong(ds)}</p>
          ${existing ? `<p class="mt-2 text-xs text-slate-500">Scrisă prima dată: ${fmtDT(existing.created_at)}${existing.edit_count ? ' · modificată de ' + existing.edit_count + (existing.edit_count === 1 ? ' dată' : ' ori') : ''}. Modificările sunt păstrate în istoric.</p>` : ''}
          <div class="mt-4 space-y-4">
            <label class="block"><span class="block text-sm font-medium mb-1">Data</span>
              <input name="date" type="date" value="${esc(ds)}" class="field w-full rounded-lg border border-slate-300 px-3 py-2.5"></label>
            <label class="block"><span class="block text-sm font-medium mb-1">Unde ai lucrat</span>
              <input name="location" list="scPlaces" maxlength="120" autocomplete="off" placeholder="ex. Berlin" value="${esc(existing ? existing.location : '')}" class="field w-full rounded-lg border border-slate-300 px-3 py-2.5">
              <datalist id="scPlaces">${places.map((p) => `<option value="${esc(p)}">`).join('')}</datalist></label>
            <div class="grid grid-cols-2 gap-3">
              <label class="block"><span class="block text-sm font-medium mb-1">Tura</span>
                <input name="shift" maxlength="40" autocomplete="off" placeholder="ex. 122" value="${esc(existing ? existing.shift_code : '')}" class="field w-full rounded-lg border border-slate-300 px-3 py-2.5"></label>
              <label class="block"><span class="block text-sm font-medium mb-1">Pachete livrate</span>
                <input name="packages" type="number" min="0" inputmode="numeric" placeholder="ex. 100" value="${existing ? existing.packages_delivered : ''}" class="field w-full rounded-lg border border-slate-300 px-3 py-2.5"></label>
            </div>
            <label class="block"><span class="block text-sm font-medium mb-1">Observații (opțional)</span>
              <textarea name="notes" rows="3" maxlength="2000" class="field w-full rounded-lg border border-slate-300 px-3 py-2.5">${esc(existing ? existing.notes || '' : '')}</textarea></label>
          </div>
          <p class="err hidden mt-4 text-sm rounded-lg bg-red-50 text-signal-red px-3 py-2" role="alert"></p>
          <div class="mt-5 flex justify-end gap-2">
            <button type="button" data-cancel class="px-4 py-2 rounded-lg border border-slate-300 hover:bg-slate-50">Anulează</button>
            <button type="submit" class="px-4 py-2 rounded-lg bg-navy-900 hover:bg-navy-800 text-white disabled:opacity-60">${existing ? 'Salvează modificările' : 'Salvează'}</button>
          </div>
        </form>`);

      const form = modal.querySelector('form');
      const err = modal.querySelector('.err');
      const fail = (m) => { err.textContent = m; err.classList.remove('hidden'); };
      modal.querySelector('[data-cancel]').addEventListener('click', close);

      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        err.classList.add('hidden');
        const payload = {
          run_date: form.date.value,
          location: form.location.value.trim(),
          shift_code: form.shift.value.trim(),
          packages_delivered: form.packages.value === '' ? NaN : Math.round(Number(form.packages.value)),
          notes: form.notes.value.trim() || null
        };
        if (!payload.run_date) return fail('Alege data.');
        if (!payload.location) return fail('Completează unde ai lucrat.');
        if (!payload.shift_code) return fail('Completează tura.');
        if (!Number.isFinite(payload.packages_delivered) || payload.packages_delivered < 0) return fail('Completează numărul de pachete livrate.');

        const btn = form.querySelector('[type="submit"]');
        btn.disabled = true;
        const { error } = existing
          ? await sb.from('shift_runs').update(payload).eq('id', existing.id)
          : await sb.from('shift_runs').insert(payload);
        btn.disabled = false;
        if (error) return fail(error.code === '23505' ? 'Ai deja o înregistrare pentru această dată. Deschide-o din calendar ca să o modifici.' : 'Nu am putut salva: ' + error.message);

        const d = parseD(payload.run_date);
        year = d.getFullYear(); month = d.getMonth();
        close();
        load();
      });
    }

    load();
    return () => { destroyed = true; };
  }

  /* ================= Administrator: rezumat + calendar + istoric ================= */
  function mountAdmin(el, { sb }) {
    const now = new Date();
    let year = now.getFullYear(), month = now.getMonth();
    let tab = 'table', allTime = false, fDriver = '', fLoc = '', fShift = '';
    let runs = [], users = {}, loadError = '', destroyed = false;
    const box = 'bg-white rounded-2xl shadow-sm border border-slate-100';
    const emailOf = (id) => (users[id] ? users[id].email : '');

    el.innerHTML = `
      <h1 class="text-2xl font-semibold text-navy-900">Curse & Calendar</h1>
      <p class="text-slate-500">Activitatea zilnică introdusă de șoferi, cu istoricul complet al modificărilor.</p>
      <div id="scBar" class="mt-4"></div>
      <div id="scBody" class="mt-4"><p class="text-slate-500">Se încarcă…</p></div>`;
    const bar = el.querySelector('#scBar');
    const body = el.querySelector('#scBody');

    async function load() {
      const [u, r] = await Promise.all([
        sb.from('users').select('*'),
        sb.from('shift_runs').select('*').order('run_date', { ascending: false }).limit(5000)
      ]);
      if (destroyed) return;
      (u.data || []).forEach((x) => { users[x.id] = x; });
      loadError = r.error ? r.error.message : '';
      runs = r.data || [];
      paintBar();
      renderBody();
    }

    const filtered = (withMonth) => {
      const prefix = `${year}-${pad(month + 1)}`;
      const lc = fLoc.trim().toLowerCase(), sc = fShift.trim().toLowerCase();
      return runs.filter((r) =>
        (!withMonth || allTime ? true : r.run_date.startsWith(prefix)) &&
        (!fDriver || r.user_id === fDriver) &&
        (!lc || r.location.toLowerCase().includes(lc)) &&
        (!sc || r.shift_code.toLowerCase().includes(sc)));
    };

    function paintBar() {
      if (loadError) { bar.innerHTML = ''; return; }
      const drivers = Object.values(users).filter((u) => u.role === 'employee' || runs.some((r) => r.user_id === u.id))
        .sort((a, b) => a.email.localeCompare(b.email));
      bar.innerHTML = `
        <div class="flex flex-wrap items-end gap-3 text-sm">
          <div class="flex rounded-lg border border-slate-300 overflow-hidden bg-white">
            <button data-tab="table" class="px-4 py-2 ${tab === 'table' ? 'bg-navy-900 text-white' : 'text-slate-600 hover:bg-slate-50'}">Rezumat</button>
            <button data-tab="calendar" class="px-4 py-2 ${tab === 'calendar' ? 'bg-navy-900 text-white' : 'text-slate-600 hover:bg-slate-50'}">Calendar</button>
          </div>
          <div class="flex items-center gap-1">
            <button data-prev class="px-3 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50" aria-label="Luna anterioară">‹</button>
            <span class="px-3 py-2 min-w-[9rem] text-center font-medium text-navy-900 capitalize ${allTime && tab === 'table' ? 'opacity-40' : ''}">${MONTHS[month]} ${year}</span>
            <button data-next class="px-3 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50" aria-label="Luna următoare">›</button>
          </div>
          <label class="flex items-center gap-2 text-slate-600 ${tab === 'calendar' ? 'hidden' : ''}"><input data-all type="checkbox" ${allTime ? 'checked' : ''}> Toată perioada</label>
          <label class="block"><span class="block text-xs text-slate-500 mb-1">Șofer</span>
            <select data-driver class="field rounded-lg border border-slate-300 px-3 py-2 bg-white">
              <option value="">Toți șoferii</option>
              ${drivers.map((u) => `<option value="${u.id}" ${fDriver === u.id ? 'selected' : ''}>${esc(u.email)}</option>`).join('')}
            </select></label>
          <label class="block"><span class="block text-xs text-slate-500 mb-1">Locație / oraș</span>
            <input data-loc value="${esc(fLoc)}" placeholder="ex. Berlin" class="field rounded-lg border border-slate-300 px-3 py-2 bg-white w-40"></label>
          <label class="block"><span class="block text-xs text-slate-500 mb-1">Tura</span>
            <input data-shift value="${esc(fShift)}" placeholder="ex. 122" class="field rounded-lg border border-slate-300 px-3 py-2 bg-white w-28"></label>
          <button data-reset class="px-3 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50">Resetează</button>
        </div>`;

      bar.querySelectorAll('[data-tab]').forEach((b) => b.addEventListener('click', () => { tab = b.dataset.tab; paintBar(); renderBody(); }));
      bar.querySelector('[data-prev]').addEventListener('click', () => { month -= 1; if (month < 0) { month = 11; year -= 1; } paintBar(); renderBody(); });
      bar.querySelector('[data-next]').addEventListener('click', () => { month += 1; if (month > 11) { month = 0; year += 1; } paintBar(); renderBody(); });
      bar.querySelector('[data-all]').addEventListener('change', (e) => { allTime = e.target.checked; paintBar(); renderBody(); });
      bar.querySelector('[data-driver]').addEventListener('change', (e) => { fDriver = e.target.value; renderBody(); });
      bar.querySelector('[data-loc]').addEventListener('input', (e) => { fLoc = e.target.value; renderBody(); });
      bar.querySelector('[data-shift]').addEventListener('input', (e) => { fShift = e.target.value; renderBody(); });
      bar.querySelector('[data-reset]').addEventListener('click', () => { fDriver = ''; fLoc = ''; fShift = ''; allTime = false; paintBar(); renderBody(); });
    }

    function renderBody() {
      if (destroyed) return;
      if (loadError) { body.innerHTML = needsSql(loadError); return; }
      tab === 'calendar' ? renderCalendar() : renderTable();
    }

    function renderTable() {
      const rows = filtered(true);
      const pk = rows.reduce((s, r) => s + r.packages_delivered, 0);
      const driversN = new Set(rows.map((r) => r.user_id)).size;
      const modified = rows.filter((r) => r.edit_count > 0).length;
      const tile = (label, value) => `<div class="${box} p-4"><div class="text-xl font-semibold text-ink">${value}</div><div class="text-sm text-slate-500">${label}</div></div>`;

      body.innerHTML = `
        <div class="grid grid-cols-2 lg:grid-cols-5 gap-3">
          ${tile('Înregistrări', rows.length)}${tile('Pachete livrate', nf(pk))}${tile('Șoferi activi', driversN)}
          ${tile('Medie pachete / înregistrare', rows.length ? nf(Math.round(pk / rows.length)) : '–')}${tile('Modificate ulterior', modified)}
        </div>
        <div class="mt-4 ${box} overflow-x-auto">
          <table class="min-w-full text-sm">
            <thead class="bg-slate-50 text-left text-slate-500">
              <tr>${['Data', 'Ziua', 'Șofer', 'Locație', 'Tura', 'Pachete', 'Observații', 'Scris prima dată', 'Modificări', ''].map((h) => `<th class="px-3 py-3 whitespace-nowrap font-semibold">${h}</th>`).join('')}</tr>
            </thead>
            <tbody>
              ${rows.length ? rows.map((r) => `
                <tr class="border-t border-slate-100 align-top">
                  <td class="px-3 py-2.5 whitespace-nowrap font-medium text-ink">${dayShort(r.run_date)}</td>
                  <td class="px-3 py-2.5 capitalize">${WEEKDAYS[parseD(r.run_date).getDay()]}</td>
                  <td class="px-3 py-2.5">${esc(nameOf(emailOf(r.user_id)))}</td>
                  <td class="px-3 py-2.5">${esc(r.location)}</td>
                  <td class="px-3 py-2.5 whitespace-nowrap">${esc(r.shift_code)}</td>
                  <td class="px-3 py-2.5 text-right font-semibold">${nf(r.packages_delivered)}</td>
                  <td class="px-3 py-2.5 text-slate-500 min-w-[10rem] break-words">${esc(r.notes || '')}</td>
                  <td class="px-3 py-2.5 whitespace-nowrap text-slate-500">${fmtDT(r.created_at)}</td>
                  <td class="px-3 py-2.5 whitespace-nowrap">${r.edit_count ? `<span class="text-xs font-medium px-2 py-1 rounded-full bg-amber-50 text-signal-yellow">Modificat de ${r.edit_count} ${r.edit_count === 1 ? 'dată' : 'ori'}</span><div class="text-xs text-slate-400 mt-1">${fmtDT(r.last_changed_at)}</div>` : '<span class="text-slate-400">Nemodificat</span>'}</td>
                  <td class="px-3 py-2.5 whitespace-nowrap"><button data-detail="${r.id}" class="px-2 py-1 rounded border border-slate-300 hover:bg-slate-50">Istoric</button></td>
                </tr>`).join('') : '<tr><td colspan="10" class="px-3 py-10 text-center text-slate-400">Nicio înregistrare în filtrul ales.</td></tr>'}
            </tbody>
          </table>
        </div>`;
      body.querySelectorAll('[data-detail]').forEach((b) => b.addEventListener('click', () => {
        const r = runs.find((x) => x.id === b.dataset.detail);
        if (r) showRecords([r]);
      }));
    }

    function renderCalendar() {
      const rows = filtered(false);
      const byDate = {};
      rows.forEach((r) => { (byDate[r.run_date] = byDate[r.run_date] || []).push(r); });
      const today = todayStr();

      const cell = (ds, d) => {
        const list = byDate[ds] || [];
        const changed = list.some((r) => r.edit_count > 0);
        const lines = list.slice(0, 2).map((r) => `<div class="truncate text-[10px] leading-tight text-navy-900">${esc(nameOf(emailOf(r.user_id)))}: ${nf(r.packages_delivered)}</div>`).join('');
        return `<button data-day="${ds}" class="relative rounded-lg border ${list.length ? 'bg-green-50 border-signal-green' : 'bg-white border-slate-200'} ${ds === today ? 'ring-2 ring-navy-700' : ''} p-1 min-h-[4.2rem] text-left flex flex-col ${list.length ? '' : 'cursor-default'}">
          <span class="text-xs font-medium text-ink">${d}</span>${lines}
          ${list.length > 2 ? `<span class="text-[10px] text-slate-500">+${list.length - 2} alții</span>` : ''}
          ${changed ? '<span class="absolute top-1 right-1 w-1.5 h-1.5 rounded-full bg-signal-yellow"></span>' : ''}
        </button>`;
      };

      body.innerHTML = `
        <section class="${box} p-4">
          ${gridHtml(year, month, cell)}
          <p class="mt-3 text-xs text-slate-500 flex flex-wrap gap-x-4 gap-y-1">
            <span><i class="inline-block w-3 h-3 rounded bg-green-50 border border-signal-green align-middle"></i> zi cu înregistrări (nume: pachete)</span>
            <span><i class="inline-block w-2 h-2 rounded-full bg-signal-yellow align-middle"></i> cel puțin o înregistrare modificată</span>
            <span>Apasă pe o zi ca să vezi detaliile și istoricul.</span>
          </p>
        </section>`;
      body.querySelectorAll('[data-day]').forEach((b) => b.addEventListener('click', () => {
        const list = byDate[b.dataset.day] || [];
        if (list.length) showRecords(list);
      }));
    }

    // Fereastra cu detaliile și istoricul complet al unor înregistrări
    async function showRecords(list) {
      const title = list.length === 1 ? `${nameOf(emailOf(list[0].user_id))} · ${dayShort(list[0].run_date)}` : `${dayLong(list[0].run_date)} · ${list.length} înregistrări`;
      const { modal, close } = openModal(`
        <div class="flex items-start justify-between gap-3">
          <h2 class="text-xl font-semibold text-navy-900 capitalize">${esc(title)}</h2>
          <button data-close class="text-sm px-3 py-1.5 rounded-lg border border-slate-300 hover:bg-slate-50 shrink-0">Închide</button>
        </div>
        <div data-content class="mt-4 space-y-3"><p class="text-slate-500">Se încarcă istoricul…</p></div>`, true);
      modal.querySelector('[data-close]').addEventListener('click', close);
      const content = modal.querySelector('[data-content]');

      const h = await sb.from('shift_run_history').select('*').in('run_id', list.map((r) => r.id)).order('changed_at', { ascending: true });
      const hist = h.data || [];
      content.innerHTML = (h.error ? `<p class="rounded-lg bg-amber-50 text-slate-700 px-3 py-2 text-sm">Istoricul nu a putut fi încărcat: ${esc(h.error.message)}</p>` : '') +
        list.map((r) => recordCard(r, hist.filter((x) => x.run_id === r.id), emailOf(r.user_id))).join('');
    }

    load();
    return () => { destroyed = true; };
  }

  window.ShiftCal = { mountDriver, mountAdmin, _t: { recordCard, gridHtml, showVal, dayLong } };
})();
