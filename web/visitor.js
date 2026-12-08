/* Visitor panel — renders the demo world snapshot served by server.py */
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

  /* ── map drawing ──────────────────────────────────────────────────── */
  const S = { x: 54, y: 170 };
  const J = { x: 162, y: 116 };
  const LAKE = { x: 318, y: 62 };
  const HILL = { x: 296, y: 178 };

  function quad(a, c, b, t) {
    const u = 1 - t;
    return {
      x: u * u * a.x + 2 * u * t * c.x + t * t * b.x,
      y: u * u * a.y + 2 * u * t * c.y + t * t * b.y,
    };
  }

  function mapSvg(opts = {}) {
    const mode = opts.mode || 'map';
    const progress = Math.max(0, Math.min(1, opts.progress ?? 0));
    const guidedControl = { x: 96, y: 182 };
    const robot = quad(S, guidedControl, J, progress);
    const showRobot = mode === 'moving';
    const showFoot = mode !== 'confirm';
    const parts = [];

    parts.push('<svg viewBox="0 0 400 208" role="img" aria-label="Simulated area map">');
    parts.push('<rect width="400" height="208" fill="#f2f7f2"/>');
    parts.push('<path d="M236,150 q40,-22 82,-8 q34,10 66,-8 l0,82 l-152,0 q-16,-40 4,-66 z" fill="#deedf7"/>');
    parts.push('<ellipse cx="122" cy="56" rx="34" ry="18" fill="#e2f0e3"/>');
    parts.push('<ellipse cx="66" cy="86" rx="18" ry="12" fill="#e2f0e3"/>');
    parts.push('<circle cx="188" cy="40" r="9" fill="#dcecdd"/>');
    parts.push('<circle cx="212" cy="62" r="6" fill="#dcecdd"/>');
    parts.push('<text x="330" y="196" font-size="8" fill="#6c8f9a">lake</text>');
    parts.push('<text x="118" y="60" font-size="8" fill="#7f9a80">garden</text>');

    // guided section (robot route)
    parts.push('<path d="M54,170 Q96,182 162,116" stroke="#0f766e" stroke-width="4.5" fill="none" stroke-linecap="round"/>');
    // walking route after the junction
    if (showFoot) {
      parts.push('<path d="M162,116 Q236,96 318,62" stroke="#7d9aa1" stroke-width="3" fill="none" stroke-dasharray="6 5" stroke-linecap="round"/>');
      parts.push('<path d="M162,116 Q236,140 296,178" stroke="#b6c6c9" stroke-width="2.4" fill="none" stroke-dasharray="4 5" stroke-linecap="round"/>');
    }

    // station
    parts.push('<rect x="40" y="156" width="28" height="28" rx="7" fill="#0d5560"/>');
    parts.push('<rect x="46" y="164" width="16" height="9" rx="2" fill="#ffffff"/>');
    parts.push('<path d="M54,156 v-8" stroke="#0d5560" stroke-width="2"/>');
    parts.push('<text x="54" y="200" font-size="9.5" font-weight="700" text-anchor="middle" fill="#0d3f47">Cable Car</text>');

    // junction
    parts.push('<circle cx="162" cy="116" r="9" fill="#ffffff" stroke="#0f766e" stroke-width="3"/>');
    if (mode === 'arrived' || mode === 'onfoot') {
      parts.push('<circle cx="162" cy="116" r="4" fill="#0f766e"/>');
    }
    if (mode === 'confirm') {
      parts.push('<circle cx="162" cy="116" r="15" fill="none" stroke="#0f766e" stroke-width="1.2" stroke-dasharray="3 3"/>');
    }

    // destinations
    parts.push('<circle cx="318" cy="62" r="8" fill="#0f6b52"/>');
    parts.push('<circle cx="318" cy="62" r="3" fill="#ffffff"/>');
    parts.push('<text x="318" y="42" font-size="9.5" font-weight="700" text-anchor="middle" fill="#0d3f47">Lake Garden</text>');
    parts.push('<text x="318" y="30" font-size="8" text-anchor="middle" fill="#5c7378">final destination</text>');

    parts.push('<circle cx="296" cy="178" r="7" fill="#8aa3a9"/>');
    parts.push('<text x="296" y="196" font-size="9" text-anchor="middle" fill="#4f6b71">Hill Lookout</text>');

    // junction labels
    if (mode === 'arrived') {
      parts.push('<text x="162" y="140" font-size="9.5" font-weight="700" text-anchor="middle" fill="#0d3f47">Junction</text>');
      parts.push('<text x="162" y="152" font-size="8.5" text-anchor="middle" fill="#0f6b52">current position</text>');
      parts.push('<text x="162" y="163" font-size="8.5" text-anchor="middle" fill="#0f6b52">end of guided section</text>');
    } else if (mode === 'onfoot') {
      parts.push('<text x="162" y="140" font-size="9.5" font-weight="700" text-anchor="middle" fill="#0d3f47">Junction</text>');
      parts.push('<text x="162" y="152" font-size="8.5" text-anchor="middle" fill="#0f6b52">you are here</text>');
    } else {
      parts.push('<text x="162" y="140" font-size="9.5" font-weight="700" text-anchor="middle" fill="#0d3f47">Junction</text>');
      parts.push('<text x="162" y="152" font-size="8.5" text-anchor="middle" fill="#5c7378">guided section ends here</text>');
    }

    // guided section length label
    parts.push('<text x="86" y="168" font-size="8.5" fill="#0f6b52">guided 50 m</text>');
    if (showFoot) {
      parts.push('<text x="236" y="86" font-size="8.5" fill="#4f6b71">on foot</text>');
    }

    if (showRobot) {
      parts.push(`<circle cx="${robot.x.toFixed(1)}" cy="${robot.y.toFixed(1)}" r="10" fill="#ffffff" stroke="#0f766e" stroke-width="2.5"/>`);
      parts.push(`<circle cx="${robot.x.toFixed(1)}" cy="${robot.y.toFixed(1)}" r="4" fill="#0f766e"/>`);
    }

    parts.push('</svg>');
    return parts.join('');
  }

  function legend(items) {
    return `<div class="legend">${items.map(([color, label]) =>
      `<span><i style="background:${color}"></i>${esc(label)}</span>`).join('')}</div>`;
  }

  /* ── shared fragments ─────────────────────────────────────────────── */
  function noticeHtml() {
    if (!notice) return '';
    const cls = notice.kind === 'error' ? 'notice error' : notice.kind === 'warn' ? 'notice warn' : 'notice';
    return `<div class="${cls}">${esc(notice.text)}</div>`;
  }

  function crowdChip(crowd) {
    const cls = crowd.label === 'Low crowd' ? 'low' : crowd.label === 'Busy' ? 'busy' : 'high';
    return `<span class="chip ${cls}">${esc(crowd.label)} · ${Math.round(crowd.percent)}% of capacity</span>`;
  }

  function welcomeView() {
    const v = state.visitor;
    const q = v.queue;
    const rec = v.recommendation;
    const wx = v.weather;
    const umbrellaEntry = (wx.raining || v.umbrella.held > 0)
      ? `<button class="btn tiny" data-act="umbrella">${v.umbrella.held > 0 ? 'Return umbrella' : 'Borrow umbrella'} ›</button>`
      : '';

    $('weather').className = `weather${wx.raining ? ' rain' : ''}`;
    $('weather').innerHTML = `
      <span class="wx-icon">${wx.raining ? '☂' : '☀'}</span>
      <span class="wx-text"><span class="wx-tag">Simulated weather</span>${esc(wx.label.split(': ')[1] || wx.label)}</span>
      ${umbrellaEntry}`;

    if (q.fresh) {
      $('queue').innerHTML = `
        <div class="queue-top">
          <span class="queue-name">Cable car queue</span>
          <span class="queue-wait">${esc(q.wait_label)}</span>
        </div>
        <div class="queue-count">${q.count}<small>people in line</small></div>
        <div class="queue-meta">
          <span>${esc(q.last_updated_label)}</span><span class="dot">·</span>
          <span>Service ${esc(q.rate_label)}</span>
        </div>
        ${q.long_wait ? '<div class="queue-hint">Long wait — another spot may be faster today.</div>' : ''}`;
    } else {
      $('queue').innerHTML = `
        <div class="queue-top">
          <span class="queue-name">Cable car queue</span>
          <span class="queue-wait stale">Queue update pending</span>
        </div>
        <div class="queue-meta">
          <span>Last reading ${esc(q.last_updated_label.replace('Last updated ', ''))}</span>
          <span class="dot">·</span><span>${q.age_minutes} min old</span>
        </div>
        <div class="queue-hint">Map and staff help stay available.</div>`;
    }

    if (rec.status === 'ok' && rec.primary) {
      const p = rec.primary;
      const alts = rec.alternatives || [];
      $('destinations').innerHTML = `
        <div class="card primary">
          <div class="eyebrow">Recommended for you</div>
          <div class="dest-title">${esc(p.title)}</div>
          <div class="chips">
            <span class="chip walk">${esc(p.walk_label)}</span>
            ${crowdChip(p.crowd)}
          </div>
          <div class="why"><b>Why ${esc(p.title)}</b><br>${esc(rec.reason)}</div>
          <button class="btn primary-btn wide" data-act="select" data-id="${p.id}">Choose ${esc(p.title)}</button>
        </div>
        ${alts.map((a) => `
          <div class="card alt" style="margin-top:7px">
            <div class="alt-main">
              <div class="alt-name">${esc(a.title)}</div>
              <div class="alt-meta">${esc(a.walk_label)} · ${esc(a.crowd.label)} (${Math.round(a.crowd.percent)}%)</div>
            </div>
            <button class="btn small secondary" data-act="select" data-id="${a.id}">Choose</button>
          </div>`).join('')}`;
    } else {
      $('destinations').innerHTML = `
        <div class="card primary">
          <div class="eyebrow">Recommendation</div>
          <div class="dest-title">Recommendation temporarily unavailable</div>
          <div class="sub">The diversion model did not answer. Use the map or ask staff; nothing else is blocked.</div>
        </div>`;
    }

    const staff = (v.staff_notes || []).length
      ? `<div class="staff-note">${esc(v.staff_notes[0])}</div>`
      : '';
    $('home-notice').innerHTML = noticeHtml() + staff;
    $('footer-status').textContent = rec.status === 'ok'
      ? `${rec.source_title} · model ok`
      : `${rec.source_title} · model error`;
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
    const spare = dest ? `<div class="sub">${dest.spare_capacity.toFixed(0)} spare places predicted at the next hour.</div>` : '';
    const blocked = v.umbrella.maintenance;

    $('dest-detail').innerHTML = `
      <div class="eyebrow">Your choice</div>
      <div class="dest-title">${esc(title)}</div>
      <div class="chips">
        <span class="chip walk">${esc(walk)}</span>
        ${crowd}
      </div>
      ${spare}`;

    $('dest-actions').innerHTML = `
      <div class="eyebrow">Two ways to get there</div>
      <div class="sub" style="margin:3px 0 7px">
        The robot only covers the <b>${state.visitor.guide.route_m} m</b> to the junction.
        You walk the rest on your own (${esc(walk)} in total).
      </div>
      <div class="row">
        <button class="btn primary-btn" data-act="guide-start" ${blocked ? 'disabled' : ''}>Guide me to the junction</button>
        <button class="btn secondary" data-act="map">View map</button>
      </div>
      ${blocked ? '<div class="notice warn" style="margin-top:6px">Guided section disabled: umbrella bay maintenance is running.</div>' : ''}`;

    $('dest-notice').innerHTML = noticeHtml();
  }

  function confirmView() {
    const v = state.visitor;
    const g = v.guide;
    const dest = g.destination || { title: 'your destination', walk_minutes: null };
    const walk = dest.walk_minutes ? `${dest.walk_minutes} min` : 'a short walk';

    $('confirm-body').innerHTML = `
      <div class="sub" style="margin-bottom:6px">
        The robot walks with you to the <b>${esc(g.junction_label)}</b> only — about
        <b>${g.route_m} m</b>. It stops there and does not enter the scenic area.
      </div>
      <div class="map-frame" style="margin-bottom:6px">${mapSvg({ mode: 'confirm' })}</div>
      <ol class="steps">
        <li class="active"><span class="mark">1</span><span>Guided section: ${g.route_m} m to the junction (simulated).</span></li>
        <li><span class="mark">2</span><span>Robot stops: end of guided section.</span></li>
        <li><span class="mark">3</span><span>Continue on foot to ${esc(dest.title)} — ${esc(walk)}.</span></li>
      </ol>`;

    $('btn-confirm').disabled = v.umbrella.maintenance;
    $('confirm-notice').innerHTML = noticeHtml() +
      (v.umbrella.maintenance ? '<div class="notice warn">Guided section disabled: umbrella bay maintenance is running.</div>' : '');
  }

  function movingView() {
    const g = state.visitor.guide;
    const paused = g.status === 'paused';
    const pct = Math.min(100, Math.round(g.percent));

    $('moving-body').innerHTML = `
      <div class="queue-top">
        <span class="queue-name">${paused ? 'Paused' : 'Guided section'}</span>
        <span class="queue-wait" style="color:${paused ? 'var(--amber)' : 'var(--accent)'}">${g.moved_m.toFixed(0)} of ${g.route_m} m</span>
      </div>
      <div class="progress-track" style="margin:6px 0 0">
        <div class="progress-fill" style="width:${pct}%;${paused ? 'background:#d59b3a' : ''}"></div>
      </div>
      <div class="progress-meta"><span>${pct}% of the guided section</span><span>simulated 5 m/s</span></div>
      ${paused ? '<div class="notice warn" style="margin-top:6px">Guidance paused — bay maintenance in progress. Please wait; staff will assist you at the junction.</div>' : ''}
      ${(state.visitor.staff_notes || []).length ? `<div class="staff-note" style="margin-top:6px">${esc(state.visitor.staff_notes[0])}</div>` : ''}`;

    $('moving-map').innerHTML = mapSvg({ mode: 'moving', progress: (g.percent || 0) / 100 });
  }

  function arrivedView() {
    const g = state.visitor.guide;
    const dest = g.destination || { title: 'your destination', walk_minutes: null, walk_distance_m: null };
    $('arrived-sub').innerHTML = `You are at the ${esc(g.junction_label)}. The robot's job ends here —
      ${esc(dest.title)} is ${dest.walk_minutes ? `${dest.walk_minutes} min` : 'a short walk'}${dest.walk_distance_m ? ` (${dest.walk_distance_m} m)` : ''} on foot.`;
    $('arrived-map').innerHTML = mapSvg({ mode: 'arrived' }) +
      legend([['#0f766e', 'Current position · end of guided section'], ['#0f6b52', 'Final destination: Lake Garden'], ['#7d9aa1', 'Walking route on foot']]);
    $('footer-status').textContent = 'Handover at the junction';
  }

  function onfootView() {
    const g = state.visitor.guide;
    const dest = g.destination || { title: 'your destination', walk_minutes: null, walk_distance_m: null };
    $('onfoot-sub').innerHTML = `Lake Garden is ${dest.walk_minutes ? `${dest.walk_minutes} min` : 'a short walk'}${dest.walk_distance_m ? ` (${dest.walk_distance_m} m)` : ''} from the junction.
      The map stays available.`;
    $('onfoot-map').innerHTML = mapSvg({ mode: 'onfoot' }) +
      legend([['#0f766e', 'You are here (junction)'], ['#0f6b52', 'Final destination']]);
  }

  function mapView() {
    const rec = state.visitor.recommendation;
    const open = [rec.primary, ...(rec.alternatives || [])].filter(Boolean).map((d) => d.title);
    $('map-sub').innerHTML = `Guided sections end at the junction. Open now: ${esc(open.join(' · ') || 'ask staff for the open list')}.`;
    $('map-frame').innerHTML = mapSvg({ mode: 'map' }) +
      legend([['#0d5560', 'Cable Car station'], ['#0f766e', 'Junction'], ['#0f6b52', 'Destinations']]);
  }

  function umbrellaView() {
    const u = state.visitor.umbrella;
    const op = u.op;
    const result = u.result;

    $('umbrella-weather').innerHTML = state.visitor.weather.raining
      ? '<span class="chip busy">Rain</span>'
      : '<span class="chip">Dry</span>';

    $('slots').innerHTML = u.slots.map((slot) => {
      const cls = ['slot'];
      if (!slot.umbrella) cls.push('empty');
      if (slot.assigned) cls.push('assigned');
      if (u.maintenance) cls.push('out');
      const stateLabel = slot.assigned
        ? (op && op.kind === 'return' ? 'place umbrella' : 'take umbrella')
        : slot.umbrella ? (slot.latch_closed ? 'in bay · latched' : 'in bay') : 'empty · ready';
      return `<div class="${cls.join(' ')}">
        <div class="slot-id">Slot ${slot.id}</div>
        <div class="slot-icon">${slot.umbrella ? '☂' : '◻'}</div>
        <div class="slot-state">${esc(stateLabel)}</div>
      </div>`;
    }).join('');

    $('umbrella-status').innerHTML = `
      <div class="kv"><span>Umbrellas in bay</span><b>${u.stock} of ${u.capacity}</b></div>
      <div class="kv"><span>You are holding</span><b>${u.held}</b></div>
      ${u.maintenance ? '<div class="notice warn" style="margin-top:4px">Bay under maintenance — out of service. Staff counter is open.</div>' : ''}`;

    let opHtml = '<div class="eyebrow">Slot activity</div>';
    if (!op) {
      opHtml += `<div class="sub" style="margin-top:2px">${u.can_borrow ? 'Choose “Borrow an umbrella” to get a slot.' : 'No operation running.'}</div>`;
      if (result) {
        const cls = result.status === 'completed' ? 'notice' : result.status === 'duplicate' ? 'notice warn' : 'notice error';
        opHtml += `<div class="${cls}" style="margin-top:6px">${esc(result.message)}</div>`;
      }
    } else {
      const step1Done = true;
      const sensorDone = ['sensor_confirmed', 'completed'].includes(op.state);
      const confirmed = op.state === 'completed';
      opHtml += `
        <div class="kv"><span>Assigned slot</span><b>Slot ${op.slot} · ${op.kind === 'borrow' ? 'occupied' : 'free'}</b></div>
        <ol class="steps" style="margin-top:3px">
          <li class="done"><span class="mark">✓</span><span>Slot ${op.slot} assigned (${op.kind === 'borrow' ? 'has an umbrella' : 'empty and ready'}).</span></li>
          <li class="${sensorDone ? 'done' : 'active'}"><span class="mark">${sensorDone ? '✓' : '·'}</span><span>${
            op.kind === 'borrow'
              ? 'Simulated sensor: umbrella removal'
              : 'Simulated latch confirmation: umbrella detected, latch closed'
          }${sensorDone ? '' : ' — waiting for the bay sensor'}.</span></li>
          <li class="${confirmed ? 'done' : sensorDone ? 'active' : ''}"><span class="mark">${confirmed ? '✓' : '·'}</span><span>Confirmation recorded · stock updated.</span></li>
        </ol>`;
      if (op.state === 'sensor_timeout') {
        opHtml += '<div class="notice error" style="margin-top:6px">Sensor did not confirm. Please see staff.</div>';
      }
      if (result) {
        const cls = result.status === 'completed' ? 'notice' : result.status === 'duplicate' ? 'notice warn' : result.status === 'waiting' ? 'notice warn' : 'notice error';
        opHtml += `<div class="${cls}" style="margin-top:6px">${esc(result.message)}</div>`;
      }
      opHtml += '<div class="row" style="margin-top:7px">';
      if (op.state === 'sensor_confirmed') {
        opHtml += `<button class="btn primary-btn" data-act="umbrella-confirm" data-op="${op.id}">${
          op.kind === 'borrow' ? 'Confirm removal' : 'Confirm return'}</button>`;
      } else if (op.state === 'completed') {
        opHtml += '<button class="btn secondary" data-act="umbrella-finish">Done</button>';
        opHtml += `<button class="btn" data-act="umbrella-confirm" data-op="${op.id}">Confirm again</button>`;
      } else if (op.state !== 'sensor_timeout') {
        opHtml += '<button class="btn secondary" disabled>Waiting for sensor…</button>';
      }
      opHtml += '</div>';
    }
    $('umbrella-op').innerHTML = opHtml;

    $('umbrella-actions').innerHTML = `
      <button class="btn primary-btn" data-act="umbrella-borrow" ${u.can_borrow ? '' : 'disabled'}>Borrow an umbrella</button>
      <button class="btn secondary" data-act="umbrella-return" ${u.can_return ? '' : 'disabled'}>Return an umbrella</button>`;

    $('footer-status').textContent = `Bay ${u.stock}/${u.capacity} · holding ${u.held}`;
  }

  function staffView() {
    const notes = state.visitor.staff_notes || [];
    $('staff-body').innerHTML = `
      <div class="sub" style="margin-bottom:5px">A host is on duty at the blue podium next to the ticket window.</div>
      ${notes.map((n) => `<div class="staff-note" style="margin-bottom:5px">${esc(n)}</div>`).join('') ||
        '<div class="staff-note">Nothing to report: all systems simulated normally.</div>'}
      <div class="sub" style="margin-top:4px">Staff can escort you to the junction and radio the control room.</div>`;
  }

  /* ── router ───────────────────────────────────────────────────────── */
  function render() {
    if (!state) return;
    $('clock').textContent = (state.now || '').slice(11, 16) || '--:--';
    VIEWS.forEach((name) => {
      const node = $(`view-${name}`);
      if (node) node.classList.toggle('active', name === view);
    });
    if (view === 'home') welcomeView();
    else if (view === 'destination') destinationView();
    else if (view === 'confirm') confirmView();
    else if (view === 'moving') movingView();
    else if (view === 'arrived') arrivedView();
    else if (view === 'onfoot') onfootView();
    else if (view === 'map') mapView();
    else if (view === 'umbrella') umbrellaView();
    else if (view === 'staff') staffView();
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
        notice = { kind: 'ok', text: 'You joined the cable car queue. The panel keeps the map and staff help available.' };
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
      $('footer-status').textContent = 'Server unreachable';
    }
  }

  poll();
  setInterval(poll, 700);
})();
