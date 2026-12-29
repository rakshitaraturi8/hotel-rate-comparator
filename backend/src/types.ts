export interface SearchHotelsParams {
  city: string;
  checkInDate: string;
  checkOutDate: string;
}

export interface Hotel {
  hotelId: string;
  name: string;
  price: number;
}

export type Supplier = 'A' | 'B';

export interface HotelRateResult {
  hotelId: string;
  name: string;
  price: number;
  supplier: Supplier;
}
