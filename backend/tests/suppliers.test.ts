import express from 'express';
import request from 'supertest';
import { supplierARouter, supplierBRouter, resetSupplierSimulationState } from '../src/suppliers';

const app = express();
app.use('/supplierA', supplierARouter);
app.use('/supplierB', supplierBRouter);

beforeEach(() => {
  resetSupplierSimulationState();
});

describe('mock supplier APIs', () => {
  test('returns a hotel list for a normal city', async () => {
    const res = await request(app).get('/supplierA/hotels').query({ city: 'Paris' });
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body)).toBe(true);
    expect(res.body.length).toBeGreaterThan(0);
    expect(res.body[0]).toMatchObject({ hotelId: expect.any(String), name: expect.any(String), price: expect.any(Number) });
  });

  test('ERROR token simulates a server error', async () => {
    const res = await request(app).get('/supplierB/hotels').query({ city: 'ERROR_CITY' });
    expect(res.status).toBe(500);
  });

  test('EMPTY token simulates an empty response', async () => {
    const res = await request(app).get('/supplierA/hotels').query({ city: 'EMPTY_CITY' });
    expect(res.status).toBe(200);
    expect(res.body).toEqual([]);
  });

  test('FAIL_A_TWICE token fails twice then succeeds on the third request', async () => {
    const first = await request(app).get('/supplierA/hotels').query({ city: 'FAIL_A_TWICE' });
    const second = await request(app).get('/supplierA/hotels').query({ city: 'FAIL_A_TWICE' });
    const third = await request(app).get('/supplierA/hotels').query({ city: 'FAIL_A_TWICE' });

    expect(first.status).toBe(503);
    expect(second.status).toBe(503);
    expect(third.status).toBe(200);
    expect(third.body.length).toBeGreaterThan(0);
  });
});
