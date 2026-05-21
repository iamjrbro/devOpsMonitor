'use strict';
const express = require('express');
const { getDb } = require('../database/init');
const logger    = require('../utils/logger');
const router    = express.Router();

// GET /api/dashboard/summary
router.get('/summary', (req, res) => {
  try {
    const { org } = req.query;
    const db = getDb();
    const orgFilter = org ? 'AND u.org_name = ?' : '';
    const p = org ? [org] : [];

    const summary = db.prepare(`
      SELECT
        COUNT(DISTINCT u.id)                                                      AS total_users,
        COUNT(DISTINCT CASE WHEN u.license_type IN ('express','advanced') THEN u.id END) AS basic_users,
        COUNT(DISTINCT CASE WHEN u.license_type = 'stakeholder' THEN u.id END)   AS stakeholder_users,
        COUNT(DISTINCT CASE WHEN m.license_recommendation = 'KEEP_BASIC' THEN u.id END)                AS keep_basic,
        COUNT(DISTINCT CASE WHEN m.license_recommendation = 'DOWNGRADE_TO_STAKEHOLDER' THEN u.id END) AS downgrade_candidates,
        COUNT(DISTINCT CASE WHEN m.license_recommendation = 'REMOVE_LICENSE' THEN u.id END)           AS remove_candidates,
        COUNT(DISTINCT CASE WHEN m.license_recommendation = 'REVIEW_REQUIRED' THEN u.id END)          AS review_required,
        COUNT(DISTINCT CASE WHEN m.user_category = 'Inactive' THEN u.id END)     AS inactive_users,
        ROUND(AVG(COALESCE(m.utilization_score, 0)), 1)                           AS avg_score
      FROM users u
      LEFT JOIN user_metrics m ON m.user_id = u.id
      WHERE 1=1 ${orgFilter}
    `).get(...p);

    // Savings calculation ($6/user/month for Basic)
    const savings = {
      monthly_usd:  (summary.downgrade_candidates + summary.remove_candidates) * 6,
      annual_usd:   (summary.downgrade_candidates + summary.remove_candidates) * 6 * 12
    };

    // Last sync
    const lastSync = db.prepare(`
      SELECT MAX(completed_at) as last_sync FROM sync_logs WHERE status = 'success'
    `).get();

    res.json({ data: { ...summary, savings, last_sync: lastSync?.last_sync } });
  } catch (e) {
    logger.error(e.message);
    res.status(500).json({ error: e.message });
  }
});

// GET /api/dashboard/charts
router.get('/charts', (req, res) => {
  try {
    const { org } = req.query;
    const db = getDb();
    const orgFilter = org ? 'WHERE u.org_name = ?' : '';
    const p = org ? [org] : [];

    // License distribution
    const licenseDistrib = db.prepare(`
      SELECT COALESCE(u.license_display_name, u.license_type, 'Unknown') AS label, COUNT(*) AS value
      FROM users u ${orgFilter}
      GROUP BY label ORDER BY value DESC
    `).all(...p);

    // Category distribution
    const categoryDistrib = db.prepare(`
      SELECT COALESCE(m.user_category, 'Unknown') AS label, COUNT(*) AS value
      FROM users u LEFT JOIN user_metrics m ON m.user_id = u.id
      ${orgFilter}
      GROUP BY label ORDER BY value DESC
    `).all(...p);

    // Recommendation distribution
    const recDistrib = db.prepare(`
      SELECT COALESCE(m.license_recommendation, 'UNKNOWN') AS label, COUNT(*) AS value
      FROM users u LEFT JOIN user_metrics m ON m.user_id = u.id
      ${orgFilter}
      GROUP BY label ORDER BY value DESC
    `).all(...p);

    // Score histogram  (buckets 0-10, 11-30, 31-60, 61-80, 81-100)
    const scoreHist = db.prepare(`
      SELECT
        CASE
          WHEN COALESCE(m.utilization_score,0) = 0       THEN '0 (Sem uso)'
          WHEN COALESCE(m.utilization_score,0) <= 20      THEN '1-20 (Baixo)'
          WHEN COALESCE(m.utilization_score,0) <= 50      THEN '21-50 (Moderado)'
          WHEN COALESCE(m.utilization_score,0) <= 80      THEN '51-80 (Ativo)'
          ELSE '81-100 (Intenso)'
        END AS label,
        COUNT(*) AS value
      FROM users u LEFT JOIN user_metrics m ON m.user_id = u.id
      ${orgFilter}
      GROUP BY label ORDER BY MIN(COALESCE(m.utilization_score,0))
    `).all(...p);

    // Resource usage aggregates
    const resources = db.prepare(`
      SELECT
        SUM(COALESCE(m.repo_access_count,0))  AS repos,
        SUM(COALESCE(m.push_count,0))         AS pushes,
        SUM(COALESCE(m.pr_created_count,0))   AS prs_created,
        SUM(COALESCE(m.pr_reviewed_count,0))  AS prs_reviewed,
        SUM(COALESCE(m.pipeline_runs,0))      AS pipelines,
        SUM(COALESCE(m.board_views,0))        AS board_views,
        SUM(COALESCE(m.work_item_updates,0))  AS work_items,
        SUM(COALESCE(m.wiki_edits,0))         AS wiki_edits
      FROM users u LEFT JOIN user_metrics m ON m.user_id = u.id
      ${orgFilter}
    `).get(...p);

    // Per-org summary (multi-org)
    const perOrg = db.prepare(`
      SELECT u.org_name,
        COUNT(*) as users,
        COUNT(CASE WHEN m.license_recommendation='DOWNGRADE_TO_STAKEHOLDER' THEN 1 END) as downgrade,
        COUNT(CASE WHEN m.license_recommendation='REMOVE_LICENSE' THEN 1 END) as remove
      FROM users u LEFT JOIN user_metrics m ON m.user_id = u.id
      GROUP BY u.org_name ORDER BY users DESC
    `).all();

    res.json({
      data: { licenseDistrib, categoryDistrib, recDistrib, scoreHist, resources, perOrg }
    });
  } catch (e) {
    logger.error(e.message);
    res.status(500).json({ error: e.message });
  }
});

// GET /api/dashboard/sync-logs
router.get('/sync-logs', (req, res) => {
  try {
    const logs = getDb().prepare(`
      SELECT * FROM sync_logs ORDER BY started_at DESC LIMIT 20
    `).all();
    res.json({ data: logs });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

module.exports = router;
