/**
 * Payload-First Security Test Specification for Tolujoe Autos Firestore Rules.
 * Validates that every "Dirty Dozen" adversarial payload violates rule invariants.
 */

export interface DirtyPayloadCase {
  name: string;
  auth: { uid: string; email: string; email_verified: boolean } | null;
  path: string;
  docId: string;
  operation: 'create' | 'update' | 'delete' | 'list' | 'get';
  payload?: Record<string, unknown>;
  expected: 'PERMISSION_DENIED';
}

const VALID_ID_REGEX = /^[a-zA-Z0-9_-]+$/;

export function isValidIdCheck(id: string): boolean {
  return typeof id === 'string' && id.length >= 1 && id.length <= 128 && VALID_ID_REGEX.test(id);
}

export function isValidCarPayloadCheck(data: Record<string, unknown>, authUid: string): boolean {
  const allowedKeys = [
    'title', 'make', 'model', 'year', 'price', 'mileage',
    'transmission', 'fuel', 'engine', 'description', 'images',
    'status', 'displayOrder', 'createdAt', 'updatedAt', 'updatedBy'
  ];
  const keys = Object.keys(data);
  if (!allowedKeys.every((k) => keys.includes(k)) || !keys.every((k) => allowedKeys.includes(k))) {
    return false;
  }
  if (typeof data.title !== 'string' || data.title.length < 2 || data.title.length > 160) return false;
  if (typeof data.description !== 'string' || data.description.length > 4000) return false;
  if (data.status !== 'available' && data.status !== 'sold') return false;
  if (!Array.isArray(data.images) || data.images.length > 20) return false;
  if (data.images.length > 0 && (typeof data.images[0] !== 'string' || data.images[0].length > 1000)) return false;
  if (data.updatedBy !== authUid) return false;
  return true;
}

export const dirtyDozenCases: DirtyPayloadCase[] = [
  {
    name: '1. Unauthenticated Car Create',
    auth: null,
    path: 'cars/car-99',
    docId: 'car-99',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '2. Unverified Email Admin Spoof',
    auth: { uid: 'u1', email: 'abdulazeezadedayo@gmail.com', email_verified: false },
    path: 'cars/car-99',
    docId: 'car-99',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '3. Non-Admin Signed-In User Write',
    auth: { uid: 'u2', email: 'visitor@example.com', email_verified: true },
    path: 'cars/1',
    docId: '1',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '4. Self-Assigned Admin Escalation',
    auth: { uid: 'u2', email: 'visitor@example.com', email_verified: true },
    path: 'admins/u2',
    docId: 'u2',
    operation: 'create',
    payload: { email: 'visitor@example.com', role: 'admin' },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '5. Ghost Field Injection',
    auth: { uid: 'owner', email: 'abdulazeezadedayo@gmail.com', email_verified: true },
    path: 'cars/car-99',
    docId: 'car-99',
    operation: 'create',
    payload: { title: 'Test Car', isVerifiedHack: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '6. Invalid Status Value',
    auth: { uid: 'owner', email: 'abdulazeezadedayo@gmail.com', email_verified: true },
    path: 'cars/car-99',
    docId: 'car-99',
    operation: 'create',
    payload: { title: 'Test Car', status: 'free' },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '7. Oversized Description Poisoning',
    auth: { uid: 'owner', email: 'abdulazeezadedayo@gmail.com', email_verified: true },
    path: 'cars/car-99',
    docId: 'car-99',
    operation: 'create',
    payload: { description: 'a'.repeat(4500) },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '8. Oversized Images Array',
    auth: { uid: 'owner', email: 'abdulazeezadedayo@gmail.com', email_verified: true },
    path: 'cars/car-99',
    docId: 'car-99',
    operation: 'create',
    payload: { images: Array(25).fill('https://res.cloudinary.com/demo/image/upload/sample.jpg') },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '9. Non-String First Image Element',
    auth: { uid: 'owner', email: 'abdulazeezadedayo@gmail.com', email_verified: true },
    path: 'cars/car-99',
    docId: 'car-99',
    operation: 'create',
    payload: { images: [12345] },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '10. Forged updatedBy UID',
    auth: { uid: 'owner', email: 'abdulazeezadedayo@gmail.com', email_verified: true },
    path: 'cars/car-99',
    docId: 'car-99',
    operation: 'create',
    payload: { updatedBy: 'someone-else' },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '11. Forged Timestamps',
    auth: { uid: 'owner', email: 'abdulazeezadedayo@gmail.com', email_verified: true },
    path: 'cars/car-99',
    docId: 'car-99',
    operation: 'create',
    payload: { createdAt: '2020-01-01T00:00:00Z' },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '12. Path ID Poisoning & Admin Listing',
    auth: { uid: 'u2', email: 'visitor@example.com', email_verified: true },
    path: 'cars/../secret',
    docId: '../secret',
    operation: 'get',
    expected: 'PERMISSION_DENIED',
  },
];
