import nock from 'nock';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { MockActivityEnvironment } from '@temporalio/testing';
import { fetchSupplierA, fetchSupplierB } from '../src/activities';
import type { SearchHotelsParams } from '../src/types';

const params: SearchHotelsParams = { city: 'Paris', checkInDate: '2026-01-01', checkOutDate: '2026-01-05' };

describe('activities', () => {
  let env: MockActivityEnvironment;

  beforeEach(() => {
    env = new MockActivityEnvironment();
    nock.cleanAll();
  });

  afterAll(() => {
    nock.restore();
  });

  test('fetchSupplierA returns the hotel list from the HTTP response', async () => {
    const hotels = [{ hotelId: 'h1', name: 'Test Hotel', price: 100 }];
    nock('http://localhost:4000').get('/supplierA/hotels').query(true).reply(200, hotels);

    const result = await env.run(fetchSupplierA, params);
    expect(result).toEqual(hotels);
  });

  test('fetchSupplierB throws when the supplier returns a server error', async () => {
    nock('http://localhost:4000').get('/supplierB/hotels').query(true).reply(500, { error: 'boom' });

    await expect(env.run(fetchSupplierB, params)).rejects.toThrow();
  });

  test('fetchSupplierA returns an empty list when the supplier has no hotels', async () => {
    nock('http://localhost:4000').get('/supplierA/hotels').query(true).reply(200, []);

    const result = await env.run(fetchSupplierA, params);
    expect(result).toEqual([]);
  });

  test('aborts the in-flight HTTP request when the activity is cancelled', async () => {
    // A real server is used here (instead of nock) so the abort tears down an
    // actual socket cleanly, matching production behavior. The server never
    // responds within the test's lifetime, so a passing test proves the
    // request promise settled because of the cancellation signal, not a reply.
    const server = http.createServer(() => {
      /* intentionally never responds */
    });
    await new Promise<void>((resolve) => server.listen(0, resolve));
    const { port } = server.address() as AddressInfo;
    const originalBaseUrl = process.env.SUPPLIER_BASE_URL;
    process.env.SUPPLIER_BASE_URL = `http://localhost:${port}`;

    try {
      const promise = env.run(fetchSupplierA, params);
      await new Promise((resolve) => setTimeout(resolve, 50));
      env.cancel();

      await expect(promise).rejects.toThrow();
    } finally {
      process.env.SUPPLIER_BASE_URL = originalBaseUrl;
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    }
  });
});
