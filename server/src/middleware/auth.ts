import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import rateLimit from 'express-rate-limit';
import jwt from 'jsonwebtoken';
import type { Role } from '@savepoint/shared';

let ephemeralDevSecret: string | null = null;

export function getJwtSecret(): string {
  const configured = process.env.JWT_SECRET?.trim();
  if (configured && configured.length >= 32) {
    return configured;
  }
  if (process.env.NODE_ENV === 'production') {
    throw new Error(
      'FATAL: JWT_SECRET must be set to a strong random string of at least 32 characters in production.'
    );
  }
  if (!ephemeralDevSecret) {
    ephemeralDevSecret = crypto.randomBytes(32).toString('hex');
    console.warn(
      '[SavePoint Security] JWT_SECRET missing or under 32 chars; generated ephemeral runtime secret for dev/test.'
    );
  }
  return ephemeralDevSecret;
}

export interface AuthPayload {
  userId: string;
  email: string;
  role: Role;
  tokenType?: 'access' | 'refresh';
}

export interface AuthedRequest extends Request {
  user?: AuthPayload;
}

export function signToken(payload: AuthPayload): string {
  return jwt.sign({ ...payload, tokenType: 'access' }, getJwtSecret(), {
    expiresIn: (process.env.JWT_EXPIRES_IN || '12h') as jwt.SignOptions['expiresIn'],
  });
}

export function signRefreshToken(payload: AuthPayload): string {
  return jwt.sign({ ...payload, tokenType: 'refresh' }, getJwtSecret(), {
    expiresIn: (process.env.JWT_REFRESH_EXPIRES_IN || '7d') as jwt.SignOptions['expiresIn'],
  });
}

export function verifyToken(token: string): AuthPayload {
  const payload = jwt.verify(token, getJwtSecret()) as AuthPayload;
  if (payload.tokenType === 'refresh') {
    throw new Error('Refresh token cannot be used as an access token');
  }
  return payload;
}

export function verifyRefreshToken(token: string): AuthPayload {
  const payload = jwt.verify(token, getJwtSecret()) as AuthPayload;
  if (payload.tokenType === 'access') {
    throw new Error('Access token cannot be used as a refresh token');
  }
  return payload;
}

export function requireAuth(
  req: AuthedRequest,
  res: Response,
  next: NextFunction
): void {
  const header = req.headers.authorization;
  if (!header?.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }

  try {
    const token = header.slice('Bearer '.length).trim();
    req.user = verifyToken(token);
    next();
  } catch {
    res.status(401).json({ error: 'Invalid or expired session token' });
  }
}

export function requireRole(role: Role) {
  return (req: AuthedRequest, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    if (req.user.role !== role) {
      res.status(403).json({ error: `Requires ${role.toLowerCase()} role` });
      return;
    }
    next();
  };
}

export const authRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 120,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many authentication attempts. Try again shortly.' },
});
