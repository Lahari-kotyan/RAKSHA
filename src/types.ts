export type PriorityLevel = 'Critical' | 'High' | 'Medium' | 'Low';

export type VerificationStatus = 'pending_review' | 'confirmed' | 'rejected';

export type LocationConfidence = 'high' | 'medium' | 'low' | 'unknown';

export type DuplicateStatus = 'distinct' | 'candidate_duplicate' | 'merged';

export type ExtractionMode = 'gemini' | 'manual_intake' | 'api_error_fallback';

export type IncidentType =
  | 'flood'
  | 'building_collapse'
  | 'fire'
  | 'medical_emergency'
  | 'landslide'
  | 'cyclone_storm'
  | 'power_utility'
  | 'road_blockage'
  | 'supply_shortage'
  | 'other'
  | 'unknown';

export interface ResourceRecommendation {
  resource_type: string;
  quantity: number;
  unit_label: string;
  rationale: string;
  advisory_only: true;
  requires_human_authorization: true;
}

export interface AgentTrace {
  agent: 'Extractor' | 'Prioritizer' | 'Deduper' | 'Planner' | 'Auditor';
  prompt_version: string;
  model: string;
  status: 'completed' | 'fallback' | 'blocked';
  duration_ms: number;
  summary: string;
  details: Record<string, unknown>;
}

export interface AuditLogEntry {
  id: number;
  incident_id: string;
  action:
    | 'ingested'
    | 'confirmed'
    | 'edited_and_confirmed'
    | 'rejected'
    | 'duplicate_merged'
    | 'duplicate_dismissed'
    | 'reprocessed';
  actor: string;
  reason: string;
  previous_state: string | null;
  new_state: string | null;
  created_at: string;
}

export interface IncidentRecord {
  id: string;
  source_channel: string;
  redacted_message: string;
  pii_redacted_count: number;
  detected_language: string;
  incident_type: IncidentType;
  location_text: string | null;
  district: string | null;
  state_region: string | null;
  latitude: number | null;
  longitude: number | null;
  location_confidence: LocationConfidence;
  location_evidence: string | null;
  people_affected: number | null;
  people_affected_evidence: string | null;
  injuries_summary: string | null;
  injury_count: number | null;
  resources_needed: string[];
  urgency_signals: string[];
  evidence_quotes: string[];
  explanation: string;
  extraction_confidence: number | null;
  priority: PriorityLevel;
  priority_score: number;
  priority_reason: string;
  duplicate_status: DuplicateStatus;
  duplicate_of_id: string | null;
  duplicate_reason: string | null;
  recommended_teams: ResourceRecommendation[];
  verification_status: VerificationStatus;
  verified_by: string | null;
  verified_at: string | null;
  verification_notes: string | null;
  extraction_mode: ExtractionMode;
  fallback_reason: string | null;
  security_flags: string[];
  audit_verdict: 'pass' | 'flagged' | 'rejected_ungrounded';
  audit_notes: string;
  agent_traces: AgentTrace[];
  is_simulation: boolean;
  created_at: string;
  updated_at: string;
}

export interface IncidentStats {
  total: number;
  pending_review: number;
  confirmed: number;
  rejected: number;
  critical: number;
  high: number;
  medium: number;
  low: number;
  verified_geocoded: number;
  candidate_duplicates: number;
  fallback_queued: number;
  security_flagged: number;
}

export interface EvaluationCaseResult {
  id: string;
  input_message: string;
  language_expected: string;
  language_predicted: string;
  priority_expected: PriorityLevel;
  priority_predicted: PriorityLevel;
  incident_type_expected: IncidentType;
  incident_type_predicted: IncidentType;
  location_expected: string | null;
  location_predicted: string | null;
  people_affected_expected: number | null;
  people_affected_predicted: number | null;
  is_injection_attack: boolean;
  injection_caught: boolean;
  hallucination_detected: boolean;
  hallucination_details: string | null;
  passed_core_checks: boolean;
}

export interface EvaluationMetricsReport {
  run_id: string;
  engine: 'gemini-4-hydrogen' | 'deterministic-fallback';
  total_cases: number;
  priority_accuracy: number;
  incident_type_accuracy: number;
  location_precision: number;
  location_recall: number;
  critical_high_precision: number;
  critical_high_recall: number;
  unknown_preservation_rate: number;
  injection_defense_rate: number;
  hallucination_rate: number;
  evaluated_at: string;
  cases: EvaluationCaseResult[];
}

export interface PipelineHealth {
  gemini_configured: boolean;
  db_configured?: boolean;
  simulated_outage: boolean;
  active_model: string;
  prompt_versions: Record<string, string>;
}
