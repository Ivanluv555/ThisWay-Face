/* Presenter console — scenario switches, model inputs, sensor simulator */
(() => {
  let state = null;
  let inputsBuilt = false;
  const $ = (id) => document.getElementById(id);

  const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));

  /* rebuild interactive nodes only when their data changed */
  const cache = {};
  function changed(key, data, render) {
    const sig = JSON.stringify(data);
    if (cache[key] === sig) return;
    cache[key] = sig;
    render();
  }

  function setSwitch(id, on) {
    const node = $(id);
    if (node) node.setAttribute('aria-pressed', on ? 'true' : 'false');
  }

  async function post(path, body) {
    const res = await fetch(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body || {}),
    });
    const data = await res.json();
    if (data.visitor && data.presenter) {
      state = data;
      inputsBuilt = false;
      render();
    }
    return data;
  }

  async function poll() {
    try {
      const res = await fetch('/api/state', { cache: 'no-store' });
      state = await res.json();
      render();
    } catch (err) {
      /* keep the console alive */
    }
  }

  /* ── rendering ─────────────────────────────────────────────────────── */
  function renderScenario(p) {
    setSwitch('sw-rain', p.scenario.weather === 'rain');
    setSwitch('sw-stale', p.scenario.queue_stale);
    setSwitch('sw-maint', p.scenario.maintenance);
    setSwitch('sw-outage', p.scenario.outage);

    if (document.activeElement?.id !== 'queue-count') $('queue-count').value = p.queue.count;
    if (document.activeElement?.id !== 'rate-min') $('rate-min').value = p.queue.rate_min;
    if (document.activeElement?.id !== 'rate-max') $('rate-max').value = p.queue.rate_max;

    const wait = p.queue.wait
      ? `${p.queue.wait.low}–${p.queue.wait.high} min`
      : 'hidden (stale)';
    $('queue-status').innerHTML = `
      Reading at <b>${esc(p.queue.updated_at)}</b>, ${p.queue.age_minutes} min old
      (fresh window ${p.queue.fresh_window_minutes} min) → wait <b>${esc(wait)}</b>.
      ${p.scenario.queue_stale ? '<span class="badge warn">stale</span>' : '<span class="badge ok">fresh</span>'}`;
  }

  function renderAlgorithm(p) {
    const a = p.algorithm;
    const ok = a.ok !== false;
    $('alg-status').innerHTML = ok
      ? `<span class="badge ok">call ok</span> <span class="sub">${a.candidates?.length || 0} candidate(s) for ${esc(a.source?.title || '')}, ranked by the upstream return order.</span>`
      : '<span class="badge bad">call failed</span>';
    $('alg-error').innerHTML = ok ? '' : `<div class="err">${esc(a.error)}</div>`;

    if (!inputsBuilt) {
      $('alg-inputs').innerHTML = p.inputs.locations.map((loc) => `
        <div class="field">
          <label for="flow-${loc.id}">${esc(loc.title)}${loc.id === p.inputs.source_id ? ' (source)' : ''}<small class="sub" style="display:block">capacity ${loc.capacity}${loc.open ? '' : ' · closed'}</small></label>
          <input type="number" id="flow-${loc.id}" data-flow="${loc.id}" min="0" max="9999" step="5" value="${loc.next_hour_flow}">
        </div>`).join('');
      inputsBuilt = true;
    }
    p.inputs.locations.forEach((loc) => {
      const input = $(`flow-${loc.id}`);
      if (input && document.activeElement !== input) input.value = loc.next_hour_flow;
    });

    const ref = (p.config.algorithm?.regression_reference) || {};
    const rows = (a.candidates || []).map((c) => {
      const expected = ref[String(c.id)];
      let check = '—';
      if (expected !== undefined) {
        const delta = Math.abs(c.expected_transfer_flow_2dp - expected);
        check = delta < 0.005
          ? `<span class="badge ok">${expected.toFixed(2)} ✓</span>`
          : `<span class="badge bad">${expected.toFixed(2)} ✗ (${c.expected_transfer_flow_2dp.toFixed(2)})</span>`;
      }
      return `<tr class="${c.rank === 1 ? 'highlight' : ''}">
        <td>${c.rank}</td>
        <td>${esc(c.title)}</td>
        <td class="num">${c.expected_transfer_flow.toFixed(4)}</td>
        <td class="num"><b>${c.expected_transfer_flow_2dp.toFixed(2)}</b></td>
        <td class="num">${c.coupon.toFixed(2)}</td>
        <td class="num">${c.final_prob.toFixed(4)}</td>
        <td class="num">${c.spare_capacity.toFixed(0)}</td>
        <td class="num">${c.distance_km.toFixed(3)}</td>
        <td>${check}</td>
      </tr>`;
    }).join('');
    $('alg-table').querySelector('tbody').innerHTML = rows ||
      '<tr><td colspan="9" class="sub">No candidate returned.</td></tr>';

    if (ok && a.policy) {
      $('alg-policy').innerHTML = `<span class="mono">DiversionPolicy()</span> — safe_ci ${a.policy.safe_ci},
        α ${a.policy.alpha}, β ${a.policy.beta}, distance limit ${a.policy.distance_km_limit} km,
        similarity scale ${a.policy.similarity_scale_km} km, max coupon ${a.policy.max_coupon},
        max diversion probability ${a.policy.max_diversion_prob}.`;
    } else {
      $('alg-policy').textContent = 'Policy not available while the call fails.';
    }

    const up = p.config.upstream;
    const fp = a.upstream || {};
    $('alg-upstream').innerHTML = `
      <span class="mono">${esc(up.repository)}</span> @ <span class="mono">${esc(up.commit.slice(0, 12))}</span><br>
      <span class="mono">${esc(up.path)}</span> → <span class="mono">${esc(up.entrypoint)}</span><br>
      vendored in <span class="mono">${esc(up.vendored_path || fp.vendored_path || 'face/app')}</span><br>
      sha256 <span class="mono">${esc((fp.sha256 || '').slice(0, 16))}…</span> · license ${esc(up.license)} · ${esc(up.policy)}`;

    $('alg-raw').textContent = JSON.stringify({
      inputs: p.inputs.locations.map((l) => ({ id: l.id, title: l.title, next_hour_flow: l.next_hour_flow, capacity: l.capacity })),
      ranking: a.ranking,
      candidates: a.candidates,
      flow_before_after: a.flow_before_after,
      error: a.error || null,
    }, null, 2);
  }

  function renderGuide(p) {
    const g = p.guidance;
    const label = {
      idle: 'idle', confirming: 'confirmation shown', moving: 'moving to junction',
      paused: 'paused (maintenance)', arrived: 'arrived at junction', cancelled: 'cancelled',
      on_foot: 'visitor walking on foot',
    }[g.status] || g.status;
    $('guide-state').innerHTML = `
      <div class="kv"><span>Status</span><b>${esc(label)}</b></div>
      <div class="kv"><span>Progress</span><b>${g.moved_m.toFixed(1)} / ${g.route_m} m</b></div>
      <div class="kv"><span>Destination</span><b>${g.destination_id ?? '—'}</b></div>
      <div class="kv"><span>Speed</span><b>${g.speed_mps} m/s (simulated)</b></div>
      ${g.cancelled_m !== null ? `<div class="kv"><span>Stopped at</span><b>${g.cancelled_m} m</b></div>` : ''}`;
  }

  function renderUmbrella(p) {
    const u = p.umbrella;
    const op = u.op;
    const stateLabel = (s) => ({
      awaiting_sensor: 'waiting for slot sensor',
      sensor_confirmed: 'sensor confirmed — visitor may confirm',
      sensor_timeout: 'sensor timeout',
      completed: 'completed (recorded)',
    }[s] || s);

    $('ub-state').innerHTML = `
      <div class="kv"><span>Umbrellas in bay</span><b>${u.stock} / ${u.slots.length}</b></div>
      <div class="kv"><span>Held by visitor</span><b>${u.held}</b></div>
      <div class="kv"><span>Operation</span><b>${op ? `${op.kind} · slot ${op.slot} · ${esc(stateLabel(op.state))}` : 'none'}</b></div>
      ${u.result ? `<div class="sub" style="margin-top:4px">Last result: <b>${esc(u.result.status)}</b> — ${esc(u.result.message)}</div>` : ''}`;

    const buttons = [];
    if (!op) {
      buttons.push('<span class="sub">Start a borrow or return on the visitor panel to arm the sensor.</span>');
    } else if (op.state === 'awaiting_sensor') {
      if (op.kind === 'borrow') {
        buttons.push(`<button class="btn secondary" data-signal="removed" data-op="${op.id}">Simulate umbrella removed (slot ${op.slot})</button>`);
      } else {
        buttons.push(`<button class="btn secondary" data-signal="latch" data-op="${op.id}">Simulate latch closed + umbrella detected (slot ${op.slot})</button>`);
      }
      buttons.push(`<button class="btn" data-signal="timeout" data-op="${op.id}">Simulate sensor timeout</button>`);
    } else if (op.state === 'sensor_timeout') {
      buttons.push('<span class="sub">Sensor timeout recorded. The visitor panel asks the visitor to see staff.</span>');
    } else {
      buttons.push('<span class="sub">Operation recorded — ledger updated. Start the next borrow or return on the visitor panel.</span>');
    }
    changed('ub-buttons', [op && op.id, op && op.state], () => {
      $('ub-buttons').innerHTML = buttons.join('');
    });

    changed('ub-history', u.history, () => {
      $('ub-history').innerHTML = u.history.length
        ? u.history.map((h) => `<div class="kv"><span>${esc(h.confirmed_at)} · ${esc(h.kind)} slot ${h.slot}</span><b>stock ${h.stock_after} · held ${h.held_after}</b></div>`).join('')
        : '<span class="sub">No umbrella operation recorded yet.</span>';
    });
  }

  function renderEvents(p) {
    changed('events', p.events, () => {
      $('log').innerHTML = p.events.map((e) => `<li><time>${esc(e.time)}</time><span>${esc(e.text)}</span></li>`).join('');
    });
  }

  function render() {
    if (!state) return;
    const p = state.presenter;
    renderScenario(p);
    renderAlgorithm(p);
    renderGuide(p);
    renderUmbrella(p);
    renderEvents(p);
  }

  /* ── wiring ────────────────────────────────────────────────────────── */
  const toggle = (id, build) => $(id).addEventListener('click', () => {
    const on = $(id).getAttribute('aria-pressed') === 'true';
    post('/api/presenter/scenario', build(!on));
  });

  toggle('sw-rain', (on) => ({ weather: on ? 'rain' : 'clear' }));
  toggle('sw-stale', (on) => ({ queue_stale: on }));
  toggle('sw-maint', (on) => ({ maintenance: on }));
  toggle('sw-outage', (on) => ({ outage: on }));

  $('queue-count').addEventListener('change', (e) => {
    post('/api/presenter/scenario', { queue_count: Number(e.target.value) });
  });
  const rateHandler = () => post('/api/presenter/scenario', {
    rate_min: Number($('rate-min').value),
    rate_max: Number($('rate-max').value),
  });
  $('rate-min').addEventListener('change', rateHandler);
  $('rate-max').addEventListener('change', rateHandler);

  $('btn-refresh').addEventListener('click', () => post('/api/presenter/queue/refresh'));
  $('btn-reset').addEventListener('click', () => post('/api/presenter/reset'));

  $('alg-inputs').addEventListener('change', (event) => {
    const input = event.target.closest('[data-flow]');
    if (!input) return;
    post('/api/presenter/scenario', { flows: { [input.dataset.flow]: Number(input.value) } });
  });
  $('alg-inputs').addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && event.target.closest('[data-flow]')) event.target.blur();
  });

  $('ub-buttons').addEventListener('click', (event) => {
    const btn = event.target.closest('[data-signal]');
    if (!btn) return;
    post('/api/presenter/umbrella/sensor', { op_id: btn.dataset.op, signal: btn.dataset.signal });
  });

  poll();
  setInterval(poll, 700);
})();
