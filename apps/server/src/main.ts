import { buildApp } from './app.ts';
import { createDb } from './db/client.ts';

const port = Number(process.env.PORT ?? 3000);
const dataDir = process.env.MANILA_DATA_DIR ?? './data';
const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error('DATABASE_URL is not set');

const app = await buildApp({ db: createDb(databaseUrl), dataDir });
await app.listen({ port, host: '0.0.0.0' });
