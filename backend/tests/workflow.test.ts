import { TestWorkflowEnvironment } from '@temporalio/testing';
import { Worker } from '@temporalio/worker';
import { Context } from '@temporalio/activity';
import { WorkflowFailedError } from '@temporalio/client';
import { ApplicationFailure, CancelledFailure } from '@temporalio/common';
import type { Hotel, SearchHotelsParams } from '../src/types';

const TASK_QUEUE = 'test-hotel-rate-comparator';

let testEnv: TestWorkflowEnvironment;

beforeAll(async () => {
  testEnv = await TestWorkflowEnvironment.createLocal();
}, 60000);

afterAll(async () => {
  await testEnv?.teardown();
});

const params: SearchHotelsParams = { city: 'Paris', checkInDate: '2026-01-01', checkOutDate: '2026-01-05' };

const hotelA: Hotel = { hotelId: 'a1', name: 'Hotel A', price: 100 };
const hotelB: Hotel = { hotelId: 'b1', name: 'Hotel B', price: 90 };

function delay(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * A mock "slow supplier" activity that, like the real activities, heartbeats
 * periodically so Temporal can deliver a cancellation request promptly
 * (Temporal only notifies an activity of cancellation in response to a
 * heartbeat) instead of only via the activity's startToCloseTimeout.
 */
function cancellableDelay(ms: number): () => Promise<never> {
  return async () => {
    const ctx = Context.current();
    const heartbeatInterval = setInterval(() => ctx.heartbeat(), 500);
    try {
      await Promise.race([delay(ms), ctx.cancelled]);
      throw new Error('cancellableDelay resolved without being cancelled');
    } finally {
      clearInterval(heartbeatInterval);
    }
  };
}

async function expectApplicationFailure(promise: Promise<unknown>, expectedType: string) {
  expect.assertions(3);
  try {
    await promise;
  } catch (err) {
    expect(err).toBeInstanceOf(WorkflowFailedError);
    const cause = (err as WorkflowFailedError).cause;
    expect(cause).toBeInstanceOf(ApplicationFailure);
    expect((cause as ApplicationFailure).type).toBe(expectedType);
  }
}

async function expectCancelledFailure(promise: Promise<unknown>) {
  expect.assertions(2);
  try {
    await promise;
  } catch (err) {
    expect(err).toBeInstanceOf(WorkflowFailedError);
    expect((err as WorkflowFailedError).cause).toBeInstanceOf(CancelledFailure);
  }
}

/** Runs the workflow against a worker built with the given mock activities. */
async function runWorkflow(mockActivities: Record<string, (...args: any[]) => Promise<any>>) {
  const worker = await Worker.create({
    connection: testEnv.nativeConnection,
    taskQueue: TASK_QUEUE,
    workflowsPath: require.resolve('../src/workflows'),
    activities: mockActivities,
  });

  return worker.runUntil(
    testEnv.client.workflow.execute('searchHotelsWorkflow', {
      taskQueue: TASK_QUEUE,
      workflowId: `wf-${Date.now()}-${Math.random()}`,
      args: [params],
    }),
  );
}

describe('searchHotelsWorkflow - basic scenarios', () => {
  test('Supplier A cheaper -> returns A result', async () => {
    const result = await runWorkflow({
      fetchSupplierA: async () => [hotelA],
      fetchSupplierB: async () => [{ ...hotelB, price: 200 }],
    });
    expect(result).toEqual({ ...hotelA, supplier: 'A' });
  });

  test('Supplier B cheaper -> returns B result', async () => {
    const result = await runWorkflow({
      fetchSupplierA: async () => [{ ...hotelA, price: 200 }],
      fetchSupplierB: async () => [hotelB],
    });
    expect(result).toEqual({ ...hotelB, supplier: 'B' });
  });

  test('Both return same rate -> deterministically picks Supplier A', async () => {
    const samePrice = 100;
    const result = await runWorkflow({
      fetchSupplierA: async () => [{ ...hotelA, price: samePrice }],
      fetchSupplierB: async () => [{ ...hotelB, price: samePrice }],
    });
    expect(result.supplier).toBe('A');
    expect(result.price).toBe(samePrice);
  });

  test('Supplier A fails, B succeeds -> returns B result', async () => {
    const result = await runWorkflow({
      fetchSupplierA: async () => {
        throw new Error('Supplier A down');
      },
      fetchSupplierB: async () => [hotelB],
    });
    expect(result).toEqual({ ...hotelB, supplier: 'B' });
  });

  test('Both suppliers fail -> workflow fails with BothSuppliersFailed', async () => {
    await expectApplicationFailure(
      runWorkflow({
        fetchSupplierA: async () => {
          throw new Error('A down');
        },
        fetchSupplierB: async () => {
          throw new Error('B down');
        },
      }),
      'BothSuppliersFailed',
    );
  });

  test('One supplier returns empty -> uses the available result', async () => {
    const result = await runWorkflow({
      fetchSupplierA: async () => [],
      fetchSupplierB: async () => [hotelB],
    });
    expect(result).toEqual({ ...hotelB, supplier: 'B' });
  });

  test('Both suppliers return empty -> "No hotels found" error', async () => {
    await expectApplicationFailure(
      runWorkflow({
        fetchSupplierA: async () => [],
        fetchSupplierB: async () => [],
      }),
      'NoHotelsFound',
    );
  });
});

describe('searchHotelsWorkflow - advanced scenarios', () => {
  test('One supplier takes >5s -> slow one is cancelled, workflow proceeds with the fast result', async () => {
    const result = await runWorkflow({
      fetchSupplierA: async () => [hotelA],
      fetchSupplierB: cancellableDelay(60000), // far longer than the workflow's 5s per-supplier budget
    });
    expect(result).toEqual({ ...hotelA, supplier: 'A' });
  }, 20000);

  test('Supplier A fails twice before succeeding -> still succeeds within retry policy', async () => {
    let attempts = 0;
    const result = await runWorkflow({
      fetchSupplierA: async () => {
        attempts += 1;
        if (attempts <= 2) {
          throw new Error(`transient failure ${attempts}`);
        }
        return [hotelA];
      },
      fetchSupplierB: async () => [{ ...hotelB, price: 999 }],
    });
    expect(attempts).toBe(3);
    expect(result).toEqual({ ...hotelA, supplier: 'A' });
  });

  test('Cancelling the workflow mid-way stops it gracefully', async () => {
    const worker = await Worker.create({
      connection: testEnv.nativeConnection,
      taskQueue: TASK_QUEUE,
      workflowsPath: require.resolve('../src/workflows'),
      activities: {
        fetchSupplierA: cancellableDelay(60000),
        fetchSupplierB: cancellableDelay(60000),
      },
    });

    await worker.runUntil(async () => {
      const handle = await testEnv.client.workflow.start('searchHotelsWorkflow', {
        taskQueue: TASK_QUEUE,
        workflowId: `wf-cancel-${Date.now()}`,
        args: [params],
      });

      await delay(200);
      await handle.cancel();

      await expectCancelledFailure(handle.result());
    });
  }, 20000);
});
