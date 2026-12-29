import axios from 'axios';
import { Context } from '@temporalio/activity';
import type { Hotel, SearchHotelsParams } from './types';

function supplierBaseUrl(): string {
  return process.env.SUPPLIER_BASE_URL ?? 'http://localhost:4000';
}

async function fetchFromSupplier(path: string, params: SearchHotelsParams): Promise<Hotel[]> {
  const controller = new AbortController();
  const ctx = Context.current();
  const onCancel = () => controller.abort();
  ctx.cancellationSignal.addEventListener('abort', onCancel);

  // Temporal only delivers a cancellation request to this activity in
  // response to a heartbeat; without heartbeating, cancellation would only
  // be noticed once the activity hits its startToCloseTimeout. Heartbeating
  // periodically lets a cancelled call (e.g. the workflow's per-supplier
  // timeout) abort the in-flight HTTP request promptly instead.
  const heartbeatInterval = setInterval(() => ctx.heartbeat(), 1000);

  try {
    const response = await axios.get<Hotel[]>(`${supplierBaseUrl()}${path}`, {
      params: {
        city: params.city,
        checkInDate: params.checkInDate,
        checkOutDate: params.checkOutDate,
      },
      signal: controller.signal,
    });
    return response.data;
  } finally {
    clearInterval(heartbeatInterval);
    ctx.cancellationSignal.removeEventListener('abort', onCancel);
  }
}

export async function fetchSupplierA(params: SearchHotelsParams): Promise<Hotel[]> {
  return fetchFromSupplier('/supplierA/hotels', params);
}

export async function fetchSupplierB(params: SearchHotelsParams): Promise<Hotel[]> {
  return fetchFromSupplier('/supplierB/hotels', params);
}
