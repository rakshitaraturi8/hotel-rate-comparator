import express from 'express';
import cors from 'cors';
import { randomUUID } from 'crypto';
import { WorkflowFailedError } from '@temporalio/client';
import { ApplicationFailure } from '@temporalio/common';
import { getTemporalClient, TASK_QUEUE } from './temporalClient';
import { searchHotelsWorkflow } from './workflows';
import { supplierARouter, supplierBRouter } from './suppliers';
import type { SearchHotelsParams } from './types';

const app = express();
const PORT = Number(process.env.PORT ?? 4000);

app.use(cors());
app.use(express.json());

app.use('/supplierA', supplierARouter);
app.use('/supplierB', supplierBRouter);

function extractError(err: unknown): { status: number; message: string } {
  if (err instanceof WorkflowFailedError) {
    const cause = err.cause;
    if (cause instanceof ApplicationFailure) {
      const status = cause.type === 'NoHotelsFound' ? 404 : 502;
      return { status, message: cause.message ?? 'Workflow failed' };
    }
    return { status: 502, message: err.message };
  }
  return { status: 500, message: err instanceof Error ? err.message : 'Unknown error' };
}

app.post('/api/search-hotels', async (req, res) => {
  const { city, checkInDate, checkOutDate } = (req.body ?? {}) as Partial<SearchHotelsParams>;

  if (!city || !checkInDate || !checkOutDate) {
    res.status(400).json({ error: 'city, checkInDate and checkOutDate are required' });
    return;
  }

  let handle;
  try {
    const client = await getTemporalClient();
    handle = await client.start(searchHotelsWorkflow, {
      taskQueue: TASK_QUEUE,
      workflowId: `search-hotels-${randomUUID()}`,
      args: [{ city, checkInDate, checkOutDate }],
    });
  } catch (err) {
    res.status(503).json({ error: 'Unable to reach Temporal server. Is the Temporal server/worker running?' });
    return;
  }

  let clientDisconnected = false;
  const onClose = () => {
    clientDisconnected = true;
    handle!.cancel().catch(() => {
      /* workflow may have already completed */
    });
  };
  res.on('close', onClose);

  try {
    const result = await handle.result();
    res.removeListener('close', onClose);
    if (!res.headersSent) {
      res.json(result);
    }
  } catch (err) {
    res.removeListener('close', onClose);
    if (res.headersSent || clientDisconnected) {
      return;
    }
    const { status, message } = extractError(err);
    res.status(status).json({ error: message });
  }
});

app.get('/health', (_req, res) => {
  res.json({ ok: true });
});

app.listen(PORT, () => {
  console.log(`API server listening on http://localhost:${PORT}`);
});
