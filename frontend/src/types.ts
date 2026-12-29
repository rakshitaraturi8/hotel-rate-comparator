export interface SearchFormValues {
  city: string;
  checkInDate: string;
  checkOutDate: string;
}

export type Supplier = 'A' | 'B';

export interface HotelRateResult {
  hotelId: string;
  name: string;
  price: number;
  supplier: Supplier;
}
