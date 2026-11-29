/* AIR BURGUNDY · À bord (IFE) : suivi de vol en direct, destination, anecdotes et quiz.
   Lit les fonctions publiques Supabase api_ife_flights et api_ife_flight (lecture seule). */
const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
const nf = (n, d = 0) => n == null || isNaN(n) ? '–' : Number(n).toLocaleString('fr-FR', {maximumFractionDigits: d, minimumFractionDigits: d});
const KM = 1.852, FT = 0.3048, POLL = 8000, LIST_POLL = 20000;
const SITE = 'https://airburgundyva.online';

/* ---------------- API ---------------- */
const CFG = window.AB_CONFIG || {};
function rpc(fn, args = {}) {
  return fetch(`${CFG.supabaseUrl.replace(/\/$/, '')}/rest/v1/rpc/${fn}`, {
    method: 'POST', cache: 'no-store',
    headers: {apikey: CFG.supabaseAnonKey, Authorization: `Bearer ${CFG.supabaseAnonKey}`, 'Content-Type': 'application/json'},
    body: JSON.stringify(args)
  }).then(r => r.ok ? r.json() : Promise.reject(r.status));
}

/* ---------------- géographie, heures ---------------- */
const RAD = Math.PI / 180;
function gcNm(a, b) {
  const p1 = a[0] * RAD, p2 = b[0] * RAD, dl = (b[1] - a[1]) * RAD;
  const h = Math.sin((p2 - p1) / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
  return 2 * 3440.065 * Math.asin(Math.min(1, Math.sqrt(h)));
}
function dest(lat, lon, hdg, nm) {
  const d = nm / 3440.065, b = hdg * RAD, p1 = lat * RAD, l1 = lon * RAD;
  const p2 = Math.asin(Math.sin(p1) * Math.cos(d) + Math.cos(p1) * Math.sin(d) * Math.cos(b));
  const l2 = l1 + Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(p1), Math.cos(d) - Math.sin(p1) * Math.sin(p2));
  return [p2 / RAD, ((l2 / RAD + 540) % 360) - 180];
}
function nearestCity(lat, lon) {
  let best = null;
  for (const c of window.AB_CITIES) { const d = gcNm([lat, lon], [c.lat, c.lon]); if (!best || d < best.d) best = {c, d}; }
  return best;
}
const CARD = ['Nord', 'Nord-Est', 'Est', 'Sud-Est', 'Sud', 'Sud-Ouest', 'Ouest', 'Nord-Ouest'];
const card = h => CARD[Math.round((((h || 0) % 360) + 360) % 360 / 45) % 8];
function tzOf(icao) {
  if (!icao) return null;
  for (let n = 4; n >= 1; n--) { const z = window.AB_TZ[icao.slice(0, n)]; if (z) return z; }
  return null;
}
function clock(date, tz) {
  try { return date.toLocaleTimeString('fr-FR', {hour: '2-digit', minute: '2-digit', timeZone: tz || 'UTC'}); }
  catch { return date.toLocaleTimeString('fr-FR', {hour: '2-digit', minute: '2-digit', timeZone: 'UTC'}); }
}
function offsetMin(tz, d = new Date()) {         // décalage du fuseau par rapport à UTC, en minutes
  try {
    const p = new Intl.DateTimeFormat('en-US', {timeZone: tz, timeZoneName: 'shortOffset'}).formatToParts(d).find(x => x.type === 'timeZoneName').value;
    const m = p.match(/GMT([+-])(\d+)(?::(\d+))?/); if (!m) return 0;
    return (m[1] === '-' ? -1 : 1) * (+m[2] * 60 + +(m[3] || 0));
  } catch { return null; }
}
const dur = min => min == null || !isFinite(min) ? '–' : `${Math.floor(min / 60)} h ${String(Math.round(min % 60)).padStart(2, '0')}`;
function aptCity(a) {
  if (!a) return '';
  if (a.lat != null) { const n = nearestCity(a.lat, a.lon); if (n && n.d * KM < 45) return n.c.n; }
  const s = (a.name || a.icao || '').toLowerCase().replace(/\b\p{L}/gu, c => c.toUpperCase());
  return s.replace(/\b(Intl|International|Airport|Aeroport|Aéroport)\b/gi, '').trim() || a.icao;
}
function routePoints(rt) {
  const pts = [];
  if (rt?.origin?.lat != null) pts.push({id: rt.origin.icao, lat: rt.origin.lat, lon: rt.origin.lon});
  for (const fx of rt?.fixes || []) pts.push(fx);
  const last = pts[pts.length - 1];
  if (rt?.destination?.lat != null && !(last && last.id === rt.destination.icao))
    pts.push({id: rt.destination.icao, lat: rt.destination.lat, lon: rt.destination.lon});
  return pts;
}
function progress(pts, p) {
  if (pts.length < 2) return null;
  const k = Math.cos(p.lat * RAD);
  let best = null;
  for (let i = 0; i < pts.length - 1; i++) {
    const ax = pts[i].lon * k, ay = pts[i].lat, bx = pts[i + 1].lon * k, by = pts[i + 1].lat, px = p.lon * k, py = p.lat;
    const dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy || 1e-12;
    const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / L2));
    const d = Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
    if (!best || d < best.d) best = {i, d};
  }
  const idx = best.i + 1;
  let rem = gcNm([p.lat, p.lon], [pts[idx].lat, pts[idx].lon]);
  for (let j = idx; j < pts.length - 1; j++) rem += gcNm([pts[j].lat, pts[j].lon], [pts[j + 1].lat, pts[j + 1].lon]);
  return {idx, remaining: rem};
}
function setText(id, v) { const el = document.getElementById(id); if (el && el.textContent !== v) el.textContent = v; }

/* ---------------- état ---------------- */
let fleet = {}, F = null, track = [], since = 0, pts = [], totalNm = null, prog = null, anchor = null, flightNo = null;
let pollTimer = null, listTimer = null, lastPhase = null, wxFor = null;
const PRE = ['Embarquement', 'Roulage'], POST = ['Atterri', 'Roulage arrivée', 'Arrivé'];
const STEPS = [['Embarquement'], ['Roulage'], ['Décollage'], ['Montée'], ['Croisière'], ['Descente'], ['Approche'], ['Atterri', 'Roulage arrivée', 'Arrivé']];
const STEP_LABEL = ['Embarquement', 'Roulage', 'Décollage', 'Montée', 'Croisière', 'Descente', 'Approche', 'Arrivée'];

rpc('api_fleet').then(l => { for (const a of l) fleet[a.reg] = a; if (F) { renderAircraft(); buildStories(); } }).catch(() => {});

/* ================= ACCUEIL ================= */
async function loadList() {
  try {
    const r = await rpc('api_ife_flights'); const list = r.flights || [];
    $('#homeDot').classList.toggle('on', list.length > 0);
    $('#liveList').innerHTML = list.length ? list.map(f => {
      const p = f.position || {}, a = f.arr_airport, d = f.dep_airport;
      let pct = 0;
      if (d?.lat != null && a?.lat != null && p.lat != null) {
        const tot = gcNm([d.lat, d.lon], [a.lat, a.lon]), rem = gcNm([p.lat, p.lon], [a.lat, a.lon]);
        pct = tot > 0 ? Math.max(0, Math.min(1, 1 - rem / tot)) : 0;
      }
      return `<button type="button" class="fcard" data-fno="${esc(f.flight_no)}">
        <span class="fno">${esc(f.flight_no)}</span><span class="ph">${esc(f.phase || '')}</span>
        <span class="rt">${esc(aptCity(d) || f.dep || '?')} → ${esc(aptCity(a) || f.arr || '?')}</span>
        <span class="meta"><span>${esc(f.reg)}${fleet[f.reg] ? ' · ' + esc(fleet[f.reg].type) : ''}</span><span>${p.alt != null ? nf(Math.round(p.alt * FT / 10) * 10) + ' m' : ''}</span></span>
        <span class="bar"><i style="width:${(pct * 100).toFixed(1)}%"></i></span></button>`;
    }).join('') : `<p class="muted">Aucun vol en cours pour le moment. Revenez au moment de l'embarquement.</p>`;
    $$('.fcard').forEach(b => b.onclick = () => openFlight(b.dataset.fno));
  } catch { $('#liveList').innerHTML = `<p class="muted">Connexion impossible au serveur de la compagnie.</p>`; }
}
$('#find').onsubmit = async e => {
  e.preventDefault();
  const v = $('#fno').value.trim().toUpperCase().replace(/\s+/g, '');
  if (!v) return;
  const q = /^\d+$/.test(v) ? 'BRG' + v : v;          // « 1021 » suffit
  setText('findMsg', '');
  const f = await rpc('api_ife_flight', {p_flight_no: q}).catch(() => null);
  if (!f) { setText('findMsg', `Aucun vol ${q} en cours ou récent. Vérifiez le numéro sur votre carte d'embarquement.`); return; }
  openFlight(q);
};
function showHome() {
  stopFlight(); flightNo = null;
  $('#app').hidden = true; $('#home').hidden = false; document.title = 'AIR BURGUNDY · À bord';
  loadList(); clearInterval(listTimer); listTimer = setInterval(loadList, LIST_POLL);
}

/* ================= IFE ================= */
function openFlight(fno, push = true) {
  flightNo = fno.toUpperCase();
  if (push) history.pushState({vol: flightNo}, '', `?vol=${encodeURIComponent(flightNo)}`);
  clearInterval(listTimer);
  $('#home').hidden = true; $('#app').hidden = false;
  F = null; track = []; since = 0; pts = []; prog = null; anchor = null; lastPhase = null; wxFor = null; firstView = true;
  done.setLatLngs([]); tip.setLatLngs([]); ahead.setLatLngs([]); drawnLen = -1; apts.clearLayers(); if (map.hasLayer(plane)) map.removeLayer(plane);
  setText('tFno', flightNo); setText('tRoute', 'Connexion au vol…'); setText('tPhase', '');
  tab('map'); setTimeout(() => map.invalidateSize(), 50);
  poll();
}
function stopFlight() { clearTimeout(pollTimer); pollTimer = null; }
$('#back').onclick = () => { history.pushState({}, '', location.pathname); showHome(); };
addEventListener('popstate', () => { const v = new URLSearchParams(location.search).get('vol'); v ? openFlight(v, false) : showHome(); });

async function poll() {
  clearTimeout(pollTimer);
  if (!flightNo) return;
  try {
    const r = await rpc('api_ife_flight', since ? {p_flight_no: flightNo, p_since: since} : {p_flight_no: flightNo});
    if (!r) { if (!F) notFound(); }
    else {
      if (F && r.id !== F.id) { track = []; since = 0; }          // nouveau vol sous le même numéro
      const route = r.route || F?.route;
      F = {...r, route};
      if (!since || !pts.length) { pts = routePoints(F.route); totalNm = pts.length > 1 ? pts.reduce((s, x, i) => i ? s + gcNm([pts[i - 1].lat, pts[i - 1].lon], [x.lat, x.lon]) : 0, 0) : null; }
      for (const t of r.track || []) track.push(t);
      if (track.length) since = track[track.length - 1][0];
      const p = F.position;
      if (p?.lat != null) {
        if (!anchor || anchor.pt !== p.t) anchor = {lat: p.lat, lon: p.lon, hdg: p.hdg || 0, gs: p.gs || 0, t: Date.now(), pt: p.t};
        prog = pts.length > 1 ? progress(pts, p) : null;
      }
      announce();
      drawMap(); render();
    }
  } catch { /* réseau : on réessaie au prochain tour */ }
  if (document.visibilityState === 'visible') pollTimer = setTimeout(poll, F && !F.live ? 60000 : POLL);
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && flightNo) poll(); });
function notFound() {
  setText('tRoute', 'Vol introuvable');
  toast('Vol introuvable', `Aucun vol ${flightNo} en cours ou terminé depuis moins de 12 h.`);
}

function livePos() {
  if (!anchor) return null;
  if (!F?.live) return [anchor.lat, anchor.lon];
  const dt = Math.min(30, (Date.now() - anchor.t) / 1000);
  if (!(anchor.gs > 40) || dt <= 0) return [anchor.lat, anchor.lon];
  return dest(anchor.lat, anchor.lon, anchor.hdg, anchor.gs * dt / 3600);
}

/* ---------------- calculs communs ---------------- */
function derive() {
  const p = F.position || {}, now = new Date();
  const depA = F.dep_airport, arrA = F.arr_airport;
  const depTz = tzOf(depA?.icao || F.dep), arrTz = tzOf(arrA?.icao || F.arr || F.planned_arr);
  const pre = PRE.includes(F.phase) && !F.takeoff, post = POST.includes(F.phase) || !F.live;
  const pos = livePos() || [p.lat, p.lon];
  const moved = anchor ? gcNm([anchor.lat, anchor.lon], pos) : 0;
  const remNm = post ? 0 : prog ? Math.max(0, prog.remaining - moved) : (arrA?.lat != null && pos[0] != null ? gcNm(pos, [arrA.lat, arrA.lon]) : null);
  const gs = p.gs || 0;
  const remMin = post ? 0 : remNm == null ? null : gs > 150 ? remNm / gs * 60 : pre ? remNm / 450 * 60 + 15 : remNm / Math.max(gs, 250) * 60;
  const eta = post ? (F.landing ? new Date(F.landing * 1000) : null) : remMin == null ? null : new Date(now.getTime() + remMin * 60000);
  const elapsed = F.takeoff ? ((F.landing || now / 1000) - F.takeoff) / 60 : null;
  const tot = totalNm || F.route?.distance_nm || null;
  const pct = post ? 1 : tot && remNm != null ? Math.max(0, Math.min(1, 1 - remNm / tot)) : 0;
  return {p, now, depA, arrA, depTz, arrTz, pre, post, pos, remNm, remMin, eta, elapsed, pct,
          depCity: aptCity(depA) || F.dep || '?', arrCity: aptCity(arrA) || F.arr || F.planned_arr || '?'};
}

/* ---------------- annonces de cabine (changement de phase) ---------------- */
function announce() {
  const ph = F.phase;
  if (lastPhase === null) { lastPhase = ph; return; }
  if (ph === lastPhase) return;
  lastPhase = ph;
  const d = derive();
  const msg = {
    'Roulage': "Nous roulons vers la piste. Merci de vérifier que votre ceinture est attachée.",
    'Décollage': "Personnel navigant, prenez place pour le décollage.",
    'Montée': `Nous venons de décoller de ${d.depCity}. Bon vol avec AIR BURGUNDY.`,
    'Croisière': `Nous avons atteint notre altitude de croisière. Arrivée prévue à ${d.arrCity} vers ${d.eta ? clock(d.eta, d.arrTz) : '–'}, heure locale.`,
    'Descente': `Nous avons commencé notre descente vers ${d.arrCity}. Arrivée prévue vers ${d.eta ? clock(d.eta, d.arrTz) : '–'}.`,
    'Approche': "Nous sommes en approche. Merci de regagner votre siège et d'attacher votre ceinture.",
    'Atterri': `Bienvenue à ${d.arrCity}. Il est ${clock(new Date(), d.arrTz)}, heure locale.`,
    'Arrivé': `Nous sommes arrivés au parking à ${d.arrCity}. Merci d'avoir voyagé avec AIR BURGUNDY.`
  }[ph];
  if (msg) { toast('Annonce du commandant de bord', msg); try { navigator.vibrate?.([60, 40, 60]); } catch {} }
}
let toastT = null;
function toast(k, text) {
  const t = $('#toast'); t.innerHTML = `<span class="k">${esc(k)}</span><p>${esc(text)}</p>`;
  t.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('on'), 9000);
}
$('#toast').onclick = () => $('#toast').classList.remove('on');

/* ---------------- carte ---------------- */
const map = L.map('map', {zoomControl: false, worldCopyJump: true, zoomSnap: 0.25});
L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {maxZoom: 18, className: 'ife-tiles',
  attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'}).addTo(map);
map.setView([47, 4.5], 5);
const GOLD = '#c9a055', PEARL = '#f5f2ec';
const done = L.polyline([], {color: GOLD, weight: 3.5, opacity: .95}).addTo(map);
const tip = L.polyline([], {color: GOLD, weight: 3.5, opacity: .95}).addTo(map);
let drawnLen = -1;
const ahead = L.polyline([], {color: PEARL, weight: 2, opacity: .75, dashArray: '2 8', lineCap: 'round'}).addTo(map);
const apts = L.layerGroup().addTo(map);
const plane = L.marker([0, 0], {interactive: false, zIndexOffset: 1000, icon: L.divIcon({className: '', iconSize: [42, 42], iconAnchor: [21, 21],
  html: `<svg class="plane-ic" width="42" height="42" viewBox="0 0 64 64"><g class="pl"><path d="M32 3c2.4 0 3.6 3 3.6 6.4V24l21 12.6v5.2L35.6 35v13.4l6.4 5v4.4L32 55l-10 2.8v-4.4l6.4-5V35L7.4 41.8v-5.2l21-12.6V9.4C28.4 6 29.6 3 32 3z" fill="${PEARL}" stroke="${GOLD}" stroke-width="2.4" stroke-linejoin="round"/></g></svg>`})});
let following = true, firstView = true;
function setFollow(on) { following = on; $('#follow').classList.toggle('on', on); $('#follow').setAttribute('aria-pressed', on); }
map.on('dragstart', () => setFollow(false));
$('#follow').onclick = () => { setFollow(true); zoomToPlane(true); };
$('#whole').onclick = () => { setFollow(false); fitAll(); };
function zoomFor() { const a = F?.position?.alt || 0; return a < 1500 ? 12 : a < 6000 ? 9.5 : a < 15000 ? 8 : 6.5; }
function zoomToPlane(fly) { const p = livePos(); if (!p) return; fly ? map.flyTo(p, zoomFor(), {duration: 1.2}) : map.panTo(p, {animate: true, duration: 1}); }
function fitAll() {
  const b = L.latLngBounds([]);
  pts.forEach(x => b.extend([x.lat, x.lon])); track.forEach(t => b.extend([t[1], t[2]]));
  const p = livePos(); if (p) b.extend(p);
  if (b.isValid()) map.flyToBounds(b, {paddingTopLeft: [24, 80], paddingBottomRight: [70, 90], duration: 1.2, maxZoom: 9});
}
function drawMap() {
  const pos = livePos(), p = F.position;
  if (drawnLen !== track.length) { drawnLen = track.length; done.setLatLngs(track.map(t => [t[1], t[2]])); drawProfile(); }
  const lt = track[track.length - 1];
  tip.setLatLngs(pos && lt && F.live ? [[lt[1], lt[2]], pos] : []);
  if (pos) {
    if (!map.hasLayer(plane)) plane.addTo(map);
    plane.setLatLng(pos);
    const g = plane.getElement()?.querySelector('.pl'); if (g) g.setAttribute('transform', `rotate(${p?.hdg || 0} 32 32)`);
  }
  const rest = !F.live ? [] : prog ? pts.slice(prog.idx).map(x => [x.lat, x.lon]) : (F.arr_airport?.lat != null ? [[F.arr_airport.lat, F.arr_airport.lon]] : []);
  ahead.setLatLngs(pos && rest.length ? [pos, ...rest] : rest);
  if (!apts.getLayers().length) for (const a of [F.dep_airport, F.arr_airport]) {
    if (a?.lat == null) continue;
    L.circleMarker([a.lat, a.lon], {radius: 5, color: GOLD, weight: 2, fillColor: '#0f0809', fillOpacity: 1}).addTo(apts)
      .bindTooltip(`<b>${esc(a.icao)}</b>${esc(aptCity(a))}`, {permanent: true, direction: 'top', className: 'apt', offset: [0, -7]});
  }
  if (firstView && pos) { firstView = false; F.live ? map.setView(pos, zoomFor()) : fitAll(); if (!F.live) setFollow(false); }
}

/* ---------------- rendu ---------------- */
function render() {
  if (!F) return;
  const d = derive(), p = d.p;
  document.title = `${F.flight_no} ${d.depCity} → ${d.arrCity} · À bord`;
  setText('tFno', F.flight_no); setText('tRoute', `${d.depCity} → ${d.arrCity}`); setText('tPhase', F.live ? F.phase || '' : 'Vol terminé');

  // HUD carte
  setText('hAlt', `${nf(Math.round((p.alt || 0) * FT / 10) * 10)} m`);
  setText('hGs', `${nf(Math.round((p.gs || 0) * KM / 5) * 5)} km/h`);
  setText('hRem', d.remNm == null ? '–' : `${nf(Math.round(d.remNm * KM / 5) * 5)} km`);
  setText('hEta', d.eta ? clock(d.eta, d.arrTz) : '–');
  const nc = d.pos[0] != null ? nearestCity(d.pos[0], d.pos[1]) : null;
  const km = nc ? nc.d * KM : null;
  $('#near').innerHTML = nc && F.live ? `<span class="k">${km < 15 ? 'Au-dessus de' : 'Ville la plus proche'}</span><span class="v">${esc(nc.c.n)}</span>
    <span class="s">${esc(nc.c.c)}${km >= 15 ? ` · ${nf(Math.round(km / 5) * 5)} km` : ''} · cap ${nf(p.hdg)}° ${card(p.hdg)}</span>` : '';

  // Vol
  const end = $('#ended');
  end.hidden = F.live;
  if (!F.live) end.innerHTML = `<b>Vol terminé</b><span>${esc(F.flight_no)} s'est posé à ${esc(d.arrCity)}${F.landing ? ' à ' + clock(new Date(F.landing * 1000), d.arrTz) + ' heure locale' : ''}${F.landing_fpm != null ? `, toucher à ${F.landing_fpm} ft/min` : ''}.</span>`;
  setText('jDep', d.depA?.icao || F.dep || '–'); setText('jDepCity', d.depCity);
  setText('jArr', d.arrA?.icao || F.arr || F.planned_arr || '–'); setText('jArrCity', d.arrCity);
  setText('jDepTime', F.takeoff ? `décollé à ${clock(new Date(F.takeoff * 1000), d.depTz)}` : 'au départ');
  setText('jArrTime', d.eta ? `${d.post ? 'posé à' : 'arrivée'} ${clock(d.eta, d.arrTz)}` : '');
  $('#jDone').style.width = (d.pct * 100).toFixed(2) + '%'; $('#jPlane').style.left = (d.pct * 100).toFixed(2) + '%';
  setText('jElapsed', d.elapsed != null ? `${dur(d.elapsed)} de vol` : 'avant le décollage');
  setText('jPct', `${Math.round(d.pct * 100)} %`); setText('jLeft', d.post ? 'arrivé' : d.remMin != null ? `encore ${dur(d.remMin)}` : '');
  const si = STEPS.findIndex(s => s.includes(F.phase)), cur = d.post ? 7 : si;
  $('#steps').innerHTML = STEP_LABEL.map((l, i) => `<li class="${i < cur ? 'done' : i === cur ? 'now' : ''}">${l}</li>`).join('');
  const oat = Math.max(-56.5, 15 - 1.98 * (p.alt || 0) / 1000);
  const flown = F.distance_nm;
  const cells = [
    ['Altitude', `${nf(Math.round((p.alt || 0) * FT))} m`, `${nf(Math.round((p.alt || 0) / 10) * 10)} ft`],
    ['Vitesse sol', `${nf(Math.round((p.gs || 0) * KM))} km/h`, `${nf(p.gs)} kt`],
    ['Vitesse air', p.ias != null ? `${nf(p.ias)} kt` : '–', 'indiquée'],
    ['Cap', p.hdg != null ? `${nf(p.hdg)}°` : '–', card(p.hdg)],
    ['Variomètre', p.vs != null ? `${p.vs > 0 ? '+' : ''}${nf(p.vs)}` : '–', p.vs > 300 ? 'ft/min, montée' : p.vs < -300 ? 'ft/min, descente' : 'ft/min, palier'],
    ['Temp. extérieure', `${nf(Math.round(oat))} °C`, 'estimée'],
    ['Parcouru', flown ? `${nf(Math.round(flown * KM))} km` : '–', flown ? `${nf(Math.round(flown))} NM` : ''],
    ['Restant', d.remNm == null ? '–' : `${nf(Math.round(d.remNm * KM))} km`, d.remNm == null ? '' : `${nf(Math.round(d.remNm))} NM`],
    ['Temps restant', d.post ? '–' : dur(d.remMin), d.pre ? 'estimé' : 'vitesse actuelle']
  ];
  $('#grid').innerHTML = cells.map(([k, v, s]) => `<div><dt>${k}</dt><dd>${esc(v)}<small>${esc(s || '')}</small></dd></div>`).join('');
  if (!$('#aircraft').dataset.reg || $('#aircraft').dataset.reg !== F.reg) renderAircraft();
  if (F.id != null && pilotFor !== F.id) loadPilot(F.id);

  // Destination
  setText('dCity', d.arrCity); setText('dApt', d.arrA ? `${d.arrA.icao}${d.arrA.name ? ' · ' + aptCity({name: d.arrA.name}) : ''}` : '');
  setText('dLocal', clock(d.now, d.arrTz));
  const oa = d.arrTz ? offsetMin(d.arrTz) : null, od = d.depTz ? offsetMin(d.depTz) : null;
  if (!d.arrTz) setText('dOffset', 'heure UTC (fuseau inconnu)');
  else if (od != null && oa != null) {
    const diff = (oa - od) / 60;
    setText('dOffset', diff === 0 ? `même heure qu'à ${d.depCity}` : `${diff > 0 ? '+' : '−'}${nf(Math.abs(diff), Math.abs(diff) % 1 ? 1 : 0)} h par rapport à ${d.depCity}`);
  }
  setText('dEta', d.eta ? clock(d.eta, d.arrTz) : '–'); setText('dEtaS', d.post ? 'posé' : d.eta ? 'heure locale' : '');
  if (d.arrA?.lat != null && wxFor !== d.arrA.icao) { wxFor = d.arrA.icao; weather(d.arrA); }
}

function drawProfile() {
  const svg = $('#profile');
  if (track.length < 2) { svg.innerHTML = ''; return; }
  const W = 600, H = 140, t0 = track[0][0], t1 = track[track.length - 1][0];
  const amax = Math.max(10000, ...track.map(t => t[3] || 0));
  const step = Math.max(1, Math.floor(track.length / 300));
  const xy = [];
  for (let i = 0; i < track.length; i += step) {
    const t = track[i]; xy.push(`${((t[0] - t0) / (t1 - t0 || 1) * W).toFixed(1)},${(H - 6 - (t[3] || 0) / amax * (H - 30)).toFixed(1)}`);
  }
  const last = track[track.length - 1];
  xy.push(`${W},${(H - 6 - (last[3] || 0) / amax * (H - 30)).toFixed(1)}`);
  svg.innerHTML = `<defs><linearGradient id="pg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${GOLD}" stop-opacity=".35"/><stop offset="1" stop-color="${GOLD}" stop-opacity="0"/></linearGradient></defs>
    <polygon points="0,${H} ${xy.join(' ')} ${W},${H}" fill="url(#pg)"/>
    <polyline points="${xy.join(' ')}" fill="none" stroke="${GOLD}" stroke-width="1.6" vector-effect="non-scaling-stroke"/>
    <text x="8" y="16" font-size="11" font-family="IBM Plex Mono, monospace" fill="#b9adaa">max ${nf(Math.round(amax / 100) * 100)} ft</text>`;
}

function renderAircraft() {
  if (!F) return;
  const a = fleet[F.reg] || {}, el = $('#aircraft');
  el.dataset.reg = F.reg;
  el.innerHTML = `<span class="reg">${esc(F.reg)}</span><span class="name">${esc(a.name || '')}</span>
    <img src="${SITE}/img/profile-${encodeURIComponent(F.reg)}.webp" alt="Profil de ${esc(F.reg)}" loading="lazy" onerror="this.remove()">
    <span class="type">${a.type ? 'Airbus ' + esc(a.type) : ''}${a.engines ? ' · ' + esc(a.engines) : ''}${a.livery ? ' · livrée ' + esc(a.livery) : ''}</span>`;
}

/* ---------------- flotte (textes : fleet-data.js, chiffres : api_fleet) ---------------- */
const PROFILE_W = {'A340-600': 4917, 'A330-900neo': 4192}, PROFILE_STD = 2950, PROFILE_MAX = 4917;
function fleetSorted() {
  const T = window.AB_TYPES || {};
  return Object.values(fleet).sort((a, b) => (T[a.type]?.order ?? 9) - (T[b.type]?.order ?? 9) || (a.sort ?? 99) - (b.sort ?? 99));
}
function fleetHtml(list) {
  const T = window.AB_TYPES || {};
  let type = null, out = '';
  for (const a of list) {
    if (a.type !== type) {
      type = a.type; const ti = T[type] || {title: 'Airbus ' + type, role: '', intro: '', specs: []};
      out += `<header class="ft-head rv"><span class="ft-role">${esc(ti.role)}</span><h2>${esc(ti.title)}</h2><p>${esc(ti.intro)}</p>
        <dl class="ft-specs">${ti.specs.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl></header>`;
    }
    const city = window.AB_CITY_OF(a.name), st = (window.AB_CITY || {})[city], pg = (window.AB_PAGES || {})[a.reg];
    const w = ((PROFILE_W[a.type] || PROFILE_STD) / PROFILE_MAX * 100).toFixed(1);
    const where = a.live ? `en vol · ${esc(a.live.flight_no || '')}` : a.location_airport ? `${esc(a.location_airport.icao)} · ${esc(aptCity(a.location_airport) || a.location_airport.name || '')}` : esc(a.location || '–');
    out += `<article class="fplane">
      <div class="fp-img rv-img"><img src="${SITE}/img/profile-${encodeURIComponent(a.reg)}.webp" alt="Profil de ${esc(a.reg)}" style="width:${w}%" loading="lazy" onerror="this.remove()"></div>
      <span class="fp-reg rv">${esc(a.reg)}${a.live ? '<i>en vol</i>' : ''}</span>
      <h3 class="rv" style="--d:1">${esc(a.name)}</h3>
      <p class="fp-meta rv" style="--d:2">${esc(a.engines)} · livrée ${esc(a.livery)}</p>
      <dl class="fp-stats rv" style="--d:2"><div><dt>Heures</dt><dd>${nf(a.hours, a.hours % 1 ? 1 : 0)}</dd></div><div><dt>Vols</dt><dd>${nf(a.flights)}</dd></div><div><dt>Position</dt><dd>${where}</dd></div></dl>
      ${st ? `<div class="fp-story rv" style="--d:3"><span class="k">${esc(city)}, ville de baptême</span><h4>${esc(st.t)}</h4><p>${esc(st.x)}</p></div>` : ''}
      ${pg ? `<a class="fp-page rv" style="--d:3" href="${esc(pg.url)}" target="_blank" rel="noopener"><span class="k">Page spéciale</span><b>${esc(pg.label)}</b><span class="go">Découvrir ›</span></a>` : ''}
    </article>`;
  }
  return out;
}
let revealIO = null;
function revealIn(root) {
  const els = root.querySelectorAll('.rv, .rv-img');
  if (!('IntersectionObserver' in window)) { els.forEach(e => e.classList.add('in')); return; }
  revealIO = revealIO || new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) { e.target.classList.add('in'); revealIO.unobserve(e.target); } }),
    {rootMargin: '0px 0px -10% 0px', threshold: .1});
  els.forEach(e => revealIO.observe(e));
}
async function renderFleet(el) {
  if (!Object.keys(fleet).length) { el.innerHTML = '<p class="muted">Chargement de la flotte…</p>'; try { for (const a of await rpc('api_fleet')) fleet[a.reg] = a; } catch {} }
  const list = fleetSorted();
  el.innerHTML = list.length ? fleetHtml(list) : '<p class="muted">Flotte indisponible pour le moment.</p>';
  revealIn(el);
  return list;
}
async function openFleet() {
  const v = $('#fleetView'); v.hidden = false; v.querySelector('.fv-body').scrollTop = 0;
  v.classList.remove('on'); void v.offsetWidth; v.classList.add('on');
  const list = await renderFleet($('#fleetFull'));
  const types = new Set(list.map(a => a.type)).size;
  $('#fvCount').textContent = `${list.length} appareils, ${types} types`;
}
$('#fleetOpen').onclick = openFleet;
$('#fleetBack').onclick = () => { $('#fleetView').hidden = true; };

/* ---------------- pilote (fiche publique : api_pilot_card) ---------------- */
let pilotFor = null, pilot = null;
const initials = n => String(n || '?').split(/\s+/).map(w => w[0]).join('').slice(0, 2).toUpperCase();
const photoHtml = (p, alt) => p.photo ? `<img src="${esc(p.photo)}" alt="${esc(alt)}" onerror="this.replaceWith(document.createTextNode('${esc(initials(p.name))}'))">` : esc(initials(p.name));
async function loadPilot(id) {
  pilotFor = id;
  try { pilot = await rpc('api_pilot_card', {p_flight_id: id}); } catch { pilot = null; }
  const b = $('#crew');
  if (!pilot || !pilot.name) { b.hidden = true; return; }
  $('#crewPh').innerHTML = photoHtml(pilot, '');
  $('#crewName').textContent = `Cdt ${pilot.name}`;
  b.hidden = false;
}
function openPilot() {
  const p = pilot; if (!p) return;
  $('#pPhoto').innerHTML = photoHtml(p, `Photo de ${p.name}`);
  $('#pName').textContent = p.name;
  $('#pMeta').textContent = [p.callsign, p.home_base ? `basé à ${p.home_base}` : '', p.since ? `pilote depuis ${p.since}` : ''].filter(Boolean).join(' · ');
  $('#pStats').innerHTML = `<div><dt>Vols effectués</dt><dd>${nf(p.flights)}</dd></div><div><dt>Heures de vol</dt><dd>${nf(p.hours, p.hours % 1 ? 1 : 0)}</dd></div>`;
  $('#pBio').innerHTML = p.bio ? p.bio.split(/\n\s*\n/).map(t => `<p>${esc(t).replace(/\n/g, '<br>')}</p>`).join('')
    : '<p class="muted">Ce pilote n\'a pas encore rédigé sa biographie.</p>';
  $('#pilotSheet').hidden = false;
  requestAnimationFrame(() => $('#pilotSheet').classList.add('on'));
}
function closePilot() {
  const s = $('#pilotSheet'); s.classList.remove('on');
  setTimeout(() => { s.hidden = true; }, 220);
}
$('#crew').addEventListener('click', openPilot);
$$('#pilotSheet [data-close]').forEach(el => el.addEventListener('click', closePilot));
document.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('#pilotSheet').hidden) closePilot(); });

/* ---------------- météo (Open-Meteo, sans clé) ---------------- */
const WMO = {0: 'Ciel dégagé', 1: 'Plutôt dégagé', 2: 'Partiellement nuageux', 3: 'Couvert', 45: 'Brouillard', 48: 'Brouillard givrant',
  51: 'Bruine légère', 53: 'Bruine', 55: 'Bruine forte', 56: 'Bruine verglaçante', 57: 'Bruine verglaçante', 61: 'Pluie faible', 63: 'Pluie',
  65: 'Forte pluie', 66: 'Pluie verglaçante', 67: 'Pluie verglaçante', 71: 'Neige faible', 73: 'Neige', 75: 'Forte neige', 77: 'Grains de neige',
  80: 'Averses', 81: 'Averses', 82: 'Fortes averses', 85: 'Averses de neige', 86: 'Averses de neige', 95: 'Orage', 96: 'Orage et grêle', 99: 'Orage et grêle'};
async function weather(a) {
  const box = $('#weather');
  try {
    const u = `https://api.open-meteo.com/v1/forecast?latitude=${a.lat.toFixed(3)}&longitude=${a.lon.toFixed(3)}`
      + '&current=temperature_2m,apparent_temperature,weather_code,wind_speed_10m,wind_direction_10m,relative_humidity_2m'
      + '&daily=sunrise,sunset&timezone=auto&forecast_days=1';
    const w = await fetch(u).then(r => r.ok ? r.json() : Promise.reject());
    const c = w.current, hm = s => s ? s.slice(11, 16) : '–';
    box.innerHTML = `<div class="wx-now"><span class="t">${nf(Math.round(c.temperature_2m))}°</span><span class="c">${esc(WMO[c.weather_code] || '')}<br><span class="muted">ressenti ${nf(Math.round(c.apparent_temperature))}°</span></span></div>
      <div class="wx-grid">
        <div><span class="k">Vent</span><span class="v">${nf(Math.round(c.wind_speed_10m))} km/h</span><span class="muted">${card(c.wind_direction_10m)}</span></div>
        <div><span class="k">Humidité</span><span class="v">${nf(c.relative_humidity_2m)} %</span></div>
        <div><span class="k">Soleil</span><span class="v">${hm(w.daily?.sunrise?.[0])}</span><span class="muted">coucher ${hm(w.daily?.sunset?.[0])}</span></div>
      </div>`;
  } catch { box.innerHTML = `<p class="muted">Météo indisponible pour le moment.</p>`; wxFor = null; }
}

/* ---------------- onglets ---------------- */
function tab(t) {
  $$('.tabs button').forEach(b => b.classList.toggle('on', b.dataset.t === t));
  $$('.pane').forEach(p => p.classList.toggle('on', p.dataset.p === t));
  if (t === 'map') setTimeout(() => map.invalidateSize(), 30);
  if (t === 'discover' && !$('#stories').children.length) buildStories();
}
$$('.tabs button').forEach(b => b.onclick = () => tab(b.dataset.t));
$$('.seg button').forEach(b => b.onclick = () => {
  $$('.seg button').forEach(x => x.classList.toggle('on', x === b));
  $$('.seg-pane').forEach(p => p.classList.toggle('on', p.dataset.segp === b.dataset.seg));
  if (b.dataset.seg === 'quiz' && !$('#quiz').children.length) quizIntro();
  if (b.dataset.seg === 'fleet') renderFleet($('#fleetInline'));
});

/* ---------------- anecdotes ---------------- */
function buildStories() {
  const city = (fleet[F?.reg]?.name || '').replace(/^Ville d['’e]\s*/i, '').trim().toLowerCase();
  const all = window.AB_STORIES;
  const own = all.filter(s => s.city && city && city.startsWith(s.city.toLowerCase()));
  const gen = all.filter(s => !s.city).sort(() => Math.random() - .5);
  const list = [...own, ...gen];
  $('#stories').innerHTML = list.map(s => `<article class="story">${s.city ? `<span class="own">Votre avion · ${esc(fleet[F.reg]?.name || '')}</span>` : ''}<h4>${esc(s.t)}</h4><p>${esc(s.x)}</p></article>`).join('');
  storyCount();
}
function storyIdx() { const s = $('#stories'); return Math.round(s.scrollLeft / (s.clientWidth + 12)); }
function storyCount() { setText('sCount', `${storyIdx() + 1} / ${$('#stories').children.length}`); }
$('#stories').addEventListener('scroll', () => requestAnimationFrame(storyCount), {passive: true});
function storyGo(dir) { const s = $('#stories'); s.scrollTo({left: (storyIdx() + dir) * (s.clientWidth + 12), behavior: 'smooth'}); }
$('#sPrev').onclick = () => storyGo(-1); $('#sNext').onclick = () => storyGo(1);

/* ---------------- quiz ---------------- */
let Q = null;
function best() { try { return +localStorage.getItem('ab_quiz_best') || 0; } catch { return 0; } }
function quizIntro() {
  $('#quiz').innerHTML = `<div class="intro"><p class="eyebrow"><i class="dia"></i>Quiz</p><h4>La Bourgogne en 10 questions</h4>
    <p>Vins, ducs, abbayes et gourmandises : testez ce que vous savez de la région d'AIR BURGUNDY.${best() ? ` Votre meilleur score : ${best()} / 10.` : ''}</p>
    <button type="button" class="start">Commencer</button></div>`;
  $('#quiz .start').onclick = quizStart;
}
function quizStart() {
  const qs = [...window.AB_QUIZ].sort(() => Math.random() - .5).slice(0, 10).map(q => {
    const order = q.o.map((_, i) => i).sort(() => Math.random() - .5);
    return {q: q.q, o: order.map(i => q.o[i]), a: order.indexOf(q.a), x: q.x};
  });
  Q = {qs, i: 0, score: 0}; quizShow();
}
function quizShow() {
  const q = Q.qs[Q.i];
  $('#quiz').innerHTML = `<div class="qhead"><span>Question ${Q.i + 1} / ${Q.qs.length}</span><span>${Q.score} pt${Q.score > 1 ? 's' : ''}</span></div>
    <h4>${esc(q.q)}</h4><div class="opts">${q.o.map((o, i) => `<button type="button" class="opt" data-i="${i}">${esc(o)}</button>`).join('')}</div>`;
  $$('#quiz .opt').forEach(b => b.onclick = () => {
    const i = +b.dataset.i, ok = i === q.a; if (ok) Q.score++;
    $$('#quiz .opt').forEach(x => { x.disabled = true; if (+x.dataset.i === q.a) x.classList.add('good'); });
    if (!ok) b.classList.add('bad');
    $('#quiz .qhead span:last-child').textContent = `${Q.score} pt${Q.score > 1 ? 's' : ''}`;
    $('#quiz').insertAdjacentHTML('beforeend', `<p class="expl">${ok ? 'Bonne réponse. ' : ''}${esc(q.x)}</p>
      <button type="button" class="next">${Q.i + 1 < Q.qs.length ? 'Question suivante' : 'Voir mon score'}</button>`);
    $('#quiz .next').onclick = () => { Q.i++; Q.i < Q.qs.length ? quizShow() : quizEnd(); };
  });
}
function quizEnd() {
  const b = best(), rec = Q.score > b;
  try { if (rec) localStorage.setItem('ab_quiz_best', Q.score); } catch {}
  const word = Q.score >= 9 ? 'Grand cru !' : Q.score >= 7 ? 'Premier cru.' : Q.score >= 5 ? 'Village.' : 'Bourgogne régional… à rejouer.';
  $('#quiz').innerHTML = `<div class="intro"><p class="eyebrow"><i class="dia"></i>Votre score</p><div class="score">${Q.score} / ${Q.qs.length}</div>
    <h4>${word}</h4><p>${rec ? 'Nouveau record personnel.' : b ? `Votre meilleur score : ${b} / 10.` : ''}</p>
    <button type="button" class="start">Rejouer</button></div>`;
  $('#quiz .start').onclick = quizStart;
}

/* ---------------- partage ---------------- */
$('#share').onclick = async () => {
  const url = `${location.origin}${location.pathname}?vol=${encodeURIComponent(flightNo || '')}`;
  const d = F ? derive() : null;
  const text = d ? `Suivez le vol ${F.flight_no} ${d.depCity} → ${d.arrCity} en direct avec AIR BURGUNDY` : 'Suivez ce vol AIR BURGUNDY en direct';
  try { if (navigator.share) { await navigator.share({title: 'AIR BURGUNDY · À bord', text, url}); return; } } catch { return; }
  try { await navigator.clipboard.writeText(url); toast('Lien copié', 'Le lien de suivi du vol est dans votre presse-papiers.'); }
  catch { toast('Lien de suivi', url); }
};

/* ---------------- boucle d'affichage et démarrage ---------------- */
setInterval(() => {
  if (!F || $('#app').hidden) return;
  drawMap(); render();
  if (following && F.live && $('.pane.on')?.dataset.p === 'map') zoomToPlane(false);
}, 1000);

/* ---------------- application installable (PWA) ---------------- */
const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
let deferred = null;
function installDismissed() { try { return localStorage.getItem('ab_install_x') === '1'; } catch { return false; } }
addEventListener('beforeinstallprompt', e => {
  e.preventDefault(); deferred = e;
  if (!installDismissed()) { $('#installBtn').hidden = false; $('#install').hidden = false; }
});
if (!standalone && isIOS && !installDismissed()) {                 // Safari iOS : pas d'invite automatique
  $('#install').hidden = false; $('#installBtn').hidden = true;
  $('#installHint').innerHTML = 'Touchez <strong>Partager</strong> puis <strong>Sur l’écran d’accueil</strong>.';
}
$('#installBtn').onclick = async () => {
  if (!deferred) return;
  deferred.prompt(); const r = await deferred.userChoice.catch(() => null); deferred = null;
  if (r?.outcome === 'accepted') $('#install').hidden = true;
};
$('#installX').onclick = () => { $('#install').hidden = true; try { localStorage.setItem('ab_install_x', '1'); } catch {} };
addEventListener('appinstalled', () => { $('#install').hidden = true; });

/* service worker : hors ligne et mises à jour */
if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  navigator.serviceWorker.register('sw.js').then(reg => {
    const offer = w => {
      toast('Nouvelle version', 'Une mise à jour de « À bord » est prête. Touchez ce message pour l’installer.');
      $('#toast').onclick = () => { w.postMessage('skipWaiting'); $('#toast').classList.remove('on'); };
    };
    if (reg.waiting && navigator.serviceWorker.controller) offer(reg.waiting);
    reg.addEventListener('updatefound', () => {
      const w = reg.installing;
      w?.addEventListener('statechange', () => { if (w.state === 'installed' && navigator.serviceWorker.controller) offer(w); });
    });
  }).catch(() => {});
  let reloaded = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (!reloaded) { reloaded = true; location.reload(); } });
}
addEventListener('offline', () => toast('Hors ligne', 'Le suivi reprendra automatiquement au retour du réseau.'));
addEventListener('online', () => { if (flightNo) poll(); });

/* écran maintenu allumé (carte) */
let wake = null;
if ('wakeLock' in navigator) {
  $('#awake').hidden = false;
  $('#awake').onclick = async () => {
    try {
      if (wake) { await wake.release(); wake = null; }
      else wake = await navigator.wakeLock.request('screen');
    } catch { wake = null; }
    $('#awake').classList.toggle('on', !!wake); $('#awake').setAttribute('aria-pressed', !!wake);
    if (wake) toast('Écran allumé', 'L’écran restera allumé tant que « À bord » est ouvert.');
  };
  document.addEventListener('visibilitychange', async () => {
    if (wake && document.visibilityState === 'visible') try { wake = await navigator.wakeLock.request('screen'); } catch {}
  });
}

const start = new URLSearchParams(location.search).get('vol');
start ? openFlight(start, false) : showHome();
