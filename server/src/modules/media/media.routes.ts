import { Router, type Request } from 'express';
import sharp, { type Metadata } from 'sharp';
import { prisma } from '../../db/prisma.js';
import {
  mediaUploadRateLimiter,
  requireAuth,
  requireRole,
  verifyMediaToken,
  verifyToken,
  type AuthedRequest,
  type AuthPayload,
} from '../../middleware/auth.js';

function readCookieValue(cookieHeader: string | undefined, name: string): string | null {
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(';')) {
    const [k, ...rest] = part.trim().split('=');
    if (k === name) return decodeURIComponent(rest.join('='));
  }
  return null;
}

function authenticateMediaRequest(req: Request): AuthPayload | null {
  const header = req.headers.authorization;
  if (header?.startsWith('Bearer ')) {
    try {
      return verifyToken(header.slice('Bearer '.length).trim());
    } catch {
      return null;
    }
  }
  const mediaCookie = readCookieValue(req.headers.cookie, 'savepoint_media');
  if (mediaCookie) {
    try {
      return verifyMediaToken(mediaCookie);
    } catch {
      return null;
    }
  }
  return null;
}

export const mediaRouter = Router();

const MAX_UPLOAD_BYTES = 5 * 1024 * 1024; // 5 MB raw image limit
const ALLOWED_FORMATS = new Set(['png', 'jpeg', 'webp']);

export async function optimizeAndStoreMediaAsset(params: {
  buffer: Buffer;
  originalName: string;
  uploadedById: string;
}) {
  if (params.buffer.byteLength === 0 || params.buffer.byteLength > MAX_UPLOAD_BYTES) {
    throw new Error('Image must be between 1 byte and 5 MB.');
  }

  let metadata: Metadata;
  try {
    metadata = await sharp(params.buffer).metadata();
  } catch {
    throw new Error('Invalid or corrupted image file.');
  }

  if (!metadata.format || !ALLOWED_FORMATS.has(metadata.format)) {
    throw new Error('Only PNG, JPG/JPEG, and WebP images are supported.');
  }

  const base = sharp(params.buffer).rotate();
  const [sizeSm, sizeMd, sizeLg] = await Promise.all([
    base
      .clone()
      .resize({ width: 480, withoutEnlargement: true })
      .webp({ quality: 90, smartSubsample: true })
      .toBuffer(),
    base
      .clone()
      .resize({ width: 960, withoutEnlargement: true })
      .webp({ quality: 92, smartSubsample: true })
      .toBuffer(),
    base
      .clone()
      .resize({ width: 1440, withoutEnlargement: true })
      .webp({ quality: 94, nearLossless: true })
      .toBuffer(),
  ]);

  const asset = await prisma.mediaAsset.create({
    data: {
      uploadedById: params.uploadedById,
      originalName: params.originalName.slice(0, 120),
      mimeType: 'image/webp',
      width: metadata.width ?? 960,
      height: metadata.height ?? 540,
      sizeSm,
      sizeMd,
      sizeLg,
    },
    select: {
      id: true,
      width: true,
      height: true,
      mimeType: true,
      originalName: true,
    },
  });

  return {
    ...asset,
    url: `/api/media/${asset.id}`,
    srcSet: `/api/media/${asset.id}?w=480 480w, /api/media/${asset.id}?w=960 960w, /api/media/${asset.id}?w=1440 1440w`,
  };
}

mediaRouter.post(
  '/recruiter/media',
  mediaUploadRateLimiter,
  requireAuth,
  requireRole('RECRUITER'),
  async (req: AuthedRequest, res) => {
    const body = (req.body || {}) as { fileName?: unknown; dataUrl?: unknown };
    if (typeof body.dataUrl !== 'string' || !body.dataUrl.startsWith('data:image/')) {
      res.status(400).json({ error: 'Valid image data URL (PNG, JPG, WebP) is required' });
      return;
    }

    const match = /^data:image\/(png|jpeg|jpg|webp);base64,([A-Za-z0-9+/=]+)$/.exec(
      body.dataUrl
    );
    if (!match) {
      res.status(400).json({ error: 'Unsupported image format. Use PNG, JPG, or WebP.' });
      return;
    }

    try {
      const buffer = Buffer.from(match[2], 'base64');
      const fileName =
        typeof body.fileName === 'string' && body.fileName.trim()
          ? body.fileName.trim()
          : `diagram.${match[1] === 'jpeg' ? 'jpg' : match[1]}`;

      const asset = await optimizeAndStoreMediaAsset({
        buffer,
        originalName: fileName,
        uploadedById: req.user!.userId,
      });

      res.status(201).json({ asset });
    } catch (err) {
      console.error('[SavePoint Media Upload Error]', err);
      res.status(400).json({
        error: 'Something went wrong while processing the image. Please upload a valid PNG, JPG, or WebP file.',
      });
    }
  }
);

mediaRouter.get('/media/:id', async (req, res) => {
  const authUser = authenticateMediaRequest(req);
  if (!authUser) {
    res.status(401).json({ error: 'Authentication required to access diagrams' });
    return;
  }

  const id = String(req.params.id);
  const wParam = Number(req.query.w || 960);

  const asset = await prisma.mediaAsset.findUnique({
    where: { id },
    select: {
      uploadedById: true,
      mimeType: true,
      sizeSm: true,
      sizeMd: true,
      sizeLg: true,
      questions: {
        select: {
          test: {
            select: {
              status: true,
              createdById: true,
            },
          },
        },
      },
    },
  });

  if (!asset) {
    res.status(404).json({ error: 'Image not found' });
    return;
  }

  const canAccess =
    asset.uploadedById === authUser.userId ||
    asset.questions.some(
      (q) =>
        q.test.status === 'PUBLISHED' ||
        q.test.status === 'ENDED' ||
        q.test.createdById === authUser.userId
    );
  if (!canAccess) {
    res.status(403).json({ error: 'Not authorized to view this assessment media' });
    return;
  }

  const buf =
    wParam <= 480
      ? asset.sizeSm
      : wParam <= 960
        ? asset.sizeMd
        : asset.sizeLg;

  res.setHeader('Content-Type', asset.mimeType);
  res.setHeader('Cache-Control', 'private, max-age=31536000, immutable');
  res.setHeader('Vary', 'Cookie, Authorization');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.send(Buffer.from(buf));
});
