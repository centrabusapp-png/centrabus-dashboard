import { useEffect, useState } from 'react';
import { supabase } from '../supabase';
import { BACKEND_CONFIG } from '../config/backendConfig';
import { createEnvironmentService, ENV_SENSORS, measurement, readingState } from './environmentService';

const service = createEnvironmentService({ config: BACKEND_CONFIG, getSession: () => supabase.auth.getSession() });
const labels = { 'dht22.temperature': ['Temperature', '°C'], 'scd41.co2': ['CO₂', 'ppm'] };
const timeLabel = value => Number.isFinite(Date.parse(value)) ? new Date(value).toLocaleString() : '—';

function HistoryChart({ sensor, rows }) {
  const points = rows.map(row => ({ at: Date.parse(row.measured_at), value: measurement(row) }));
  const valid = points.filter(p => p.value !== null && Number.isFinite(p.at));
  if (!valid.length) return <p className="text-sm text-slate-500">No successful measurements in this window.</p>;
  const min = Math.min(...valid.map(p => p.value));
  const max = Math.max(...valid.map(p => p.value));
  const start = Math.min(...valid.map(p => p.at));
  const end = Math.max(...valid.map(p => p.at));
  const x = t => 8 + 284 * (t - start) / Math.max(1, end - start);
  const y = v => max === min ? 52 : 94 - 84 * (v - min) / (max - min);
  let previous = null;
  const segments = [];
  for (const p of points) {
    if (p.value === null || !Number.isFinite(p.at)) { previous = null; continue; }
    if (previous && p.at >= previous.at && p.at - previous.at <= 30000) {
      segments.push(`M${x(previous.at)},${y(previous.value)} L${x(p.at)},${y(p.value)}`);
    }
    previous = p;
  }
  return <div>
    <svg viewBox="0 0 300 104" role="img" aria-label={`${labels[sensor][0]} history, ${min} to ${max} ${labels[sensor][1]}`} className="w-full">
      <path d={segments.join(' ')} fill="none" stroke="#8e1f2f" strokeWidth="1.5" />
      {valid.map((p, i) => <circle key={i} cx={x(p.at)} cy={y(p.value)} r="1.7" fill="#8e1f2f" />)}
    </svg>
    <p className="text-xs text-slate-500">{min}–{max} {labels[sensor][1]} · {timeLabel(new Date(start).toISOString())} – {timeLabel(new Date(end).toISOString())}</p>
  </div>;
}

function History({ busId }) {
  const [state, setState] = useState({ loading: true });
  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    const timeout = setTimeout(() => controller.abort(), 30000);
    const to = new Date();
    const from = new Date(to.getTime() - 3600000);
    async function load(sensor) {
      const rows = [];
      let cursor = null;
      const seen = new Set();
      for (let page = 0; page < 4; page++) {
        const result = await service.history(busId, sensor, from.toISOString(), to.toISOString(), cursor, controller.signal);
        rows.push(...result.rows);
        cursor = result.next_cursor;
        if (!cursor) break;
        if (seen.has(cursor)) throw new Error('invalid-response');
        seen.add(cursor);
      }
      return { rows, truncated: Boolean(cursor) };
    }
    Promise.all(ENV_SENSORS.map(load)).then(results => {
      if (active && !controller.signal.aborted) setState({ results });
    }).catch(() => {
      if (active) setState({ error: true });
    }).finally(() => clearTimeout(timeout));
    return () => { active = false; controller.abort(); clearTimeout(timeout); };
  }, [busId]);
  if (state.loading) return <p role="status" className="text-sm">Loading history…</p>;
  if (state.error) return <p role="status" className="text-sm">History unavailable. Close and reopen to retry.</p>;
  return <div className="grid gap-3 sm:grid-cols-2">
    {ENV_SENSORS.map((sensor, i) => <section key={sensor} className="min-w-0">
      <h4 className="text-sm font-bold">{labels[sensor][0]} · last hour</h4>
      <HistoryChart sensor={sensor} rows={state.results[i].rows} />
      {state.results[i].truncated && <p className="text-xs text-amber-700">Partial history: page limit reached.</p>}
    </section>)}
  </div>;
}

export default function CabinEnvironment({ busId }) {
  const [state, setState] = useState({ loading: true });
  const [now, setNow] = useState(Date.now);
  const [showHistory, setShowHistory] = useState(false);
  useEffect(() => {
    let stopped = false;
    let timer;
    let current;
    let timeout;
    async function poll() {
      current = new AbortController();
      timeout = setTimeout(() => current.abort(), 8000);
      try {
        const data = await service.latest(busId, current.signal);
        if (!stopped) setState({ data });
      } catch {
        if (!stopped) setState({ error: true });
      } finally {
        clearTimeout(timeout);
        if (!stopped) timer = setTimeout(poll, 5000);
      }
    }
    poll();
    const clock = setInterval(() => setNow(Date.now()), 1000);
    return () => { stopped = true; current?.abort(); clearTimeout(timer); clearTimeout(timeout); clearInterval(clock); };
  }, [busId]);
  return <section className="rounded-2xl border border-slate-200 bg-white p-4" aria-label="Cabin environment">
    <h3 className="font-extrabold text-slate-900">Cabin Environment</h3>
    {state.loading ? <p role="status" className="text-sm text-slate-500">Loading sensor readings…</p>
      : state.error ? <p role="status" className="text-sm text-slate-500">Environment API unavailable or access denied.</p>
      : !state.data.configured ? <p className="text-sm text-slate-500">No environmental device configured for this bus.</p>
      : <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
        {ENV_SENSORS.map(sensor => {
          const row = state.data.readings.find(r => r.sensor_key === sensor);
          const status = readingState(row, now);
          return <div key={sensor} className="rounded-xl bg-slate-50 p-3">
            <p className="text-sm font-semibold text-slate-600">{labels[sensor][0]}</p>
            <p className="text-xl font-extrabold text-slate-900">{status === 'available' ? `${measurement(row)} ${labels[sensor][1]}` : '—'}</p>
            <p className="text-xs text-slate-600">{status} · unverified</p>
            <p className="text-xs text-slate-500">Last successful: {timeLabel(row?.last_success_at || (measurement(row) !== null ? row.measured_at : null))}</p>
          </div>;
        })}
      </div>}
    {!state.loading && !state.error && state.data?.configured && <>
      <button type="button" aria-expanded={showHistory} onClick={() => setShowHistory(v => !v)} className="mt-3 text-sm font-bold text-[#8e1f2f] underline">{showHistory ? 'Hide history' : 'View history'}</button>
      {showHistory && <History busId={busId} />}
    </>}
  </section>;
}
