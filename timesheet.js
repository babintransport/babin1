/* Foaie Pontaj Excel – DOAR pentru administrator.
   Completează automat șablonul .xlsx („Vorlage zur Dokumentation der täglichen Arbeitszeit”) cu ExcelJS,
   fără să schimbe stilurile, chenarele, celulele unite sau formulele din șablon. */
(() => {
  // =====================================================================================
  //  CONFIGURARE EXCEL – potrivește aici coordonatele cu șablonul tău .xlsx
  //  (coloane = litere, rânduri = numere; totul se citește din acest obiect)
  // =====================================================================================
  const EXCEL_CONFIG = {
    // Foaia în care se scrie: numele ei exact (ex. 'mai21') sau null = prima foaie VIZIBILĂ din fișier.
    SHEET_NAME: null,

    // true = în fișierul generat se șterg foile ASCUNSE din șablon (la tine conțin pontaje vechi cu
    // numele și adresa altor persoane). false = rămân neschimbate.
    REMOVE_HIDDEN_SHEETS: true,

    // Antet
    EMPLOYEE_CELL: 'E5',      // „Mitarbeiter: Name, Adresse” (celulă unită E5:J5)
    PERSONAL_NR_CELL: 'E7',   // „Pers.-Nr.”
    MONTH_CELL: 'H7',         // „Monat/Jahr” – primește data de 1 a lunii; formatul „mmmm yyyy” rămâne
    SOLL_CELL: 'D43',         // „Stunden soll” (se scrie doar dacă completezi câmpul din aplicație)

    // Tabelul zilnic
    FIRST_DAY_ROW: 11,        // rândul zilei 1
    MAX_DAYS: 31,             // câte rânduri de zile are șablonul (11 … 41)
    COL_DAY: 'B',             // ziua (formulă în șablon: se calculează singură din MONTH_CELL)
    COL_BEGIN: 'C',           // Beginn (se scrie ca număr HHMM, ex. 830 = 8:30)
    COL_PAUSE: 'D',           // Pause  (se scrie ca număr HHMM, ex. 30 = 0:30, 100 = 1:00)
    COL_END: 'E',             // Ende   (se scrie ca număr HHMM, ex. 1700 = 17:00)
    COL_DURATION: 'F',        // Dauer (formulă)
    COL_KM_START: 'J',        // KM început (nu se modifică)
    COL_KM_END: 'K',          // KM sfârșit (nu se modifică)
    COL_KM_DIFF: 'L',         // KM = K - J (formulă)

    // Totaluri (formule din șablon; se păstrează, se actualizează doar valoarea afișată în previzualizări)
    SUM_CELL: 'F42',          // Summe (ore)
    DECIMAL_CELL: 'F43',      // Dezimal
    DIFF_CELL: 'J43',         // Differenz Std
    KM_SUM_CELL: 'L43',       // summe km

    // Comportament
    CLEAR_BEFORE_WRITE: true,   // golește Beginn/Pause/Ende din toate cele 31 de rânduri înainte de scriere
    NORMALIZE_FORMULAS: true,   // rescrie formulele identice din coloanele Zi/Dauer/KM (reface și formulele șterse din șablon)
    WRITE_DAY_LABELS: false     // false = ziua rămâne formula din șablon (recomandat); true = se scrie data direct
  };

  const EXCELJS_URL = 'https://cdn.jsdelivr.net/npm/exceljs@4.4.0/dist/exceljs.min.js';
  const ALLOWED_ROLES = ['admin', 'super_admin'];
  const MONTHS_RO = ['Ianuarie', 'Februarie', 'Martie', 'Aprilie', 'Mai', 'Iunie', 'Iulie', 'August', 'Septembrie', 'Octombrie', 'Noiembrie', 'Decembrie'];
  const DOW_RO = ['Du', 'Lu', 'Ma', 'Mi', 'Jo', 'Vi', 'Sâ'];

  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const pad = (n) => String(n).padStart(2, '0');

  // ---------------------------------- logică de timp (testată) ----------------------------------
  // „8:30” / „830” / „08.30” / „17” -> minute de la miezul nopții; {empty} dacă e gol; {error} dacă e invalid
  function parseHM(raw) {
    const s = String(raw == null ? '' : raw).trim().replace(/[.,hH]/g, ':');
    if (!s) return { empty: true };
    let h, m;
    if (/^\d{1,2}:\d{2}$/.test(s)) { [h, m] = s.split(':').map(Number); }
    else if (/^\d{1,2}$/.test(s)) { h = Number(s); m = 0; }
    else if (/^\d{3,4}$/.test(s)) { const n = s.padStart(4, '0'); h = Number(n.slice(0, 2)); m = Number(n.slice(2)); }
    else return { error: true };
    if (h > 23 || m > 59) return { error: true };
    return { minutes: h * 60 + m };
  }

  // Pauza: „30” (minute) sau „0:45” / „1:00” -> minute
  function parsePause(raw) {
    const s = String(raw == null ? '' : raw).trim().replace(/[.,]/g, ':');
    if (!s) return { empty: true };
    if (/^\d{1,3}$/.test(s)) { const v = Number(s); return v > 600 ? { error: true } : { minutes: v }; }
    if (/^\d{1,2}:\d{2}$/.test(s)) { const [h, m] = s.split(':').map(Number); return m > 59 ? { error: true } : { minutes: h * 60 + m }; }
    return { error: true };
  }

  const fmtHM = (min) => `${pad(Math.floor(min / 60))}:${pad(min % 60)}`;
  // minute -> număr HHMM (cum cere formula din șablon: 510 minute = 830, 60 minute = 100)
  const toHHMM = (min) => Math.floor(min / 60) * 100 + (min % 60);
  // Durata ca în șablon: MOD(Ende - Pause - Beginn, 1), cu valori goale = 0
  const durMinutes = (b, p, e) => ((((e || 0) - (p || 0) - (b || 0)) % 1440) + 1440) % 1440;
  const fmtDur = (min) => `${Math.floor(min / 60)}:${pad(min % 60)}`;
  const excelSerial = (y, m, d) => Math.round((Date.UTC(y, m, d) - Date.UTC(1899, 11, 30)) / 86400000);
  const daysIn = (y, m) => new Date(Date.UTC(y, m + 1, 0)).getUTCDate();

  function buildFileName(employeeText, year, month) {
    const person = String(employeeText || '').split('/')[0].trim() || 'Sofer';
    const clean = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '');
    return `Pontaj_${clean(person) || 'Sofer'}_${MONTHS_RO[month]}_${year}.xlsx`;
  }

  // ---------------------------------- scrierea în fișierul Excel ----------------------------------
  // Folosește doar API-ul ExcelJS: foaie.getCell(adresă).value / .formula.
  // data = { year, month (0-11), employeeText, personalNr, soll (număr sau null),
  //          days: { 1: { b: minute|null, p: minute|null, e: minute|null }, ... } }
  function applyToWorkbook(wb, data, cfg = EXCEL_CONFIG) {
    const visible = wb.worksheets.filter((w) => w.state === 'visible' || w.state == null);
    const ws = cfg.SHEET_NAME ? wb.getWorksheet(cfg.SHEET_NAME) : (visible[0] || wb.worksheets[0]);
    if (!ws) throw new Error('Nu am găsit foaia de lucru din șablon.' + (cfg.SHEET_NAME ? ` (căutat: ${cfg.SHEET_NAME})` : ''));

    if (cfg.REMOVE_HIDDEN_SHEETS) {
      wb.worksheets.filter((w) => w !== ws).forEach((w) => wb.removeWorksheet(w.id));
    }
    // foaia scrisă devine singura/ prima foaie activă (evită un „activeTab” invalid după ștergerea foilor)
    wb.views = [{ x: 0, y: 0, width: 10000, height: 20000, firstSheet: 0, activeTab: Math.max(0, wb.worksheets.indexOf(ws)), visibility: 'visible' }];

    const cell = (addr) => ws.getCell(addr);
    const at = (col, row) => `${col}${row}`;
    const { year, month } = data;
    const nDays = daysIn(year, month);

    // 1) Antet
    cell(cfg.EMPLOYEE_CELL).value = data.employeeText || '';
    const pnr = String(data.personalNr ?? '').trim();
    cell(cfg.PERSONAL_NR_CELL).value = /^\d+$/.test(pnr) ? Number(pnr) : (pnr || null);
    cell(cfg.MONTH_CELL).value = new Date(Date.UTC(year, month, 1));        // 1 al lunii; formatul „mmmm yyyy” rămâne
    if (data.soll != null && Number.isFinite(data.soll)) cell(cfg.SOLL_CELL).value = data.soll;

    // 2) Orele zilnice
    const monthAbs = `$${cfg.MONTH_CELL.replace(/(\d+)/, '$$$1')}`;               // H7 -> $H$7
    let sumMin = 0;
    let kmSum = 0;
    for (let i = 1; i <= cfg.MAX_DAYS; i++) {
      const row = cfg.FIRST_DAY_ROW + i - 1;
      const exists = i <= nDays;
      const d = (exists && data.days && data.days[i]) || {};

      if (cfg.CLEAR_BEFORE_WRITE) {
        cell(at(cfg.COL_BEGIN, row)).value = null;
        cell(at(cfg.COL_PAUSE, row)).value = null;
        cell(at(cfg.COL_END, row)).value = null;
      }
      if (exists) {
        if (d.b != null) cell(at(cfg.COL_BEGIN, row)).value = toHHMM(d.b);
        if (d.p != null && d.p > 0) cell(at(cfg.COL_PAUSE, row)).value = toHHMM(d.p);
        if (d.e != null) cell(at(cfg.COL_END, row)).value = toHHMM(d.e);
      }
      const dur = exists ? durMinutes(d.b, d.p, d.e) : 0;
      sumMin += dur;

      if (cfg.WRITE_DAY_LABELS) {
        cell(at(cfg.COL_DAY, row)).value = exists ? new Date(Date.UTC(year, month, i)) : null;
      } else if (cfg.NORMALIZE_FORMULAS) {
        // aceeași formulă ca în șablon: ziua se calculează din „Monat/Jahr”, iar zilele care nu există rămân goale
        const prev = i === 1 ? cfg.MONTH_CELL : at(cfg.COL_DAY, row - 1);
        const formula = `(${monthAbs}+ROW(${cfg.COL_DAY}${i})-1)*(MONTH(${prev}+1)=MONTH(${monthAbs}))`;
        cell(at(cfg.COL_DAY, row)).value = { formula, result: exists ? excelSerial(year, month, i) : 0 };
      }

      if (cfg.NORMALIZE_FORMULAS) {
        const [b, p, e] = [cfg.COL_BEGIN, cfg.COL_PAUSE, cfg.COL_END].map((c) => `VALUE(TEXT(${c}${row},"00"":""00"))`);
        cell(at(cfg.COL_DURATION, row)).value = { formula: `MOD(${e}-${p}-${b},1)`, result: dur / 1440 };
        const j = Number(cell(at(cfg.COL_KM_START, row)).value) || 0;
        const k = Number(cell(at(cfg.COL_KM_END, row)).value) || 0;
        kmSum += k - j;
        cell(at(cfg.COL_KM_DIFF, row)).value = { formula: `${cfg.COL_KM_END}${row}-${cfg.COL_KM_START}${row}`, result: k - j };
      }
    }

    // 3) Totaluri: formulele rămân; actualizăm doar valoarea afișată în previzualizări (Excel recalculează oricum)
    const soll = Number(cell(cfg.SOLL_CELL).value);
    const decimal = (sumMin / 1440) * 24;
    const setResult = (addr, result) => {
      try {
        const c = cell(addr);
        const f = c.formula;
        if (f) c.value = { formula: f, result };
      } catch (_) { /* previzualizarea poate rămâne cu valoarea veche; Excel recalculează la deschidere */ }
    };
    setResult(cfg.SUM_CELL, sumMin / 1440);
    setResult(cfg.DECIMAL_CELL, decimal);
    if (Number.isFinite(soll)) setResult(cfg.DIFF_CELL, soll - decimal);
    setResult(cfg.KM_SUM_CELL, kmSum);

    // 4) Excel recalculează toate formulele la deschidere
    wb.calcProperties = Object.assign(wb.calcProperties || {}, { fullCalcOnLoad: true });
    return { sheet: ws.name, minutes: sumMin };
  }

  // ---------------------------------- stocare locală (șablonul) ----------------------------------
  const idb = () => new Promise((resolve, reject) => {
    const r = indexedDB.open('babin-timesheet', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('files');
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
  async function idbGet(key) {
    const db = await idb();
    return new Promise((resolve, reject) => { const q = db.transaction('files').objectStore('files').get(key); q.onsuccess = () => resolve(q.result); q.onerror = () => reject(q.error); });
  }
  async function idbSet(key, val) {
    const db = await idb();
    return new Promise((resolve, reject) => { const t = db.transaction('files', 'readwrite'); t.objectStore('files').put(val, key); t.oncomplete = resolve; t.onerror = () => reject(t.error); });
  }
  async function idbDel(key) {
    const db = await idb();
    return new Promise((resolve, reject) => { const t = db.transaction('files', 'readwrite'); t.objectStore('files').delete(key); t.oncomplete = resolve; t.onerror = () => reject(t.error); });
  }
  const lsGet = (k, fallback) => { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : fallback; } catch (_) { return fallback; } };
  const lsSet = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (_) { /* ignorăm */ } };

  let excelPromise = null;
  function loadExcelJS() {
    if (window.ExcelJS) return Promise.resolve();
    if (excelPromise) return excelPromise;
    excelPromise = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = EXCELJS_URL;
      s.onload = resolve;
      s.onerror = () => { excelPromise = null; reject(new Error('Nu am putut încărca biblioteca ExcelJS. Verifică conexiunea la internet.')); };
      document.head.appendChild(s);
    });
    return excelPromise;
  }

  // ---------------------------------- pagina (cu sincronizare Supabase) ----------------------------------
  const BUCKET = 'timesheet-files';
  const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  const ymdStr = (y, m, d) => `${y}-${pad(m + 1)}-${pad(d)}`;

  function mount(el, { sb, profile }) {
    if (!ALLOWED_ROLES.includes(profile.role)) {
      el.innerHTML = '<h1 class="text-2xl font-semibold text-navy-900">Foaie Pontaj Excel</h1><p class="mt-4 rounded-lg bg-red-50 text-signal-red px-4 py-3 text-sm">Această pagină este disponibilă doar administratorului.</p>';
      return () => {};
    }

    const now = new Date();
    let year = now.getFullYear(), month = now.getMonth();
    let profiles = [], profilesNote = '', users = [];
    let tpl = null;                         // { name, size, savedAt, remoteStamp, buffer }
    let remoteSettings = null;
    let selId = '', empText = '', pnr = '', soll = '';
    let defaults = { b: '08:00', p: '30', e: '17:00' };
    let days = {};                          // { 1: { b: '08:30', p: '30', e: '17:00' } }  (text normalizat)
    const unlocked = new Set();             // zilele deblocate pentru editare (cele completate sunt blocate implicit)
    let snap = {};                          // valorile de dinainte de editare (pentru „Anulează”)
    let activeRow = null;
    let destroyed = false;

    // sincronizare
    let syncReady = true;                   // false dacă tabelele din migrarea 011 lipsesc
    let syncNote = '';
    const dirty = new Set();                // zilele cu modificări încă nesalvate în cloud
    const ver = {};                         // versiunea fiecărei zile (ca să nu pierdem o modificare apărută în timpul salvării)
    let monthDirty = false, monthVer = 0;
    let saving = false, saveTimer = null, defaultsTimer = null, pollTimer = null;
    let channels = [];
    let syncState = { kind: 'off', text: '' };

    const box = 'bg-white rounded-2xl shadow-sm border border-slate-100 p-5';
    const input = 'field rounded-lg border border-slate-300 px-3 py-2 bg-white';

    el.innerHTML = `
      <h1 class="text-2xl font-semibold text-navy-900">Foaie Pontaj Excel</h1>
      <p class="text-slate-500">Completează automat fișa de pontaj din șablonul tău Excel. Șablonul și orele se sincronizează între calculator și telefon. Doar administratorul vede această pagină.</p>
      <section id="tsTpl" class="mt-5 ${box}"></section>
      <section id="tsEmp" class="mt-4 ${box}"></section>
      <section id="tsPeriod" class="mt-4 ${box}"></section>
      <section id="tsHours" class="mt-4 ${box}"></section>
      <section class="mt-4 ${box}">
        <button id="tsGo" class="w-full md:w-auto rounded-lg bg-navy-900 hover:bg-navy-800 text-white font-medium px-5 py-3 disabled:opacity-60">Generează și descarcă Excel (.xlsx)</button>
        <p id="tsMsg" class="mt-3 text-sm"></p>
      </section>`;
    const $ = (id) => el.querySelector('#' + id);
    const say = (text, kind) => { const m = $('tsMsg'); if (!m) return; m.textContent = text || ''; m.className = 'mt-3 text-sm ' + (kind === 'ok' ? 'text-signal-green' : kind === 'err' ? 'text-signal-red' : 'text-slate-500'); };
    const hhmm = () => new Date().toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });

    // ---------- indicatorul de sincronizare ----------
    function setSync(kind, text) {
      syncState = { kind, text };
      const s = $('tsSync');
      if (!s) return;
      s.textContent = text;
      s.className = 'text-xs ' + (kind === 'ok' ? 'text-signal-green' : kind === 'err' ? 'text-signal-red' : 'text-slate-500');
    }
    const idleSync = () => {
      if (!syncReady) return setSync('off', 'Sincronizarea nu este activă: rulează scriptul 011_timesheet_sync.sql în Supabase. Până atunci orele rămân doar pe acest dispozitiv.');
      if (!selId) return setSync('off', 'Alege un profil (pasul 2) ca orele să se sincronizeze pe toate dispozitivele.');
      setSync('ok', 'Sincronizat în cloud ✓');
    };

    // ---------- ciorna locală (rezervă offline) ----------
    const draftKey = () => `ts_draft_${selId || 'none'}_${year}-${pad(month + 1)}`;
    const saveDraft = () => lsSet(draftKey(), days);
    const loadDraft = () => { days = lsGet(draftKey(), {}) || {}; };

    // ---------- salvarea orelor în cloud ----------
    const dateOf = (i) => ymdStr(year, month, i);
    function markDirty(list) {
      saveDraft();
      list.forEach((i) => { dirty.add(i); ver[i] = (ver[i] || 0) + 1; });
      if (!selId || !syncReady) return idleSync();
      setSync('busy', 'Modificări nesalvate…');
      scheduleFlush();
    }
    function scheduleFlush(ms = 700) { clearTimeout(saveTimer); saveTimer = setTimeout(flush, ms); }

    async function flush() {
      clearTimeout(saveTimer); saveTimer = null;
      if (!selId || !syncReady) { dirty.clear(); monthDirty = false; return true; }
      if (saving) { scheduleFlush(400); return false; }
      const list = [...dirty];
      const needMonth = monthDirty;
      if (!list.length && !needMonth) return true;
      const snap = {}; list.forEach((i) => { snap[i] = ver[i]; });
      const mSnap = monthVer;
      const pid = selId;
      saving = true;
      setSync('busy', 'Se salvează…');
      let ok = true;
      try {
        const up = [], del = [];
        list.forEach((i) => {
          const d = days[i];
          if (d && (d.b || d.p || d.e)) up.push({ profile_id: pid, work_date: dateOf(i), begin_txt: d.b || null, pause_txt: d.p || null, end_txt: d.e || null });
          else del.push(dateOf(i));
        });
        if (up.length) { const r = await sb.from('timesheet_days').upsert(up, { onConflict: 'profile_id,work_date' }); if (r.error) throw r.error; }
        if (del.length) { const r = await sb.from('timesheet_days').delete().eq('profile_id', pid).in('work_date', del); if (r.error) throw r.error; }
        if (needMonth) {
          const first = ymdStr(year, month, 1);
          const sn = Number(String(soll).replace(',', '.'));
          const r = soll !== '' && Number.isFinite(sn)
            ? await sb.from('timesheet_months').upsert({ profile_id: pid, month_start: first, soll: sn }, { onConflict: 'profile_id,month_start' })
            : await sb.from('timesheet_months').delete().eq('profile_id', pid).eq('month_start', first);
          if (r.error) throw r.error;
        }
        list.forEach((i) => { if (ver[i] === snap[i]) dirty.delete(i); });
        if (needMonth && monthVer === mSnap) monthDirty = false;
        setSync('ok', `Sincronizat în cloud ✓ ${hhmm()}`);
      } catch (err) {
        ok = false;
        setSync('err', 'Nu s-a salvat în cloud (' + (err && err.message ? err.message : 'eroare') + '). Orele rămân pe acest dispozitiv și se reîncearcă.');
        scheduleFlush(8000);
      }
      saving = false;
      if (ok && (dirty.size || monthDirty)) scheduleFlush(300);
      return ok;
    }

    // ---------- citirea orelor din cloud ----------
    async function loadMonthRemote(merge) {
      if (!selId || !syncReady) { idleSync(); return; }
      const pid = selId, y = year, m = month;
      const first = ymdStr(y, m, 1), last = ymdStr(y, m, daysIn(y, m));
      const [d, mo] = await Promise.all([
        sb.from('timesheet_days').select('*').eq('profile_id', pid).gte('work_date', first).lte('work_date', last),
        sb.from('timesheet_months').select('*').eq('profile_id', pid).eq('month_start', first).maybeSingle()
      ]);
      if (destroyed || pid !== selId || y !== year || m !== month) return;
      if (d.error) {
        if (/does not exist|42P01|relation/i.test(d.error.message || '')) { syncReady = false; idleSync(); renderTpl(); }
        else setSync('err', 'Nu am putut citi orele din cloud (' + d.error.message + ').');
        return;
      }
      const remoteDays = {};
      (d.data || []).forEach((r) => { remoteDays[Number(r.work_date.slice(8, 10))] = { b: r.begin_txt || '', p: r.pause_txt || '', e: r.end_txt || '' }; });

      if (!merge) {
        unlocked.clear(); snap = {};
        const local = lsGet(draftKey(), {}) || {};
        if (!Object.keys(remoteDays).length && Object.keys(local).length) {
          // migrare: orele introduse înainte doar pe acest dispozitiv se urcă în cloud
          days = local;
          markDirty(Object.keys(local).map(Number));
          say('Orele salvate până acum pe acest dispozitiv au fost trimise în cloud.', 'ok');
        } else {
          days = remoteDays;
          saveDraft();
        }
        if (mo.data && mo.data.soll != null) soll = String(mo.data.soll);
        renderGrid();
      } else {
        // reîmprospătare: păstrăm zilele cu modificări nesalvate și câmpul la care scrii acum
        let changed = false;
        for (let i = 1; i <= 31; i++) {
          if (dirty.has(i)) continue;
          const a = JSON.stringify(days[i] || null), b = JSON.stringify(remoteDays[i] || null);
          if (a === b) continue;
          if (remoteDays[i]) days[i] = remoteDays[i]; else delete days[i];
          changed = true;
          updateRowInputs(i);
        }
        if (changed) { saveDraft(); updateTotals(); }
      }
      if (!dirty.size && !saving) idleSync();
    }

    function updateRowInputs(i) {
      const d = days[i] || {};
      ['b', 'p', 'e'].forEach((f) => {
        const inp = el.querySelector(`[data-d="${i}"][data-f="${f}"]`);
        if (inp && document.activeElement !== inp) inp.value = d[f] || '';
      });
      refreshRow(i);
      if (activeRow !== i) setRowUI(i);
    }

    function onRemoteDay(p) {
      const row = (p.new && p.new.work_date) ? p.new : p.old;
      if (!row || !row.work_date || !row.work_date.startsWith(`${year}-${pad(month + 1)}`)) return;
      const i = Number(row.work_date.slice(8, 10));
      if (dirty.has(i)) return;
      if (p.eventType === 'DELETE') delete days[i];
      else days[i] = { b: p.new.begin_txt || '', p: p.new.pause_txt || '', e: p.new.end_txt || '' };
      saveDraft(); updateRowInputs(i); updateTotals();
    }

    function unsubscribe() { channels.forEach((c) => { try { sb.removeChannel(c); } catch (_) { /* ignorăm */ } }); channels = []; }
    function subscribe() {
      unsubscribe();
      if (!syncReady) return;
      const rand = Math.random().toString(36).slice(2);
      channels.push(sb.channel('ts-settings-' + rand)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'timesheet_settings' }, () => syncTemplate(false))
        .subscribe());
      if (selId) {
        channels.push(sb.channel('ts-days-' + rand)
          .on('postgres_changes', { event: '*', schema: 'public', table: 'timesheet_days', filter: `profile_id=eq.${selId}` }, onRemoteDay)
          .subscribe());
      }
    }

    // ---------- șablonul Excel (în cloud + copie în browser) ----------
    async function pushTemplate(name, buffer) {
      const path = `template/${Date.now()}.xlsx`;
      const up = await sb.storage.from(BUCKET).upload(path, new Blob([buffer], { type: XLSX_MIME }), { contentType: XLSX_MIME, upsert: false });
      if (up.error) throw up.error;
      const old = remoteSettings && remoteSettings.template_path;
      const r = await sb.from('timesheet_settings')
        .upsert({ id: 'main', template_name: name, template_size: buffer.byteLength, template_path: path, template_updated_at: new Date().toISOString() }, { onConflict: 'id' })
        .select().single();
      if (r.error) throw r.error;
      remoteSettings = r.data;
      if (old) sb.storage.from(BUCKET).remove([old]);
      tpl = { name, size: buffer.byteLength, savedAt: Date.now(), remoteStamp: r.data.template_updated_at, buffer };
      await idbSet('template', tpl).catch(() => {});
    }

    async function syncTemplate(initial) {
      const local = await idbGet('template').catch(() => null);
      const s = await sb.from('timesheet_settings').select('*').eq('id', 'main').maybeSingle();
      if (destroyed) return;
      if (s.error) {
        syncReady = false;
        syncNote = /does not exist|42P01|relation/i.test(s.error.message || '')
          ? 'Sincronizarea între dispozitive nu este activă încă. Rulează scriptul 011_timesheet_sync.sql în Supabase. Până atunci șablonul rămâne doar pe acest dispozitiv.'
          : 'Nu am putut contacta cloud-ul (' + s.error.message + '). Folosesc copia din browser.';
        tpl = local; renderTpl(); idleSync();
        return;
      }
      syncReady = true; syncNote = '';
      remoteSettings = s.data;
      if (initial && s.data && s.data.defaults) { defaults = Object.assign({}, defaults, s.data.defaults); if ($('dfB')) { $('dfB').value = defaults.b; $('dfP').value = defaults.p; $('dfE').value = defaults.e; } }
      try {
        if (s.data && s.data.template_path) {
          if (local && local.remoteStamp === s.data.template_updated_at) tpl = local;
          else {
            const dl = await sb.storage.from(BUCKET).download(s.data.template_path);
            if (dl.error) { tpl = local; syncNote = 'Nu am putut descărca șablonul din cloud (' + dl.error.message + ').'; }
            else {
              const buffer = await dl.data.arrayBuffer();
              tpl = { name: s.data.template_name, size: buffer.byteLength, savedAt: new Date(s.data.template_updated_at).getTime(), remoteStamp: s.data.template_updated_at, buffer };
              await idbSet('template', tpl).catch(() => {});
            }
          }
        } else if (local && !local.remoteStamp) {
          await pushTemplate(local.name, local.buffer);                         // migrare: șablonul încărcat doar pe acest dispozitiv se urcă în cloud
          say('Șablonul de pe acest dispozitiv a fost urcat în cloud și va apărea și pe celelalte dispozitive.', 'ok');
        } else {
          tpl = null;
          if (local) await idbDel('template').catch(() => {});
        }
      } catch (err) { syncNote = 'Eroare la sincronizarea șablonului: ' + (err && err.message ? err.message : err); tpl = local; }
      renderTpl();
      if (!dirty.size && !saving) idleSync();
    }

    function renderTpl() {
      $('tsTpl').innerHTML = `
        <h2 class="font-semibold text-navy-900">1. Șablon Excel</h2>
        ${syncNote ? `<p class="mt-2 text-xs rounded-lg bg-amber-50 text-slate-700 px-3 py-2">${esc(syncNote)}</p>` : ''}
        ${tpl ? `<p class="mt-1 text-sm text-slate-600">Șablon: <strong>${esc(tpl.name)}</strong> · ${Math.round(tpl.size / 1024)} KB · ${new Date(tpl.savedAt).toLocaleString('de-DE')}</p>
                 <p class="text-xs text-slate-500">${syncReady ? 'Păstrat în cloud: îl vezi și pe telefon, și pe calculator.' : 'Salvat doar în acest browser.'}</p>`
              : '<p class="mt-1 text-sm text-signal-yellow">Nu ai încărcat încă un șablon. Încarcă fișierul .xlsx ca să poți genera pontajul.</p>'}
        <div class="mt-3 flex flex-wrap gap-2">
          <label class="cursor-pointer rounded-lg border border-slate-300 hover:bg-slate-50 px-4 py-2 text-sm">${tpl ? 'Schimbă șablonul' : 'Încarcă șablonul'}
            <input id="tsFile" type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" class="hidden"></label>
          ${tpl ? '<button id="tsTplDel" class="rounded-lg border border-red-200 text-signal-red hover:bg-red-50 px-4 py-2 text-sm">Șterge șablonul</button>' : ''}
        </div>`;
      $('tsFile').addEventListener('change', async (e) => {
        const f = e.target.files[0];
        if (!f) return;
        if (!/\.xlsx$/i.test(f.name)) return say('Alege un fișier .xlsx.', 'err');
        say('Se încarcă șablonul…', '');
        try {
          const buffer = await f.arrayBuffer();
          if (syncReady) await pushTemplate(f.name, buffer);
          else { tpl = { name: f.name, size: f.size, savedAt: Date.now(), buffer }; await idbSet('template', tpl); }
          say(syncReady ? 'Șablonul a fost salvat în cloud și este disponibil pe toate dispozitivele.' : 'Șablonul a fost salvat în acest browser.', 'ok');
        } catch (err) { say('Nu am putut salva șablonul: ' + (err && err.message ? err.message : err), 'err'); }
        renderTpl();
      });
      const del = $('tsTplDel');
      if (del) del.addEventListener('click', async () => {
        if (!confirm(syncReady ? 'Ștergi șablonul? Dispare de pe toate dispozitivele.' : 'Ștergi șablonul salvat în acest browser?')) return;
        try {
          if (syncReady && remoteSettings && remoteSettings.template_path) {
            await sb.storage.from(BUCKET).remove([remoteSettings.template_path]);
            const r = await sb.from('timesheet_settings').update({ template_name: null, template_size: null, template_path: null, template_updated_at: null }).eq('id', 'main').select().single();
            if (r.error) throw r.error;
            remoteSettings = r.data;
          }
        } catch (err) { return say('Nu am putut șterge șablonul din cloud: ' + (err && err.message ? err.message : err), 'err'); }
        await idbDel('template').catch(() => {});
        tpl = null; renderTpl();
      });
    }

    // ---------- profiluri ----------
    async function loadProfiles() {
      const r = await sb.from('driver_excel_profiles').select('*').order('label');
      if (destroyed) return;
      if (r.error) {
        profiles = lsGet('ts_profiles_cache', []);
        profilesNote = /does not exist|relation|42P01/i.test(r.error.message || '')
          ? 'Profilurile nu sunt activate încă în Supabase. Rulează scriptul 010_driver_excel_profiles.sql. Până atunci poți folosi pagina fără să salvezi profiluri.'
          : 'Nu am putut încărca profilurile (' + r.error.message + '). Folosesc copia salvată în browser.';
      } else {
        profiles = r.data || [];
        profilesNote = '';
        lsSet('ts_profiles_cache', profiles);
      }
      const u = await sb.from('users').select('id, email, role');
      users = (u.data || []).filter((x) => x.role === 'employee');
      renderEmp();
    }

    function renderEmp() {
      const p = profiles.find((x) => x.id === selId);
      $('tsEmp').innerHTML = `
        <div class="flex items-center justify-between gap-3">
          <h2 class="font-semibold text-navy-900">2. Angajat</h2>
          <button id="tsProfBtn" class="text-sm text-signal-green font-medium hover:underline">Profiluri Șoferi (Excel)</button>
        </div>
        ${profilesNote ? `<p class="mt-2 text-xs rounded-lg bg-amber-50 text-slate-700 px-3 py-2">${esc(profilesNote)}</p>` : ''}
        <div class="mt-3 grid gap-3 md:grid-cols-[14rem_1fr_8rem]">
          <label class="block"><span class="block text-xs text-slate-500 mb-1">Șofer (profil salvat)</span>
            <select id="tsSel" class="w-full ${input}">
              <option value="">— alege —</option>
              ${profiles.map((x) => `<option value="${x.id}" ${x.id === selId ? 'selected' : ''}>${esc(x.label)}</option>`).join('')}
            </select></label>
          <label class="block"><span class="block text-xs text-slate-500 mb-1">Mitarbeiter: Name, Adresse</span>
            <input id="tsEmpText" value="${esc(empText)}" placeholder="ex. Sterbina Andrei/mechtihldstr.40/39128 Magdeburg" class="w-full ${input}"></label>
          <label class="block"><span class="block text-xs text-slate-500 mb-1">Pers.-Nr.</span>
            <input id="tsPnr" value="${esc(pnr)}" inputmode="numeric" placeholder="ex. 6" class="w-full ${input}"></label>
        </div>
        <div class="mt-3 flex flex-wrap items-center gap-2">
          <button id="tsSaveProf" class="rounded-lg border border-slate-300 hover:bg-slate-50 px-4 py-2 text-sm">${p ? 'Actualizează profilul „' + esc(p.label) + '”' : 'Salvează ca profil nou'}</button>
          <span class="text-xs text-slate-500">Datele se completează automat la alegerea șoferului și le poți edita oricând.</span>
        </div>`;

      $('tsSel').addEventListener('change', async (e) => {
        const next = e.target.value;
        await flush();                                  // salvăm întâi orele profilului vechi
        dirty.clear(); monthDirty = false; unlocked.clear(); snap = {};
        selId = next;
        const pr = profiles.find((x) => x.id === selId);
        if (pr) { empText = pr.employee_text; pnr = pr.personal_number || ''; }
        soll = '';
        loadDraft();
        renderEmp(); renderGrid();
        subscribe();
        await loadMonthRemote(false);
      });
      $('tsEmpText').addEventListener('input', (e) => { empText = e.target.value; });
      $('tsPnr').addEventListener('input', (e) => { pnr = e.target.value; });
      $('tsProfBtn').addEventListener('click', openProfiles);
      $('tsSaveProf').addEventListener('click', saveCurrentAsProfile);
    }

    async function saveCurrentAsProfile() {
      if (!empText.trim()) return say('Completează mai întâi câmpul „Mitarbeiter: Name, Adresse”.', 'err');
      const existing = profiles.find((x) => x.id === selId);
      const payload = { employee_text: empText.trim(), personal_number: pnr.trim() || null };
      let r;
      if (existing) {
        r = await sb.from('driver_excel_profiles').update({ ...payload, updated_at: new Date().toISOString() }).eq('id', existing.id).select().single();
      } else {
        const label = (prompt('Nume scurt pentru lista de selecție (ex. Sterbina):', empText.split(/[\/ ]/)[0].trim()) || '').trim();
        if (!label) return;
        r = await sb.from('driver_excel_profiles').insert({ label, ...payload }).select().single();
      }
      if (r.error) return say(r.error.code === '23505' ? 'Există deja un profil cu acest nume scurt.' : 'Nu am putut salva profilul: ' + r.error.message, 'err');
      say('Profilul a fost salvat.', 'ok');
      const wasNone = !selId;
      selId = r.data.id;
      await loadProfiles();
      subscribe();
      if (wasNone && Object.keys(days).length) markDirty(Object.keys(days).map(Number));   // orele deja introduse trec pe profilul nou
      else await loadMonthRemote(false);
    }

    function openProfiles() {
      const modal = document.createElement('div');
      modal.className = 'fixed inset-0 z-50 bg-slate-900/50 flex items-end md:items-center justify-center p-0 md:p-6';
      document.body.appendChild(modal);
      const close = () => { modal.remove(); document.removeEventListener('keydown', onKey); };
      const onKey = (e) => { if (e.key === 'Escape') close(); };
      document.addEventListener('keydown', onKey);
      modal.addEventListener('mousedown', (e) => { if (e.target === modal) close(); });

      let editing = null;
      const draw = () => {
        modal.innerHTML = `
          <div class="bg-white w-full md:max-w-2xl rounded-t-2xl md:rounded-2xl p-5 md:p-6 max-h-[92vh] overflow-y-auto">
            <div class="flex items-start justify-between gap-3">
              <h2 class="text-xl font-semibold text-navy-900">Profiluri Șoferi (Excel)</h2>
              <button data-close class="text-sm px-3 py-1.5 rounded-lg border border-slate-300 hover:bg-slate-50 shrink-0">Închide</button>
            </div>
            <p class="mt-1 text-sm text-slate-500">Datele se adaugă o singură dată și se rețin în baza de date, pe toate dispozitivele.</p>
            ${editing ? `
            <form class="mt-4 space-y-3 rounded-xl border border-slate-200 p-4" novalidate>
              <label class="block"><span class="block text-xs text-slate-500 mb-1">Nume scurt / etichetă (ex. Sterbina)</span>
                <input name="label" maxlength="80" value="${esc(editing.label || '')}" class="w-full ${input}"></label>
              <label class="block"><span class="block text-xs text-slate-500 mb-1">Text complet pentru „Mitarbeiter: Name, Adresse”</span>
                <input name="text" maxlength="300" value="${esc(editing.employee_text || '')}" placeholder="Sterbina Andrei/mechtihldstr.40/39128 Magdeburg" class="w-full ${input}"></label>
              <div class="grid grid-cols-2 gap-3">
                <label class="block"><span class="block text-xs text-slate-500 mb-1">Pers.-Nr.</span>
                  <input name="pnr" maxlength="20" value="${esc(editing.personal_number || '')}" class="w-full ${input}"></label>
                <label class="block"><span class="block text-xs text-slate-500 mb-1">Cont în aplicație (opțional)</span>
                  <select name="user" class="w-full ${input}"><option value="">—</option>
                    ${users.map((u) => `<option value="${u.id}" ${editing.user_id === u.id ? 'selected' : ''}>${esc(u.email)}</option>`).join('')}</select></label>
              </div>
              <p data-err class="hidden text-sm text-signal-red"></p>
              <div class="flex justify-end gap-2">
                <button type="button" data-cancel class="px-4 py-2 rounded-lg border border-slate-300 hover:bg-slate-50 text-sm">Anulează</button>
                <button type="submit" class="px-4 py-2 rounded-lg bg-navy-900 hover:bg-navy-800 text-white text-sm disabled:opacity-60">Salvează</button>
              </div>
            </form>` : '<button data-new class="mt-4 rounded-lg bg-navy-900 hover:bg-navy-800 text-white px-4 py-2 text-sm">Adaugă profil</button>'}
            <div class="mt-4 divide-y divide-slate-100">
              ${profiles.length ? profiles.map((x) => `
                <div class="py-3 flex items-start gap-3">
                  <div class="min-w-0 flex-1">
                    <div class="font-medium text-ink">${esc(x.label)} <span class="text-xs text-slate-400">Pers.-Nr. ${esc(x.personal_number || '–')}</span></div>
                    <div class="text-sm text-slate-500 break-words">${esc(x.employee_text)}</div>
                  </div>
                  <button data-edit="${x.id}" class="text-sm px-3 py-1.5 rounded-lg border border-slate-300 hover:bg-slate-50">Editează</button>
                  <button data-del="${x.id}" class="text-sm px-3 py-1.5 rounded-lg border border-red-200 text-signal-red hover:bg-red-50">Șterge</button>
                </div>`).join('') : '<p class="py-6 text-center text-sm text-slate-400">Niciun profil încă.</p>'}
            </div>
          </div>`;
        modal.querySelector('[data-close]').addEventListener('click', close);
        const nb = modal.querySelector('[data-new]');
        if (nb) nb.addEventListener('click', () => { editing = {}; draw(); });
        modal.querySelectorAll('[data-edit]').forEach((b) => b.addEventListener('click', () => { editing = profiles.find((x) => x.id === b.dataset.edit) || {}; draw(); }));
        modal.querySelectorAll('[data-del]').forEach((b) => b.addEventListener('click', async () => {
          const x = profiles.find((y) => y.id === b.dataset.del);
          if (!x || !confirm(`Ștergi profilul „${x.label}”? Se șterg și orele salvate pentru el.`)) return;
          const r = await sb.from('driver_excel_profiles').delete().eq('id', x.id);
          if (r.error) return alert('Nu am putut șterge: ' + r.error.message);
          if (selId === x.id) { selId = ''; days = {}; dirty.clear(); unlocked.clear(); snap = {}; unsubscribe(); renderGrid(); }
          await loadProfiles(); draw();
        }));
        const form = modal.querySelector('form');
        if (form) {
          modal.querySelector('[data-cancel]').addEventListener('click', () => { editing = null; draw(); });
          form.addEventListener('submit', async (e) => {
            e.preventDefault();
            const err = form.querySelector('[data-err]');
            err.classList.add('hidden');
            const row = { label: form.label.value.trim(), employee_text: form.text.value.trim(), personal_number: form.pnr.value.trim() || null, user_id: form.user.value || null };
            if (!row.label || !row.employee_text) { err.textContent = 'Completează numele scurt și textul complet.'; err.classList.remove('hidden'); return; }
            const r = editing.id
              ? await sb.from('driver_excel_profiles').update({ ...row, updated_at: new Date().toISOString() }).eq('id', editing.id)
              : await sb.from('driver_excel_profiles').insert(row);
            if (r.error) { err.textContent = r.error.code === '23505' ? 'Există deja un profil cu acest nume scurt.' : 'Nu am putut salva: ' + r.error.message; err.classList.remove('hidden'); return; }
            editing = null;
            await loadProfiles(); draw();
          });
        }
      };
      draw();
    }

    // ---------- 3. perioadă ----------
    function renderPeriod() {
      const years = []; for (let y = now.getFullYear() - 2; y <= now.getFullYear() + 2; y++) years.push(y);
      $('tsPeriod').innerHTML = `
        <h2 class="font-semibold text-navy-900">3. Luna și anul</h2>
        <div class="mt-3 flex flex-wrap gap-3">
          <select id="tsMonth" class="${input}">${MONTHS_RO.map((m, i) => `<option value="${i}" ${i === month ? 'selected' : ''}>${m}</option>`).join('')}</select>
          <select id="tsYear" class="${input}">${years.map((y) => `<option ${y === year ? 'selected' : ''}>${y}</option>`).join('')}</select>
        </div>
        <p class="mt-2 text-xs text-slate-500">Nu trebuie să modifici luna în Excel: ziua săptămânii și data se calculează din lună. Pentru lunile cu mai puțin de 31 de zile, zilele care nu există rămân goale.</p>`;
      const change = async () => {
        await flush();
        dirty.clear(); monthDirty = false; unlocked.clear(); snap = {};
        soll = '';
        loadDraft(); renderGrid();
        await loadMonthRemote(false);
      };
      $('tsMonth').addEventListener('change', (e) => { month = Number(e.target.value); change(); });
      $('tsYear').addEventListener('change', (e) => { year = Number(e.target.value); change(); });
    }

    // ---------- 4. ore ----------
    function rowState(i) {
      const d = days[i] || {};
      const b = parseHM(d.b), e = parseHM(d.e), p = parsePause(d.p);
      return { b, e, p, bad: !!(b.error || e.error || p.error) };
    }

    // ---- blocare: zilele completate nu se pot modifica din greșeală; se deblochează cu butonul „Editează” ----
    const hasData = (i) => { const d = days[i]; return !!(d && (d.b || d.p || d.e)); };
    const isLocked = (i) => hasData(i) && !unlocked.has(i);
    const rowComplete = (i) => { const st = rowState(i); return !st.bad && st.b.minutes != null && st.e.minutes != null; };
    const isWeekend = (i) => { const dw = new Date(year, month, i).getDay(); return dw === 0 || dw === 6; };
    const rowClass = (i) => {
      const base = 'grid grid-cols-[4.2rem_1fr_1fr_1fr_3.6rem_auto] gap-2 items-center py-1 px-1 rounded-lg';
      if (unlocked.has(i) && hasData(i)) return base + ' bg-amber-50 border-l-4 border-signal-yellow';
      if (isLocked(i)) return base + ' border-l-4 border-signal-green' + (isWeekend(i) ? ' bg-slate-50' : '');
      return base + (isWeekend(i) ? ' bg-slate-50' : '');
    };
    const btnCls = 'px-2 py-1.5 rounded-lg border border-slate-300 hover:bg-slate-50 text-xs whitespace-nowrap';
    const actionsHtml = (i) => {
      if (isLocked(i)) return `<button data-edit="${i}" title="Deblochează ziua pentru modificare" class="${btnCls}">Editează</button>`;
      if (!hasData(i) && !unlocked.has(i)) return `<button data-fill="${i}" title="Completează cu valorile implicite" class="${btnCls}">Std</button>`;
      return `<button data-fill="${i}" title="Completează cu valorile implicite" class="${btnCls}">Std</button>
              <button data-clear="${i}" title="Șterge ziua" class="${btnCls}">✕</button>
              ${snap[i] !== undefined ? `<button data-cancel="${i}" title="Renunță la modificări" class="${btnCls}">↺</button>` : ''}
              <button data-done="${i}" title="Gata, blochează ziua" class="${btnCls} bg-green-50 border-signal-green text-signal-green">✓</button>`;
    };
    // actualizează doar rândul (fără să înlocuiască câmpurile, ca să nu pierzi cursorul)
    function setRowUI(i) {
      const row = el.querySelector(`[data-row="${i}"]`);
      if (!row) return;
      const locked = isLocked(i);
      ['b', 'p', 'e'].forEach((f) => { const inp = el.querySelector(`[data-d="${i}"][data-f="${f}"]`); if (inp) inp.disabled = locked; });
      const act = el.querySelector(`[data-actions="${i}"]`);
      if (act) act.innerHTML = actionsHtml(i);
      row.className = rowClass(i);
    }
    const order = ['b', 'p', 'e'];
    function focusSeq(day, fi) {                              // următorul câmp activ, în ordinea Beginn → Pause → Ende → ziua următoare
      const n = daysIn(year, month);
      for (let guard = 0; guard < 120 && day >= 1 && day <= n; guard++) {
        const inp = el.querySelector(`[data-d="${day}"][data-f="${order[fi]}"]`);
        if (inp && !inp.disabled) { inp.focus(); if (inp.select) inp.select(); return true; }
        fi += 1; if (fi > 2) { fi = 0; day += 1; }
      }
      return false;
    }
    function focusCol(day, f, dir) {                          // același câmp, ziua următoare/anterioară care nu e blocată
      const n = daysIn(year, month);
      for (let d = day + dir; d >= 1 && d <= n; d += dir) {
        const inp = el.querySelector(`[data-d="${d}"][data-f="${f}"]`);
        if (inp && !inp.disabled) { inp.focus(); if (inp.select) inp.select(); return true; }
      }
      return false;
    }

    function renderGrid() {
      const n = daysIn(year, month);
      const rows = [];
      const fld = 'disabled:bg-slate-100 disabled:text-slate-700 disabled:cursor-not-allowed';
      for (let i = 1; i <= n; i++) {
        const dow = new Date(year, month, i).getDay();
        const d = days[i] || {};
        const dis = isLocked(i) ? 'disabled' : '';
        rows.push(`
          <div class="${rowClass(i)}" data-row="${i}">
            <div class="text-sm ${isWeekend(i) ? 'text-signal-red' : 'text-ink'} font-medium pl-1">${DOW_RO[dow]} ${pad(i)}</div>
            <input data-d="${i}" data-f="b" value="${esc(d.b || '')}" ${dis} inputmode="numeric" maxlength="5" placeholder="Beginn" class="w-full ${input} ${fld} text-center" aria-label="Beginn ${i}">
            <input data-d="${i}" data-f="p" value="${esc(d.p || '')}" ${dis} inputmode="numeric" maxlength="5" placeholder="Pause" class="w-full ${input} ${fld} text-center" aria-label="Pause ${i}">
            <input data-d="${i}" data-f="e" value="${esc(d.e || '')}" ${dis} inputmode="numeric" maxlength="5" placeholder="Ende" class="w-full ${input} ${fld} text-center" aria-label="Ende ${i}">
            <div data-dur="${i}" class="text-sm text-slate-500 text-right"></div>
            <div data-actions="${i}" class="flex gap-1">${actionsHtml(i)}</div>
          </div>`);
      }
      $('tsHours').innerHTML = `
        <div class="flex flex-wrap items-baseline justify-between gap-2">
          <h2 class="font-semibold text-navy-900">4. Ore pe zile · ${MONTHS_RO[month]} ${year}</h2>
          <span id="tsSync" class="text-xs"></span>
        </div>
        <div class="mt-3 flex flex-wrap items-end gap-2 text-sm">
          <label class="block"><span class="block text-xs text-slate-500 mb-1">Beginn implicit</span><input id="dfB" value="${esc(defaults.b)}" class="w-24 ${input} text-center"></label>
          <label class="block"><span class="block text-xs text-slate-500 mb-1">Pause implicită (min)</span><input id="dfP" value="${esc(defaults.p)}" class="w-24 ${input} text-center"></label>
          <label class="block"><span class="block text-xs text-slate-500 mb-1">Ende implicit</span><input id="dfE" value="${esc(defaults.e)}" class="w-24 ${input} text-center"></label>
          <button id="fillWork" class="px-3 py-2 rounded-lg border border-slate-300 hover:bg-slate-50">Completează zilele goale L–V</button>
          <button id="fillAll" class="px-3 py-2 rounded-lg border border-slate-300 hover:bg-slate-50">Completează toate zilele goale</button>
          <button id="clearAll" class="px-3 py-2 rounded-lg border border-red-200 text-signal-red hover:bg-red-50">Șterge tot</button>
        </div>
        <p class="mt-2 text-xs text-slate-500"><strong>Zilele completate sunt blocate</strong>: ca să modifici una, apasă <strong>Editează</strong> pe rândul ei, apoi <strong>✓</strong> când ai terminat (sau ↺ ca să renunți). Zilele goale se completează direct: <strong>830</strong> devine 08:30, <strong>17</strong> devine 17:00, pauza în minute (30, 45). <kbd>Enter</kbd> trece la câmpul următor și blochează ziua după Ende; ↑ ↓ trec la ziua următoare. Butoanele de completare nu schimbă zilele deja completate. Modificările se salvează automat și apar pe toate dispozitivele.</p>
        <div class="mt-3">
          <div class="grid grid-cols-[4.2rem_1fr_1fr_1fr_3.6rem_auto] gap-2 text-xs text-slate-500 px-1 pb-1"><div>Zi</div><div class="text-center">Beginn</div><div class="text-center">Pause</div><div class="text-center">Ende</div><div class="text-right">Dauer</div><div></div></div>
          ${rows.join('')}
        </div>
        <div id="tsTotals" class="mt-3 flex flex-wrap items-end gap-4 text-sm"></div>`;
      for (let i = 1; i <= n; i++) refreshRow(i);
      updateTotals();
      setSync(syncState.kind, syncState.text);
      if (!dirty.size && !saving) idleSync();
    }

    // ascultători atașați O SINGURĂ DATĂ (renderGrid doar înlocuiește conținutul)
    function bindGridOnce() {
      const grid = $('tsHours');
      const readDefaults = () => { defaults = { b: $('dfB').value, p: $('dfP').value, e: $('dfE').value }; };
      const validDefaults = () => {
        readDefaults();
        const b = parseHM(defaults.b), e = parseHM(defaults.e), p = parsePause(defaults.p);
        if (b.error || b.empty || e.error || e.empty || p.error) { say('Valorile implicite nu sunt valide (ex. 08:00, 30, 17:00).', 'err'); return null; }
        return { b: fmtHM(b.minutes), p: p.empty ? '' : String(p.minutes), e: fmtHM(e.minutes) };
      };
      const fillDay = (i, v) => { days[i] = { b: v.b, p: v.p, e: v.e }; };
      const afterRowChange = (i) => { updateRowInputs(i); setRowUI(i); refreshRow(i); updateTotals(); };

      grid.addEventListener('click', (e) => {
        const btn = e.target.closest ? e.target.closest('button') : null;
        if (!btn) return;
        const n = daysIn(year, month);
        if (btn.id === 'fillWork' || btn.id === 'fillAll') {
          const v = validDefaults(); if (!v) return;
          const list = [];
          for (let i = 1; i <= n; i++) {
            if (btn.id === 'fillWork' && isWeekend(i)) continue;
            if (hasData(i)) continue;                                   // zilele completate nu se ating
            fillDay(i, v); list.push(i);
          }
          if (!list.length) return say('Nu există zile goale de completat.', '');
          say('', '');
          markDirty(list); renderGrid();
        } else if (btn.id === 'clearAll') {
          const list = Object.keys(days).map(Number);
          if (!list.length) return;
          if (!confirm(`Ștergi toate cele ${list.length} zile completate pentru această lună (pe toate dispozitivele)?`)) return;
          days = {}; unlocked.clear(); snap = {};
          markDirty(list); renderGrid();
        } else if (btn.dataset.edit) {                                  // deblochează ziua
          const i = Number(btn.dataset.edit);
          snap[i] = days[i] ? { ...days[i] } : null;
          unlocked.add(i); setRowUI(i); focusSeq(i, 0);
        } else if (btn.dataset.done) {                                  // blochează la loc
          const i = Number(btn.dataset.done);
          unlocked.delete(i); delete snap[i]; setRowUI(i);
        } else if (btn.dataset.cancel) {                                // renunță la modificările zilei
          const i = Number(btn.dataset.cancel);
          if (snap[i]) days[i] = { ...snap[i] }; else delete days[i];
          delete snap[i]; unlocked.delete(i);
          markDirty([i]); afterRowChange(i);
        } else if (btn.dataset.fill) {
          const v = validDefaults(); if (!v) return;
          const i = Number(btn.dataset.fill);
          fillDay(i, v); markDirty([i]); afterRowChange(i);
        } else if (btn.dataset.clear) {
          const i = Number(btn.dataset.clear);
          delete days[i]; unlocked.delete(i); delete snap[i];
          markDirty([i]); afterRowChange(i);
        }
      });

      // la părăsirea câmpului: normalizăm textul (830 -> 08:30), marcăm erorile și salvăm
      grid.addEventListener('change', (e) => {
        const t = e.target;
        if (t.id === 'dfB' || t.id === 'dfP' || t.id === 'dfE') {
          readDefaults();
          if (syncReady) { clearTimeout(defaultsTimer); defaultsTimer = setTimeout(() => sb.from('timesheet_settings').upsert({ id: 'main', defaults }, { onConflict: 'id' }).then(() => {}, () => {}), 600); }
          return;
        }
        if (!t.dataset || !t.dataset.d) return;
        const i = Number(t.dataset.d), f = t.dataset.f;
        const parsed = f === 'p' ? parsePause(t.value) : parseHM(t.value);
        days[i] = days[i] || {};
        if (parsed.empty) days[i][f] = '';
        else if (parsed.error) days[i][f] = t.value;
        else { days[i][f] = f === 'p' ? String(parsed.minutes) : fmtHM(parsed.minutes); t.value = days[i][f]; }
        if (!days[i].b && !days[i].p && !days[i].e) { delete days[i]; unlocked.delete(i); }
        else unlocked.add(i);                                           // rămâne deblocată cât timp o completezi
        markDirty([i]); refreshRow(i); updateTotals();
      });

      grid.addEventListener('keydown', (e) => {
        const t = e.target;
        if (!t.dataset || !t.dataset.d) return;
        const i = Number(t.dataset.d), fi = order.indexOf(t.dataset.f);
        if (e.key === 'Enter') {
          e.preventDefault(); t.blur();                                 // declanșează „change” și salvarea
          if (fi < 2) focusSeq(i, fi + 1);
          else { unlocked.delete(i); delete snap[i]; setRowUI(i); focusSeq(i + 1, 0); }   // după Ende, ziua se blochează
        } else if (e.key === 'ArrowDown') { e.preventDefault(); focusCol(i, t.dataset.f, 1); }
        else if (e.key === 'ArrowUp') { e.preventDefault(); focusCol(i, t.dataset.f, -1); }
      });

      // când treci la altă zi, ziua completată de dinainte se blochează singură
      grid.addEventListener('focusin', (e) => {
        const t = e.target;
        if (!t.dataset || !t.dataset.d) return;
        const i = Number(t.dataset.d);
        if (activeRow != null && activeRow !== i && unlocked.has(activeRow) && rowComplete(activeRow)) {
          const prev = activeRow;
          unlocked.delete(prev); delete snap[prev]; setRowUI(prev);
        }
        activeRow = i;
      });
    }

    function refreshRow(i) {
      const st = rowState(i);
      const dur = el.querySelector(`[data-dur="${i}"]`);
      ['b', 'p', 'e'].forEach((f) => {
        const inp = el.querySelector(`[data-d="${i}"][data-f="${f}"]`);
        if (!inp) return;
        const bad = f === 'p' ? st.p.error : (f === 'b' ? st.b.error : st.e.error);
        inp.classList.toggle('border-signal-red', !!bad);
      });
      if (!dur) return;
      if (st.bad) { dur.textContent = '!'; return; }
      const has = st.b.minutes != null || st.e.minutes != null;
      dur.textContent = has ? fmtDur(durMinutes(st.b.minutes, st.p.minutes, st.e.minutes)) : '';
    }

    function updateTotals() {
      const n = daysIn(year, month);
      let total = 0, worked = 0;
      for (let i = 1; i <= n; i++) {
        const st = rowState(i);
        if (st.bad || (st.b.minutes == null && st.e.minutes == null)) continue;
        total += durMinutes(st.b.minutes, st.p.minutes, st.e.minutes);
        worked += 1;
      }
      const dec = total / 60;
      const sollNum = Number(String(soll).replace(',', '.'));
      const diff = soll !== '' && Number.isFinite(sollNum) ? dec - sollNum : null;
      const t = $('tsTotals');
      if (!t) return;
      t.innerHTML = `
        <div><div class="text-xs text-slate-500">Zile lucrate</div><div class="text-lg font-semibold text-ink">${worked}</div></div>
        <div><div class="text-xs text-slate-500">Total ore</div><div class="text-lg font-semibold text-ink">${fmtDur(total)} <span class="text-sm text-slate-500">(${dec.toFixed(2)} h)</span></div></div>
        <label class="block"><span class="block text-xs text-slate-500 mb-1">Stunden soll (opțional)</span>
          <input id="tsSoll" value="${esc(soll)}" inputmode="decimal" placeholder="din șablon" class="w-28 ${input} text-center"></label>
        ${diff != null ? `<div><div class="text-xs text-slate-500">Diferență</div><div class="text-lg font-semibold ${diff < 0 ? 'text-signal-red' : 'text-signal-green'}">${diff > 0 ? '+' : ''}${diff.toFixed(2)} h</div></div>` : ''}`;
      t.querySelector('#tsSoll').addEventListener('change', (e) => {
        soll = e.target.value;
        monthDirty = true; monthVer += 1;
        if (selId && syncReady) { setSync('busy', 'Modificări nesalvate…'); scheduleFlush(); }
        updateTotals();
      });
    }

    // ---------- generare ----------
    function collect() {
      const n = daysIn(year, month);
      const out = {};
      const problems = [];
      for (let i = 1; i <= n; i++) {
        const st = rowState(i);
        const label = `${DOW_RO[new Date(year, month, i).getDay()]} ${pad(i)}`;
        if (st.bad) { problems.push(`${label}: valori nevalide`); continue; }
        const hasB = st.b.minutes != null, hasE = st.e.minutes != null;
        if (!hasB && !hasE) { if (st.p.minutes) problems.push(`${label}: ai pauză, dar nu ai Beginn și Ende`); continue; }
        if (hasB !== hasE) { problems.push(`${label}: completează și Beginn, și Ende`); continue; }
        out[i] = { b: st.b.minutes, p: st.p.minutes ?? null, e: st.e.minutes };
      }
      return { days: out, problems };
    }

    async function generate() {
      const btn = $('tsGo');
      say('', '');
      if (!tpl) return say('Încarcă mai întâi șablonul Excel (pasul 1).', 'err');
      if (!empText.trim()) return say('Completează câmpul „Mitarbeiter: Name, Adresse” (pasul 2).', 'err');
      const { days: d, problems } = collect();
      if (problems.length) return say('Corectează înainte de generare: ' + problems.slice(0, 5).join('; ') + (problems.length > 5 ? ` … (+${problems.length - 5})` : ''), 'err');
      if (!Object.keys(d).length && !confirm('Nu ai introdus nicio oră. Generezi fișa goală pentru această lună?')) return;
      const sollNum = soll === '' ? null : Number(String(soll).replace(',', '.'));
      if (sollNum != null && !Number.isFinite(sollNum)) return say('„Stunden soll” trebuie să fie un număr.', 'err');

      btn.disabled = true; btn.textContent = 'Se generează…';
      try {
        await loadExcelJS();
        const wb = new window.ExcelJS.Workbook();
        await wb.xlsx.load(tpl.buffer.slice(0));
        const info = applyToWorkbook(wb, { year, month, employeeText: empText.trim(), personalNr: pnr, soll: sollNum, days: d });
        const buf = await wb.xlsx.writeBuffer();
        const blob = new Blob([buf], { type: XLSX_MIME });
        const name = buildFileName(empText, year, month);
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url; a.download = name;
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 2000);
        say(`Gata: ${name} (foaia „${info.sheet}”, ${fmtDur(info.minutes)} ore).`, 'ok');
      } catch (err) {
        say('Nu am putut genera fișierul: ' + (err && err.message ? err.message : err), 'err');
      }
      btn.disabled = false; btn.textContent = 'Generează și descarcă Excel (.xlsx)';
    }

    // ---------- pornire ----------
    renderTpl(); renderPeriod(); loadDraft(); renderGrid(); bindGridOnce();
    profiles = lsGet('ts_profiles_cache', []);
    renderEmp();
    $('tsGo').addEventListener('click', generate);
    (async () => {
      await syncTemplate(true);                 // șablonul și orele implicite din cloud
      await loadProfiles();
      subscribe();
      await loadMonthRemote(false);
    })();

    // reîmprospătare periodică (rezervă dacă „timpul real" nu merge) și salvare la plecare
    pollTimer = setInterval(() => {
      if (document.hidden || destroyed) return;
      const a = document.activeElement;
      if (a && a.dataset && a.dataset.d) return;             // nu deranjăm cât timp scrii
      syncTemplate(false);
      loadMonthRemote(true);
    }, 30000);
    const onVis = () => { if (document.hidden) flush(); else loadMonthRemote(true); };
    document.addEventListener('visibilitychange', onVis);

    return () => {
      destroyed = true;
      clearInterval(pollTimer); clearTimeout(saveTimer); clearTimeout(defaultsTimer);
      document.removeEventListener('visibilitychange', onVis);
      unsubscribe();
      flush();
    };
  }

  window.Timesheet = { mount, _t: { parseHM, parsePause, fmtHM, toHHMM, durMinutes, fmtDur, excelSerial, daysIn, buildFileName, applyToWorkbook, EXCEL_CONFIG } };
})();
