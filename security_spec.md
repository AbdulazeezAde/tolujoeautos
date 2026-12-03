# Security Specification — Tolujoe Autos Firestore Rules

## 1. Data Invariants
1. **Default Deny**: All unknown collections/documents are denied (`match /{document=**} { allow read, write: if false; }`).
2. **Admin-Only Mutations**: Public visitors can read (`/cars`), while ONLY verified admins (`email_verified == true` matching `abdulazeezadedayo@gmail.com` or an existing `/admins/{uid}` document) can create, update, or delete cars.
3. **Strict Shape & Size Bounds**: Every `/cars/{carId}` document must contain exact required/allowed keys, valid enum values (`status`, `transmission`, `fuel`), bounded string/array lengths, and `updatedBy == request.auth.uid`.
4. **Immutable & Server-Enforced Timestamps**: `createdAt` is immutable on update and must equal `request.time` on create; `updatedAt` must equal `request.time` on create and update.
5. **PII Isolation**: `/admins/{uid}` contains email PII and is only readable by the matching user or the bootstrapped owner, never publicly listed.
6. **ID Hardening**: Every document ID path variable is validated with `isValidId()` (`^[a-zA-Z0-9_-]+$`, 1–128 chars).

## 2. "Dirty Dozen" Adversarial Payloads (Must All Be Rejected)
1. **Unauthenticated Car Create**: `request.auth == null` creating `/cars/car-99`.
2. **Unverified Email Admin Spoof**: `request.auth.token.email == 'abdulazeezadedayo@gmail.com'` with `email_verified == false`.
3. **Non-Admin Signed-In User Write**: Random signed-in user attempting to create or update `/cars/1`.
4. **Self-Assigned Admin Escalation**: Non-owner attempting to create `/admins/{myUid}` with `role: 'admin'`.
5. **Ghost / Shadow Field Injection**: Admin or attacker sending `{ ...validCar, isFeaturedHack: true }` on create or update.
6. **Invalid Status Value**: Sending `status: 'free'` instead of `'available' | 'sold'`.
7. **Oversized String / Resource Poisoning**: Sending a 5,000-char `description` (> 4,000) or 300-char `title` (> 160).
8. **Oversized Images Array**: Sending 25 image URLs (> 20 max).
9. **Non-String First Array Element**: Sending `images: [12345]` or `images: [{ url: 'x' }]`.
10. **Forged `updatedBy` UID**: Setting `updatedBy: 'someone-else-uid'` instead of `request.auth.uid`.
11. **Backdated / Forged `createdAt` or `updatedAt`**: Supplying client timestamp instead of `request.time`, or mutating `createdAt` on update.
12. **Path ID Poisoning & PII Enumeration**: Writing `/cars/../../etc/passwd` or listing `/admins` as a non-owner user.
