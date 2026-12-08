/* Interfață angajat – Pasul 3 (partea 1): Task-uri și Tankbuch (jurnal alimentări) */
(() => {
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const nf = (n, d = 0) => Number(n).toLocaleString('de-DE', { minimumFractionDigits: d, maximumFractionDigits: d });
  const fmtDate = (d) => new Date(d).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' });

  const T_STATUS = { open: 'De făcut', in_progress: 'În lucru', done: 'Finalizat' };
  const T_DOT = { open: 'bg-slate-400', in_progress: 'bg-signal-yellow', done: 'bg-signal-green' };

  // Micșorează poza înainte de încărcare (bonurile de pe telefon au câțiva MB)
  async function compress(file) {
    try {
      const bmp = await createImageBitmap(file);
      const scale = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
      const c = document.createElement('canvas');
      c.width = Math.round(bmp.width * scale);
      c.height = Math.round(bmp.height * scale);
      c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
      const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.8));
      return blob || file;
    } catch (_) {
      return file;
    }
  }

  function mount({ sb, profile, root, onLogout }) {
    let view = 'home';
    let chatCleanup = null;
    let tasks = [], vehicles = [], logs = [], defects = [], trips = [], myOpen = null, tripsError = '', assignedId = profile.assigned_vehicle_id || null;
    let loading = true, loadError = '', notice = '', lastVehicle = '';

    const icon = (id, cls) => (window.FleetUI ? window.FleetUI.svgIcon(id, cls) : '');
    const NAV = [
      ['home', 'Acasă', 'dashboard'], ['trips', 'Curse', 'trips'], ['km', 'Kilometraj', 'kmlog'], ['shiftcal', 'Calendar', 'calendar'], ['tasks', 'Task-uri', 'tasks'], ['fuel', 'Alimentări', 'fuel'],
      ['defects', 'Defecțiuni', 'defects'], ['checks', 'Verificare', 'checks'], ['docs', 'Documente', 'documents'],
      ['messages', 'Mesaje', 'messages'], ['chat', 'Chat', 'chat']
    ];

    root.innerHTML = `
      <style>
        .nav-btn[aria-current="page"] { background: #16834A; color: #fff; font-weight: 600; }
        .tab-btn[aria-current="page"] { color: #16834A; font-weight: 600; box-shadow: inset 0 2px 0 #16834A; }
      </style>
      <div class="min-h-full md:flex bg-surface">
        <aside class="hidden md:flex md:flex-col md:w-64 md:sticky md:top-0 md:h-screen bg-navy-900 text-white p-4 gap-5">
          <div class="px-2 pt-2"><img src="icons/logo-white.png" alt="Babin Transport" class="w-40 h-auto"></div>
          <nav class="flex flex-col gap-1 overflow-y-auto">
            ${NAV.map(([id, label, ic]) => `<button data-nav="${id}" class="nav-btn flex items-center gap-3 text-left px-3 py-2.5 rounded-lg text-slate-200 hover:bg-white/10">${icon(ic)}<span>${label}</span></button>`).join('')}
          </nav>
          <div class="mt-auto px-2 text-sm">
            <p class="italic text-signal-green font-medium">Mereu în mișcare!</p>
            <button data-logout class="mt-3 w-full bg-white/10 hover:bg-white/20 rounded-lg px-3 py-2">Deconectare</button>
          </div>
        </aside>

        <div class="flex-1 min-w-0">
          <header class="flex items-center justify-between gap-3 px-4 md:px-8 py-3 bg-white border-b border-slate-100">
            <img src="icons/logo-navy.png" alt="Babin Transport" class="h-8 w-auto md:hidden">
            <p class="hidden md:block text-sm text-muted capitalize">${new Date().toLocaleDateString('ro-RO', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</p>
            <div class="flex items-center gap-3">
              <div class="hidden sm:flex items-center gap-2">
                <span class="w-9 h-9 rounded-full bg-signal-green text-white font-semibold flex items-center justify-center">${esc(profile.email.charAt(0).toUpperCase())}</span>
                <div class="leading-tight">
                  <div class="text-sm font-medium text-ink max-w-[11rem] truncate">${esc(profile.email)}</div>
                  <div class="text-xs text-muted">Șofer</div>
                </div>
              </div>
              <button data-logout class="md:hidden text-sm border border-slate-300 rounded-lg px-3 py-1.5">Ieșire</button>
            </div>
          </header>
          <main id="empView" class="p-4 md:p-8 pb-24 md:pb-8 max-w-3xl"></main>
        </div>

        <nav class="md:hidden fixed bottom-0 inset-x-0 bg-white border-t border-slate-200 flex overflow-x-auto"
             style="padding-bottom:env(safe-area-inset-bottom,0px)">
          ${NAV.map(([id, label, ic]) => `<button data-nav="${id}" class="tab-btn py-2 px-3 shrink-0 text-xs text-slate-500 flex flex-col items-center gap-0.5">${icon(ic)}<span>${label}</span></button>`).join('')}
        </nav>
      </div>`;

    const $view = root.querySelector('#empView');
    root.querySelectorAll('[data-logout]').forEach((b) => b.addEventListener('click', () => {
      window.ChatNotifier.stop();
      window.MessagesNotifier.stop();
      onLogout();
    }));
    window.ChatNotifier.start({
      sb, profile, root,
      isViewingChat: () => view === 'chat',
      openChat: () => { view = 'chat'; notice = ''; paint(); }
    });
    window.MessagesNotifier.start({
      sb, profile, root,
      isViewingMessages: () => view === 'messages',
      openMessages: () => { view = 'messages'; notice = ''; paint(); }
    });
    root.querySelectorAll('[data-nav]').forEach((b) =>
      b.addEventListener('click', () => { view = b.dataset.nav; notice = ''; paint(); window.scrollTo(0, 0); }));

    async function load(spinner = true) {
      if (spinner) { loading = true; paint(); }
      const [t, v, l, d, tr, oh, au] = await Promise.all([
        sb.from('tasks').select('*').eq('assigned_to', profile.id).order('created_at', { ascending: false }),
        sb.from('vehicles').select('id, plate_number, model, current_km').order('plate_number'),
        sb.from('fuel_logs').select('*').eq('user_id', profile.id).order('created_at', { ascending: false }).limit(20),
        sb.from('defects').select('*').eq('reported_by', profile.id).order('created_at', { ascending: false }).limit(20),
        sb.from('trips').select('*').eq('driver_id', profile.id).order('scheduled_at', { ascending: true }),
        sb.from('driver_history').select('*').eq('user_id', profile.id).is('end_time', null).order('start_time', { ascending: false }).limit(1),
        sb.from('users').select('assigned_vehicle_id').eq('id', profile.id).maybeSingle()
      ]);
      loading = false;
      const err = t.error || v.error || l.error || d.error;
      loadError = err ? 'Nu am putut încărca datele: ' + err.message : '';
      tasks = t.data || []; vehicles = v.data || []; logs = l.data || []; defects = d.data || [];
      tripsError = tr.error ? tr.error.message : '';
      trips = tr.error ? [] : (tr.data || []);
      myOpen = oh.error || !oh.data ? null : (oh.data[0] || null);
      if (au && !au.error && au.data) assignedId = au.data.assigned_vehicle_id || null;
      paint();
    }

    function paint() {
      if (chatCleanup) { chatCleanup(); chatCleanup = null; }
      root.querySelectorAll('[data-nav]').forEach((b) =>
        b.dataset.nav === view ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current'));
      if (loading) { $view.innerHTML = '<p class="text-slate-500">Se încarcă…</p>'; return; }
      if (loadError) { $view.innerHTML = `<p class="rounded-lg bg-red-50 text-signal-red px-3 py-2">${esc(loadError)}</p>`; return; }
      if (view === 'home') paintHome();
      else if (view === 'trips') paintTrips();
      else if (view === 'km') paintKm();
      else if (view === 'checks') paintChecks();
      else if (view === 'docs') paintDocs();
      else if (view === 'tasks') paintTasks();
      else if (view === 'fuel') paintFuel();
      else if (view === 'defects') paintDefects();
      else if (view === 'shiftcal') chatCleanup = window.ShiftCal.mountDriver($view, { sb, profile });
      else if (view === 'messages') chatCleanup = window.Messages.mount($view, { sb, profile });
      else chatCleanup = window.ChatView.mount($view, { sb, profile, isAdmin: false });
    }

    // ---------- Task-urile mele ----------
    function paintTasks() {
      const actions = (t) => ({
        open: [['in_progress', 'Începe'], ['done', 'Finalizează']],
        in_progress: [['done', 'Finalizează']],
        done: [['open', 'Redeschide']]
      }[t.status] || []);

      const card = (t) => `
        <article class="bg-white rounded-2xl shadow-sm border border-slate-100 p-4">
          <div class="flex items-start gap-2">
            <span class="mt-2 w-2.5 h-2.5 rounded-full shrink-0 ${T_DOT[t.status]}"></span>
            <div class="min-w-0">
              <p class="font-medium text-slate-800 break-words ${t.status === 'done' ? 'line-through text-slate-400' : ''}">${esc(t.title)}</p>
              <p class="text-sm text-slate-500">${T_STATUS[t.status]}</p>
            </div>
          </div>
          <div class="mt-3 flex gap-2">
            ${actions(t).map(([st, label]) => `
              <button data-set="${t.id}|${st}" class="flex-1 text-sm py-2 rounded-lg ${st === 'done' ? 'bg-navy-900 text-white hover:bg-navy-800' : 'border border-slate-300 hover:bg-slate-50'}">${label}</button>`).join('')}
          </div>
        </article>`;

      const active = tasks.filter((t) => t.status !== 'done');
      const done = tasks.filter((t) => t.status === 'done');

      $view.innerHTML = `
        <h1 class="text-2xl font-semibold text-navy-900">Task-urile mele</h1>
        <div class="mt-4 space-y-3">
          ${active.length ? active.map(card).join('') : '<p class="rounded-xl border border-dashed border-slate-300 p-6 text-center text-slate-500">Nu ai task-uri active.</p>'}
        </div>
        ${done.length ? `<h2 class="mt-8 mb-3 font-semibold text-slate-600">Finalizate (${done.length})</h2><div class="space-y-3">${done.map(card).join('')}</div>` : ''}`;

      $view.querySelectorAll('[data-set]').forEach((b) => b.addEventListener('click', async () => {
        const [id, status] = b.dataset.set.split('|');
        b.disabled = true;
        const { error } = await sb.from('tasks').update({ status }).eq('id', id);
        if (error) alert('Nu am putut schimba starea: ' + error.message);
        else { const t = tasks.find((x) => x.id === id); if (t) t.status = status; }
        paint();
      }));
    }

    // ---------- Tankbuch ----------
    function paintFuel() {
      const assignedVeh = vehicles.find((v) => v.id === assignedId) || null;
      const plate = (id) => (vehicles.find((v) => v.id === id) || {}).plate_number || '–';

      $view.innerHTML = `
        <h1 class="text-2xl font-semibold text-navy-900">Alimentare nouă</h1>
        ${notice ? `<p class="mt-3 text-sm rounded-lg bg-green-50 text-signal-green px-3 py-2">${esc(notice)}</p>` : ''}
        ${assignedVeh ? `
        <form id="fuelForm" class="mt-4 bg-white rounded-2xl shadow-sm border border-slate-100 p-4 space-y-4" novalidate>
          <div>
            <span class="block text-sm font-medium mb-1">Vehicul atribuit</span>
            <div class="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 font-medium text-navy-900">${esc(assignedVeh.plate_number)}${assignedVeh.model ? ' – ' + esc(assignedVeh.model) : ''}</div>
            <input type="hidden" name="vehicle" value="${assignedVeh.id}">
            <span id="kmHint" class="block mt-1 text-sm text-slate-500"></span>
          </div>
          <div class="grid grid-cols-2 gap-3">
            <label class="block col-span-2">
              <span class="block text-sm font-medium mb-1">Kilometraj la alimentare</span>
              <input name="km" type="number" min="0" inputmode="numeric" class="field w-full rounded-lg border border-slate-300 px-3 py-2.5">
            </label>
            <label class="block">
              <span class="block text-sm font-medium mb-1">Litri</span>
              <input name="liters" type="number" min="0" step="0.01" inputmode="decimal" class="field w-full rounded-lg border border-slate-300 px-3 py-2.5">
            </label>
            <label class="block">
              <span class="block text-sm font-medium mb-1">Total (€)</span>
              <input name="price" type="number" min="0" step="0.01" inputmode="decimal" class="field w-full rounded-lg border border-slate-300 px-3 py-2.5">
            </label>
          </div>
          <label class="block">
            <span class="block text-sm font-medium mb-1">Poza bonului</span>
            <input name="photo" type="file" accept="image/*" capture="environment"
                   class="block w-full text-sm file:mr-3 file:rounded-lg file:border-0 file:bg-slate-100 file:px-3 file:py-2 file:text-slate-700">
          </label>
          <p id="fuelErr" class="hidden text-sm rounded-lg bg-red-50 text-signal-red px-3 py-2" role="alert"></p>
          <button type="submit" class="w-full rounded-lg bg-navy-900 hover:bg-navy-800 text-white font-medium py-3 disabled:opacity-60">Salvează alimentarea</button>
        </form>` : '<p class="mt-4 rounded-xl border border-dashed border-slate-300 p-6 text-center text-slate-500">Nu ai un vehicul atribuit. Cere administratorului să ți-l atribuie.</p>'}

        <h2 class="mt-8 mb-3 font-semibold text-slate-600">Ultimele mele alimentări</h2>
        <div class="space-y-2">
          ${logs.length ? logs.map((l) => `
            <div class="bg-white rounded-2xl shadow-sm border border-slate-100 px-4 py-3 text-sm">
              <div class="flex justify-between gap-2">
                <span class="font-medium text-navy-900">${esc(plate(l.vehicle_id))}</span>
                <span class="text-slate-500">${fmtDate(l.created_at)}</span>
              </div>
              <div class="mt-1 text-slate-600">${nf(l.liters, 2)} L · ${nf(l.total_price, 2)} € · ${nf(l.kilometers)} km${l.receipt_photo_url ? ' · bon atașat' : ''}</div>
            </div>`).join('') : '<p class="text-sm text-slate-400">Nicio alimentare înregistrată încă.</p>'}
        </div>`;

      const form = $view.querySelector('#fuelForm');
      if (!form) return;
      const err = $view.querySelector('#fuelErr');
      const hint = $view.querySelector('#kmHint');
      const fail = (m) => { err.textContent = m; err.classList.remove('hidden'); };

      const showHint = () => {
        const v = vehicles.find((x) => x.id === form.vehicle.value);
        hint.textContent = v && v.current_km != null ? `Ultimul kilometraj cunoscut: ${nf(v.current_km)} km` : '';
      };
      form.vehicle.addEventListener('change', () => { lastVehicle = form.vehicle.value; showHint(); });
      showHint();

      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        err.classList.add('hidden');
        const v = vehicles.find((x) => x.id === form.vehicle.value);
        if (!v) return fail('Alege vehiculul.');
        if (form.km.value === '' || form.liters.value === '' || form.price.value === '') return fail('Completează kilometrajul, litrii și totalul.');
        const km = Math.round(Number(form.km.value));
        const liters = Number(form.liters.value);
        const price = Number(form.price.value);
        if (!(liters > 0)) return fail('Numărul de litri trebuie să fie mai mare decât 0.');
        if (!(price >= 0) || !(km >= 0)) return fail('Verifică valorile introduse.');
        if (v.current_km != null && km < v.current_km &&
            !confirm(`Kilometrajul (${nf(km)}) este mai mic decât ultimul cunoscut (${nf(v.current_km)}). Salvezi oricum?`)) return;

        const btn = form.querySelector('[type="submit"]');
        btn.disabled = true; btn.textContent = 'Se salvează…';

        let path = null;
        const file = form.photo.files[0];
        if (file) {
          const blob = await compress(file);
          const ext = blob.type === 'image/jpeg' ? 'jpg' : ((file.name.split('.').pop() || 'bin').toLowerCase());
          path = `${profile.id}/${Date.now()}.${ext}`;
          const { error: upErr } = await sb.storage.from('receipts').upload(path, blob, { contentType: blob.type || 'image/jpeg' });
          if (upErr) { btn.disabled = false; btn.textContent = 'Salvează alimentarea'; return fail('Poza nu s-a încărcat: ' + upErr.message); }
        }

        const { error } = await sb.from('fuel_logs').insert({
          vehicle_id: v.id, kilometers: km, liters, total_price: price, receipt_photo_url: path
        });
        if (error) { btn.disabled = false; btn.textContent = 'Salvează alimentarea'; return fail('Nu am putut salva: ' + error.message); }

        lastVehicle = v.id;
        notice = 'Alimentarea a fost salvată.';
        await load(false);
      });
    }

    // ---------- Curse ----------
    const TRIP_STATUS = { planned: 'Planificată', accepted: 'Acceptată', in_progress: 'În desfășurare', done: 'Finalizată', cancelled: 'Anulată' };
    const TRIP_DOT = { planned: 'bg-slate-400', accepted: 'bg-navy-700', in_progress: 'bg-signal-green', done: 'bg-slate-300', cancelled: 'bg-signal-red' };
    const TRIP_NEXT = {
      planned: [['accepted', 'Acceptă'], ['in_progress', 'Începe cursa']],
      accepted: [['in_progress', 'Începe cursa']],
      in_progress: [['done', 'Finalizează']]
    };
    const fmtDT = (d) => new Date(d).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
    const plateOf = (id) => (vehicles.find((v) => v.id === id) || {}).plate_number || '–';

    const tripCard = (t) => `
      <article class="bg-white rounded-2xl shadow-sm border border-slate-100 p-4">
        <div class="flex items-start gap-3">
          <span class="mt-2 w-3 h-3 rounded-full shrink-0 ${TRIP_DOT[t.status]}"></span>
          <div class="min-w-0 flex-1">
            <p class="font-semibold text-navy-900 break-words">${esc(t.title)}</p>
            <p class="text-sm text-muted">${TRIP_STATUS[t.status]} · ${fmtDT(t.scheduled_at)}</p>
            ${t.origin || t.destination ? `<p class="mt-1 text-sm text-ink">${esc(t.origin || '?')} → ${esc(t.destination || '?')}</p>` : ''}
            ${t.vehicle_id ? `<p class="text-sm text-muted">Vehicul: ${esc(plateOf(t.vehicle_id))}</p>` : ''}
            ${t.instructions ? `<p class="mt-1 text-sm text-slate-700 break-words">${esc(t.instructions)}</p>` : ''}
          </div>
        </div>
        ${(TRIP_NEXT[t.status] || []).length ? `<div class="mt-3 flex gap-2">${TRIP_NEXT[t.status].map(([st, label]) =>
          `<button data-trip="${t.id}|${st}" class="flex-1 text-sm py-2 rounded-lg ${st === 'accepted' ? 'border border-slate-300 hover:bg-slate-50' : 'bg-navy-900 text-white hover:bg-navy-800'}">${label}</button>`).join('')}</div>` : ''}
      </article>`;

    async function setTrip(id, status) {
      const patch = { status };
      if (status === 'in_progress') patch.started_at = new Date().toISOString();
      if (status === 'done') patch.finished_at = new Date().toISOString();
      const { error } = await sb.from('trips').update(patch).eq('id', id);
      if (error) alert('Nu am putut actualiza cursa: ' + error.message);
      await load(false);
    }

    function bindTrips() {
      $view.querySelectorAll('[data-trip]').forEach((b) => b.addEventListener('click', () => {
        const [id, status] = b.dataset.trip.split('|');
        b.disabled = true;
        setTrip(id, status);
      }));
    }

    function paintTrips() {
      if (tripsError) {
        $view.innerHTML = '<h1 class="text-2xl font-semibold text-navy-900">Cursele mele</h1><p class="mt-4 rounded-lg bg-amber-50 text-slate-700 px-4 py-3 text-sm">Modulul de curse nu este activat încă. Spune administratorului să ruleze scriptul 003_trips.sql.</p>';
        return;
      }
      const active = trips.filter((t) => ['planned', 'accepted', 'in_progress'].includes(t.status));
      const past = trips.filter((t) => t.status === 'done' || t.status === 'cancelled').reverse().slice(0, 20);
      $view.innerHTML = `
        <h1 class="text-2xl font-semibold text-navy-900">Cursele mele</h1>
        <div class="mt-4 space-y-3">
          ${active.length ? active.map(tripCard).join('') : '<p class="rounded-xl border border-dashed border-slate-300 p-6 text-center text-slate-500">Nu ai curse active sau viitoare.</p>'}
        </div>
        ${past.length ? `<h2 class="mt-8 mb-3 font-semibold text-slate-600">Istoric</h2><div class="space-y-3">${past.map(tripCard).join('')}</div>` : ''}`;
      bindTrips();
    }

    // ---------- Acasă ----------
    function paintHome() {
      const now = new Date();
      const current = trips.find((t) => t.status === 'in_progress');
      const next = current || trips.find((t) => t.status === 'planned' || t.status === 'accepted');
      const task = tasks.find((t) => t.status !== 'done');
      const veh = myOpen ? vehicles.find((v) => v.id === myOpen.vehicle_id) : null;
      const activeTrips = trips.filter((t) => ['planned', 'accepted', 'in_progress'].includes(t.status)).length;
      const openTasks = tasks.filter((t) => t.status !== 'done').length;
      const openDefects = defects.filter((d) => d.status !== 'resolved').length;
      const fuelMonth = logs.filter((l) => { const d = new Date(l.created_at); return d.getMonth() === now.getMonth() && d.getFullYear() === now.getFullYear(); }).length;
      const greet = now.getHours() < 12 ? 'Bună dimineața' : now.getHours() < 18 ? 'Bună ziua' : 'Bună seara';
      const box = 'bg-white rounded-2xl shadow-sm border border-slate-100 p-4';

      const tile = (ic, tone, value, label) => `
        <div class="${box} flex items-center gap-3">
          <div class="w-11 h-11 rounded-full flex items-center justify-center shrink-0 ${tone}">${icon(ic, 'w-5 h-5')}</div>
          <div class="min-w-0"><div class="text-xl font-semibold text-ink leading-tight">${value}</div><div class="text-xs text-muted">${label}</div></div>
        </div>`;
      const action = (go, ic, tone, label) => `
        <button data-go="${go}" class="${box} flex flex-col items-start gap-3 text-left hover:bg-slate-50">
          <span class="w-11 h-11 rounded-full flex items-center justify-center ${tone}">${icon(ic, 'w-5 h-5')}</span>
          <span class="font-medium text-navy-900">${label}</span>
        </button>`;

      $view.innerHTML = `
        <section class="relative overflow-hidden rounded-2xl text-white p-5 md:p-6" style="background:linear-gradient(135deg,#102A49 0%,#183A5C 62%,#16834A 150%)">
          <div class="absolute -right-6 -bottom-8 opacity-10 pointer-events-none">${icon('vehicles', 'w-44 h-44')}</div>
          <div class="relative">
            <p class="text-sm text-slate-200 capitalize">${now.toLocaleDateString('ro-RO', { weekday: 'long', day: 'numeric', month: 'long' })}</p>
            <h1 class="text-2xl md:text-3xl font-semibold mt-1">${greet}!</h1>
            <p class="text-slate-200 break-all">${esc(profile.email)}</p>
            <div class="mt-4 rounded-xl bg-white/10 p-4 flex items-center gap-4">
              <span class="w-12 h-12 rounded-full bg-white/15 flex items-center justify-center shrink-0">${icon('vehicles', 'w-6 h-6')}</span>
              <div class="min-w-0">
                <div class="text-xs text-slate-200">Vehiculul tău acum</div>
                ${veh
                  ? `<div class="text-2xl font-semibold leading-tight">${esc(veh.plate_number)}</div><div class="text-sm text-slate-200">${esc(veh.model || '')}${veh.current_km != null ? ' · ' + nf(veh.current_km) + ' km' : ''}</div>`
                  : '<div class="font-medium">Niciun vehicul preluat</div><div class="text-sm text-slate-200">Apare când începi o cursă.</div>'}
              </div>
            </div>
          </div>
        </section>

        <div class="mt-5 grid grid-cols-2 md:grid-cols-4 gap-3">
          ${tile('trips', 'bg-blue-50 text-navy-800', activeTrips, 'Curse active')}
          ${tile('tasks', 'bg-green-50 text-signal-green', openTasks, 'Task-uri deschise')}
          ${tile('fuel', 'bg-blue-50 text-navy-800', fuelMonth, 'Alimentări luna aceasta')}
          ${tile('defects', 'bg-amber-50 text-signal-yellow', openDefects, 'Defecțiuni deschise')}
        </div>

        <h2 class="mt-6 mb-3 font-semibold text-navy-900">Acțiuni rapide</h2>
        <div class="grid grid-cols-2 md:grid-cols-3 gap-3">
          ${action('shiftcal', 'calendar', 'bg-blue-50 text-navy-800', 'Curse & Calendar')}
          ${action('km', 'kmlog', 'bg-green-50 text-signal-green', 'Kilometraj zilnic')}
          ${action('fuel', 'fuel', 'bg-blue-50 text-navy-800', 'Adaugă alimentare')}
          ${action('defects', 'defects', 'bg-amber-50 text-signal-yellow', 'Raportează defecțiune')}
          ${action('checks', 'checks', 'bg-green-50 text-signal-green', 'Verifică vehiculul')}
          ${action('docs', 'documents', 'bg-blue-50 text-navy-800', 'Încarcă document')}
        </div>

        ${tripsError ? '' : `
        <div class="mt-6 mb-3 flex items-center justify-between">
          <h2 class="font-semibold text-navy-900">${current ? 'Cursa curentă' : 'Următoarea cursă'}</h2>
          <button data-go="trips" class="text-sm text-signal-green font-medium">Toate cursele →</button>
        </div>
        ${next ? tripCard(next) : `<p class="${box} text-slate-500">Nicio cursă planificată.</p>`}`}

        <section class="mt-5 ${box}">
          <div class="flex items-center justify-between"><h2 class="text-sm font-medium text-muted">Următorul task</h2><button data-go="tasks" class="text-sm text-signal-green font-medium">Toate →</button></div>
          <p class="mt-1 ${task ? 'text-ink font-medium' : 'text-slate-500'} break-words">${task ? esc(task.title) : 'Nu ai task-uri active.'}</p>
        </section>

        <details class="mt-5 ${box}">
          <summary class="cursor-pointer text-sm font-medium text-muted">Contul meu · schimbă parola</summary>
          <form id="pwForm" class="mt-3 space-y-2" novalidate>
            <input name="pw" type="password" autocomplete="new-password" minlength="8" placeholder="Parolă nouă (minimum 8 caractere)"
                   class="field w-full rounded-lg border border-slate-300 px-3 py-2.5">
            <p id="pwMsg" class="hidden text-sm"></p>
            <button type="submit" class="w-full rounded-lg border border-slate-300 hover:bg-slate-50 py-2.5 font-medium disabled:opacity-60">Schimbă parola</button>
          </form>
        </details>`;

      bindTrips();
      $view.querySelectorAll('[data-go]').forEach((b) => b.addEventListener('click', () => { view = b.dataset.go; notice = ''; paint(); window.scrollTo(0, 0); }));

      const form = $view.querySelector('#pwForm');
      const msg = $view.querySelector('#pwMsg');
      form.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const show = (text, ok) => { msg.textContent = text; msg.className = 'text-sm ' + (ok ? 'text-signal-green' : 'text-signal-red'); };
        if (form.pw.value.length < 8) return show('Parola trebuie să aibă minimum 8 caractere.', false);
        const btn = form.querySelector('button');
        btn.disabled = true;
        const { error } = await sb.auth.updateUser({ password: form.pw.value });
        btn.disabled = false;
        if (error) return show('Nu am putut schimba parola: ' + error.message, false);
        form.pw.value = '';
        show('Parola a fost schimbată.', true);
      });
    }

    // ---------- Kilometraj zilnic ----------
    const todayBerlin = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Berlin' });
    const dayLabel = (d) => new Date(d + 'T00:00:00').toLocaleDateString('ro-RO', { weekday: 'long', day: '2-digit', month: '2-digit' });
    const hmOf = (iso) => new Date(iso).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });

    async function paintKm() {
      $view.innerHTML = '<p class="text-slate-500">Se încarcă…</p>';
      const { data: rows, error } = await sb.from('daily_km').select('*').eq('user_id', profile.id).order('work_date', { ascending: false }).limit(60);
      if (view !== 'km') return;
      if (error) { $view.innerHTML = migrationNotice('Kilometraj zilnic', '008_daily_km.sql'); return; }
      const veh = vehicles.find((v) => v.id === assignedId) || null;
      const today = todayBerlin();
      const list = rows || [];
      const openRows = list.filter((r) => r.end_km == null);
      const todayRow = list.find((r) => r.work_date === today);
      const box = 'bg-white rounded-2xl shadow-sm border border-slate-100 p-4';
      const lock = '<p class="mt-2 text-xs text-slate-500">După salvare, valorile nu mai pot fi modificate.</p>';

      const vehCard = veh
        ? `<div class="${box} flex items-center gap-3"><span class="w-11 h-11 rounded-full bg-blue-50 text-navy-800 flex items-center justify-center shrink-0">${icon('vehicles', 'w-5 h-5')}</span>
             <div><div class="text-xs text-muted">Vehiculul tău atribuit</div><div class="text-lg font-semibold text-navy-900">${esc(veh.plate_number)}</div><div class="text-sm text-muted">${esc(veh.model || '')}</div></div></div>`
        : `<p class="rounded-xl border border-dashed border-slate-300 p-6 text-center text-slate-500">Nu ai un vehicul atribuit. Cere administratorului să ți-l atribuie.</p>`;

      const endForm = (r) => `
        <form data-endform="${r.id}" class="${box} mt-4 space-y-3" novalidate>
          <div>
            <h2 class="font-semibold text-navy-900">Sfârșit de tură${r.work_date !== today ? ' · neînchisă din ' + dayLabel(r.work_date) : ''}</h2>
            <p class="text-sm text-muted">Dimineața: <strong>${nf(r.start_km)} km</strong> (${hmOf(r.start_at)})${r.start_comment ? ' · ' + esc(r.start_comment) : ''}</p>
          </div>
          <label class="block"><span class="block text-sm font-medium mb-1">Kilometraj la sfârșitul turei</span>
            <input name="km" type="number" min="${r.start_km}" inputmode="numeric" class="field w-full rounded-lg border border-slate-300 px-3 py-2.5"></label>
          <p data-calc class="text-sm font-medium text-signal-green"></p>
          <label class="block"><span class="block text-sm font-medium mb-1">Comentariu (opțional)</span>
            <textarea name="comment" rows="2" maxlength="500" class="field w-full rounded-lg border border-slate-300 px-3 py-2.5"></textarea></label>
          <p data-err class="hidden text-sm rounded-lg bg-red-50 text-signal-red px-3 py-2" role="alert"></p>
          <button type="submit" class="w-full rounded-lg bg-navy-900 hover:bg-navy-800 text-white font-medium py-3 disabled:opacity-60">Închide tura</button>
          ${lock}
        </form>`;

      const startForm = `
        <form id="startForm" class="${box} mt-4 space-y-3" novalidate>
          <h2 class="font-semibold text-navy-900">Început de tură · ${dayLabel(today)}</h2>
          <label class="block"><span class="block text-sm font-medium mb-1">Kilometraj dimineața</span>
            <input name="km" type="number" min="0" inputmode="numeric" class="field w-full rounded-lg border border-slate-300 px-3 py-2.5"></label>
          <label class="block"><span class="block text-sm font-medium mb-1">Comentariu (opțional)</span>
            <textarea name="comment" rows="2" maxlength="500" class="field w-full rounded-lg border border-slate-300 px-3 py-2.5"></textarea></label>
          <p id="startErr" class="hidden text-sm rounded-lg bg-red-50 text-signal-red px-3 py-2" role="alert"></p>
          <button type="submit" class="w-full rounded-lg bg-navy-900 hover:bg-navy-800 text-white font-medium py-3 disabled:opacity-60">Salvează începutul turei</button>
          ${lock}
        </form>`;

      const doneCard = todayRow && todayRow.end_km != null ? `
        <div class="${box} mt-4 border-l-4" style="border-left-color:#16834A">
          <h2 class="font-semibold text-navy-900">Tura de azi este închisă</h2>
          <p class="mt-1 text-sm text-ink">Dimineața <strong>${nf(todayRow.start_km)}</strong> km · Seara <strong>${nf(todayRow.end_km)}</strong> km</p>
          <p class="text-2xl font-semibold text-signal-green mt-1">${nf(todayRow.distance_km)} km parcurși</p>
        </div>` : '';

      $view.innerHTML = `
        <h1 class="text-2xl font-semibold text-navy-900">Kilometraj zilnic</h1>
        <p class="text-muted">Dimineața introduci kilometrajul, seara îl închizi. Se calculează automat câți km ai parcurs.</p>
        ${notice ? `<p class="mt-3 text-sm rounded-lg bg-green-50 text-signal-green px-3 py-2">${esc(notice)}</p>` : ''}
        <div class="mt-4">${vehCard}</div>
        ${veh ? openRows.map(endForm).join('') : ''}
        ${veh && !todayRow ? startForm : ''}
        ${doneCard}

        <h2 class="mt-8 mb-3 font-semibold text-slate-600">Istoricul meu</h2>
        <div class="space-y-2">
          ${list.length ? list.map((r) => `
            <div class="${box} text-sm">
              <div class="flex items-center justify-between gap-2">
                <span class="font-medium text-navy-900 capitalize">${dayLabel(r.work_date)}</span>
                <span class="${r.distance_km != null ? 'text-signal-green font-semibold' : 'text-signal-yellow font-medium'}">${r.distance_km != null ? nf(r.distance_km) + ' km' : 'Neînchisă'}</span>
              </div>
              <p class="text-slate-500">${esc(plateOf(r.vehicle_id))} · ${nf(r.start_km)} → ${r.end_km != null ? nf(r.end_km) : '…'} km</p>
              ${r.start_comment || r.end_comment ? `<p class="text-slate-400 break-words">${esc([r.start_comment && 'Dim.: ' + r.start_comment, r.end_comment && 'Seara: ' + r.end_comment].filter(Boolean).join(' · '))}</p>` : ''}
            </div>`).join('') : '<p class="text-sm text-slate-400">Nicio înregistrare încă.</p>'}
        </div>`;

      const fail = (el, m) => { el.textContent = m; el.classList.remove('hidden'); };

      const sf = $view.querySelector('#startForm');
      if (sf) sf.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const err = $view.querySelector('#startErr');
        err.classList.add('hidden');
        if (sf.km.value === '' || Number(sf.km.value) < 0) return fail(err, 'Introdu kilometrajul.');
        const km = Math.round(Number(sf.km.value));
        const cur = veh.current_km;
        if (cur != null && (km < cur - 200 || km > cur + 3000) &&
            !confirm(`Kilometrajul (${nf(km)}) diferă mult de ultimul cunoscut (${nf(cur)}). Ești sigur că este corect?`)) return;
        if (!confirm(`Salvezi ${nf(km)} km ca început de tură? După salvare nu mai poate fi modificat.`)) return;
        const btn = sf.querySelector('[type="submit"]');
        btn.disabled = true;
        const { error: insErr } = await sb.from('daily_km').insert({ vehicle_id: veh.id, start_km: km, start_comment: sf.comment.value.trim() || null });
        btn.disabled = false;
        if (insErr) return fail(err, insErr.code === '23505' ? 'Ai deja un început de tură pentru azi.' : 'Nu am putut salva: ' + insErr.message);
        notice = 'Începutul turei a fost salvat. Drum bun!';
        paintKm();
      });

      $view.querySelectorAll('[data-endform]').forEach((form) => {
        const r = list.find((x) => x.id === form.dataset.endform);
        const err = form.querySelector('[data-err]');
        const calc = form.querySelector('[data-calc]');
        form.km.addEventListener('input', () => {
          const v = Number(form.km.value);
          calc.textContent = form.km.value !== '' && v >= r.start_km ? `Ai parcurs ${nf(v - r.start_km)} km` : '';
        });
        form.addEventListener('submit', async (ev) => {
          ev.preventDefault();
          err.classList.add('hidden');
          if (form.km.value === '') return fail(err, 'Introdu kilometrajul de seară.');
          const km = Math.round(Number(form.km.value));
          if (km < r.start_km) return fail(err, `Kilometrajul de seară nu poate fi mai mic decât cel de dimineață (${nf(r.start_km)}).`);
          if (km - r.start_km > 1500 && !confirm(`Ai parcurs ${nf(km - r.start_km)} km într-o zi. Ești sigur că este corect?`)) return;
          if (!confirm(`Închizi tura cu ${nf(km)} km (${nf(km - r.start_km)} km parcurși)? După salvare nu mai poate fi modificat.`)) return;
          const btn = form.querySelector('[type="submit"]');
          btn.disabled = true;
          const { error: upErr } = await sb.from('daily_km').update({ end_km: km, end_comment: form.comment.value.trim() || null }).eq('id', r.id);
          btn.disabled = false;
          if (upErr) return fail(err, 'Nu am putut salva: ' + upErr.message);
          notice = `Tura a fost închisă: ${nf(km - r.start_km)} km parcurși.`;
          paintKm();
        });
      });
    }

    // ---------- Fișiere private (poze, documente) ----------
    async function openDriverFile(path) {
      const isImg = /\.(jpe?g|png|webp|gif)$/i.test(path || '');
      const w = isImg ? null : window.open('', '_blank');
      const { data, error } = await sb.storage.from('driver-docs').createSignedUrl(path, 300);
      if (error || !data) { if (w) w.close(); return alert('Nu am putut deschide fișierul.'); }
      if (!isImg) { if (w) w.location = data.signedUrl; else window.location = data.signedUrl; return; }
      const m = document.createElement('div');
      m.className = 'fixed inset-0 z-50 bg-slate-900/80 flex items-center justify-center p-4';
      m.innerHTML = `<img src="${data.signedUrl}" alt="Poză" class="max-h-[85vh] max-w-full rounded-lg">`;
      m.addEventListener('click', () => m.remove());
      document.body.appendChild(m);
    }

    async function uploadDriverFile(file, folder) {
      const isImg = (file.type || '').startsWith('image/');
      const blob = isImg ? await compress(file) : file;
      const ext = isImg && blob.type === 'image/jpeg' ? 'jpg' : ((file.name.split('.').pop() || 'bin').toLowerCase());
      const path = `${profile.id}/${folder}/${Date.now()}-${Math.random().toString(36).slice(2, 7)}.${ext}`;
      const { error } = await sb.storage.from('driver-docs').upload(path, blob, { contentType: blob.type || file.type || 'application/octet-stream' });
      return error ? { error } : { path };
    }

    const migrationNotice = (title, script) =>
      `<h1 class="text-2xl font-semibold text-navy-900">${title}</h1><p class="mt-4 rounded-lg bg-amber-50 text-slate-700 px-4 py-3 text-sm">Modulul nu este activat încă. Spune administratorului să ruleze scriptul ${script}.</p>`;

    // ---------- Verificare vehicul ----------
    const CHECK_ITEMS = [['tires', 'Anvelope', 'Anvelope'], ['lights', 'Lumini', 'Lumini'], ['brakes', 'Frâne', 'Frâne'], ['oil', 'Ulei și lichide', 'Motor'], ['body', 'Caroserie', 'Caroserie'], ['other', 'Alte verificări', 'Altele']];

    async function paintChecks() {
      $view.innerHTML = '<p class="text-slate-500">Se încarcă…</p>';
      const { data: past, error } = await sb.from('vehicle_checks').select('*').eq('user_id', profile.id).order('created_at', { ascending: false }).limit(10);
      if (view !== 'checks') return;
      if (error) { $view.innerHTML = migrationNotice('Verificare vehicul', '006_driver_portal.sql'); return; }
      const start = lastVehicle || (myOpen ? myOpen.vehicle_id : '');

      $view.innerHTML = `
        <h1 class="text-2xl font-semibold text-navy-900">Verificare vehicul</h1>
        ${notice ? `<p class="mt-3 text-sm rounded-lg bg-green-50 text-signal-green px-3 py-2">${esc(notice)}</p>` : ''}
        ${vehicles.length ? `
        <form id="chkForm" class="mt-4 bg-white rounded-2xl shadow-sm border border-slate-100 p-4 space-y-4" novalidate>
          <label class="block"><span class="block text-sm font-medium mb-1">Vehicul</span>
            <select name="vehicle" class="field w-full rounded-lg border border-slate-300 px-3 py-2.5 bg-white">
              <option value="">Alege vehiculul</option>
              ${vehicles.map((v) => `<option value="${v.id}" ${v.id === start ? 'selected' : ''}>${esc(v.plate_number)}${v.model ? ' – ' + esc(v.model) : ''}</option>`).join('')}
            </select></label>
          <label class="block"><span class="block text-sm font-medium mb-1">Kilometraj (opțional)</span>
            <input name="km" type="number" min="0" inputmode="numeric" class="field w-full rounded-lg border border-slate-300 px-3 py-2.5"></label>
          <div class="space-y-3">
            ${CHECK_ITEMS.map(([k, label]) => `
              <div>
                <div class="text-sm font-medium mb-1">${label}</div>
                <div class="flex gap-2">
                  <label class="flex-1"><input type="radio" name="chk_${k}" value="ok" checked class="peer sr-only"><span class="block text-center py-2 rounded-lg border border-slate-300 peer-checked:bg-signal-green peer-checked:text-white peer-checked:border-signal-green">În regulă</span></label>
                  <label class="flex-1"><input type="radio" name="chk_${k}" value="problem" class="peer sr-only"><span class="block text-center py-2 rounded-lg border border-slate-300 peer-checked:bg-signal-red peer-checked:text-white peer-checked:border-signal-red">Problemă</span></label>
                </div>
              </div>`).join('')}
          </div>
          <label class="block"><span class="block text-sm font-medium mb-1">Notițe (obligatoriu dacă ai marcat o problemă)</span>
            <textarea name="notes" rows="3" class="field w-full rounded-lg border border-slate-300 px-3 py-2.5"></textarea></label>
          <label class="block"><span class="block text-sm font-medium mb-1">Fotografii (maximum 4)</span>
            <input name="photos" type="file" accept="image/*" multiple capture="environment"
                   class="block w-full text-sm file:mr-3 file:rounded-lg file:border-0 file:bg-slate-100 file:px-3 file:py-2 file:text-slate-700"></label>
          <p id="chkErr" class="hidden text-sm rounded-lg bg-red-50 text-signal-red px-3 py-2" role="alert"></p>
          <button type="submit" class="w-full rounded-lg bg-navy-900 hover:bg-navy-800 text-white font-medium py-3 disabled:opacity-60">Trimite verificarea</button>
        </form>` : '<p class="mt-4 rounded-xl border border-dashed border-slate-300 p-6 text-center text-slate-500">Nu există vehicule. Cere administratorului să le adauge.</p>'}

        <h2 class="mt-8 mb-3 font-semibold text-slate-600">Verificările mele</h2>
        <div class="space-y-2">
          ${(past || []).length ? past.map((c) => `
            <div class="bg-white rounded-2xl shadow-sm border border-slate-100 px-4 py-3 text-sm">
              <div class="flex items-center justify-between gap-2">
                <span class="font-medium text-navy-900">${esc(plateOf(c.vehicle_id))}</span>
                <span class="flex items-center gap-1.5 text-slate-600"><i class="w-2.5 h-2.5 rounded-full ${c.has_problem ? 'bg-signal-red' : 'bg-signal-green'}"></i>${c.has_problem ? 'Cu probleme' : 'În regulă'}</span>
              </div>
              <p class="text-slate-400">${fmtDT(c.created_at)}${c.km != null ? ' · ' + nf(c.km) + ' km' : ''}</p>
            </div>`).join('') : '<p class="text-sm text-slate-400">Nicio verificare trimisă încă.</p>'}
        </div>`;

      const form = $view.querySelector('#chkForm');
      if (!form) return;
      const err = $view.querySelector('#chkErr');
      const fail = (m) => { err.textContent = m; err.classList.remove('hidden'); };
      form.vehicle.addEventListener('change', () => { lastVehicle = form.vehicle.value; });

      form.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        err.classList.add('hidden');
        const v = vehicles.find((x) => x.id === form.vehicle.value);
        if (!v) return fail('Alege vehiculul.');
        const items = {}, problems = [];
        CHECK_ITEMS.forEach(([k, label, cat]) => {
          items[k] = form['chk_' + k].value;
          if (items[k] === 'problem') problems.push([label, cat]);
        });
        const notes = form.notes.value.trim();
        if (problems.length && notes.length < 3) return fail('Descrie problema în notițe.');
        const files = [...form.photos.files].slice(0, 4);

        const btn = form.querySelector('[type="submit"]');
        const reset = () => { btn.disabled = false; btn.textContent = 'Trimite verificarea'; };
        btn.disabled = true; btn.textContent = 'Se trimite…';

        const photos = [];
        for (const f of files) {
          const up = await uploadDriverFile(f, 'checks');
          if (up.error) { reset(); return fail('O poză nu s-a încărcat: ' + up.error.message); }
          photos.push(up.path);
        }
        const { error: insErr } = await sb.from('vehicle_checks').insert({
          vehicle_id: v.id, km: form.km.value === '' ? null : Math.round(Number(form.km.value)),
          items, has_problem: problems.length > 0, notes: notes || null, photos
        });
        if (insErr) { reset(); return fail('Nu am putut trimite verificarea: ' + insErr.message); }

        // problemele devin automat defecțiuni, ca administratorul să le vadă în Defecțiuni
        for (const [label, cat] of problems) {
          await sb.from('defects').insert({ vehicle_id: v.id, category: cat, description: `Verificare vehicul – ${label}: ${notes}` });
        }
        lastVehicle = v.id;
        notice = problems.length ? 'Verificarea a fost trimisă. Problemele au fost raportate ca defecțiuni.' : 'Verificarea a fost trimisă. Drum bun!';
        await load(false);
        if (view === 'checks') paintChecks();
      });
    }

    // ---------- Documente (CMR, dovezi de livrare, fotografii) ----------
    const DOC_TYPES = ['CMR', 'Dovadă livrare', 'Fotografie', 'Altele'];

    async function paintDocs() {
      $view.innerHTML = '<p class="text-slate-500">Se încarcă…</p>';
      const { data: mine, error } = await sb.from('driver_documents').select('*').eq('user_id', profile.id).order('created_at', { ascending: false }).limit(30);
      if (view !== 'docs') return;
      if (error) { $view.innerHTML = migrationNotice('Documente', '006_driver_portal.sql'); return; }
      const tripOpts = trips.filter((t) => t.status !== 'cancelled').slice(-10).reverse();

      $view.innerHTML = `
        <h1 class="text-2xl font-semibold text-navy-900">Documente</h1>
        ${notice ? `<p class="mt-3 text-sm rounded-lg bg-green-50 text-signal-green px-3 py-2">${esc(notice)}</p>` : ''}
        <form id="docForm" class="mt-4 bg-white rounded-2xl shadow-sm border border-slate-100 p-4 space-y-4" novalidate>
          <label class="block"><span class="block text-sm font-medium mb-1">Tip document</span>
            <select name="type" class="field w-full rounded-lg border border-slate-300 px-3 py-2.5 bg-white">${DOC_TYPES.map((t) => `<option>${t}</option>`).join('')}</select></label>
          <label class="block"><span class="block text-sm font-medium mb-1">Cursă (opțional)</span>
            <select name="trip" class="field w-full rounded-lg border border-slate-300 px-3 py-2.5 bg-white">
              <option value="">Fără cursă</option>
              ${tripOpts.map((t) => `<option value="${t.id}">${esc(t.title)} · ${fmtDT(t.scheduled_at)}</option>`).join('')}
            </select></label>
          <label class="block"><span class="block text-sm font-medium mb-1">Vehicul (opțional)</span>
            <select name="vehicle" class="field w-full rounded-lg border border-slate-300 px-3 py-2.5 bg-white">
              <option value="">Fără vehicul</option>
              ${vehicles.map((v) => `<option value="${v.id}" ${v.id === (lastVehicle || (myOpen && myOpen.vehicle_id)) ? 'selected' : ''}>${esc(v.plate_number)}</option>`).join('')}
            </select></label>
          <label class="block"><span class="block text-sm font-medium mb-1">Descriere (opțional)</span>
            <input name="title" class="field w-full rounded-lg border border-slate-300 px-3 py-2.5"></label>
          <label class="block"><span class="block text-sm font-medium mb-1">Fișier (poză sau PDF)</span>
            <input name="file" type="file" accept="image/*,application/pdf"
                   class="block w-full text-sm file:mr-3 file:rounded-lg file:border-0 file:bg-slate-100 file:px-3 file:py-2 file:text-slate-700"></label>
          <p id="docErr" class="hidden text-sm rounded-lg bg-red-50 text-signal-red px-3 py-2" role="alert"></p>
          <button type="submit" class="w-full rounded-lg bg-navy-900 hover:bg-navy-800 text-white font-medium py-3 disabled:opacity-60">Încarcă documentul</button>
        </form>

        <h2 class="mt-8 mb-3 font-semibold text-slate-600">Documentele mele</h2>
        <div class="space-y-2">
          ${(mine || []).length ? mine.map((d) => `
            <div class="bg-white rounded-2xl shadow-sm border border-slate-100 px-4 py-3 text-sm flex items-center gap-3">
              <div class="min-w-0 flex-1">
                <div class="font-medium text-navy-900">${esc(d.doc_type)}${d.title ? ' · ' + esc(d.title) : ''}</div>
                <div class="text-slate-400">${fmtDT(d.created_at)}${d.vehicle_id ? ' · ' + esc(plateOf(d.vehicle_id)) : ''}</div>
              </div>
              <button data-open="${esc(d.file_path)}" class="shrink-0 px-3 py-1.5 rounded-lg border border-slate-300 hover:bg-slate-50">Deschide</button>
            </div>`).join('') : '<p class="text-sm text-slate-400">Niciun document încărcat încă.</p>'}
        </div>`;

      $view.querySelectorAll('[data-open]').forEach((b) => b.addEventListener('click', () => openDriverFile(b.dataset.open)));
      const form = $view.querySelector('#docForm');
      const err = $view.querySelector('#docErr');
      const fail = (m) => { err.textContent = m; err.classList.remove('hidden'); };

      form.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        err.classList.add('hidden');
        const file = form.file.files[0];
        if (!file) return fail('Alege un fișier.');
        if (file.size > 15 * 1024 * 1024) return fail('Fișierul depășește 15 MB.');
        const btn = form.querySelector('[type="submit"]');
        const reset = () => { btn.disabled = false; btn.textContent = 'Încarcă documentul'; };
        btn.disabled = true; btn.textContent = 'Se încarcă…';

        const up = await uploadDriverFile(file, 'docs');
        if (up.error) { reset(); return fail('Fișierul nu s-a încărcat: ' + up.error.message); }
        const { error: insErr } = await sb.from('driver_documents').insert({
          doc_type: form.type.value, trip_id: form.trip.value || null, vehicle_id: form.vehicle.value || null,
          title: form.title.value.trim() || null, file_path: up.path
        });
        if (insErr) { reset(); return fail('Nu am putut salva documentul: ' + insErr.message); }
        notice = 'Documentul a fost încărcat.';
        if (view === 'docs') paintDocs();
      });
    }

    // ---------- Mängelmelder (raportare defecțiuni) ----------
    const D_STATUS = { new: 'Nou', in_progress: 'În lucru', resolved: 'Rezolvat' };
    const D_DOT = { new: 'bg-signal-red', in_progress: 'bg-signal-yellow', resolved: 'bg-signal-green' };
    const CATS = ['Frâne', 'Motor', 'Anvelope', 'Lumini', 'Caroserie', 'Interior', 'Sistem electric', 'Altele'];

    function paintDefects() {
      const plate = (id) => (vehicles.find((v) => v.id === id) || {}).plate_number || '–';

      $view.innerHTML = `
        <h1 class="text-2xl font-semibold text-navy-900">Raportează o defecțiune</h1>
        ${notice ? `<p class="mt-3 text-sm rounded-lg bg-green-50 text-signal-green px-3 py-2">${esc(notice)}</p>` : ''}
        ${vehicles.length ? `
        <form id="defForm" class="mt-4 bg-white rounded-2xl shadow-sm border border-slate-100 p-4 space-y-4" novalidate>
          <label class="block">
            <span class="block text-sm font-medium mb-1">Vehicul</span>
            <select name="vehicle" class="field w-full rounded-lg border border-slate-300 px-3 py-2.5 bg-white">
              <option value="">Alege vehiculul</option>
              ${vehicles.map((v) => `<option value="${v.id}" ${v.id === lastVehicle ? 'selected' : ''}>${esc(v.plate_number)}${v.model ? ' – ' + esc(v.model) : ''}</option>`).join('')}
            </select>
          </label>
          <label class="block">
            <span class="block text-sm font-medium mb-1">Categorie</span>
            <select name="category" class="field w-full rounded-lg border border-slate-300 px-3 py-2.5 bg-white">
              ${CATS.map((c) => `<option value="${c}">${c}</option>`).join('')}
            </select>
          </label>
          <label class="block">
            <span class="block text-sm font-medium mb-1">Ce nu funcționează?</span>
            <textarea name="description" rows="4" class="field w-full rounded-lg border border-slate-300 px-3 py-2.5"
                      placeholder="Descrie problema: ce se întâmplă, când apare, cât de grav e"></textarea>
          </label>
          <label class="block">
            <span class="block text-sm font-medium mb-1">Poză (opțional)</span>
            <input name="photo" type="file" accept="image/*" capture="environment"
                   class="block w-full text-sm file:mr-3 file:rounded-lg file:border-0 file:bg-slate-100 file:px-3 file:py-2 file:text-slate-700">
          </label>
          <p id="defErr" class="hidden text-sm rounded-lg bg-red-50 text-signal-red px-3 py-2" role="alert"></p>
          <button type="submit" class="w-full rounded-lg bg-navy-900 hover:bg-navy-800 text-white font-medium py-3 disabled:opacity-60">Trimite raportul</button>
        </form>` : '<p class="mt-4 rounded-xl border border-dashed border-slate-300 p-6 text-center text-slate-500">Nu există vehicule. Cere administratorului să le adauge.</p>'}

        <h2 class="mt-8 mb-3 font-semibold text-slate-600">Rapoartele mele</h2>
        <div class="space-y-2">
          ${defects.length ? defects.map((d) => `
            <div class="bg-white rounded-2xl shadow-sm border border-slate-100 px-4 py-3 text-sm">
              <div class="flex items-center justify-between gap-2">
                <span class="font-medium text-navy-900">${esc(plate(d.vehicle_id))} · ${esc(d.category || '')}</span>
                <span class="flex items-center gap-1.5 text-slate-600 shrink-0"><i class="w-2.5 h-2.5 rounded-full ${D_DOT[d.status]}"></i>${D_STATUS[d.status]}</span>
              </div>
              <p class="mt-1 text-slate-600 break-words">${esc(d.description)}</p>
              <p class="mt-1 text-slate-400">${fmtDate(d.created_at)}${d.photo_url ? ' · poză atașată' : ''}</p>
            </div>`).join('') : '<p class="text-sm text-slate-400">Nu ai raportat nicio defecțiune.</p>'}
        </div>`;

      const form = $view.querySelector('#defForm');
      if (!form) return;
      const err = $view.querySelector('#defErr');
      const fail = (m) => { err.textContent = m; err.classList.remove('hidden'); };
      form.vehicle.addEventListener('change', () => { lastVehicle = form.vehicle.value; });

      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        err.classList.add('hidden');
        const v = vehicles.find((x) => x.id === form.vehicle.value);
        const description = form.description.value.trim();
        if (!v) return fail('Alege vehiculul.');
        if (description.length < 5) return fail('Descrie pe scurt problema (minimum 5 caractere).');

        const btn = form.querySelector('[type="submit"]');
        const reset = () => { btn.disabled = false; btn.textContent = 'Trimite raportul'; };
        btn.disabled = true; btn.textContent = 'Se trimite…';

        let path = null;
        const file = form.photo.files[0];
        if (file) {
          const blob = await compress(file);
          const ext = blob.type === 'image/jpeg' ? 'jpg' : ((file.name.split('.').pop() || 'bin').toLowerCase());
          path = `${profile.id}/${Date.now()}.${ext}`;
          const { error: upErr } = await sb.storage.from('defect-photos').upload(path, blob, { contentType: blob.type || 'image/jpeg' });
          if (upErr) { reset(); return fail('Poza nu s-a încărcat: ' + upErr.message); }
        }

        const { error } = await sb.from('defects').insert({
          vehicle_id: v.id, category: form.category.value, description, photo_url: path
        });
        if (error) { reset(); return fail('Nu am putut trimite raportul: ' + error.message); }

        lastVehicle = v.id;
        notice = 'Defecțiunea a fost raportată. Mulțumim!';
        await load(false);
      });
    }

    load();
  }

  window.EmployeePanel = { mount };
})();
