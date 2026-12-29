import { Connection, WorkflowClient } from '@temporalio/client';

export const TASK_QUEUE = 'hotel-rate-comparator';

let clientPromise: Promise<WorkflowClient> | null = null;

export function getTemporalClient(): Promise<WorkflowClient> {
  if (!clientPromise) {
    clientPromise = (async () => {
      const connection = await Connection.connect({
        address: process.env.TEMPORAL_ADDRESS ?? 'localhost:7233',
      });
      return new WorkflowClient({
        connection,
        namespace: process.env.TEMPORAL_NAMESPACE ?? 'default',
      });
    })();
  }
  return clientPromise;
}
