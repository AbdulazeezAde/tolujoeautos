import 'dotenv/config';
import express, { type Request, type Response, type NextFunction } from 'express';
import multer from 'multer';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { initializeApp, getApps, getApp } from 'firebase-admin/app';
import { getAuth, type DecodedIdToken } from 'firebase-admin/auth';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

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

interface FirebaseConfigFile {
  projectId: string;
}

function loadFirebaseProjectId(): string {
  const configPath = path.resolve(__dirname, 'firebase-applet-config.json');
  const raw = fs.readFileSync(configPath, 'utf8');
  const parsed = JSON.parse(raw) as FirebaseConfigFile;
  if (!parsed.projectId || parsed.projectId === 'remixed-project-id') {
    throw new Error('Firebase is not provisioned in firebase-applet-config.json.');
  }
  return parsed.projectId;
}

const projectId = loadFirebaseProjectId();
const firebaseAdminApp = getApps().length
  ? getApp()
  : initializeApp({ projectId });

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

function hasValidImageMagicBytes(buffer: Buffer): boolean {
  if (buffer.length < 12) return false;
  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return true;
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47
  ) {
    return true;
  }
  // WebP: RIFF....WEBP
  if (
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return true;
  }
  // AVIF: ....ftypavif or ....ftypavis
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

function signCloudinaryParams(params: Record<string, string | number>, apiSecret: string): string {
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
    // Strip optional version segment like v1710000000/
    remainder = remainder.replace(/^v\d+\//, '');
    // Strip file extension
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

interface AuthenticatedRequest extends Request {
  adminUser?: DecodedIdToken;
}

async function requireAdmin(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  const authHeader = req.headers.authorization || '';
  if (!authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }

  const idToken = authHeader.slice('Bearer '.length).trim();
  if (!idToken) {
    res.status(401).json({ error: 'Invalid authentication token.' });
    return;
  }

  try {
    const decoded = await getAuth(firebaseAdminApp).verifyIdToken(idToken);
    const email = (decoded.email || '').toLowerCase();
    const allowedEmails = getAllowedAdminEmails();

    if (!decoded.email_verified || !allowedEmails.has(email)) {
      res.status(403).json({ error: 'You do not have owner access to manage inventory.' });
      return;
    }

    req.adminUser = decoded;
    next();
  } catch {
    res.status(401).json({ error: 'Session expired or invalid. Please sign in again.' });
  }
}

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 10 * 1024 * 1024, // 10 MB per car photo
  },
  fileFilter: (_req, file, cb) => {
    if (!ALLOWED_MIME_TYPES.has(file.mimetype)) {
      cb(new Error('Only JPG, PNG, WebP, and AVIF images are allowed.'));
      return;
    }
    cb(null, true);
  },
});

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  app.get('/api/cloudinary/status', requireAdmin, (_req, res) => {
    const { configured } = getCloudinaryConfig();
    res.json({
      configured,
      folder: CLOUDINARY_FOLDER,
    });
  });

  app.post(
    '/api/images/upload',
    requireAdmin,
    (req, res, next) => {
      upload.single('image')(req, res, (err) => {
        if (err) {
          res.status(400).json({ error: err.message || 'Invalid file upload.' });
          return;
        }
        next();
      });
    },
    async (req: AuthenticatedRequest, res: Response) => {
      const { cloudName, apiKey, apiSecret, configured } = getCloudinaryConfig();
      if (!configured) {
        res.status(503).json({
          error:
            'Cloudinary is not configured yet. Add CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, and CLOUDINARY_API_SECRET to your server environment.',
        });
        return;
      }

      if (!req.file) {
        res.status(400).json({ error: 'Please select an image file to upload.' });
        return;
      }

      if (!hasValidImageMagicBytes(req.file.buffer)) {
        res.status(400).json({ error: 'The uploaded file is not a valid JPG, PNG, WebP, or AVIF image.' });
        return;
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
        const blob = new Blob([new Uint8Array(req.file.buffer)], {
          type: req.file.mimetype,
        });
        formData.append('file', blob, req.file.originalname || 'car-photo');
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
          res.status(502).json({
            error: data.error?.message || 'Cloudinary rejected the image upload.',
          });
          return;
        }

        res.json({
          url: data.secure_url,
          publicId: data.public_id,
        });
      } catch (err) {
        console.error('Cloudinary upload error:', err);
        res.status(500).json({ error: 'Failed to upload image to Cloudinary.' });
      }
    }
  );

  app.post('/api/images/delete', requireAdmin, async (req: AuthenticatedRequest, res: Response) => {
    const body = req.body as { imageUrl?: unknown; publicId?: unknown };
    const imageUrl = typeof body.imageUrl === 'string' ? body.imageUrl.trim() : '';
    const rawPublicId = typeof body.publicId === 'string' ? body.publicId.trim() : '';

    if (!imageUrl && !rawPublicId) {
      res.status(400).json({ error: 'Provide either imageUrl or publicId.' });
      return;
    }

    const { cloudName, apiKey, apiSecret, configured } = getCloudinaryConfig();
    if (!configured) {
      // Allow owner to remove non-Cloudinary or unconfigured URLs from Firestore cleanly
      res.json({
        deletedFromCloudinary: false,
        reason: 'cloudinary_not_configured',
      });
      return;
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
      // External image URL (e.g., Unsplash) — not stored on Cloudinary
      res.json({
        deletedFromCloudinary: false,
        reason: 'external_url',
      });
      return;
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
        res.status(502).json({
          error: data.error?.message || 'Failed to delete image from Cloudinary.',
        });
        return;
      }

      res.json({
        deletedFromCloudinary: data.result === 'ok' || data.result === 'not found',
        result: data.result,
      });
    } catch (err) {
      console.error('Cloudinary delete error:', err);
      res.status(500).json({ error: 'Failed to delete image from Cloudinary.' });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const PORT = 3000;
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Tolujoe Autos server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
