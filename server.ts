import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { z } from 'zod';
import { runFiveAgentIntakePipeline, runPlannerAgent } from './server/agents/pipeline.ts';
import { SIMULATE_NIGHT_SCENARIO } from './server/data/simulate_night.ts';
import { RakshaDatabase } from './server/db.ts';
import { runLiveEvaluation } from './server/evaluation.ts';
import { VERIFIED_GAZETTEER } from './server/gazetteer.ts';
import {
  ACTIVE_GEMINI_MODEL,
  isGeminiConfigured,
  isSimulatedOutage,
  setSimulatedOutage,
} from './server/gemini.ts';
import { PROMPT_VERSIONS } from './server/prompts.ts';
import { sanitizeAndRedactMessage } from './server/security.ts';
import { seedInitialBaselineIfEmpty } from './server/seed.ts';
import type { IncidentRecord, PriorityLevel } from './src/types.ts';

const IntakeSchema = z.object({
  message: z.string().trim().min(3, 'Message must be at least 3 characters').max(2000),
  source_channel: z.string().trim().min(1).max(60).default('WhatsApp'),
  is_simulation: z.boolean().optional(),
  use_offline_baseline: z.boolean().optional(),
  simulate_outage: z.boolean().optional(),
});

const BulkIntakeSchema = z.object({
  messages: z
    .array(
      z.object({
        message: z.string().trim().min(3).max(2000),
        source_channel: z.string().trim().min(1).max(60).default('Bulk CSV'),
      }),
    )
    .min(1)
    .max(25),
  is_simulation: z.boolean().optional(),
  use_offline_baseline: z.boolean().optional(),
  simulate_outage: z.boolean().optional(),
});

const ManualIntakeSchema = z.object({
  message: z.string().trim().min(3).max(2000),
  source_channel: z.string().trim().min(1).max(60).default('Manual Entry'),
  incident_type: z.enum([
    'flood',
    'building_collapse',
    'fire',
    'medical_emergency',
    'landslide',
    'cyclone_storm',
    'power_utility',
    'road_blockage',
    'supply_shortage',
    'other',
    'unknown',
  ]),
  priority: z.enum(['Critical', 'High', 'Medium', 'Low']),
  location_text: z.string().trim().max(180).nullable().optional(),
  district: z.string().trim().max(120).nullable().optional(),
  state_region: z.string().trim().max(120).nullable().optional(),
  latitude: z.number().min(-90).max(90).nullable().optional(),
  longitude: z.number().min(-180).max(180).nullable().optional(),
  people_affected: z.number().int().min(0).max(1000000).nullable().optional(),
  injuries_summary: z.string().trim().max(240).nullable().optional(),
  injury_count: z.number().int().min(0).max(100000).nullable().optional(),
  resources_needed: z.array(z.string().trim().max(80)).max(8).optional(),
  confirm_immediately: z.boolean().default(false),
  operator_name: z.string().trim().min(2).max(80).default('Duty Operator'),
  notes: z.string().trim().max(400).default('Manual operator intake'),
});

const VerifySchema = z.object({
  action: z.enum([
    'confirmed',
    'edited_and_confirmed',
    'rejected',
    'duplicate_merged',
    'duplicate_dismissed',
  ]),
  actor: z.string().trim().min(2).max(80),
  reason: z.string().trim().min(2).max(500),
  updates: z
    .object({
      priority: z.enum(['Critical', 'High', 'Medium', 'Low']).optional(),
      incident_type: z
        .enum([
          'flood',
          'building_collapse',
          'fire',
          'medical_emergency',
          'landslide',
          'cyclone_storm',
          'power_utility',
          'road_blockage',
          'supply_shortage',
          'other',
          'unknown',
        ])
        .optional(),
      location_text: z.string().max(180).nullable().optional(),
      district: z.string().max(120).nullable().optional(),
      state_region: z.string().max(120).nullable().optional(),
      latitude: z.number().min(-90).max(90).nullable().optional(),
      longitude: z.number().min(-180).max(180).nullable().optional(),
      location_confidence: z.enum(['high', 'medium', 'low', 'unknown']).optional(),
      people_affected: z.number().int().min(0).max(1000000).nullable().optional(),
      injuries_summary: z.string().max(240).nullable().optional(),
      injury_count: z.number().int().min(0).max(100000).nullable().optional(),
      resources_needed: z.array(z.string().max(80)).max(8).optional(),
      duplicate_status: z.enum(['distinct', 'candidate_duplicate', 'merged']).optional(),
      duplicate_of_id: z.string().max(64).nullable().optional(),
      duplicate_reason: z.string().max(400).nullable().optional(),
    })
    .optional(),
});

function priorityToDefaultScore(p: PriorityLevel): number {
  switch (p) {
    case 'Critical':
      return 92;
    case 'High':
      return 74;
    case 'Medium':
      return 48;
    case 'Low':
      return 22;
  }
}

export async function createRakshaApp(dbPath?: string) {
  const db = new RakshaDatabase(dbPath);
  await seedInitialBaselineIfEmpty(db);

  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '256kb' }));
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  app.get('/api/health', (_req, res) => {
    res.json({
      gemini_configured: isGeminiConfigured(),
      db_configured: Boolean(process.env.RAKSHA_DB_PATH && process.env.RAKSHA_DB_PATH.trim().length > 0),
      simulated_outage: isSimulatedOutage(),
      active_model: ACTIVE_GEMINI_MODEL,
      prompt_versions: PROMPT_VERSIONS,
    });
  });

  app.post('/api/health/simulated-outage', (req, res) => {
    const parsed = z.object({ enabled: z.boolean() }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid request body' });
      return;
    }
    setSimulatedOutage(parsed.data.enabled);
    res.json({
      simulated_outage: isSimulatedOutage(),
      gemini_configured: isGeminiConfigured(),
    });
  });

  app.get('/api/gazetteer', (_req, res) => {
    res.json({ entries: VERIFIED_GAZETTEER });
  });

  app.get('/api/incidents', (req, res) => {
    const priority = typeof req.query.priority === 'string' ? req.query.priority : 'All';
    const verification_status =
      typeof req.query.verification_status === 'string'
        ? req.query.verification_status
        : 'All';
    const search = typeof req.query.search === 'string' ? req.query.search : '';

    const incidents = db.listIncidents({ priority, verification_status, search });
    const stats = db.getStats();
    res.json({ incidents, stats });
  });

  app.get('/api/incidents/verified-map', (_req, res) => {
    const all = db.listIncidents();
    const verifiedGeocoded = all.filter(
      (i) =>
        i.verification_status === 'confirmed' &&
        i.latitude !== null &&
        i.longitude !== null,
    );
    const excludedCount = all.length - verifiedGeocoded.length;
    res.json({
      incidents: verifiedGeocoded,
      verified_count: verifiedGeocoded.length,
      excluded_count: excludedCount,
    });
  });

  app.get('/api/incidents/:id', (req, res) => {
    const incident = db.getIncidentById(req.params.id);
    if (!incident) {
      res.status(404).json({ error: 'Incident not found' });
      return;
    }
    const audit_logs = db.getAuditLogs(req.params.id);
    res.json({ incident, audit_logs });
  });

  app.post('/api/incidents/intake', async (req, res) => {
    const parsed = IntakeSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid intake payload' });
      return;
    }

    try {
      const existingActive = db.listRecentActiveIncidents(40);
      const incident = await runFiveAgentIntakePipeline({
        message: parsed.data.message,
        sourceChannel: parsed.data.source_channel,
        existingActiveIncidents: existingActive,
        isSimulation: parsed.data.is_simulation ?? false,
        forceFallbackRuleBaseline: parsed.data.use_offline_baseline ?? false,
        simulateOutage: parsed.data.simulate_outage ?? false,
      });

      db.insertIncident(incident, 'intake-pipeline');
      res.status(201).json({ incident, stats: db.getStats() });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to process intake message',
      });
    }
  });

  app.post('/api/incidents/bulk', async (req, res) => {
    const parsed = BulkIntakeSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid bulk payload' });
      return;
    }

    try {
      const created: IncidentRecord[] = [];
      for (const item of parsed.data.messages) {
        const existingActive = db.listRecentActiveIncidents(40);
        const incident = await runFiveAgentIntakePipeline({
          message: item.message,
          sourceChannel: item.source_channel,
          existingActiveIncidents: existingActive,
          isSimulation: parsed.data.is_simulation ?? false,
          forceFallbackRuleBaseline: parsed.data.use_offline_baseline ?? false,
          simulateOutage: parsed.data.simulate_outage ?? false,
        });
        db.insertIncident(incident, 'bulk-intake-pipeline');
        created.push(incident);
      }
      res.status(201).json({ incidents: created, count: created.length, stats: db.getStats() });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to process bulk intake',
      });
    }
  });

  app.post('/api/incidents/manual', (req, res) => {
    const parsed = ManualIntakeSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid manual intake payload' });
      return;
    }

    const d = parsed.data;
    const now = new Date().toISOString();
    const id = `RAK-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
    const sanitized = sanitizeAndRedactMessage(d.message);
    const hasCoords = d.latitude !== null && d.latitude !== undefined && d.longitude !== null && d.longitude !== undefined;
    const locText = d.location_text && d.location_text.length > 0 ? d.location_text : null;

    const planner = runPlannerAgent(
      {
        detected_language: 'Manual Entry',
        incident_type: d.incident_type,
        location_text: locText,
        district: d.district ?? null,
        location_confidence: hasCoords ? 'high' : locText ? 'medium' : 'unknown',
        location_evidence: locText,
        people_affected: d.people_affected ?? null,
        people_affected_evidence: d.people_affected !== null && d.people_affected !== undefined ? `Manual entry: ${d.people_affected}` : null,
        injuries_summary: d.injuries_summary ?? null,
        injury_count: d.injury_count ?? null,
        resources_needed: d.resources_needed ?? [],
        urgency_signals: [],
        evidence_quotes: [],
        explanation: d.notes,
        extraction_confidence: 1,
      },
      d.priority,
    );

    const score = priorityToDefaultScore(d.priority);
    const record: IncidentRecord = {
      id,
      source_channel: d.source_channel,
      redacted_message: sanitized.redactedText,
      pii_redacted_count: sanitized.piiRedactedCount,
      detected_language: 'Manual Operator Entry',
      incident_type: d.incident_type,
      location_text: locText,
      district: d.district ?? null,
      state_region: d.state_region ?? null,
      latitude: hasCoords ? (d.latitude ?? null) : null,
      longitude: hasCoords ? (d.longitude ?? null) : null,
      location_confidence: hasCoords ? 'high' : locText ? 'medium' : 'unknown',
      location_evidence: locText ? `Operator entry: ${locText}` : null,
      people_affected: d.people_affected ?? null,
      people_affected_evidence:
        d.people_affected !== null && d.people_affected !== undefined
          ? `Operator entered ${d.people_affected}`
          : null,
      injuries_summary: d.injuries_summary ?? null,
      injury_count: d.injury_count ?? null,
      resources_needed: d.resources_needed ?? [],
      urgency_signals: [],
      evidence_quotes: [],
      explanation: `Manual intake logged by ${d.operator_name}: ${d.notes}`,
      extraction_confidence: null,
      priority: d.priority,
      priority_score: score,
      priority_reason: `Manual operator assignment (${d.priority}, ${score}/100): ${d.notes}`,
      duplicate_status: 'distinct',
      duplicate_of_id: null,
      duplicate_reason: 'Logged directly via manual operator intake.',
      recommended_teams: planner.recommended_teams,
      verification_status: d.confirm_immediately ? 'confirmed' : 'pending_review',
      verified_by: d.confirm_immediately ? d.operator_name : null,
      verified_at: d.confirm_immediately ? now : null,
      verification_notes: d.confirm_immediately ? d.notes : null,
      extraction_mode: 'manual_intake',
      fallback_reason: null,
      security_flags: sanitized.securityFlags,
      audit_verdict: sanitized.securityFlags.length > 0 ? 'flagged' : 'pass',
      audit_notes: 'Direct manual intake recorded with PII sanitization.',
      agent_traces: [planner.trace],
      is_simulation: false,
      created_at: now,
      updated_at: now,
    };

    db.insertIncident(record, d.operator_name);
    res.status(201).json({ incident: record, stats: db.getStats() });
  });

  app.post('/api/incidents/:id/verify', (req, res) => {
    const parsed = VerifySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid verification payload' });
      return;
    }

    const existing = db.getIncidentById(req.params.id);
    if (!existing) {
      res.status(404).json({ error: 'Incident not found' });
      return;
    }

    const { action, actor, reason, updates } = parsed.data;

    let verification_status = existing.verification_status;
    if (action === 'confirmed' || action === 'edited_and_confirmed') {
      verification_status = 'confirmed';
    } else if (action === 'rejected') {
      verification_status = 'rejected';
    }

    let duplicate_status = updates?.duplicate_status ?? existing.duplicate_status;
    let duplicate_of_id =
      updates?.duplicate_of_id !== undefined ? updates.duplicate_of_id : existing.duplicate_of_id;
    let duplicate_reason =
      updates?.duplicate_reason !== undefined ? updates.duplicate_reason : existing.duplicate_reason;

    if (action === 'duplicate_merged') {
      // Enforce non-negotiable rule: never merge without reliable location evidence
      const locText = updates?.location_text ?? existing.location_text;
      const locConf = updates?.location_confidence ?? existing.location_confidence;
      if (!locText || locConf === 'unknown' || locConf === 'low') {
        res.status(400).json({
          error: 'Cannot merge reports without reliable location evidence.',
        });
        return;
      }
      duplicate_status = 'merged';
    } else if (action === 'duplicate_dismissed') {
      duplicate_status = 'distinct';
      duplicate_of_id = null;
      duplicate_reason = `Operator dismissed candidate duplicate (${reason})`;
    }

    const nextPriority = updates?.priority ?? existing.priority;
    const nextScore =
      updates?.priority && updates.priority !== existing.priority
        ? priorityToDefaultScore(updates.priority)
        : existing.priority_score;

    const updated = db.updateIncidentVerification(req.params.id, {
      action,
      actor,
      reason,
      updates: {
        ...updates,
        priority: nextPriority,
        priority_score: nextScore,
        priority_reason:
          updates?.priority && updates.priority !== existing.priority
            ? `Operator updated priority to ${updates.priority}: ${reason}`
            : existing.priority_reason,
        duplicate_status,
        duplicate_of_id,
        duplicate_reason,
        verification_status,
      },
    });

    const audit_logs = db.getAuditLogs(req.params.id);
    res.json({ incident: updated, audit_logs, stats: db.getStats() });
  });

  app.post('/api/incidents/:id/retry-extraction', async (req, res) => {
    const existing = db.getIncidentById(req.params.id);
    if (!existing) {
      res.status(404).json({ error: 'Incident not found' });
      return;
    }

    try {
      const others = db.listRecentActiveIncidents(40).filter((i) => i.id !== existing.id);
      const reprocessed = await runFiveAgentIntakePipeline({
        message: existing.redacted_message,
        sourceChannel: existing.source_channel,
        existingActiveIncidents: others,
        isSimulation: existing.is_simulation,
      });

      const updated = db.replaceIncidentWithReprocessedExtraction(
        existing.id,
        reprocessed,
        'system-reprocessor',
      );

      res.json({ incident: updated, stats: db.getStats() });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Retry extraction failed',
      });
    }
  });

  app.get('/api/audit-logs', (_req, res) => {
    res.json({ logs: db.getAuditLogs() });
  });

  app.get('/api/simulate-night/scenario', (_req, res) => {
    res.json({ events: SIMULATE_NIGHT_SCENARIO });
  });

  app.post('/api/simulate-night/step', async (req, res) => {
    const parsed = z
      .object({
        step: z.number().int().min(1).max(SIMULATE_NIGHT_SCENARIO.length),
        use_offline_baseline: z.boolean().optional(),
        simulate_outage: z.boolean().optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid scenario step' });
      return;
    }

    const event = SIMULATE_NIGHT_SCENARIO.find((e) => e.step === parsed.data.step);
    if (!event) {
      res.status(404).json({ error: 'Scenario step not found' });
      return;
    }

    const existingActive = db.listRecentActiveIncidents(40);
    const incident = await runFiveAgentIntakePipeline({
      message: event.message,
      sourceChannel: `${event.source_channel} · ${event.sim_time_ist}`,
      existingActiveIncidents: existingActive,
      isSimulation: true,
      forceFallbackRuleBaseline: parsed.data.use_offline_baseline ?? false,
      simulateOutage: parsed.data.simulate_outage ?? false,
    });

    db.insertIncident(incident, 'simulate-night-replay');
    res.status(201).json({ event, incident, stats: db.getStats() });
  });

  app.post('/api/simulate-night/reset', (_req, res) => {
    const removed = db.clearSimulationIncidents();
    res.json({ removed, stats: db.getStats() });
  });

  app.get('/api/evaluation/latest', async (_req, res) => {
    const latest = db.getLatestEvaluationRun();
    if (latest) {
      res.json({ report: latest });
      return;
    }
    const report = await runLiveEvaluation({ useDeterministicFallback: !isGeminiConfigured() });
    db.saveEvaluationRun(report);
    res.json({ report });
  });

  app.post('/api/evaluation/run', async (req, res) => {
    const parsed = z
      .object({ use_deterministic_fallback: z.boolean().optional() })
      .safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid evaluation request' });
      return;
    }

    try {
      const report = await runLiveEvaluation({
        useDeterministicFallback: parsed.data.use_deterministic_fallback,
      });
      db.saveEvaluationRun(report);
      res.json({ report });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Evaluation failed',
      });
    }
  });

  return { app, db };
}

async function startServer() {
  const port = Number(process.env.PORT ?? 3000);
  const { app } = await createRakshaApp();

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexHtml = path.join(distDir, 'index.html');
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(404).send('Build output not found. Run npm run build.');
      }
    });
  }

  app.listen(port, '0.0.0.0', () => {
    console.log(`RAKSHA server listening on http://0.0.0.0:${port}`);
  });
}

// Start server only when executed directly (allows tests to import createRakshaApp cleanly)
const isDirectRun =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename);
if (isDirectRun) {
  startServer().catch((err) => {
    console.error('Failed to start RAKSHA server:', err);
    process.exit(1);
  });
}
