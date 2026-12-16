// Fungsi serverless Vercel: semua /api/* (dan /healthz lewat rewrite) ditangani di sini.
// lib/ dihasilkan oleh "npm run build:vercel" dari src/*.ts menjadi JavaScript biasa (Vercel tidak perlu mengompilasi TypeScript).
import handler from '../lib/vercel-handler.js';

export default handler;
