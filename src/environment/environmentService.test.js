import { createEnvironmentService, measurement, readingState } from './environmentService';

const at = '2026-12-19T12:00:00.000Z';
const now = Date.parse(at);
const temp = { sensor_key: 'dht22.temperature', bus_id: 'bus_1', acquisition_status: 'success',
  value_int: 305, measured_at: at, availability: 'available' };
const co2 = { ...temp, sensor_key: 'scd41.co2', value_int: 720 };
const session = async () => ({ data: { session: { access_token: 'synthetic-session' } } });

test('only fresh successful measurements become current values', () => {
  expect(measurement(temp)).toBe(30.5);
  expect(measurement(co2)).toBe(720);
  expect(readingState(temp, now)).toBe('available');
  expect(readingState(temp, now + 15001)).toBe('stale');
  expect(readingState(temp, now - 1)).toBe('stale');
  expect(readingState({ ...temp, availability: 'stale' }, now)).toBe('stale');
  expect(measurement({ ...temp, acquisition_status: 'failed' })).toBeNull();
  expect(measurement({ ...co2, value_int: null })).toBeNull();
  expect(measurement({ ...temp, measured_at: 'invalid' })).toBeNull();
  expect(readingState({ sensor_key: 'scd41.co2', availability: 'waiting' }, now)).toBe('waiting');
});

test('uses only the signed-in session and checks bus identity', async () => {
  const fetchImpl = jest.fn(async () => ({ ok: true, json: async () => ({ contract_version: 1,
    bus_id: 'bus_1', configured: true, readings: [temp, co2] }) }));
  const service = createEnvironmentService({ config: { origin: 'https://example.test' }, getSession: session, fetchImpl });
  await expect(service.latest('bus_1')).resolves.toMatchObject({ configured: true });
  expect(fetchImpl).toHaveBeenCalledWith('https://example.test/api/environment/v1/buses/bus_1/latest',
    expect.objectContaining({ headers: { Authorization: 'Bearer synthetic-session' }, redirect: 'error' }));
  await expect(service.latest('bus_2')).rejects.toThrow('invalid-response');
  const denied = createEnvironmentService({ config: { origin: 'https://example.test' }, getSession: async () => ({}), fetchImpl });
  await expect(denied.latest('bus_1')).rejects.toThrow('unauthorized');
  expect(fetchImpl).toHaveBeenCalledTimes(2);
});

test('history is scoped to the selected bus and sensor', async () => {
  const fetchImpl = jest.fn(async () => ({ ok: true, json: async () => ({ contract_version: 1,
    bus_id: 'bus_1', sensor_key: 'scd41.co2', rows: [co2], next_cursor: null }) }));
  const service = createEnvironmentService({ config: { origin: 'https://example.test' }, getSession: session, fetchImpl });
  await expect(service.history('bus_1', 'scd41.co2', at, at, null)).resolves.toMatchObject({ rows: [co2] });
  expect(fetchImpl.mock.calls[0][0]).toContain('sensor=scd41.co2');
  await expect(service.history('bus_2', 'scd41.co2', at, at, null)).rejects.toThrow('invalid-response');
});
