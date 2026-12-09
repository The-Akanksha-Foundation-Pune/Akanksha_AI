import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '../../.env'), override: true });

const [{ default: express }, { default: cors }, { checkDb }, registry] =
  await Promise.all([import('express'), import('cors'), import('./db.js'), import('./registry.js')]);
await registry.loadModules();
const { default: chatRouter } = await import('./routes/chat.js');
const { requireUser } = await import('./modules/auth/index.js');

const app = express();
const PORT = process.env.PORT || 5000;

app.use(cors({ origin: process.env.CLIENT_URL || 'http://localhost:5173', exposedHeaders: ['Content-Disposition', 'X-Prism-File-Id', 'X-Prism-File-Name', 'X-Prism-File-Format', 'X-Prism-File-Variant', 'X-Artifact-Id', 'X-Artifact-Shared'] }));
// export routes carry the photos a person adds in the Redesign panel (up to 6, shrunk in the browser)
const jsonSmall = express.json({ limit: '2mb' });
const jsonExport = express.json({ limit: '12mb' });
app.use((req, res, next) => (req.path.includes('/api/modules/export/') ? jsonExport : jsonSmall)(req, res, next));

app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', app: 'Akanksha_AI', time: new Date().toISOString() });
});

app.get('/api/health/db', async (req, res) => {
  try {
    res.json({ status: 'ok', ...(await checkDb()) });
  } catch (err) {
    res.status(500).json({ status: 'error', message: err.message });
  }
});

// Everything under /api needs a signed-in user except health checks and the auth routes themselves.
app.use('/api', (req, res, next) => (req.path.startsWith('/health') || req.path.startsWith('/modules/auth') ? next() : requireUser(req, res, next)));

app.use('/api/chat', chatRouter);
registry.mountRoutes(app);

app.get('/api/modules', (req, res) => res.json({ modules: registry.listModules() }));

// Production: Express serves the built client itself (SERVE_CLIENT=1), so one PM2 process and one nginx
// block cover the page, its assets and the API. In development Vite serves the client instead.
if (process.env.SERVE_CLIENT === '1') {
  const dist = path.resolve(__dirname, '../../client/dist');
  const page = (req, res) => { res.setHeader('Cache-Control', 'no-cache'); res.sendFile(path.join(dist, 'index.html')); };
  app.get('/', page);
  app.use(express.static(dist, { index: false, maxAge: '1h' }));
  app.get(/^\/(?!api\/).*/, page);
}

app.listen(PORT, () => {
  console.log(`Akanksha_AI server running on http://localhost:${PORT}`);
});
