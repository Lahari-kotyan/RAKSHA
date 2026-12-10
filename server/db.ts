import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type {
  AgentTrace,
  AuditLogEntry,
  DuplicateStatus,
  EvaluationMetricsReport,
  ExtractionMode,
  IncidentRecord,
  IncidentStats,
  IncidentType,
  LocationConfidence,
  PriorityLevel,
  ResourceRecommendation,
  VerificationStatus,
} from '../src/types.ts';

interface IncidentRow {
  id: string;
  source_channel: string;
  redacted_message: string;
  pii_redacted_count: number;
  detected_language: string;
  incident_type: string;
  location_text: string | null;
  district: string | null;
  state_region: string | null;
  latitude: number | null;
  longitude: number | null;
  location_confidence: string;
  location_evidence: string | null;
  people_affected: number | null;
  people_affected_evidence: string | null;
  injuries_summary: string | null;
  injury_count: number | null;
  resources_needed: string;
  urgency_signals: string;
  evidence_quotes: string;
  explanation: string;
  extraction_confidence: number | null;
  priority: string;
  priority_score: number;
  priority_reason: string;
  duplicate_status: string;
  duplicate_of_id: string | null;
  duplicate_reason: string | null;
  recommended_teams: string;
  verification_status: string;
  verified_by: string | null;
  verified_at: string | null;
  verification_notes: string | null;
  extraction_mode: string;
  fallback_reason: string | null;
  security_flags: string;
  audit_verdict: string;
  audit_notes: string;
  agent_traces: string;
  is_simulation: number;
  created_at: string;
  updated_at: string;
}

function safeParseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function mapRowToIncident(row: IncidentRow): IncidentRecord {
  return {
    id: row.id,
    source_channel: row.source_channel,
    redacted_message: row.redacted_message,
    pii_redacted_count: row.pii_redacted_count,
    detected_language: row.detected_language,
    incident_type: row.incident_type as IncidentType,
    location_text: row.location_text,
    district: row.district,
    state_region: row.state_region,
    latitude: row.latitude,
    longitude: row.longitude,
    location_confidence: row.location_confidence as LocationConfidence,
    location_evidence: row.location_evidence,
    people_affected: row.people_affected,
    people_affected_evidence: row.people_affected_evidence,
    injuries_summary: row.injuries_summary,
    injury_count: row.injury_count,
    resources_needed: safeParseJson<string[]>(row.resources_needed, []),
    urgency_signals: safeParseJson<string[]>(row.urgency_signals, []),
    evidence_quotes: safeParseJson<string[]>(row.evidence_quotes, []),
    explanation: row.explanation,
    extraction_confidence: row.extraction_confidence,
    priority: row.priority as PriorityLevel,
    priority_score: row.priority_score,
    priority_reason: row.priority_reason,
    duplicate_status: row.duplicate_status as DuplicateStatus,
    duplicate_of_id: row.duplicate_of_id,
    duplicate_reason: row.duplicate_reason,
    recommended_teams: safeParseJson<ResourceRecommendation[]>(row.recommended_teams, []),
    verification_status: row.verification_status as VerificationStatus,
    verified_by: row.verified_by,
    verified_at: row.verified_at,
    verification_notes: row.verification_notes,
    extraction_mode: row.extraction_mode as ExtractionMode,
    fallback_reason: row.fallback_reason,
    security_flags: safeParseJson<string[]>(row.security_flags, []),
    audit_verdict: row.audit_verdict as IncidentRecord['audit_verdict'],
    audit_notes: row.audit_notes,
    agent_traces: safeParseJson<AgentTrace[]>(row.agent_traces, []),
    is_simulation: row.is_simulation === 1,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

export class RakshaDatabase {
  public db: DatabaseSync;

  constructor(dbPath?: string) {
    const resolvedPath =
      dbPath ||
      process.env.RAKSHA_DB_PATH ||
      path.resolve(process.cwd(), 'data', 'raksha.sqlite');

    if (resolvedPath !== ':memory:') {
      fs.mkdirSync(path.dirname(resolvedPath), { recursive: true });
    }

    this.db = new DatabaseSync(resolvedPath);
    this.initSchema();
  }

  private initSchema(): void {
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA foreign_keys = ON;

      CREATE TABLE IF NOT EXISTS incidents (
        id TEXT PRIMARY KEY,
        source_channel TEXT NOT NULL,
        redacted_message TEXT NOT NULL,
        pii_redacted_count INTEGER NOT NULL DEFAULT 0,
        detected_language TEXT NOT NULL,
        incident_type TEXT NOT NULL,
        location_text TEXT,
        district TEXT,
        state_region TEXT,
        latitude REAL,
        longitude REAL,
        location_confidence TEXT NOT NULL,
        location_evidence TEXT,
        people_affected INTEGER,
        people_affected_evidence TEXT,
        injuries_summary TEXT,
        injury_count INTEGER,
        resources_needed TEXT NOT NULL,
        urgency_signals TEXT NOT NULL,
        evidence_quotes TEXT NOT NULL,
        explanation TEXT NOT NULL,
        extraction_confidence REAL,
        priority TEXT NOT NULL,
        priority_score INTEGER NOT NULL,
        priority_reason TEXT NOT NULL,
        duplicate_status TEXT NOT NULL,
        duplicate_of_id TEXT,
        duplicate_reason TEXT,
        recommended_teams TEXT NOT NULL,
        verification_status TEXT NOT NULL,
        verified_by TEXT,
        verified_at TEXT,
        verification_notes TEXT,
        extraction_mode TEXT NOT NULL,
        fallback_reason TEXT,
        security_flags TEXT NOT NULL,
        audit_verdict TEXT NOT NULL,
        audit_notes TEXT NOT NULL,
        agent_traces TEXT NOT NULL,
        is_simulation INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS audit_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        incident_id TEXT NOT NULL,
        action TEXT NOT NULL,
        actor TEXT NOT NULL,
        reason TEXT NOT NULL,
        previous_state TEXT,
        new_state TEXT,
        created_at TEXT NOT NULL,
        FOREIGN KEY (incident_id) REFERENCES incidents(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS evaluation_runs (
        run_id TEXT PRIMARY KEY,
        engine TEXT NOT NULL,
        report_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_incidents_priority_score ON incidents(priority_score DESC);
      CREATE INDEX IF NOT EXISTS idx_incidents_verification ON incidents(verification_status);
      CREATE INDEX IF NOT EXISTS idx_audit_incident ON audit_logs(incident_id, created_at DESC);
    `);
  }

  public insertIncident(incident: IncidentRecord, actor = 'system-pipeline'): IncidentRecord {
    const stmt = this.db.prepare(`
      INSERT INTO incidents (
        id, source_channel, redacted_message, pii_redacted_count,
        detected_language, incident_type, location_text, district, state_region,
        latitude, longitude, location_confidence, location_evidence,
        people_affected, people_affected_evidence, injuries_summary, injury_count,
        resources_needed, urgency_signals, evidence_quotes, explanation,
        extraction_confidence, priority, priority_score, priority_reason,
        duplicate_status, duplicate_of_id, duplicate_reason, recommended_teams,
        verification_status, verified_by, verified_at, verification_notes,
        extraction_mode, fallback_reason, security_flags, audit_verdict,
        audit_notes, agent_traces, is_simulation, created_at, updated_at
      ) VALUES (
        ?, ?, ?, ?,
        ?, ?, ?, ?, ?,
        ?, ?, ?, ?,
        ?, ?, ?, ?,
        ?, ?, ?, ?,
        ?, ?, ?, ?,
        ?, ?, ?, ?,
        ?, ?, ?, ?,
        ?, ?, ?, ?,
        ?, ?, ?, ?, ?
      )
    `);

    stmt.run(
      incident.id,
      incident.source_channel,
      incident.redacted_message,
      incident.pii_redacted_count,
      incident.detected_language,
      incident.incident_type,
      incident.location_text,
      incident.district,
      incident.state_region,
      incident.latitude,
      incident.longitude,
      incident.location_confidence,
      incident.location_evidence,
      incident.people_affected,
      incident.people_affected_evidence,
      incident.injuries_summary,
      incident.injury_count,
      JSON.stringify(incident.resources_needed),
      JSON.stringify(incident.urgency_signals),
      JSON.stringify(incident.evidence_quotes),
      incident.explanation,
      incident.extraction_confidence,
      incident.priority,
      incident.priority_score,
      incident.priority_reason,
      incident.duplicate_status,
      incident.duplicate_of_id,
      incident.duplicate_reason,
      JSON.stringify(incident.recommended_teams),
      incident.verification_status,
      incident.verified_by,
      incident.verified_at,
      incident.verification_notes,
      incident.extraction_mode,
      incident.fallback_reason,
      JSON.stringify(incident.security_flags),
      incident.audit_verdict,
      incident.audit_notes,
      JSON.stringify(incident.agent_traces),
      incident.is_simulation ? 1 : 0,
      incident.created_at,
      incident.updated_at,
    );

    this.addAuditLog({
      incident_id: incident.id,
      action: 'ingested',
      actor,
      reason: `Ingested via ${incident.source_channel} (${incident.extraction_mode})`,
      previous_state: null,
      new_state: JSON.stringify({
        priority: incident.priority,
        verification_status: incident.verification_status,
        location_text: incident.location_text,
      }),
      created_at: incident.created_at,
    });

    return incident;
  }

  public addAuditLog(entry: Omit<AuditLogEntry, 'id'>): void {
    const stmt = this.db.prepare(`
      INSERT INTO audit_logs (incident_id, action, actor, reason, previous_state, new_state, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);
    stmt.run(
      entry.incident_id,
      entry.action,
      entry.actor,
      entry.reason,
      entry.previous_state,
      entry.new_state,
      entry.created_at,
    );
  }

  public getIncidentById(id: string): IncidentRecord | null {
    const stmt = this.db.prepare('SELECT * FROM incidents WHERE id = ?');
    const row = stmt.get(id) as IncidentRow | undefined;
    return row ? mapRowToIncident(row) : null;
  }

  public listIncidents(filters?: {
    priority?: string;
    verification_status?: string;
    search?: string;
  }): IncidentRecord[] {
    let query = 'SELECT * FROM incidents WHERE 1=1';
    const params: Array<string> = [];

    if (filters?.priority && filters.priority !== 'All') {
      query += ' AND priority = ?';
      params.push(filters.priority);
    }
    if (filters?.verification_status && filters.verification_status !== 'All') {
      query += ' AND verification_status = ?';
      params.push(filters.verification_status);
    }
    if (filters?.search && filters.search.trim()) {
      query +=
        ' AND (redacted_message LIKE ? OR COALESCE(location_text, "") LIKE ? OR COALESCE(district, "") LIKE ? OR id LIKE ?)';
      const term = `%${filters.search.trim()}%`;
      params.push(term, term, term, term);
    }

    query += ' ORDER BY priority_score DESC, created_at DESC';
    const stmt = this.db.prepare(query);
    const rows = stmt.all(...params) as unknown as IncidentRow[];
    return rows.map(mapRowToIncident);
  }

  public listRecentActiveIncidents(limit = 50): IncidentRecord[] {
    const stmt = this.db.prepare(
      "SELECT * FROM incidents WHERE verification_status != 'rejected' ORDER BY created_at DESC LIMIT ?",
    );
    const rows = stmt.all(limit) as unknown as IncidentRow[];
    return rows.map(mapRowToIncident);
  }

  public getAuditLogs(incidentId?: string): AuditLogEntry[] {
    if (incidentId) {
      const stmt = this.db.prepare(
        'SELECT * FROM audit_logs WHERE incident_id = ? ORDER BY id DESC',
      );
      return stmt.all(incidentId) as unknown as AuditLogEntry[];
    }
    const stmt = this.db.prepare('SELECT * FROM audit_logs ORDER BY id DESC LIMIT 100');
    return stmt.all() as unknown as AuditLogEntry[];
  }

  public updateIncidentVerification(
    id: string,
    payload: {
      action: 'confirmed' | 'edited_and_confirmed' | 'rejected' | 'duplicate_merged' | 'duplicate_dismissed';
      actor: string;
      reason: string;
      updates: Partial<{
        priority: PriorityLevel;
        priority_score: number;
        priority_reason: string;
        incident_type: IncidentType;
        location_text: string | null;
        district: string | null;
        state_region: string | null;
        latitude: number | null;
        longitude: number | null;
        location_confidence: LocationConfidence;
        people_affected: number | null;
        injuries_summary: string | null;
        injury_count: number | null;
        resources_needed: string[];
        duplicate_status: DuplicateStatus;
        duplicate_of_id: string | null;
        duplicate_reason: string | null;
        verification_status: VerificationStatus;
      }>;
    },
  ): IncidentRecord | null {
    const existing = this.getIncidentById(id);
    if (!existing) return null;

    const now = new Date().toISOString();
    const nextPriority = payload.updates.priority ?? existing.priority;
    const nextScore = payload.updates.priority_score ?? existing.priority_score;
    const nextPriorityReason = payload.updates.priority_reason ?? existing.priority_reason;
    const nextIncidentType = payload.updates.incident_type ?? existing.incident_type;
    const nextLocationText =
      payload.updates.location_text !== undefined ? payload.updates.location_text : existing.location_text;
    const nextDistrict =
      payload.updates.district !== undefined ? payload.updates.district : existing.district;
    const nextState =
      payload.updates.state_region !== undefined ? payload.updates.state_region : existing.state_region;
    const nextLat =
      payload.updates.latitude !== undefined ? payload.updates.latitude : existing.latitude;
    const nextLng =
      payload.updates.longitude !== undefined ? payload.updates.longitude : existing.longitude;
    const nextLocConf = payload.updates.location_confidence ?? existing.location_confidence;
    const nextPeople =
      payload.updates.people_affected !== undefined
        ? payload.updates.people_affected
        : existing.people_affected;
    const nextInjuries =
      payload.updates.injuries_summary !== undefined
        ? payload.updates.injuries_summary
        : existing.injuries_summary;
    const nextInjuryCount =
      payload.updates.injury_count !== undefined ? payload.updates.injury_count : existing.injury_count;
    const nextResources = payload.updates.resources_needed ?? existing.resources_needed;
    const nextDupStatus = payload.updates.duplicate_status ?? existing.duplicate_status;
    const nextDupOf =
      payload.updates.duplicate_of_id !== undefined
        ? payload.updates.duplicate_of_id
        : existing.duplicate_of_id;
    const nextDupReason =
      payload.updates.duplicate_reason !== undefined
        ? payload.updates.duplicate_reason
        : existing.duplicate_reason;
    const nextVerifStatus = payload.updates.verification_status ?? existing.verification_status;

    const verifiedAt =
      nextVerifStatus === 'confirmed' || nextVerifStatus === 'rejected'
        ? now
        : existing.verified_at;
    const verifiedBy =
      nextVerifStatus === 'confirmed' || nextVerifStatus === 'rejected'
        ? payload.actor
        : existing.verified_by;

    const stmt = this.db.prepare(`
      UPDATE incidents SET
        priority = ?,
        priority_score = ?,
        priority_reason = ?,
        incident_type = ?,
        location_text = ?,
        district = ?,
        state_region = ?,
        latitude = ?,
        longitude = ?,
        location_confidence = ?,
        people_affected = ?,
        injuries_summary = ?,
        injury_count = ?,
        resources_needed = ?,
        duplicate_status = ?,
        duplicate_of_id = ?,
        duplicate_reason = ?,
        verification_status = ?,
        verified_by = ?,
        verified_at = ?,
        verification_notes = ?,
        updated_at = ?
      WHERE id = ?
    `);

    stmt.run(
      nextPriority,
      nextScore,
      nextPriorityReason,
      nextIncidentType,
      nextLocationText,
      nextDistrict,
      nextState,
      nextLat,
      nextLng,
      nextLocConf,
      nextPeople,
      nextInjuries,
      nextInjuryCount,
      JSON.stringify(nextResources),
      nextDupStatus,
      nextDupOf,
      nextDupReason,
      nextVerifStatus,
      verifiedBy,
      verifiedAt,
      payload.reason,
      now,
      id,
    );

    const prevSnapshot = {
      priority: existing.priority,
      incident_type: existing.incident_type,
      location_text: existing.location_text,
      latitude: existing.latitude,
      longitude: existing.longitude,
      people_affected: existing.people_affected,
      duplicate_status: existing.duplicate_status,
      verification_status: existing.verification_status,
    };

    const nextSnapshot = {
      priority: nextPriority,
      incident_type: nextIncidentType,
      location_text: nextLocationText,
      latitude: nextLat,
      longitude: nextLng,
      people_affected: nextPeople,
      duplicate_status: nextDupStatus,
      verification_status: nextVerifStatus,
    };

    this.addAuditLog({
      incident_id: id,
      action: payload.action,
      actor: payload.actor,
      reason: payload.reason,
      previous_state: JSON.stringify(prevSnapshot),
      new_state: JSON.stringify(nextSnapshot),
      created_at: now,
    });

    return this.getIncidentById(id);
  }

  public replaceIncidentWithReprocessedExtraction(
    id: string,
    reprocessed: IncidentRecord,
    actor = 'system-reprocessor',
  ): IncidentRecord | null {
    const existing = this.getIncidentById(id);
    if (!existing) return null;

    const now = new Date().toISOString();
    const stmt = this.db.prepare(`
      UPDATE incidents SET
        detected_language = ?,
        incident_type = ?,
        location_text = ?,
        district = ?,
        state_region = ?,
        latitude = ?,
        longitude = ?,
        location_confidence = ?,
        location_evidence = ?,
        people_affected = ?,
        people_affected_evidence = ?,
        injuries_summary = ?,
        injury_count = ?,
        resources_needed = ?,
        urgency_signals = ?,
        evidence_quotes = ?,
        explanation = ?,
        extraction_confidence = ?,
        priority = ?,
        priority_score = ?,
        priority_reason = ?,
        duplicate_status = ?,
        duplicate_of_id = ?,
        duplicate_reason = ?,
        recommended_teams = ?,
        verification_status = ?,
        extraction_mode = ?,
        fallback_reason = ?,
        security_flags = ?,
        audit_verdict = ?,
        audit_notes = ?,
        agent_traces = ?,
        updated_at = ?
      WHERE id = ?
    `);

    stmt.run(
      reprocessed.detected_language,
      reprocessed.incident_type,
      reprocessed.location_text,
      reprocessed.district,
      reprocessed.state_region,
      reprocessed.latitude,
      reprocessed.longitude,
      reprocessed.location_confidence,
      reprocessed.location_evidence,
      reprocessed.people_affected,
      reprocessed.people_affected_evidence,
      reprocessed.injuries_summary,
      reprocessed.injury_count,
      JSON.stringify(reprocessed.resources_needed),
      JSON.stringify(reprocessed.urgency_signals),
      JSON.stringify(reprocessed.evidence_quotes),
      reprocessed.explanation,
      reprocessed.extraction_confidence,
      reprocessed.priority,
      reprocessed.priority_score,
      reprocessed.priority_reason,
      reprocessed.duplicate_status,
      reprocessed.duplicate_of_id,
      reprocessed.duplicate_reason,
      JSON.stringify(reprocessed.recommended_teams),
      'pending_review',
      reprocessed.extraction_mode,
      reprocessed.fallback_reason,
      JSON.stringify(reprocessed.security_flags),
      reprocessed.audit_verdict,
      reprocessed.audit_notes,
      JSON.stringify(reprocessed.agent_traces),
      now,
      id,
    );

    this.addAuditLog({
      incident_id: id,
      action: 'edited_and_confirmed',
      actor,
      reason: `Reprocessed extraction (${reprocessed.extraction_mode})`,
      previous_state: JSON.stringify({
        extraction_mode: existing.extraction_mode,
        priority: existing.priority,
        location_text: existing.location_text,
      }),
      new_state: JSON.stringify({
        extraction_mode: reprocessed.extraction_mode,
        priority: reprocessed.priority,
        location_text: reprocessed.location_text,
      }),
      created_at: now,
    });

    return this.getIncidentById(id);
  }

  public getStats(): IncidentStats {
    const row = this.db
      .prepare(
        `
        SELECT
          COUNT(*) AS total,
          SUM(CASE WHEN verification_status = 'pending_review' THEN 1 ELSE 0 END) AS pending_review,
          SUM(CASE WHEN verification_status = 'confirmed' THEN 1 ELSE 0 END) AS confirmed,
          SUM(CASE WHEN verification_status = 'rejected' THEN 1 ELSE 0 END) AS rejected,
          SUM(CASE WHEN priority = 'Critical' AND verification_status != 'rejected' THEN 1 ELSE 0 END) AS critical,
          SUM(CASE WHEN priority = 'High' AND verification_status != 'rejected' THEN 1 ELSE 0 END) AS high,
          SUM(CASE WHEN priority = 'Medium' AND verification_status != 'rejected' THEN 1 ELSE 0 END) AS medium,
          SUM(CASE WHEN priority = 'Low' AND verification_status != 'rejected' THEN 1 ELSE 0 END) AS low,
          SUM(CASE WHEN verification_status = 'confirmed' AND latitude IS NOT NULL AND longitude IS NOT NULL THEN 1 ELSE 0 END) AS verified_geocoded,
          SUM(CASE WHEN duplicate_status = 'candidate_duplicate' AND verification_status != 'rejected' THEN 1 ELSE 0 END) AS candidate_duplicates,
          SUM(CASE WHEN extraction_mode = 'api_error_fallback' THEN 1 ELSE 0 END) AS fallback_queued,
          SUM(CASE WHEN security_flags != '[]' THEN 1 ELSE 0 END) AS security_flagged
        FROM incidents
      `,
      )
      .get() as Record<string, number | null>;

    return {
      total: Number(row.total ?? 0),
      pending_review: Number(row.pending_review ?? 0),
      confirmed: Number(row.confirmed ?? 0),
      rejected: Number(row.rejected ?? 0),
      critical: Number(row.critical ?? 0),
      high: Number(row.high ?? 0),
      medium: Number(row.medium ?? 0),
      low: Number(row.low ?? 0),
      verified_geocoded: Number(row.verified_geocoded ?? 0),
      candidate_duplicates: Number(row.candidate_duplicates ?? 0),
      fallback_queued: Number(row.fallback_queued ?? 0),
      security_flagged: Number(row.security_flagged ?? 0),
    };
  }

  public clearSimulationIncidents(): number {
    const info = this.db.prepare('DELETE FROM incidents WHERE is_simulation = 1').run();
    return Number(info.changes ?? 0);
  }

  public saveEvaluationRun(report: EvaluationMetricsReport): void {
    const stmt = this.db.prepare(`
      INSERT INTO evaluation_runs (run_id, engine, report_json, created_at)
      VALUES (?, ?, ?, ?)
    `);
    stmt.run(report.run_id, report.engine, JSON.stringify(report), report.evaluated_at);
  }

  public getLatestEvaluationRun(): EvaluationMetricsReport | null {
    const row = this.db
      .prepare('SELECT report_json FROM evaluation_runs ORDER BY created_at DESC LIMIT 1')
      .get() as { report_json: string } | undefined;
    if (!row) return null;
    return safeParseJson<EvaluationMetricsReport | null>(row.report_json, null);
  }

  public countIncidents(): number {
    const row = this.db.prepare('SELECT COUNT(*) AS cnt FROM incidents').get() as { cnt: number };
    return Number(row.cnt ?? 0);
  }
}
