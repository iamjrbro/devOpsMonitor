/**
 * Azure DevOps License Dashboard — Main Server
 */
'use strict';

require('dotenv').config();
const express    = require('express');
const helmet     = require('helmet');
const cors       = require('cors');
const morgan     = require('morgan');
const path       = require('path');
const compression = require('compression');
const rateLimit  = require('express-rate-limit');

const logger        = require('./utils/logger');
const { initDb }    = require('./database/init');

// Routes
const orgRoutes       = require('./routes/organizations');
const userRoutes      = require('./routes/users');
const dashboardRoutes = require('./routes/dashboard');
const exportRoutes    = require('./routes/export');
const settingsRoutes  = require('./routes/settings');
const syncRoutes      = require('./routes/sync');

// Jobs
const { startScheduler } = require('./jobs/syncJob');

const app  = express();
const PORT = process.env.PORT || 3000;

// ── Security ──────────────────────────────────────────────
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc:  ["'self'", "'unsafe-inline'", "cdn.jsdelivr.net", "cdnjs.cloudflare.com"],
      styleSrc:   ["'self'", "'unsafe-inline'", "cdn.jsdelivr.net", "cdnjs.cloudflare.com"],
      imgSrc:     ["'self'", "data:"],
      fontSrc:    ["'self'", "cdnjs.cloudflare.com"],
    }
  }
}));
app.use(cors({ origin: process.env.CORS_ORIGIN || '*' }));

// ── Rate limiting ─────────────────────────────────────────
app.use('/api/', rateLimit({
  windowMs: parseInt(process.env.RATE_LIMIT_WINDOW_MS) || 900000,
  max:      parseInt(process.env.RATE_LIMIT_MAX)        || 200,
  standardHeaders: true,
  legacyHeaders:   false,
  message: { error: 'Too many requests, please try again later.' }
}));

// ── Middleware ────────────────────────────────────────────
app.use(compression());
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true }));
app.use(morgan('combined', { stream: { write: msg => logger.info(msg.trim()) } }));

// ── Static files ──────────────────────────────────────────
app.use(express.static(path.join(__dirname, '../frontend/public')));

// ── API Routes ────────────────────────────────────────────
app.use('/api/organizations', orgRoutes);
app.use('/api/users',         userRoutes);
app.use('/api/dashboard',     dashboardRoutes);
app.use('/api/export',        exportRoutes);
app.use('/api/settings',      settingsRoutes);
app.use('/api/sync',          syncRoutes);

// ── Frontend routes ───────────────────────────────────────
const pages = ['/', '/settings', '/users', '/reports'];
pages.forEach(page => {
  app.get(page, (req, res) => {
    const file = page === '/' ? 'index' : page.replace('/', '');
    res.sendFile(path.join(__dirname, `../frontend/public/${file}.html`));
  });
});

// ── Health check ──────────────────────────────────────────
app.get('/health', (req, res) => res.json({ status: 'ok', ts: new Date().toISOString() }));

// ── 404 ───────────────────────────────────────────────────
app.use((req, res) => res.status(404).json({ error: 'Not found' }));

// ── Global error handler ──────────────────────────────────
app.use((err, req, res, next) => {
  logger.error(err.stack || err.message);
  res.status(err.status || 500).json({ error: err.message || 'Internal server error' });
});

// ── Boot ──────────────────────────────────────────────────
async function boot() {
  try {
    initDb();
    logger.info('Database ready');

    startScheduler();
    logger.info('Scheduler started');

    app.listen(PORT, () => {
      logger.info(`🚀 Dashboard running → http://localhost:${PORT}`);
    });
  } catch (err) {
    logger.error(`Boot failed: ${err.message}`);
    process.exit(1);
  }
}

boot();
