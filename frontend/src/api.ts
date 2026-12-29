import type { HotelRateResult, SearchFormValues } from './types';

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL ?? '';

export async function searchHotels(values: SearchFormValues, signal?: AbortSignal): Promise<HotelRateResult> {
  const response = await fetch(`${API_BASE_URL}/api/search-hotels`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(values),
    signal,
  });

  const data = await response.json().catch(() => null);

  if (!response.ok) {
    const message = (data && typeof data === 'object' && 'error' in data && typeof data.error === 'string')
      ? data.error
      : `Search failed with status ${response.status}`;
    throw new Error(message);
  }

  return data as HotelRateResult;
}
