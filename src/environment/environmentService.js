const BUS_ID = /^[A-Za-z0-9_:-]{1,128}$/;
export const ENV_SENSORS = ['dht22.temperature', 'scd41.co2'];

export function createEnvironmentService({ config, getSession, fetchImpl = (...args) => fetch(...args) }) {
  async function request(busId, resource, query, signal) {
    if (!config?.origin || typeof busId !== 'string' || !BUS_ID.test(busId)) throw new Error('unavailable');
    const session = await getSession();
    const token = session?.data?.session?.access_token;
    if (!token) throw new Error('unauthorized');
    const suffix = query ? `?${new URLSearchParams(query)}` : '';
    const response = await fetchImpl(`${config.origin}/api/environment/v1/buses/${encodeURIComponent(busId)}/${resource}${suffix}`, {
      headers: { Authorization: `Bearer ${token}` }, signal, cache: 'no-store', redirect: 'error',
    });
    if (!response.ok) throw new Error([401, 403].includes(response.status) ? 'unauthorized' : 'unavailable');
    const data = await response.json();
    if (data?.contract_version !== 1 || data.bus_id !== busId) throw new Error('invalid-response');
    return data;
  }
  return {
    async latest(busId, signal) {
      const data = await request(busId, 'latest', null, signal);
      if (typeof data.configured !== 'boolean' || !Array.isArray(data.readings)
          || data.readings.length !== 2 || data.readings.some(r => r?.bus_id != null && r.bus_id !== busId)
          || !ENV_SENSORS.every(key => data.readings.filter(r => r?.sensor_key === key).length === 1)) throw new Error('invalid-response');
      return data;
    },
    async history(busId, sensor, from, to, cursor, signal) {
      if (!ENV_SENSORS.includes(sensor)) throw new Error('invalid-request');
      const query = { sensor, from, to, limit: '250', ...(cursor ? { cursor } : {}) };
      const data = await request(busId, 'history', query, signal);
      if (data.sensor_key !== sensor || !Array.isArray(data.rows) || data.rows.length > 250
          || data.rows.some(row => row?.bus_id !== busId || row.sensor_key !== sensor)
          || (data.next_cursor != null && typeof data.next_cursor !== 'string')) throw new Error('invalid-response');
      return data;
    },
  };
}

// The API stores DHT22 in tenths of a degree and SCD41 in ppm. A failed
// acquisition, missing value or invalid timestamp must never become a number.
export function measurement(row) {
  if (!row || row.acquisition_status !== 'success' || !Number.isInteger(row.value_int)
      || typeof row.measured_at !== 'string' || !Number.isFinite(Date.parse(row.measured_at))) return null;
  if (row.sensor_key === 'dht22.temperature' && row.value_int >= -400 && row.value_int <= 800) return row.value_int / 10;
  if (row.sensor_key === 'scd41.co2' && row.value_int >= 1 && row.value_int <= 65535) return row.value_int;
  return null;
}

export function readingState(row, now = Date.now()) {
  if (row?.availability === 'not_configured') return 'not configured';
  if (row?.availability === 'waiting') return 'waiting';
  if (measurement(row) === null) return 'unavailable';
  const age = now - Date.parse(row.measured_at);
  if (age < 0 || age > 15000 || row.availability === 'stale') return 'stale';
  return row.availability === 'available' ? 'available' : 'unavailable';
}
