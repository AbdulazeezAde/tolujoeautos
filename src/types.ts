export type TransmissionType = 'Automatic' | 'Manual' | 'PDK Automatic';
export type FuelType = 'Petrol' | 'Diesel' | 'Electric' | 'Hybrid';
export type CarStatus = 'available' | 'sold';

export interface Car {
  id: string;
  title: string;
  price: string;
  year: string;
  mileage: string;
  transmission: string;
  fuel: string;
  engine: string;
  description: string;
  images: string[];
  status: CarStatus;
  make?: string;
  model?: string;
  displayOrder?: number;
  createdAt?: unknown;
  updatedAt?: unknown;
  updatedBy?: string;
}

export interface CarFormInput {
  title: string;
  make: string;
  model: string;
  year: string;
  price: string;
  mileage: string;
  transmission: TransmissionType;
  fuel: FuelType;
  engine: string;
  description: string;
  images: string[];
  status: CarStatus;
  displayOrder: number;
}
