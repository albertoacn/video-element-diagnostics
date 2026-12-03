import crypto from 'node:crypto';
import fs, { promises as fsPromises } from 'node:fs';
import https from 'node:https';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import express from 'express';
import OpenTok from 'opentok';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.join(__dirname, 'public');
const resultsDir = path.resolve(process.env.RESULTS_DIR || path.join(__dirname, 'data'));
const host = process.env.HOST || '0.0.0.0';
const port = Number(process.env.PORT || 8080);
const sdkUrl = process.env.OPENTOK_SDK_URL ||
  'https://static.opentok.com/v2/js/opentok.min.js';
const accessKey = process.env.REPRO_ACCESS_KEY;
const apiKey = process.env.OPENTOK_API_KEY;
const apiSecret = process.env.OPENTOK_API_SECRET;
const mediaMode = process.env.OPENTOK_MEDIA_MODE === 'routed' ? 'routed' : 'relayed';
const maxResultBytes = Number(process.env.MAX_RESULT_BYTES || 50 * 1024 * 1024);
const tlsKeyPath = process.env.HTTPS_KEY_PATH;
const tlsCertificatePath = process.env.HTTPS_CERT_PATH;

const app = express();
const opentok = apiKey && apiSecret ? new OpenTok(apiKey, apiSecret) : undefined;
const issuedTokens = new Set();
let activeSessionPromise;

const createSession = () => new Promise((resolve, reject) => {
  opentok.createSession({ mediaMode }, (error, session) => {
    if (error) {
      reject(error);
    } else {
      resolve({
        generationId: crypto.randomUUID(),
        sessionId: session.sessionId,
      });
    }
  });
});

const getActiveSession = async () => {
  if (!opentok) {
    throw new Error('OpenTok server credentials are not configured');
  }
  if (!activeSessionPromise) {
    activeSessionPromise = createSession().catch((error) => {
      activeSessionPromise = undefined;
      throw error;
    });
  }
  return activeSessionPromise;
};

const resetActiveSession = async () => {
  activeSessionPromise = undefined;
  issuedTokens.clear();
  return getActiveSession();
};

const sanitizeRole = role => (role === 'peer' ? 'peer' : 'dut');

const requireAccessKey = (request, response, next) => {
  if (!accessKey || request.path === '/health') {
    next();
    return;
  }
  if (request.get('x-repro-key') !== accessKey) {
    response.status(401).json({ error: 'Invalid repro access key' });
    return;
  }
  next();
};

const containsForbiddenKey = (value, depth = 0) => {
  if (!value || typeof value !== 'object' || depth > 20) {
    return false;
  }
  if (Array.isArray(value)) {
    return value.some(item => containsForbiddenKey(item, depth + 1));
  }
  return Object.entries(value).some(([key, item]) => {
    const normalizedKey = key.toLowerCase();
    if (['apikey', 'apisecret', 'sessionid', 'token'].includes(normalizedKey)) {
      return true;
    }
    return containsForbiddenKey(item, depth + 1);
  });
};

const containsIssuedCredential = (serializedValue) => {
  if (apiSecret && serializedValue.includes(apiSecret)) {
    return true;
  }
  return Array.from(issuedTokens).some(token => serializedValue.includes(token));
};

const resultPath = id => path.join(resultsDir, `${id}.json`);
const isResultId = id => /^[a-f0-9-]{36}$/.test(id);

const readResultFiles = async () => {
  await fsPromises.mkdir(resultsDir, { recursive: true, mode: 0o700 });
  const files = await fsPromises.readdir(resultsDir);
  return files.filter(file => /^[a-f0-9-]{36}\.json$/.test(file)).sort();
};

app.disable('x-powered-by');
if (process.env.TRUST_PROXY === 'true') {
  app.set('trust proxy', 1);
}
app.use((request, response, next) => {
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('Referrer-Policy', 'no-referrer');
  response.setHeader('Permissions-Policy', 'camera=(self), microphone=(self)');
  if (request.path.startsWith('/api/')) {
    response.setHeader('Cache-Control', 'no-store');
  }
  next();
});
app.use('/api', requireAccessKey);

app.get('/api/health', (request, response) => {
  response.json({
    credentialsConfigured: Boolean(opentok),
    mediaMode,
    sdkUrl,
    status: 'ok',
  });
});

app.get('/api/bootstrap', async (request, response) => {
  try {
    const role = sanitizeRole(request.query.role);
    const session = await getActiveSession();
    const token = opentok.generateToken(session.sessionId, {
      data: `diagnosticRole=${role}`,
      role: 'publisher',
    });
    issuedTokens.add(token);
    response.json({
      apiKey,
      generationId: session.generationId,
      role,
      sdkUrl,
      sessionId: session.sessionId,
      token,
    });
  } catch (error) {
    response.status(503).json({ error: error.message });
  }
});

app.post('/api/reset-session', async (request, response) => {
  try {
    const session = await resetActiveSession();
    response.json({ generationId: session.generationId, status: 'reset' });
  } catch (error) {
    response.status(503).json({ error: error.message });
  }
});

app.post('/api/results', express.json({ limit: maxResultBytes }), async (request, response) => {
  try {
    if (!request.body || containsForbiddenKey(request.body)) {
      response.status(400).json({ error: 'Result payload contains forbidden credential fields' });
      return;
    }
    const serializedPayload = JSON.stringify(request.body);
    if (containsIssuedCredential(serializedPayload)) {
      response.status(400).json({ error: 'Result payload contains a server credential' });
      return;
    }

    await fsPromises.mkdir(resultsDir, { recursive: true, mode: 0o700 });
    const id = crypto.randomUUID();
    const storedResult = {
      id,
      payload: request.body,
      receivedAt: new Date().toISOString(),
      userAgent: request.get('user-agent'),
    };
    await fsPromises.writeFile(
      resultPath(id),
      JSON.stringify(storedResult, null, 2),
      { encoding: 'utf8', flag: 'wx', mode: 0o600 }
    );
    response.status(201).json({ id, receivedAt: storedResult.receivedAt });
  } catch (error) {
    response.status(500).json({ error: error.message });
  }
});

app.get('/api/results', async (request, response) => {
  try {
    const files = await readResultFiles();
    const results = await Promise.all(files.map(async (file) => {
      const value = JSON.parse(await fsPromises.readFile(path.join(resultsDir, file), 'utf8'));
      return { id: value.id, receivedAt: value.receivedAt };
    }));
    response.json({ results });
  } catch (error) {
    response.status(500).json({ error: error.message });
  }
});

app.get('/api/results/export', async (request, response) => {
  try {
    const files = await readResultFiles();
    const results = await Promise.all(files.map(async file => JSON.parse(
      await fsPromises.readFile(path.join(resultsDir, file), 'utf8')
    )));
    response.attachment(`video-element-diagnostics-results-${Date.now()}.json`);
    response.json({ exportedAt: new Date().toISOString(), results });
  } catch (error) {
    response.status(500).json({ error: error.message });
  }
});

app.get('/api/results/:id', async (request, response) => {
  if (!isResultId(request.params.id)) {
    response.status(400).json({ error: 'Invalid result ID' });
    return;
  }
  try {
    await fsPromises.access(resultPath(request.params.id));
    response.download(resultPath(request.params.id));
  } catch {
    response.status(404).json({ error: 'Result not found' });
  }
});

app.use(express.static(publicDir, {
  etag: false,
  index: 'index.html',
  lastModified: false,
  maxAge: 0,
}));
app.get('*path', (request, response) => response.sendFile(path.join(publicDir, 'index.html')));

app.use((error, _request, response, _next) => {
  if (error.type === 'entity.too.large') {
    response.status(413).json({ error: 'Diagnostic payload is too large' });
    return;
  }
  if (error instanceof SyntaxError && error.status === 400) {
    response.status(400).json({ error: 'Invalid JSON payload' });
    return;
  }
  response.status(500).json({ error: error.message });
});

await fsPromises.mkdir(resultsDir, { recursive: true, mode: 0o700 });

const requestHandler = app;
let server;
if (tlsKeyPath && tlsCertificatePath) {
  server = https.createServer({
    cert: fs.readFileSync(tlsCertificatePath),
    key: fs.readFileSync(tlsKeyPath),
  }, requestHandler);
} else {
  server = app.listen(port, host);
}

if (tlsKeyPath && tlsCertificatePath) {
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, resolve);
  });
}

const protocol = tlsKeyPath && tlsCertificatePath ? 'https' : 'http';
console.log(`Video element diagnostics listening on ${protocol}://${host}:${port}`);
if (protocol === 'http') {
  console.warn('Use an HTTPS reverse proxy or HTTPS_KEY_PATH/HTTPS_CERT_PATH for Android media access.');
}

const shutdown = () => {
  server.close(() => process.exit(0));
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
