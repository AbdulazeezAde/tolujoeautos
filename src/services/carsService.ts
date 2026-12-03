import {
  collection,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  orderBy,
  query,
  setDoc,
  updateDoc,
  deleteDoc,
  serverTimestamp,
  type Unsubscribe,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import type { Car, CarFormInput, CarStatus, FuelType, TransmissionType } from '../types';

const VALID_TRANSMISSIONS: TransmissionType[] = ['Automatic', 'Manual', 'PDK Automatic'];
const VALID_FUELS: FuelType[] = ['Petrol', 'Diesel', 'Electric', 'Hybrid'];
const VALID_STATUSES: CarStatus[] = ['available', 'sold'];

function sanitizeImageUrl(url: string): string | null {
  const trimmed = url.trim();
  if (!trimmed || trimmed.length > 1000) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return trimmed;
  } catch {
    return null;
  }
}

export function sanitizeCarInput(input: CarFormInput, uid: string) {
  const cleanTitle = input.title.trim().slice(0, 160);
  const cleanMake = (input.make || cleanTitle.split(' ')[0] || 'Other').trim().slice(0, 80);
  const cleanModel = (input.model || cleanTitle.slice(cleanMake.length).trim() || cleanTitle)
    .trim()
    .slice(0, 80);
  const cleanYear = input.year.trim().slice(0, 10);
  const cleanPrice = input.price.trim().slice(0, 40);
  const cleanMileage = input.mileage.trim().slice(0, 50);
  const cleanEngine = (input.engine || '').trim().slice(0, 80);
  const cleanDescription = (input.description || '').trim().slice(0, 4000);

  const transmission = VALID_TRANSMISSIONS.includes(input.transmission)
    ? input.transmission
    : 'Automatic';
  const fuel = VALID_FUELS.includes(input.fuel) ? input.fuel : 'Petrol';
  const status = VALID_STATUSES.includes(input.status) ? input.status : 'available';

  const cleanImages = input.images
    .map(sanitizeImageUrl)
    .filter((u): u is string => u !== null)
    .slice(0, 20);

  const displayOrder =
    typeof input.displayOrder === 'number' && Number.isFinite(input.displayOrder)
      ? Math.max(0, Math.min(100000, Math.round(input.displayOrder)))
      : 0;

  if (cleanTitle.length < 2) {
    throw new Error('Vehicle title must be at least 2 characters.');
  }
  if (!cleanYear || cleanYear.length < 4) {
    throw new Error('Please enter a valid 4-digit year.');
  }
  if (!cleanPrice) {
    throw new Error('Please enter a price.');
  }
  if (!cleanMileage) {
    throw new Error('Please enter the mileage.');
  }

  return {
    title: cleanTitle,
    make: cleanMake,
    model: cleanModel,
    year: cleanYear,
    price: cleanPrice,
    mileage: cleanMileage,
    transmission,
    fuel,
    engine: cleanEngine,
    description: cleanDescription,
    images: cleanImages,
    status,
    displayOrder,
    updatedBy: uid.slice(0, 128),
  };
}

async function fetchFallbackCars(): Promise<Car[]> {
  try {
    const response = await fetch('/cars.json?v=' + Date.now());
    if (!response.ok) return [];
    const data = (await response.json()) as { cars?: Array<Record<string, unknown>> };
    return (data.cars || []).map((c, idx) => ({
      id: String(c.id ?? idx + 1),
      title: String(c.title || ''),
      make: String(c.make || ''),
      model: String(c.model || ''),
      price: String(c.price || ''),
      year: String(c.year || ''),
      mileage: String(c.mileage || ''),
      transmission: String(c.transmission || 'Automatic'),
      fuel: String(c.fuel || 'Petrol'),
      engine: String(c.engine || ''),
      description: String(c.description || ''),
      images: Array.isArray(c.images) ? c.images.map(String) : [],
      status: c.status === 'sold' ? 'sold' : 'available',
      displayOrder: idx + 1,
    }));
  } catch {
    return [];
  }
}

export function subscribeToCars(
  onUpdate: (cars: Car[]) => void,
  onError?: (error: Error) => void
): Unsubscribe {
  const carsQuery = query(collection(db, 'cars'), orderBy('displayOrder', 'asc'));

  return onSnapshot(
    carsQuery,
    async (snapshot) => {
      if (!snapshot.empty) {
        const list: Car[] = snapshot.docs.map((docSnap) => {
          const data = docSnap.data();
          return {
            id: docSnap.id,
            title: String(data.title || ''),
            make: String(data.make || ''),
            model: String(data.model || ''),
            price: String(data.price || ''),
            year: String(data.year || ''),
            mileage: String(data.mileage || ''),
            transmission: String(data.transmission || 'Automatic'),
            fuel: String(data.fuel || 'Petrol'),
            engine: String(data.engine || ''),
            description: String(data.description || ''),
            images: Array.isArray(data.images) ? data.images.map(String) : [],
            status: data.status === 'sold' ? 'sold' : 'available',
            displayOrder: typeof data.displayOrder === 'number' ? data.displayOrder : 0,
            createdAt: data.createdAt,
            updatedAt: data.updatedAt,
            updatedBy: typeof data.updatedBy === 'string' ? data.updatedBy : undefined,
          };
        });
        onUpdate(list);
        return;
      }

      // Check if inventory was explicitly seeded (and later emptied) vs brand new database
      try {
        const metaSnap = await getDoc(doc(db, 'settings', 'inventory'));
        if (metaSnap.exists() && metaSnap.data().seeded === true) {
          onUpdate([]);
          return;
        }
      } catch {
        // Fall back to starter JSON if metadata isn't set yet
      }

      const fallback = await fetchFallbackCars();
      onUpdate(fallback);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, 'cars');
      } catch (wrapped) {
        if (onError && wrapped instanceof Error) {
          onError(wrapped);
        }
      }
    }
  );
}

export async function getCarById(carId: string): Promise<Car | null> {
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(carId)) {
    return null;
  }
  const path = `cars/${carId}`;
  try {
    const snap = await getDoc(doc(db, 'cars', carId));
    if (snap.exists()) {
      const data = snap.data();
      return {
        id: snap.id,
        title: String(data.title || ''),
        make: String(data.make || ''),
        model: String(data.model || ''),
        price: String(data.price || ''),
        year: String(data.year || ''),
        mileage: String(data.mileage || ''),
        transmission: String(data.transmission || 'Automatic'),
        fuel: String(data.fuel || 'Petrol'),
        engine: String(data.engine || ''),
        description: String(data.description || ''),
        images: Array.isArray(data.images) ? data.images.map(String) : [],
        status: data.status === 'sold' ? 'sold' : 'available',
        displayOrder: typeof data.displayOrder === 'number' ? data.displayOrder : 0,
        createdAt: data.createdAt,
        updatedAt: data.updatedAt,
        updatedBy: typeof data.updatedBy === 'string' ? data.updatedBy : undefined,
      };
    }

    const metaSnap = await getDoc(doc(db, 'settings', 'inventory'));
    if (metaSnap.exists() && metaSnap.data().seeded === true) {
      return null;
    }

    const fallback = await fetchFallbackCars();
    return fallback.find((c) => c.id === carId) || null;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function seedInitialCarsIfNeeded(uid: string): Promise<boolean> {
  try {
    const metaRef = doc(db, 'settings', 'inventory');
    const metaSnap = await getDoc(metaRef);
    if (metaSnap.exists() && metaSnap.data().seeded === true) {
      return false;
    }

    const existingSnap = await getDocs(collection(db, 'cars'));
    if (!existingSnap.empty) {
      await setDoc(metaRef, {
        seeded: true,
        updatedAt: serverTimestamp(),
      });
      return false;
    }

    const starterCars = await fetchFallbackCars();
    for (let i = 0; i < starterCars.length; i++) {
      const car = starterCars[i];
      const safeId = String(car.id).replace(/[^a-zA-Z0-9_-]/g, '') || `car-${i + 1}`;
      const payload = sanitizeCarInput(
        {
          title: car.title,
          make: car.make || car.title.split(' ')[0] || 'Other',
          model: car.model || car.title,
          year: car.year,
          price: car.price,
          mileage: car.mileage,
          transmission: VALID_TRANSMISSIONS.includes(car.transmission as TransmissionType)
            ? (car.transmission as TransmissionType)
            : 'Automatic',
          fuel: VALID_FUELS.includes(car.fuel as FuelType)
            ? (car.fuel as FuelType)
            : 'Petrol',
          engine: car.engine || '',
          description: car.description || '',
          images: car.images || [],
          status: car.status === 'sold' ? 'sold' : 'available',
          displayOrder: i + 1,
        },
        uid
      );

      await setDoc(doc(db, 'cars', safeId), {
        ...payload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    await setDoc(metaRef, {
      seeded: true,
      updatedAt: serverTimestamp(),
    });
    return true;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'cars');
  }
}

export async function createCar(input: CarFormInput, uid: string): Promise<string> {
  const carId = `car-${Date.now()}`;
  const path = `cars/${carId}`;
  const payload = sanitizeCarInput(input, uid);

  try {
    await setDoc(doc(db, 'cars', carId), {
      ...payload,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    await setDoc(doc(db, 'settings', 'inventory'), {
      seeded: true,
      updatedAt: serverTimestamp(),
    });
    return carId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateCar(carId: string, input: CarFormInput, uid: string): Promise<void> {
  const path = `cars/${carId}`;
  const payload = sanitizeCarInput(input, uid);

  try {
    await updateDoc(doc(db, 'cars', carId), {
      ...payload,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function updateCarImages(carId: string, images: string[], uid: string): Promise<void> {
  const path = `cars/${carId}`;
  const cleanImages = images
    .map(sanitizeImageUrl)
    .filter((u): u is string => u !== null)
    .slice(0, 20);

  try {
    await updateDoc(doc(db, 'cars', carId), {
      images: cleanImages,
      updatedAt: serverTimestamp(),
      updatedBy: uid.slice(0, 128),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function updateCarStatus(carId: string, status: CarStatus, uid: string): Promise<void> {
  const path = `cars/${carId}`;
  try {
    await updateDoc(doc(db, 'cars', carId), {
      status,
      updatedAt: serverTimestamp(),
      updatedBy: uid.slice(0, 128),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteCarDocument(carId: string): Promise<void> {
  const path = `cars/${carId}`;
  try {
    await deleteDoc(doc(db, 'cars', carId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

async function parseApiJson<T>(response: Response): Promise<T> {
  const contentType = response.headers.get('content-type') || '';
  if (!contentType.includes('application/json')) {
    if (response.status === 413) {
      throw new Error('Image file is too large for the upload server (try under 5 MB).');
    }
    throw new Error(
      'Image upload API is not reachable on this server yet. Redeploy with Netlify Functions enabled or run the Node backend.'
    );
  }
  return (await response.json()) as T;
}

export async function uploadImageToBackend(file: File, idToken: string): Promise<string> {
  const formData = new FormData();
  formData.append('image', file);

  const response = await fetch('/api/images/upload', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${idToken}`,
    },
    body: formData,
  });

  const data = await parseApiJson<{ url?: string; error?: string }>(response);
  if (!response.ok || !data.url) {
    throw new Error(data.error || 'Failed to upload image.');
  }
  return data.url;
}

export async function deleteImageFromBackend(imageUrl: string, idToken: string): Promise<void> {
  const response = await fetch('/api/images/delete', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({ imageUrl }),
  });

  if (!response.ok) {
    const data = await parseApiJson<{ error?: string }>(response);
    throw new Error(data.error || 'Failed to delete image.');
  }
}

export async function getCloudinaryStatus(idToken: string): Promise<{ configured: boolean }> {
  const response = await fetch('/api/cloudinary/status', {
    headers: {
      Authorization: `Bearer ${idToken}`,
    },
  });

  if (!response.ok) {
    const contentType = response.headers.get('content-type') || '';
    if (contentType.includes('application/json')) {
      const errData = (await response.json()) as { error?: string };
      throw new Error(errData.error || `Upload API returned HTTP ${response.status}.`);
    }
    throw new Error(`Upload API returned HTTP ${response.status}. Please check Netlify function logs.`);
  }
  return parseApiJson<{ configured: boolean }>(response);
}
