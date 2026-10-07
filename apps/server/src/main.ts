import { buildApp } from './app.ts';

const port = Number(process.env.PORT ?? 3000);
const dataDir = process.env.MANILA_DATA_DIR ?? './data';

const app = await buildApp({ db: undefined, dataDir });
await app.listen({ port, host: '0.0.0.0' });
