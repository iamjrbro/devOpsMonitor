'use strict';
const express = require('express');
const { getDb } = require('../database/init');
const logger    = require('../utils/logger');
const router    = express.Router();

// GET /api/users
router.get('/', (req, res) => {
  try {
    const {
      org, license, recommendation, category,
      search, minScore, maxScore,
      page = 1, limit = 50,
      sortBy = 'display_name', sortDir = 'ASC'
    } = req.query;

    const allowed = ['display_name','last_access_date','utilization_score','license_type','user_category'];
    const col     = allowed.includes(sortBy) ? sortBy : 'display_name';
    const dir     = sortDir === 'DESC' ? 'DESC' : 'ASC';
    const offset  = (parseInt(page) - 1) * parseInt(limit);

    const conditions = [];
    const params     = [];

    if (org)            { conditions.push('u.org_name = ?');                     params.push(org); }
    if (license)        { conditions.push('u.license_type = ?');                 params.push(license); }
    if (recommendation) { conditions.push('m.license_recommendation = ?');       params.push(recommendation); }
    if (category)       { conditions.push('m.user_category = ?');                params.push(category); }
    if (search)         { conditions.push('(u.display_name LIKE ? OR u.mail_address LIKE ?)'); params.push(`%${search}%`, `%${search}%`); }
    if (minScore)       { conditions.push('COALESCE(m.utilization_score,0) >= ?'); params.push(parseInt(minScore)); }
    if (maxScore)       { conditions.push('COALESCE(m.utilization_score,0) <= ?'); params.push(parseInt(maxScore)); }

    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';

    const countRow = getDb().prepare(`
      SELECT COUNT(*) as total FROM users u
      LEFT JOIN user_metrics m ON m.user_id = u.id
      ${where}
    `).get(...params);

    const users = getDb().prepare(`
      SELECT
        u.id, u.org_name, u.display_name, u.mail_address, u.principal_name,
        u.license_type, u.license_display_name, u.last_access_date, u.status,
        COALESCE(m.utilization_score, 0)       AS utilization_score,
        COALESCE(m.user_category, 'Unknown')   AS user_category,
        COALESCE(m.license_recommendation, '-') AS license_recommendation,
        m.recommendation_reason,
        COALESCE(m.repo_access_count, 0)       AS repo_access_count,
        COALESCE(m.push_count, 0)              AS push_count,
        COALESCE(m.pr_created_count, 0)        AS pr_created_count,
        COALESCE(m.pr_reviewed_count, 0)       AS pr_reviewed_count,
        COALESCE(m.pipeline_runs, 0)           AS pipeline_runs,
        COALESCE(m.board_views, 0)             AS board_views,
        COALESCE(m.work_item_updates, 0)       AS work_item_updates,
        COALESCE(m.wiki_edits, 0)              AS wiki_edits,
        COALESCE(m.projects_accessed, '[]')    AS projects_accessed
      FROM users u
      LEFT JOIN user_metrics m ON m.user_id = u.id
      ${where}
      ORDER BY ${col === 'utilization_score' || col === 'last_access_date' ? 'm.' + col : 'u.' + col} ${dir}
      LIMIT ? OFFSET ?
    `).all(...params, parseInt(limit), offset);

    res.json({
      data:       users,
      pagination: {
        total: countRow.total,
        page:  parseInt(page),
        limit: parseInt(limit),
        pages: Math.ceil(countRow.total / parseInt(limit))
      }
    });
  } catch (e) {
    logger.error(e.message);
    res.status(500).json({ error: e.message });
  }
});

// GET /api/users/:id
router.get('/:id', (req, res) => {
  try {
    const user = getDb().prepare(`
      SELECT u.*, m.*
      FROM users u LEFT JOIN user_metrics m ON m.user_id = u.id
      WHERE u.id = ?
    `).get(req.params.id);

    if (!user) return res.status(404).json({ error: 'User not found' });
    res.json({ data: user });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// GET /api/users/filters/options  — distinct values for dropdowns
router.get('/filters/options', (req, res) => {
  try {
    const db = getDb();
    res.json({
      organizations:   db.prepare('SELECT DISTINCT name FROM organizations ORDER BY name').all().map(r => r.name),
      licenses:        db.prepare('SELECT DISTINCT license_type FROM users WHERE license_type IS NOT NULL ORDER BY license_type').all().map(r => r.license_type),
      recommendations: db.prepare('SELECT DISTINCT license_recommendation FROM user_metrics ORDER BY license_recommendation').all().map(r => r.license_recommendation),
      categories:      db.prepare('SELECT DISTINCT user_category FROM user_metrics ORDER BY user_category').all().map(r => r.user_category)
    });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

module.exports = router;
