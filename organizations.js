'use strict';
const express = require('express');
const { body, param, validationResult } = require('express-validator');
const { getDb }  = require('../database/init');
const { encrypt, decrypt, maskPat } = require('../utils/encryption');
const AzureDevOpsClient = require('../services/azdoClient');
const logger = require('../utils/logger');
const router = express.Router();

const validate = (req, res, next) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });
  next();
};

// GET /api/organizations
router.get('/', (req, res) => {
  try {
    const orgs = getDb().prepare(`
      SELECT id, name, url, enabled, last_sync_at, created_at,
             (SELECT COUNT(*) FROM users WHERE org_name = organizations.name) as user_count
      FROM organizations ORDER BY name
    `).all();

    res.json({ data: orgs });
  } catch (e) {
    logger.error(e.message);
    res.status(500).json({ error: e.message });
  }
});

// POST /api/organizations
router.post('/',
  body('name').trim().notEmpty().withMessage('Organization name required'),
  body('pat').notEmpty().withMessage('PAT token required'),
  validate,
  async (req, res) => {
    const { name, pat, url } = req.body;
    const orgUrl = url || `https://dev.azure.com/${name}`;

    try {
      // Validate connection first
      const client = new AzureDevOpsClient(name, pat);
      const test   = await client.validateConnection();
      if (!test.valid) {
        return res.status(400).json({ error: `Cannot connect to Azure DevOps: ${test.message}` });
      }

      const encrypted = encrypt(pat);
      getDb().prepare(`
        INSERT INTO organizations (name, url, pat_encrypted)
        VALUES (?, ?, ?)
        ON CONFLICT(name) DO UPDATE SET url=excluded.url, pat_encrypted=excluded.pat_encrypted, updated_at=datetime('now')
      `).run(name, orgUrl, encrypted);

      res.json({ success: true, message: `Organization "${name}" saved successfully` });
    } catch (e) {
      logger.error(e.message);
      res.status(500).json({ error: e.message });
    }
  }
);

// DELETE /api/organizations/:id
router.delete('/:id', param('id').isInt(), validate, (req, res) => {
  try {
    getDb().prepare('DELETE FROM organizations WHERE id = ?').run(req.params.id);
    res.json({ success: true });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// POST /api/organizations/:id/toggle
router.post('/:id/toggle', param('id').isInt(), validate, (req, res) => {
  try {
    getDb().prepare(`
      UPDATE organizations SET enabled = CASE WHEN enabled=1 THEN 0 ELSE 1 END WHERE id=?
    `).run(req.params.id);
    res.json({ success: true });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// GET /api/organizations/:id/pat  (masked)
router.get('/:id/pat', param('id').isInt(), validate, (req, res) => {
  try {
    const row = getDb().prepare('SELECT pat_encrypted FROM organizations WHERE id=?').get(req.params.id);
    if (!row) return res.status(404).json({ error: 'Not found' });
    const plain = decrypt(row.pat_encrypted);
    res.json({ masked: maskPat(plain) });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

module.exports = router;
