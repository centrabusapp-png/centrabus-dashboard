import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import CabinEnvironment from './CabinEnvironment';

const mockLatest = jest.fn();
const mockHistory = jest.fn();
jest.mock('../supabase', () => ({ supabase: { auth: { getSession: jest.fn() } } }));
jest.mock('../config/backendConfig', () => ({ BACKEND_CONFIG: { origin: 'https://example.test' } }));
jest.mock('./environmentService', () => ({
  ...jest.requireActual('./environmentService'),
  createEnvironmentService: () => ({ latest: (...args) => mockLatest(...args), history: (...args) => mockHistory(...args) }),
}));

const at = () => new Date().toISOString();
const readings = () => [
  { sensor_key: 'dht22.temperature', acquisition_status: 'success', value_int: 305, measured_at: at(), availability: 'available' },
  { sensor_key: 'scd41.co2', acquisition_status: 'failed', value_int: null, measured_at: null, availability: 'unavailable' },
];

beforeEach(() => { jest.clearAllMocks(); });

test('renders real values separately from failed readings and loads scoped history on demand', async () => {
  mockLatest.mockResolvedValue({ configured: true, readings: readings() });
  mockHistory.mockResolvedValue({ rows: [], next_cursor: null });
  render(<CabinEnvironment busId="bus_1" />);
  expect(await screen.findByText('30.5 °C')).toBeInTheDocument();
  expect(screen.getByText('unavailable · unverified')).toBeInTheDocument();
  expect(screen.queryByText(/720 ppm/)).not.toBeInTheDocument();
  expect(mockHistory).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'View history' }));
  expect(await screen.findAllByText('No successful measurements in this window.')).toHaveLength(2);
  expect(mockHistory).toHaveBeenCalledWith('bus_1', 'scd41.co2', expect.any(String), expect.any(String), null, expect.any(AbortSignal));
});

test('no-device and failed API states do not display cached readings', async () => {
  mockLatest.mockResolvedValueOnce({ configured: false, readings: [] }).mockRejectedValueOnce(new Error('unauthorized'));
  const { rerender } = render(<CabinEnvironment key="a" busId="bus_1" />);
  expect(await screen.findByText('No environmental device configured for this bus.')).toBeInTheDocument();
  rerender(<CabinEnvironment key="b" busId="bus_2" />);
  await waitFor(() => expect(screen.getByText('Environment API unavailable or access denied.')).toBeInTheDocument());
  expect(screen.queryByText('30.5 °C')).not.toBeInTheDocument();
});
