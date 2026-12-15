// Vercel serverless entry: every /api/* request is rewritten here (see vercel.json).
import { getRequestListener } from '@hono/node-server';
import app from '../server/app.js';

export const config = { api: { bodyParser: false } };

export default getRequestListener(app.fetch);
