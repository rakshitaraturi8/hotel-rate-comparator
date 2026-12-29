import { proxyActivities, CancellationScope, isCancellation, ApplicationFailure } from '@temporalio/workflow';
import type * as activities from './activities';
import type { Hotel, HotelRateResult, SearchHotelsParams, Supplier } from './types';

const { fetchSupplierA, fetchSupplierB } = proxyActivities<typeof activities>({
  startToCloseTimeout: '10s',
  // Activities heartbeat every 1s (see activities.ts); this lets Temporal
  // detect promptly both a cancellation request and a truly stalled worker.
  heartbeatTimeout: '5s',
  retry: {
    initialInterval: '500ms',
    backoffCoefficient: 2,
    maximumAttempts: 3,
  },
});

/** Per-supplier budget: if a supplier hasn't responded within this window, cancel it and proceed with the other. */
const SUPPLIER_TIMEOUT_MS = 5000;

interface SupplierOutcome {
  supplier: Supplier;
  status: 'fulfilled' | 'rejected';
  hotels: Hotel[];
  error?: string;
}

/**
 * Calls a supplier activity with a per-supplier timeout: if it doesn't
 * resolve in `ms`, `CancellationScope.withTimeout` cancels it (which aborts
 * the in-flight HTTP call on the worker). That cancellation looks identical
 * (an `ActivityFailure` wrapping `CancelledFailure`) to what happens if the
 * *whole workflow* gets cancelled, since this scope also inherits ambient
 * cancellation from its parent. `isWorkflowCancelled` distinguishes the two:
 * only a genuine workflow-level cancellation should propagate and stop the
 * workflow; a local timeout should just be treated as a failed supplier.
 */
async function callSupplier(
  supplier: Supplier,
  fn: () => Promise<Hotel[]>,
  isWorkflowCancelled: () => boolean,
): Promise<SupplierOutcome> {
  try {
    const hotels = await CancellationScope.withTimeout(SUPPLIER_TIMEOUT_MS, fn);
    return { supplier, status: 'fulfilled', hotels };
  } catch (err) {
    if (isCancellation(err) && isWorkflowCancelled()) {
      throw err;
    }
    return {
      supplier,
      status: 'rejected',
      hotels: [],
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

function cheapest(hotels: Hotel[]): Hotel | undefined {
  return hotels.reduce<Hotel | undefined>((best, hotel) => (!best || hotel.price < best.price ? hotel : best), undefined);
}

function toResult(hotel: Hotel, supplier: Supplier): HotelRateResult {
  return { hotelId: hotel.hotelId, name: hotel.name, price: hotel.price, supplier };
}

export function pickBestRate(outcomeA: SupplierOutcome, outcomeB: SupplierOutcome): HotelRateResult {
  if (outcomeA.status === 'rejected' && outcomeB.status === 'rejected') {
    throw ApplicationFailure.create({
      message: `Both suppliers failed. A: ${outcomeA.error}. B: ${outcomeB.error}.`,
      type: 'BothSuppliersFailed',
    });
  }

  const bestA = cheapest(outcomeA.hotels);
  const bestB = cheapest(outcomeB.hotels);

  if (!bestA && !bestB) {
    throw ApplicationFailure.create({ message: 'No hotels found', type: 'NoHotelsFound' });
  }
  if (bestA && !bestB) return toResult(bestA, 'A');
  if (!bestA && bestB) return toResult(bestB, 'B');

  // Both suppliers returned results: cheapest wins; ties go to Supplier A deterministically.
  return bestA!.price <= bestB!.price ? toResult(bestA!, 'A') : toResult(bestB!, 'B');
}

export async function searchHotelsWorkflow(params: SearchHotelsParams): Promise<HotelRateResult> {
  let workflowCancelled = false;
  // Fire-and-forget: tracks whether *this* workflow execution was cancelled
  // (as opposed to one of our own per-supplier timeout scopes cancelling itself).
  CancellationScope.current().cancelRequested.catch(() => {
    workflowCancelled = true;
  });
  const isWorkflowCancelled = () => workflowCancelled;

  const [outcomeA, outcomeB] = await Promise.all([
    callSupplier('A', () => fetchSupplierA(params), isWorkflowCancelled),
    callSupplier('B', () => fetchSupplierB(params), isWorkflowCancelled),
  ]);

  return pickBestRate(outcomeA, outcomeB);
}
