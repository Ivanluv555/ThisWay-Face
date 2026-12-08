/* Visitor panel — renders the demo world snapshot served by server.py */
import { mapSvg } from './nanshan-map.js';
import { initLanguage, message, t } from './i18n.js';

(() => {
  const VIEWS = ['home', 'destination', 'confirm', 'moving', 'arrived', 'onfoot', 'map', 'umbrella', 'staff'];
  let state = null;
  let view = 'home';
  let notice = null;
  let mapBack = 'home';
  let pending = false;

  const $ = (id) => document.getElementById(id);
  let lastSignature = null;

  const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));

  const tr = (source, values) => esc(t(source, values));

  /* volatile fields must not force a re-render on every poll */
  function signature(visitor) {
    const clone = JSON.parse(JSON.stringify(visitor));
    if (clone.queue) delete clone.queue.age_minutes;
    return JSON.stringify(clone);
  }

  /* ── transport ─────────────────────────────────────────────────────── */
  async function getState() {
    const res = await fetch('/api/state', { cache: 'no-store' });
    return res.json();
  }

  async function post(path, body) {
    pending = true;
    try {
      const res = await fetch(path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body || {}),
      });
      const data = await res.json();
      if (!res.ok) {
        notice = { kind: 'error', text: data.error || 'Request failed' };
      } else {
        apply(data);
      }
      render();
    } finally {
      pending = false;
    }
  }

  function apply(snapshot) {
    state = snapshot;
    lastSignature = signature(snapshot.visitor);
    syncView();
  }

  function syncView() {
    const g = state.visitor.guide;
    if (view === 'moving') {
      if (g.status === 'arrived') {
        view = 'arrived';
        notice = null;
      } else if (g.status === 'cancelled') {
        view = 'destination';
        notice = { kind: 'warn', text: `Guided section cancelled at ${g.cancelled_m ?? 0} m. The robot stopped.` };
      }
    } else if (view === 'confirm') {
      if (g.status === 'moving') view = 'moving';
      else if (g.status === 'cancelled') {
        view = 'destination';
        notice = { kind: 'warn', text: 'Guidance cancelled before the robot started.' };
      }
    }
  }

  function renderMap(mode, progress) {
    const v = state.visitor;
    const destinationId = mode === 'map' ? v.selection : v.guide.destination?.id;
    return mapSvg(v.map, { mode, progress, destinationId, esc });
  }

  function legend(items) {
    return `<div class="legend">${items.map(([color, label]) =>
      `<span><i style="background:${color}"></i>${tr(label)}</span>`).join('')}</div>`;
  }

  /* ── shared fragments ─────────────────────────────────────────────── */
  function noticeHtml() {
    if (!notice) return '';
    const cls = notice.kind === 'error' ? 'notice error' : notice.kind === 'warn' ? 'notice warn' : 'notice';
    return `<div class="${cls}">${esc(message(notice.text))}</div>`;
  }

  function crowdChip(crowd) {
    const cls = crowd.label === 'Low crowd' ? 'low' : crowd.label === 'Busy' ? 'busy' : 'high';
    return `<span class="chip ${cls}">${tr("{crowd} · {percent}% of capacity", { crowd: t(crowd.label), percent: Math.round(crowd.percent) })}</span>`;
  }

  function welcomeView() {
    const v = state.visitor;
    const q = v.queue;
    const rec = v.recommendation;
    const wx = v.weather;
    const umbrellaEntry = (wx.raining || v.umbrella.held > 0)
      ? `<button class="btn tiny" data-act="umbrella">${tr(v.umbrella.held > 0 ? 'Return umbrella' : 'Borrow umbrella')} ›</button>`
      : '';

    $('weather').className = `weather${wx.raining ? ' rain' : ''}`;
    $('weather').innerHTML = `
      <span class="wx-icon">${wx.raining ? '☂' : '☀'}</span>
      <span class="wx-text"><span class="wx-tag">${tr("Simulated weather")}</span>${tr(wx.label.split(': ')[1] || wx.label)}</span>
      ${umbrellaEntry}`;

    if (q.fresh) {
      $('queue').innerHTML = `
        <div class="queue-top">
          <span class="queue-name">${tr("Garden entry queue")}</span>
          <span class="queue-wait">${tr("Estimated wait {low}–{high} min", { low: q.wait_low, high: q.wait_high })}</span>
        </div>
        <div class="queue-count">${q.count}<small>${tr("people in line")}</small></div>
        <div class="queue-meta">
          <span>${esc(message(q.last_updated_label))}</span><span class="dot">·</span>
          <span>${tr("Service {rate}", { rate: message(q.rate_label) })}</span>
        </div>
        ${q.long_wait ? `<div class="queue-hint">${tr("Long wait — another spot may be faster today.")}</div>` : ''}`;
    } else {
      $('queue').innerHTML = `
        <div class="queue-top">
          <span class="queue-name">${tr("Garden entry queue")}</span>
          <span class="queue-wait stale">${tr("Queue update pending")}</span>
        </div>
        <div class="queue-meta">
          <span>${tr("Last reading {time}", { time: q.last_updated_label.replace('Last updated ', '') })}</span>
          <span class="dot">·</span><span>${tr("{age} min old", { age: q.age_minutes })}</span>
        </div>
        <div class="queue-hint">${tr("Map and staff help stay available.")}</div>`;
    }

    if (rec.status === 'ok' && rec.primary) {
      const p = rec.primary;
      const alts = rec.alternatives || [];
      $('destinations').innerHTML = `
        <div class="card primary">
          <div class="eyebrow">${tr("Recommended for you")}</div>
          <div class="dest-title">${tr(p.title)}</div>
          <div class="chips">
            <span class="chip walk">${esc(message(p.walk_label))}</span>
            ${crowdChip(p.crowd)}
          </div>
          <div class="why"><b>${tr("Why {place}", { place: t(p.title) })}</b><br>${esc(message(rec.reason))}</div>
          <button class="btn primary-btn wide" data-act="select" data-id="${p.id}">${tr("Choose {place}", { place: t(p.title) })}</button>
        </div>
        ${alts.map((a) => `
          <div class="card alt" style="margin-top:7px">
            <div class="alt-main">
              <div class="alt-name">${tr(a.title)}</div>
              <div class="alt-meta">${esc(message(a.walk_label))} · ${tr(a.crowd.label)} (${Math.round(a.crowd.percent)}%)</div>
            </div>
            <button class="btn small secondary" data-act="select" data-id="${a.id}">${tr("Choose")}</button>
          </div>`).join('')}`;
    } else {
      $('destinations').innerHTML = `
        <div class="card primary">
          <div class="eyebrow">${tr("Recommendation")}</div>
          <div class="dest-title">${tr("Recommendation temporarily unavailable")}</div>
          <div class="sub">${tr("The diversion model did not answer. Use the map or ask staff; nothing else is blocked.")}</div>
        </div>`;
    }

    $('stay-button').textContent = t('Stay at {place}', { place: t(v.station.title) });
    const staff = (v.staff_notes || []).length
      ? `<div class="staff-note">${esc(message(v.staff_notes[0]))}</div>`
      : '';
    $('home-notice').innerHTML = noticeHtml() + staff;
  }

  function findDestination(id) {
    const rec = state.visitor.recommendation;
    const pool = [rec.primary, ...(rec.alternatives || [])].filter(Boolean);
    return pool.find((d) => d.id === id) || null;
  }

  function destinationView() {
    const v = state.visitor;
    const g = v.guide;
    const id = v.selection || (g.destination ? g.destination.id : null);
    const dest = id ? findDestination(id) : null;
    const title = dest ? dest.title : (g.destination ? g.destination.title : 'Destination');
    const walk = dest ? dest.walk_label : (g.destination && g.destination.walk_minutes ? `${g.destination.walk_minutes}-minute walk` : '');
    const crowd = dest ? crowdChip(dest.crowd) : '';
    const spare = dest ? `<div class="sub">${tr("{spare} spare places predicted at the next hour.", { spare: dest.spare_capacity.toFixed(0) })}</div>` : '';
    const blocked = v.umbrella.maintenance;

    $('dest-detail').innerHTML = `
      <div class="eyebrow">${tr("Your choice")}</div>
      <div class="dest-title">${tr(title)}</div>
      <div class="chips">
        <span class="chip walk">${esc(message(walk))}</span>
        ${crowd}
      </div>
      ${spare}`;

    $('dest-actions').innerHTML = `
      <div class="eyebrow">${tr("Two ways to get there")}</div>
      <div class="sub" style="margin:3px 0 7px">
        ${tr("The robot only covers the {distance} m to the junction. You walk the rest on your own ({walk} in total).", { distance: g.route_m, walk: message(walk) })}
      </div>
      <div class="row">
        <button class="btn primary-btn" data-act="guide-start" ${blocked ? 'disabled' : ''}>${tr("Guide me to the junction")}</button>
        <button class="btn secondary" data-act="map">${tr("View map")}</button>
      </div>
      ${blocked ? `<div class="notice warn" style="margin-top:6px">${tr("Guided section disabled: umbrella bay maintenance is running.")}</div>` : ''}`;

    $('dest-notice').innerHTML = noticeHtml();
  }

  function confirmView() {
    const v = state.visitor;
    const g = v.guide;
    const dest = g.destination || { title: 'your destination', walk_minutes: null };
    const walk = walkSummary(dest, false);

    $('confirm-body').innerHTML = `
      <div class="sub" style="margin-bottom:6px">
        ${tr("The robot walks with you to the {junction} only — about {distance} m. It stops there and does not enter the scenic area.", { junction: t(g.junction_label), distance: g.route_m })}
      </div>
      <ol class="steps">
        <li class="active"><span class="mark">1</span><span>${tr("Guided section: {distance} m to the junction (simulated).", { distance: g.route_m })}</span></li>
        <li><span class="mark">2</span><span>${tr("Robot stops: end of guided section.")}</span></li>
        <li><span class="mark">3</span><span>${tr("Continue on foot to {place} — {walk}.", { place: t(dest.title), walk })}</span></li>
      </ol>`;

    $('confirm-map').innerHTML = renderMap('confirm');
    $('btn-confirm').disabled = v.umbrella.maintenance;
    $('confirm-notice').innerHTML = noticeHtml() +
      (v.umbrella.maintenance ? `<div class="notice warn">${tr("Guided section disabled: umbrella bay maintenance is running.")}</div>` : '');
  }

  function movingView() {
    const g = state.visitor.guide;
    const paused = g.status === 'paused';
    const pct = Math.min(100, Math.round(g.percent));

    $('moving-body').innerHTML = `
      <div class="queue-top">
        <span class="queue-name">${tr(paused ? 'Paused' : 'Guided section')}</span>
        <span class="queue-wait" style="color:${paused ? 'var(--amber)' : 'var(--accent)'}">${tr("{moved} of {total} m", { moved: g.moved_m.toFixed(0), total: g.route_m })}</span>
      </div>
      <div class="progress-track" style="margin:6px 0 0">
        <div class="progress-fill" style="width:${pct}%;${paused ? 'background:#d59b3a' : ''}"></div>
      </div>
      <div class="progress-meta"><span>${tr("{percent}% of the guided section", { percent: pct })}</span><span>${tr("simulated {speed} m/s", { speed: state.presenter.guidance.speed_mps })}</span></div>
      ${paused ? `<div class="notice warn" style="margin-top:6px">${tr("Guidance paused — bay maintenance in progress. Please wait; staff will assist you at the junction.")}</div>` : ''}
      ${(state.visitor.staff_notes || []).length ? `<div class="staff-note" style="margin-top:6px">${esc(message(state.visitor.staff_notes[0]))}</div>` : ''}`;

    $('moving-map').innerHTML = renderMap('moving', (g.percent || 0) / 100);
  }

  function walkSummary(dest, withDistance = true) {
    const walk = dest.walk_minutes ? t('{minutes} min', { minutes: dest.walk_minutes }) : t('a short walk');
    return withDistance && dest.walk_distance_m ? t('{walk} ({distance} m)', { walk, distance: dest.walk_distance_m }) : walk;
  }

  function arrivedView() {
    const g = state.visitor.guide;
    const dest = g.destination || { title: 'your destination', walk_minutes: null, walk_distance_m: null };
    $('arrived-sub').textContent = t("You are at the {junction}. The robot's job ends here — {place} is {walk} on foot.",
      { junction: t(g.junction_label), place: t(dest.title), walk: walkSummary(dest) });
    $('arrived-map').innerHTML = renderMap('arrived') +
      legend([['#0f766e', 'Current position · end of guided section'], ['#0f6b52', t('Final destination: {place}', { place: t(dest.title) })], ['#587480', 'Simulated walking route']]);
  }

  function onfootView() {
    const g = state.visitor.guide;
    const dest = g.destination || { title: 'your destination', walk_minutes: null, walk_distance_m: null };
    $('onfoot-sub').textContent = t('{place} is {walk} from the junction. The map stays available.',
      { place: t(dest.title), walk: walkSummary(dest) });
    $('onfoot-map').innerHTML = renderMap('onfoot') +
      legend([['#0f766e', 'You are here (junction)'], ['#0f6b52', 'Final destination']]);
  }

  function mapView() {
    const { map, station } = state.visitor;
    const open = map.locations.filter((loc) => loc.id !== map.source_id && loc.open);
    $('map-sub').textContent = t('Open in this demo: {places}.', { places: open.map((loc) => t(loc.title)).join(' · ') || t('none') });
    $('map-frame').innerHTML = renderMap('map') +
      legend([['#0d5560', station.title], ['#0f766e', 'Junction'], ['#0f6b52', 'Gates'], ['#587480', 'Simulated walking route']]);
  }

  function umbrellaView() {
    const u = state.visitor.umbrella;
    const op = u.op;
    const result = u.result;
    const borrowing = op?.kind === 'borrow';

    $('umbrella-weather').innerHTML = state.visitor.weather.raining
      ? `<span class="chip busy">${tr("Rain")}</span>`
      : `<span class="chip">${tr("Dry")}</span>`;

    $('slots').innerHTML = u.slots.map((slot) => {
      const cls = ['slot'];
      if (!slot.umbrella) cls.push('empty');
      if (slot.assigned) cls.push('assigned');
      if (u.maintenance) cls.push('out');
      const stateLabel = slot.assigned
        ? (op && op.kind === 'return' ? 'place umbrella' : 'take umbrella')
        : slot.umbrella ? (slot.latch_closed ? 'in bay · latched' : 'in bay') : 'empty · ready';
      return `<div class="${cls.join(' ')}" data-assigned-label="${tr('Assigned')}">
        <div class="slot-id">${tr("Slot {slot}", { slot: slot.id })}</div>
        <div class="slot-icon">${slot.umbrella ? '☂' : '◻'}</div>
        <div class="slot-state">${tr(stateLabel)}</div>
      </div>`;
    }).join('');

    $('umbrella-status').innerHTML = `
      <div class="kv"><span>${tr("Umbrellas in bay")}</span><b>${tr("{stock} of {total}", { stock: u.stock, total: u.capacity })}</b></div>
      <div class="kv"><span>${tr("You are holding")}</span><b>${u.held}</b></div>
      ${u.maintenance ? `<div class="notice warn" style="margin-top:4px">${tr("Bay under maintenance — out of service. Staff counter is open.")}</div>` : ''}`;

    let opHtml = `<div class="eyebrow">${tr("Slot activity")}</div>`;
    if (!op) {
      opHtml += `<div class="sub" style="margin-top:2px">${tr(u.can_borrow ? 'Choose “Borrow an umbrella” to get a slot.' : 'No operation running.')}</div>`;
      if (result) {
        const cls = result.status === 'completed' ? 'notice' : result.status === 'duplicate' ? 'notice warn' : 'notice error';
        opHtml += `<div class="${cls}" style="margin-top:6px">${esc(message(result.message))}</div>`;
      }
    } else {
      const sensorDone = ['sensor_confirmed', 'completed'].includes(op.state);
      const confirmed = op.state === 'completed';
      const sensor = t(borrowing ? 'Simulated sensor: umbrella removal' : 'Simulated latch confirmation: umbrella detected, latch closed');
      opHtml += `
        <div class="kv"><span>${tr("Assigned slot")}</span><b>${tr("Slot {slot}", { slot: op.slot })} · ${tr(borrowing ? 'occupied' : 'free')}</b></div>
        <ol class="steps" style="margin-top:3px">
          <li class="done"><span class="mark">✓</span><span>${tr("Slot {slot} assigned ({state}).", { slot: op.slot, state: t(borrowing ? 'has an umbrella' : 'empty and ready') })}</span></li>
          <li class="${sensorDone ? 'done' : 'active'}"><span class="mark">${sensorDone ? '✓' : '·'}</span><span>${tr(sensorDone ? '{sensor}.' : '{sensor} — waiting for the bay sensor.', { sensor })}</span></li>
          <li class="${confirmed ? 'done' : sensorDone ? 'active' : ''}"><span class="mark">${confirmed ? '✓' : '·'}</span><span>${tr("Confirmation recorded · stock updated.")}</span></li>
        </ol>`;
      if (op.state === 'sensor_timeout') {
        opHtml += `<div class="notice error" style="margin-top:6px">${tr("Sensor did not confirm. Please see staff.")}</div>`;
      }
      if (result) {
        const cls = result.status === 'completed' ? 'notice' : result.status === 'duplicate' ? 'notice warn' : result.status === 'waiting' ? 'notice warn' : 'notice error';
        opHtml += `<div class="${cls}" style="margin-top:6px">${esc(message(result.message))}</div>`;
      }
      opHtml += '<div class="row" style="margin-top:7px">';
      if (op.state === 'sensor_confirmed') {
        opHtml += `<button class="btn primary-btn" data-act="umbrella-confirm" data-op="${op.id}">${tr(borrowing ? 'Confirm removal' : 'Confirm return')}</button>`;
      } else if (op.state === 'completed') {
        opHtml += `<button class="btn secondary" data-act="umbrella-finish">${tr("Done")}</button>`;
        opHtml += `<button class="btn" data-act="umbrella-confirm" data-op="${op.id}">${tr("Confirm again")}</button>`;
      } else if (op.state !== 'sensor_timeout') {
        opHtml += `<button class="btn secondary" disabled>${tr("Waiting for sensor…")}</button>`;
      }
      opHtml += '</div>';
    }
    $('umbrella-op').innerHTML = opHtml;

    $('umbrella-actions').innerHTML = `
      <button class="btn primary-btn" data-act="umbrella-borrow" ${u.can_borrow ? '' : 'disabled'}>${tr("Borrow an umbrella")}</button>
      <button class="btn secondary" data-act="umbrella-return" ${u.can_return ? '' : 'disabled'}>${tr("Return an umbrella")}</button>`;

    $('footer-status').textContent = t('Bay {stock}/{total} · holding {held}', { stock: u.stock, total: u.capacity, held: u.held });
  }

  function staffView() {
    const notes = state.visitor.staff_notes || [];
    $('staff-body').innerHTML = `
      <div class="sub" style="margin-bottom:5px">${tr("A host is on duty at the blue podium next to the ticket window.")}</div>
      ${notes.map((n) => `<div class="staff-note" style="margin-bottom:5px">${esc(message(n))}</div>`).join('') ||
        `<div class="staff-note">${tr("Nothing to report: all systems simulated normally.")}</div>`}
      <div class="sub" style="margin-top:4px">${tr("Staff can escort you to the junction and radio the control room.")}</div>`;
  }

  /* ── router ───────────────────────────────────────────────────────── */
  function render() {
    if (!state) return;
    $('device').style.setProperty('--panel-width', `${state.visitor.screen.css_width}px`);
    $('clock').textContent = (state.now || '').slice(11, 16) || '--:--';
    const changedView = !$(`view-${view}`).classList.contains('active');
    VIEWS.forEach((name) => {
      const node = $(`view-${name}`);
      if (node) node.classList.toggle('active', name === view);
    });
    const rec = state.visitor.recommendation;
    $('footer-status').textContent = view === 'arrived' || view === 'onfoot'
      ? t('Handover at the junction')
      : t(rec.status === 'ok' ? '{place} · model ok' : '{place} · model error', { place: t(rec.source_title) });
    if (view === 'home') welcomeView();
    else if (view === 'destination') destinationView();
    else if (view === 'confirm') confirmView();
    else if (view === 'moving') movingView();
    else if (view === 'arrived') arrivedView();
    else if (view === 'onfoot') onfootView();
    else if (view === 'map') mapView();
    else if (view === 'umbrella') umbrellaView();
    else if (view === 'staff') staffView();
    if (changedView) $('screen').scrollTop = 0;
  }

  const go = (next) => { view = next; render(); };

  function handle(act, node) {
    switch (act) {
      case 'home':
        notice = null;
        go('home');
        break;
      case 'map':
        notice = null;
        go('map');
        break;
      case 'staff':
        go('staff');
        break;
      case 'stay':
        notice = { kind: 'ok', text: 'You joined the garden entry queue. The panel keeps the map and staff help available.' };
        post('/api/visitor/stay');
        break;
      case 'select':
        notice = null;
        post('/api/visitor/destination', { location_id: Number(node.dataset.id) })
          .then(() => go('destination'));
        break;
      case 'guide-start':
        notice = null;
        post('/api/visitor/guide', { action: 'start_confirm' }).then(() => go('confirm'));
        break;
      case 'guide-confirm':
        post('/api/visitor/guide', { action: 'confirm' }).then(() => go('moving'));
        break;
      case 'guide-cancel':
        notice = { kind: 'warn', text: 'Guided section cancelled. The robot stopped.' };
        post('/api/visitor/guide', { action: 'cancel' }).then(() => go('destination'));
        break;
      case 'continue-foot':
        post('/api/visitor/guide', { action: 'continue_on_foot' }).then(() => go('onfoot'));
        break;
      case 'umbrella':
        notice = null;
        go('umbrella');
        break;
      case 'umbrella-borrow':
        post('/api/visitor/umbrella', { action: 'borrow' });
        break;
      case 'umbrella-return':
        post('/api/visitor/umbrella', { action: 'return' });
        break;
      case 'umbrella-confirm':
        post('/api/visitor/umbrella/confirm', { op_id: node.dataset.op });
        break;
      case 'umbrella-finish':
        post('/api/visitor/umbrella/finish');
        break;
      default:
        break;
    }
  }

  document.addEventListener('click', (event) => {
    const node = event.target.closest('[data-act]');
    if (!node || node.disabled) return;
    event.preventDefault();
    handle(node.dataset.act, node);
  });

  async function poll() {
    if (pending) return;
    try {
      const snapshot = await getState();
      $('clock').textContent = (snapshot.now || '').slice(11, 16) || '--:--';
      const next = signature(snapshot.visitor);
      if (next !== lastSignature) {
        state = snapshot;
        lastSignature = next;
        syncView();
        render();
      }
    } catch (err) {
      $('footer-status').textContent = t('Server unreachable');
    }
  }

  initLanguage(render);
  poll();
  setInterval(poll, 700);
})();
