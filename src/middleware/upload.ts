import type { Request, RequestHandler } from 'express';
import multer from 'multer';
import { IMAGES } from '../config/constants.ts';
import { env } from '../config/env.ts';
import { badRequest } from '../utils/api-error.ts';
import { detectImageType } from '../utils/file-type.ts';

const MB = 1024 * 1024;
const ALLOWED: readonly string[] = IMAGES.allowedMimeTypes;

/** Files are kept in memory (≤ 5 MB each) and go straight to Sharp; nothing unvalidated touches disk. */
const imageMulter = (maxCount: number) =>
  multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: env.MAX_UPLOAD_MB * MB, files: maxCount, fields: 10 },
    fileFilter: (_req, file, cb) => {
      if (ALLOWED.includes(file.mimetype)) cb(null, true);
      else cb(badRequest(`Unsupported file type '${file.mimetype}'. Use JPG, PNG or WebP.`));
    },
  });

function uploadedFiles(req: Request): Express.Multer.File[] {
  if (req.file) return [req.file];
  if (Array.isArray(req.files)) return req.files;
  return [];
}

/** Second line of defence: the declared MIME type must match the file's magic bytes. */
const verifyImages: RequestHandler = (req, _res, next) => {
  const files = uploadedFiles(req);
  if (files.length === 0) throw badRequest('No image file uploaded');
  for (const file of files) {
    const kind = detectImageType(file.buffer);
    if (!kind || `image/${kind}` !== file.mimetype) {
      throw badRequest(`'${file.originalname}' is not a valid JPG, PNG or WebP image`);
    }
  }
  next();
};

/** Several images in the `images` field (product gallery). */
export const uploadImages = (
  field = 'images',
  maxCount: number = IMAGES.maxFilesPerRequest,
): RequestHandler[] => [imageMulter(maxCount).array(field, maxCount), verifyImages];

/** One image in the `image` field (category image, brand or make logo). */
export const uploadImage = (field = 'image'): RequestHandler[] => [
  imageMulter(1).single(field),
  verifyImages,
];

export { uploadedFiles };
