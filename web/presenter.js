/* Presenter console — scenario switches, model inputs, sensor simulator */
import { initLanguage, message, t } from './i18n.js';

(() => {
  let state = null;
  let inputsBuilt = false;
  let languageRevision = 0;
  const $ = (id) => document.getElementById(id);

  const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));
  const tr = (source, values) => esc(t(source, values));

  const cache = {};
  function changed(key, data, render) {
    const sig = JSON.stringify([languageRevision, data]);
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
  function renderScenario(p, syncInputs) {
    setSwitch('sw-rain', p.scenario.weather === 'rain');
    setSwitch('sw-stale', p.scenario.queue_stale);
    setSwitch('sw-maint', p.scenario.maintenance);
    setSwitch('sw-outage', p.scenario.outage);

    if (syncInputs) {
      if (document.activeElement?.id !== 'queue-count') $('queue-count').value = p.queue.count;
      if (document.activeElement?.id !== 'rate-min') $('rate-min').value = p.queue.rate_min;
      if (document.activeElement?.id !== 'rate-max') $('rate-max').value = p.queue.rate_max;
    }

    const wait = p.queue.wait
      ? t('{low}–{high} min', p.queue.wait)
      : t('hidden (stale)');
    const stale = p.scenario.queue_stale;
    $('queue-status').innerHTML = `
      ${tr('Reading at')} <b>${esc(p.queue.updated_at)}</b>${tr(', {age} min old (fresh window {window} min) → wait', {
        age: p.queue.age_minutes, window: p.queue.fresh_window_minutes,
      })} <b>${esc(wait)}</b>${tr('.')}
      <span class="badge ${stale ? 'warn' : 'ok'}">${stale ? tr('stale') : tr('fresh')}</span>`;
  }

  function flowLabel(loc, sourceId) {
    const title = t(loc.title);
    const label = loc.id === sourceId ? tr('{title} (source)', { title }) : esc(title);
    const closed = loc.open ? '' : ` · ${tr('closed')}`;
    return `${label}<small class="sub" style="display:block">${tr('capacity {count}', { count: loc.capacity })}${closed} · ${loc.latitude.toFixed(6)}, ${loc.longitude.toFixed(6)} (WGS84)</small>`;
  }

  function renderAlgorithm(p, syncInputs) {
    const a = p.algorithm;
    const ok = a.ok !== false;
    $('alg-status').innerHTML = ok
      ? `<span class="badge ok">${tr('call ok')}</span> <span class="sub">${tr('{count} candidate(s) for {title}, ranked by the upstream return order.', {
        count: a.candidates?.length || 0, title: t(a.source?.title || ''),
      })}</span>`
      : `<span class="badge bad">${tr('call failed')}</span>`;
    $('alg-error').innerHTML = ok ? '' : `<div class="err">${esc(message(a.error ?? ''))}</div>`;

    if (!inputsBuilt) {
      $('alg-inputs').innerHTML = p.inputs.locations.map((loc) => `
        <div class="field">
          <label for="flow-${esc(loc.id)}" id="flow-label-${esc(loc.id)}">${flowLabel(loc, p.inputs.source_id)}</label>
          <input type="number" id="flow-${esc(loc.id)}" data-flow="${esc(loc.id)}" min="0" max="9999" step="5" value="${esc(loc.next_hour_flow)}">
        </div>`).join('');
      inputsBuilt = true;
    } else if (syncInputs) {
      p.inputs.locations.forEach((loc) => {
        const input = $(`flow-${loc.id}`);
        if (input && document.activeElement !== input) input.value = loc.next_hour_flow;
      });
    } else {
      p.inputs.locations.forEach((loc) => {
        $(`flow-label-${loc.id}`).innerHTML = flowLabel(loc, p.inputs.source_id);
      });
    }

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
        <td>${tr(c.title)}</td>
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
      `<tr><td colspan="9" class="sub">${tr('No candidate returned.')}</td></tr>`;

    if (ok && a.policy) {
      $('alg-policy').innerHTML = `<span class="mono">DiversionPolicy()</span> — ${tr(
        'safe_ci {safe_ci}, α {alpha}, β {beta}, distance limit {distance_km_limit} km, similarity scale {similarity_scale_km} km, max coupon {max_coupon}, max diversion probability {max_diversion_prob}.',
        a.policy,
      )}`;
    } else {
      $('alg-policy').textContent = t('Policy not available while the call fails.');
    }

    const up = p.config.upstream;
    const fp = a.upstream || {};
    $('alg-upstream').innerHTML = `
      <span class="mono">${esc(up.repository)}</span> @ <span class="mono">${esc(up.commit.slice(0, 12))}</span><br>
      <span class="mono">${esc(up.path)}</span> → <span class="mono">${esc(up.entrypoint)}</span><br>
      ${tr('vendored in')} <span class="mono">${esc(up.vendored_path || fp.vendored_path || 'face/app')}</span><br>
      sha256 <span class="mono">${esc((fp.sha256 || '').slice(0, 16))}…</span> · ${tr('license {license}', { license: up.license })} · ${tr(up.policy)}`;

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
      <div class="kv"><span>${tr('Status')}</span><b>${tr(label)}</b></div>
      <div class="kv"><span>${tr('Progress')}</span><b>${tr('{progress} / {total} m', { progress: g.moved_m.toFixed(1), total: g.route_m })}</b></div>
      <div class="kv"><span>${tr('Destination')}</span><b>${esc(g.destination_id ?? '—')}</b></div>
      <div class="kv"><span>${tr('Speed')}</span><b>${tr('{speed} m/s (simulated)', { speed: g.speed_mps })}</b></div>
      ${g.cancelled_m !== null ? `<div class="kv"><span>${tr('Stopped at')}</span><b>${tr('{distance} m', { distance: g.cancelled_m })}</b></div>` : ''}`;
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

    const operation = op
      ? tr('{kind} · slot {slot} · {state}', { kind: t(op.kind), slot: op.slot, state: t(stateLabel(op.state)) })
      : tr('none');
    $('ub-state').innerHTML = `
      <div class="kv"><span>${tr('Umbrellas in bay')}</span><b>${u.stock} / ${u.slots.length}</b></div>
      <div class="kv"><span>${tr('Held by visitor')}</span><b>${u.held}</b></div>
      <div class="kv"><span>${tr('Operation')}</span><b>${operation}</b></div>
      ${u.result ? `<div class="sub" style="margin-top:4px">${tr('Last result:')} <b>${tr(u.result.status)}</b> — ${esc(message(u.result.message))}</div>` : ''}`;

    changed('ub-buttons', [op?.id, op?.state], () => {
      let buttons;
      if (!op) {
        buttons = `<span class="sub">${tr('Start a borrow or return on the visitor panel to arm the sensor.')}</span>`;
      } else if (op.state === 'awaiting_sensor') {
        const borrow = op.kind === 'borrow';
        const signal = borrow ? 'removed' : 'latch';
        const label = borrow
          ? tr('Simulate umbrella removed (slot {slot})', op)
          : tr('Simulate latch closed + umbrella detected (slot {slot})', op);
        buttons = `<button class="btn secondary" data-signal="${signal}" data-op="${esc(op.id)}">${label}</button>` +
          `<button class="btn" data-signal="timeout" data-op="${esc(op.id)}">${tr('Simulate sensor timeout')}</button>`;
      } else if (op.state === 'sensor_timeout') {
        buttons = `<span class="sub">${tr('Sensor timeout recorded. The visitor panel asks the visitor to see staff.')}</span>`;
      } else {
        buttons = `<span class="sub">${tr('Operation recorded — ledger updated. Start the next borrow or return on the visitor panel.')}</span>`;
      }
      $('ub-buttons').innerHTML = buttons;
    });

    changed('ub-history', u.history, () => {
      $('ub-history').innerHTML = u.history.length
        ? u.history.map((h) => `<div class="kv"><span>${esc(h.confirmed_at)} · ${tr('{kind} slot {slot}', { kind: t(h.kind), slot: h.slot })}</span><b>${tr('stock {stock} · held {held}', { stock: h.stock_after, held: h.held_after })}</b></div>`).join('')
        : `<span class="sub">${tr('No umbrella operation recorded yet.')}</span>`;
    });
  }

  function renderEvents(p) {
    changed('events', p.events, () => {
      $('log').innerHTML = p.events.map((e) => `<li><time>${esc(e.time)}</time><span>${esc(message(e.text))}</span></li>`).join('');
    });
  }

  function render(syncInputs = true) {
    if (!state) return;
    const p = state.presenter;
    renderScenario(p, syncInputs);
    renderAlgorithm(p, syncInputs);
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

  initLanguage(() => {
    languageRevision += 1;
    render(false);
  });
  poll();
  setInterval(poll, 700);
})();
