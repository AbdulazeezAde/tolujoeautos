import crypto from 'node:crypto';
import firebaseConfig from '../../firebase-applet-config.json';

const DEFAULT_ADMIN_EMAILS = [
  'abdulazeezadedayo@gmail.com',
  'tolujoelimited@gmail.com',
];
const CLOUDINARY_FOLDER = 'tolujoe-autos';
const ALLOWED_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/avif',
]);
const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
const FIREBASE_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

const projectId =
  process.env.FIREBASE_PROJECT_ID ||
  (firebaseConfig as { projectId?: string }).projectId ||
  '';

interface FirebaseTokenPayload {
  aud: string;
  iss: string;
  sub: string;
  exp: number;
  iat: number;
  auth_time?: number;
  email?: string;
  email_verified?: boolean;
}

let cachedCerts: Record<string, string> = {};
let certsExpiresAt = 0;

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

function getAllowedAdminEmails(): Set<string> {
  const configured = (process.env.ADMIN_EMAILS || '')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  return new Set([...DEFAULT_ADMIN_EMAILS, ...configured]);
}

function getCloudinaryConfig() {
  const cloudName = (process.env.CLOUDINARY_CLOUD_NAME || '').trim();
  const apiKey = (process.env.CLOUDINARY_API_KEY || '').trim();
  const apiSecret = (process.env.CLOUDINARY_API_SECRET || '').trim();
  return {
    cloudName,
    apiKey,
    apiSecret,
    configured: Boolean(cloudName && apiKey && apiSecret),
  };
}

async function getFirebasePublicCerts(forceRefresh = false): Promise<Record<string, string>> {
  const now = Date.now();
  if (!forceRefresh && certsExpiresAt > now && Object.keys(cachedCerts).length > 0) {
    return cachedCerts;
  }

  const res = await fetch(FIREBASE_CERTS_URL);
  if (!res.ok) {
    throw new Error('Failed to fetch Firebase public certificates.');
  }

  const cacheControl = res.headers.get('cache-control') || '';
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/);
  const maxAgeMs = maxAgeMatch ? Number(maxAgeMatch[1]) * 1000 : 3600 * 1000;

  cachedCerts = (await res.json()) as Record<string, string>;
  certsExpiresAt = now + maxAgeMs;
  return cachedCerts;
}

async function verifyFirebaseIdToken(idToken: string): Promise<FirebaseTokenPayload> {
  if (!projectId) {
    throw new Error('Firebase project ID is missing.');
  }

  const parts = idToken.split('.');
  if (parts.length !== 3) {
    throw new Error('Malformed token.');
  }

  const [encodedHeader, encodedPayload, encodedSignature] = parts;
  const header = JSON.parse(Buffer.from(encodedHeader, 'base64url').toString('utf8')) as {
    alg?: string;
    kid?: string;
  };
  const payload = JSON.parse(
    Buffer.from(encodedPayload, 'base64url').toString('utf8')
  ) as FirebaseTokenPayload;

  if (header.alg !== 'RS256' || !header.kid) {
    throw new Error('Invalid token header.');
  }

  let certs = await getFirebasePublicCerts(false);
  let certPem = certs[header.kid];
  if (!certPem) {
    certs = await getFirebasePublicCerts(true);
    certPem = certs[header.kid];
  }
  if (!certPem) {
    throw new Error('Unknown signing key.');
  }

  const publicKey = crypto.createPublicKey(certPem);
  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(`${encodedHeader}.${encodedPayload}`);
  verifier.end();

  const signatureValid = verifier.verify(
    publicKey,
    Buffer.from(encodedSignature, 'base64url')
  );
  if (!signatureValid) {
    throw new Error('Invalid token signature.');
  }

  const nowSeconds = Math.floor(Date.now() / 1000);
  if (typeof payload.exp !== 'number' || payload.exp <= nowSeconds) {
    throw new Error('Token expired.');
  }
  if (typeof payload.iat !== 'number' || payload.iat > nowSeconds + 60) {
    throw new Error('Token issued in the future.');
  }
  if (typeof payload.auth_time === 'number' && payload.auth_time > nowSeconds + 60) {
    throw new Error('Invalid auth_time.');
  }
  if (payload.aud !== projectId) {
    throw new Error('Token audience mismatch.');
  }
  if (payload.iss !== `https://securetoken.google.com/${projectId}`) {
    throw new Error('Token issuer mismatch.');
  }
  if (typeof payload.sub !== 'string' || payload.sub.length === 0) {
    throw new Error('Token subject missing.');
  }

  return payload;
}

function hasValidImageMagicBytes(buffer: Buffer): boolean {
  if (buffer.length < 12) return false;
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return true;
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47
  ) {
    return true;
  }
  if (
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return true;
  }
  if (
    buffer.subarray(4, 8).toString('ascii') === 'ftyp' &&
    (buffer.subarray(8, 12).toString('ascii') === 'avif' ||
      buffer.subarray(8, 12).toString('ascii') === 'avis' ||
      buffer.subarray(8, 12).toString('ascii') === 'mif1')
  ) {
    return true;
  }
  return false;
}

function signCloudinaryParams(
  params: Record<string, string | number>,
  apiSecret: string
): string {
  const sorted = Object.keys(params)
    .sort()
    .map((key) => `${key}=${params[key]}`)
    .join('&');
  return crypto.createHash('sha1').update(`${sorted}${apiSecret}`).digest('hex');
}

function extractCloudinaryPublicId(imageUrl: string, cloudName: string): string | null {
  try {
    const parsed = new URL(imageUrl);
    if (parsed.protocol !== 'https:' || parsed.hostname !== 'res.cloudinary.com') {
      return null;
    }
    const prefix = `/${cloudName}/image/upload/`;
    if (!parsed.pathname.startsWith(prefix)) {
      return null;
    }
    let remainder = parsed.pathname.slice(prefix.length);
    remainder = remainder.replace(/^v\d+\//, '');
    const dotIndex = remainder.lastIndexOf('.');
    const publicId = dotIndex > 0 ? remainder.slice(0, dotIndex) : remainder;

    if (
      !publicId.startsWith(`${CLOUDINARY_FOLDER}/`) ||
      !/^[a-zA-Z0-9_/-]+$/.test(publicId)
    ) {
      return null;
    }
    return publicId;
  } catch {
    return null;
  }
}

async function authenticateAdmin(
  req: Request
): Promise<{ user: FirebaseTokenPayload } | { error: Response }> {
  const authHeader = req.headers.get('authorization') || '';
  if (!authHeader.startsWith('Bearer ')) {
    return { error: jsonResponse({ error: 'Authentication required.' }, 401) };
  }

  const idToken = authHeader.slice('Bearer '.length).trim();
  if (!idToken) {
    return { error: jsonResponse({ error: 'Invalid authentication token.' }, 401) };
  }

  try {
    const decoded = await verifyFirebaseIdToken(idToken);
    const email = (decoded.email || '').toLowerCase();
    const allowedEmails = getAllowedAdminEmails();

    if (!decoded.email_verified || !allowedEmails.has(email)) {
      return {
        error: jsonResponse(
          { error: 'You do not have owner access to manage inventory.' },
          403
        ),
      };
    }

    return { user: decoded };
  } catch {
    return {
      error: jsonResponse(
        { error: 'Session expired or invalid. Please sign in again.' },
        401
      ),
    };
  }
}

async function handleImageUpload(req: Request): Promise<Response> {
  const { cloudName, apiKey, apiSecret, configured } = getCloudinaryConfig();
  if (!configured) {
    return jsonResponse(
      {
        error:
          'Cloudinary is not configured yet. Add CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, and CLOUDINARY_API_SECRET in Netlify Environment Variables.',
      },
      503
    );
  }

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return jsonResponse({ error: 'Invalid multipart upload request.' }, 400);
  }

  const file = form.get('image');
  if (!file || typeof file === 'string') {
    return jsonResponse({ error: 'Please select an image file to upload.' }, 400);
  }

  if (file.size > MAX_UPLOAD_BYTES) {
    return jsonResponse(
      { error: 'Image is too large. Please keep photos under 10 MB (or 5 MB on Netlify).' },
      400
    );
  }

  if (!ALLOWED_MIME_TYPES.has(file.type)) {
    return jsonResponse(
      { error: 'Only JPG, PNG, WebP, and AVIF images are allowed.' },
      400
    );
  }

  const buffer = Buffer.from(await file.arrayBuffer());
  if (!hasValidImageMagicBytes(buffer)) {
    return jsonResponse(
      { error: 'The uploaded file is not a valid JPG, PNG, WebP, or AVIF image.' },
      400
    );
  }

  try {
    const timestamp = Math.floor(Date.now() / 1000);
    const signature = signCloudinaryParams(
      {
        folder: CLOUDINARY_FOLDER,
        timestamp,
      },
      apiSecret
    );

    const formData = new FormData();
    const blob = new Blob([new Uint8Array(buffer)], { type: file.type });
    formData.append('file', blob, file.name || 'car-photo');
    formData.append('api_key', apiKey);
    formData.append('timestamp', String(timestamp));
    formData.append('folder', CLOUDINARY_FOLDER);
    formData.append('signature', signature);

    const uploadResponse = await fetch(
      `https://api.cloudinary.com/v1_1/${encodeURIComponent(cloudName)}/image/upload`,
      {
        method: 'POST',
        body: formData,
      }
    );

    const data = (await uploadResponse.json()) as {
      secure_url?: string;
      public_id?: string;
      error?: { message?: string };
    };

    if (!uploadResponse.ok || !data.secure_url || !data.public_id) {
      return jsonResponse(
        { error: data.error?.message || 'Cloudinary rejected the image upload.' },
        502
      );
    }

    return jsonResponse({
      url: data.secure_url,
      publicId: data.public_id,
    });
  } catch (err) {
    console.error('Cloudinary upload error:', err);
    return jsonResponse({ error: 'Failed to upload image to Cloudinary.' }, 500);
  }
}

async function handleImageDelete(req: Request): Promise<Response> {
  let body: { imageUrl?: unknown; publicId?: unknown };
  try {
    body = (await req.json()) as { imageUrl?: unknown; publicId?: unknown };
  } catch {
    return jsonResponse({ error: 'Invalid JSON request body.' }, 400);
  }

  const imageUrl = typeof body.imageUrl === 'string' ? body.imageUrl.trim() : '';
  const rawPublicId = typeof body.publicId === 'string' ? body.publicId.trim() : '';

  if (!imageUrl && !rawPublicId) {
    return jsonResponse({ error: 'Provide either imageUrl or publicId.' }, 400);
  }

  const { cloudName, apiKey, apiSecret, configured } = getCloudinaryConfig();
  if (!configured) {
    return jsonResponse({
      deletedFromCloudinary: false,
      reason: 'cloudinary_not_configured',
    });
  }

  let publicId: string | null = null;
  if (
    rawPublicId &&
    rawPublicId.startsWith(`${CLOUDINARY_FOLDER}/`) &&
    /^[a-zA-Z0-9_/-]+$/.test(rawPublicId)
  ) {
    publicId = rawPublicId;
  } else if (imageUrl) {
    publicId = extractCloudinaryPublicId(imageUrl, cloudName);
  }

  if (!publicId) {
    return jsonResponse({
      deletedFromCloudinary: false,
      reason: 'external_url',
    });
  }

  try {
    const timestamp = Math.floor(Date.now() / 1000);
    const signature = signCloudinaryParams(
      {
        public_id: publicId,
        timestamp,
      },
      apiSecret
    );

    const formData = new FormData();
    formData.append('public_id', publicId);
    formData.append('api_key', apiKey);
    formData.append('timestamp', String(timestamp));
    formData.append('signature', signature);

    const destroyResponse = await fetch(
      `https://api.cloudinary.com/v1_1/${encodeURIComponent(cloudName)}/image/destroy`,
      {
        method: 'POST',
        body: formData,
      }
    );

    const data = (await destroyResponse.json()) as {
      result?: string;
      error?: { message?: string };
    };

    if (!destroyResponse.ok) {
      return jsonResponse(
        { error: data.error?.message || 'Failed to delete image from Cloudinary.' },
        502
      );
    }

    return jsonResponse({
      deletedFromCloudinary: data.result === 'ok' || data.result === 'not found',
      result: data.result,
    });
  } catch (err) {
    console.error('Cloudinary delete error:', err);
    return jsonResponse({ error: 'Failed to delete image from Cloudinary.' }, 500);
  }
}

export default async function handler(req: Request): Promise<Response> {
  const url = new URL(req.url);
  const pathname = url.pathname.replace(/^\/\.netlify\/functions\/api/, '/api');

  if (req.method === 'GET' && pathname === '/api/health') {
    return jsonResponse({ ok: true });
  }

  if (req.method === 'GET' && pathname === '/api/cloudinary/status') {
    const authResult = await authenticateAdmin(req);
    if ('error' in authResult) return authResult.error;
    const { configured } = getCloudinaryConfig();
    return jsonResponse({
      configured,
      folder: CLOUDINARY_FOLDER,
    });
  }

  if (req.method === 'POST' && pathname === '/api/images/upload') {
    const authResult = await authenticateAdmin(req);
    if ('error' in authResult) return authResult.error;
    return handleImageUpload(req);
  }

  if (req.method === 'POST' && pathname === '/api/images/delete') {
    const authResult = await authenticateAdmin(req);
    if ('error' in authResult) return authResult.error;
    return handleImageDelete(req);
  }

  return jsonResponse({ error: 'API route not found.' }, 404);
}

export const config = {
  path: '/api/*',
};
