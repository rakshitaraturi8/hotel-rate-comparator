import { useState } from 'react';
import type { FormEvent } from 'react';
import { searchHotels } from './api';
import type { HotelRateResult, SearchFormValues } from './types';
import './App.css';

type Status = 'idle' | 'loading' | 'success' | 'error';

const initialValues: SearchFormValues = {
  city: '',
  checkInDate: '',
  checkOutDate: '',
};

function App() {
  const [values, setValues] = useState<SearchFormValues>(initialValues);
  const [status, setStatus] = useState<Status>('idle');
  const [result, setResult] = useState<HotelRateResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  function handleChange(field: keyof SearchFormValues) {
    return (event: React.ChangeEvent<HTMLInputElement>) => {
      setValues((prev) => ({ ...prev, [field]: event.target.value }));
    };
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setStatus('loading');
    setError(null);
    setResult(null);

    try {
      const hotel = await searchHotels(values);
      setResult(hotel);
      setStatus('success');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong');
      setStatus('error');
    }
  }

  const isLoading = status === 'loading';

  return (
    <main className="page">
      <h1>Hotel Rate Comparator</h1>
      <p className="subtitle">Search the cheapest rate across two suppliers, orchestrated with Temporal.</p>

      <form className="search-form" onSubmit={handleSubmit}>
        <label>
          City
          <input
            type="text"
            value={values.city}
            onChange={handleChange('city')}
            placeholder="e.g. Paris"
            required
          />
        </label>

        <label>
          Check-in date
          <input type="date" value={values.checkInDate} onChange={handleChange('checkInDate')} required />
        </label>

        <label>
          Check-out date
          <input type="date" value={values.checkOutDate} onChange={handleChange('checkOutDate')} required />
        </label>

        <button type="submit" disabled={isLoading}>
          {isLoading ? 'Searching…' : 'Search hotels'}
        </button>
      </form>

      <section className="results" aria-live="polite">
        {status === 'loading' && <p className="status status-loading">Searching suppliers for the best rate…</p>}

        {status === 'error' && error && (
          <p className="status status-error">Could not find a rate: {error}</p>
        )}

        {status === 'success' && result && (
          <div className="result-card">
            <h2>{result.name}</h2>
            <p className="price">${result.price.toFixed(2)}</p>
            <p className="supplier">Supplier {result.supplier}</p>
          </div>
        )}
      </section>
    </main>
  );
}

export default App;
