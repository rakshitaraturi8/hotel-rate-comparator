import { Router } from 'express';
import type { Hotel, Supplier } from './types';

/**
 * Mock supplier APIs. Behavior is driven by magic tokens in the `city` query
 * param so integration tests and manual testing can trigger specific
 * scenarios deterministically (delays, timeouts, empty responses, errors,
 * transient failures that succeed after N attempts).
 */

const BASE_HOTELS: Hotel[] = [
  { hotelId: 'h1', name: 'Grand Palace', price: 120 },
  { hotelId: 'h2', name: 'City Inn', price: 95 },
  { hotelId: 'h3', name: 'Harbor View', price: 150 },
];

function hotelsForCity(city: string, priceOffset: number): Hotel[] {
  return BASE_HOTELS.map((hotel, index) => ({
    ...hotel,
    hotelId: `${hotel.hotelId}-${city}`,
    price: hotel.price + priceOffset + index,
  }));
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * A token like "SLOW" applies to both suppliers by default. Suffixing it
 * with a supplier letter (e.g. "SLOW_A") scopes it to just that supplier, so
 * a single request can exercise "one supplier is slow, the other is fine".
 */
function tokenAppliesToSupplier(scenario: string, token: string, supplier: Supplier): boolean {
  if (scenario.includes(`${token}_${supplier === 'A' ? 'B' : 'A'}`)) {
    return false;
  }
  return scenario.includes(token);
}

// Tracks attempt counts for the FAIL_<SUPPLIER>_TWICE scenario, keyed by
// "<supplier>:<city>" so each city/supplier combination gets its own counter.
const attemptCounts = new Map<string, number>();

function buildSupplierRouter(supplier: Supplier, priceOffset: number): Router {
  const router = Router();

  router.get('/hotels', async (req, res) => {
    const city = String(req.query.city ?? '').trim();
    const scenario = city.toUpperCase();

    if (tokenAppliesToSupplier(scenario, 'ERROR', supplier)) {
      return res.status(500).json({ error: `Supplier ${supplier} internal error` });
    }

    if (tokenAppliesToSupplier(scenario, 'EMPTY', supplier)) {
      return res.json([]);
    }

    if (tokenAppliesToSupplier(scenario, 'TIMEOUT', supplier)) {
      // Long enough that any reasonable activity/HTTP timeout fires first.
      await delay(30000);
      return res.json(hotelsForCity(city, priceOffset));
    }

    if (tokenAppliesToSupplier(scenario, 'SLOW', supplier)) {
      // Longer than the workflow's per-supplier timeout (5s) but still responds.
      await delay(7000);
      return res.json(hotelsForCity(city, priceOffset));
    }

    const failTwiceToken = `FAIL_${supplier}_TWICE`;
    if (scenario.includes(failTwiceToken)) {
      const key = `${supplier}:${city}`;
      const attempt = (attemptCounts.get(key) ?? 0) + 1;
      attemptCounts.set(key, attempt);
      if (attempt <= 2) {
        return res.status(503).json({ error: `Supplier ${supplier} transient failure (attempt ${attempt})` });
      }
      return res.json(hotelsForCity(city, priceOffset));
    }

    // Both suppliers normally differ by priceOffset (B is $10 cheaper); this
    // token makes both return identical prices, to exercise the tie-break.
    const effectiveOffset = scenario.includes('TIE') ? 0 : priceOffset;

    // Default: small random jitter to simulate realistic network latency.
    await delay(Math.floor(Math.random() * 300));
    return res.json(hotelsForCity(city, effectiveOffset));
  });

  return router;
}

export function resetSupplierSimulationState(): void {
  attemptCounts.clear();
}

export const supplierARouter = buildSupplierRouter('A', 0);
export const supplierBRouter = buildSupplierRouter('B', -10);
