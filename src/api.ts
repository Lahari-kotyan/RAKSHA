import type {
  AuditLogEntry,
  EvaluationMetricsReport,
  IncidentRecord,
  IncidentStats,
  IncidentType,
  PipelineHealth,
  PriorityLevel,
} from './types';

export interface GazetteerEntryDTO {
  canonicalName: string;
  district: string;
  stateRegion: string;
  latitude: number;
  longitude: number;
  aliases: string[];
  precision: 'landmark' | 'town' | 'district';
}

export interface NightScenarioEvent {
  step: number;
  sim_time_ist: string;
  source_channel: string;
  message: string;
  scenario_note: string;
}

async function requestJson<T>(url: string, options?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json' },
    ...options,
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
}

export const api = {
  getHealth: () => requestJson<PipelineHealth>('/api/health'),

  setSimulatedOutage: (enabled: boolean) =>
    requestJson<{ simulated_outage: boolean; gemini_configured: boolean }>(
      '/api/health/simulated-outage',
      {
        method: 'POST',
        body: JSON.stringify({ enabled }),
      },
    ),

  getGazetteer: () => requestJson<{ entries: GazetteerEntryDTO[] }>('/api/gazetteer'),

  listIncidents: (params?: {
    priority?: string;
    verification_status?: string;
    search?: string;
  }) => {
    const qs = new URLSearchParams();
    if (params?.priority) qs.set('priority', params.priority);
    if (params?.verification_status) qs.set('verification_status', params.verification_status);
    if (params?.search) qs.set('search', params.search);
    return requestJson<{ incidents: IncidentRecord[]; stats: IncidentStats }>(
      `/api/incidents?${qs.toString()}`,
    );
  },

  getIncidentDetail: (id: string) =>
    requestJson<{ incident: IncidentRecord; audit_logs: AuditLogEntry[] }>(
      `/api/incidents/${encodeURIComponent(id)}`,
    ),

  getVerifiedMapIncidents: () =>
    requestJson<{
      incidents: IncidentRecord[];
      verified_count: number;
      excluded_count: number;
    }>('/api/incidents/verified-map'),

  intakeSingle: (payload: {
    message: string;
    source_channel: string;
    use_offline_baseline?: boolean;
    simulate_outage?: boolean;
  }) =>
    requestJson<{ incident: IncidentRecord; stats: IncidentStats }>(
      '/api/incidents/intake',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
    ),

  intakeBulk: (payload: {
    messages: Array<{ message: string; source_channel: string }>;
    use_offline_baseline?: boolean;
    simulate_outage?: boolean;
  }) =>
    requestJson<{ incidents: IncidentRecord[]; count: number; stats: IncidentStats }>(
      '/api/incidents/bulk',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
    ),

  intakeManual: (payload: {
    message: string;
    source_channel: string;
    incident_type: IncidentType;
    priority: PriorityLevel;
    location_text: string | null;
    district: string | null;
    state_region: string | null;
    latitude: number | null;
    longitude: number | null;
    people_affected: number | null;
    injuries_summary: string | null;
    injury_count: number | null;
    resources_needed: string[];
    confirm_immediately: boolean;
    operator_name: string;
    notes: string;
  }) =>
    requestJson<{ incident: IncidentRecord; stats: IncidentStats }>(
      '/api/incidents/manual',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
    ),

  verifyIncident: (
    id: string,
    payload: {
      action:
        | 'confirmed'
        | 'edited_and_confirmed'
        | 'rejected'
        | 'duplicate_merged'
        | 'duplicate_dismissed';
      actor: string;
      reason: string;
      updates?: Record<string, unknown>;
    },
  ) =>
    requestJson<{
      incident: IncidentRecord;
      audit_logs: AuditLogEntry[];
      stats: IncidentStats;
    }>(`/api/incidents/${encodeURIComponent(id)}/verify`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  retryExtraction: (id: string) =>
    requestJson<{ incident: IncidentRecord; stats: IncidentStats }>(
      `/api/incidents/${encodeURIComponent(id)}/retry-extraction`,
      {
        method: 'POST',
      },
    ),

  getAuditLogs: () => requestJson<{ logs: AuditLogEntry[] }>('/api/audit-logs'),

  getNightScenario: () =>
    requestJson<{ events: NightScenarioEvent[] }>('/api/simulate-night/scenario'),

  runNightStep: (step: number, useOfflineBaseline: boolean, simulateOutage = false) =>
    requestJson<{
      event: NightScenarioEvent;
      incident: IncidentRecord;
      stats: IncidentStats;
    }>('/api/simulate-night/step', {
      method: 'POST',
      body: JSON.stringify({
        step,
        use_offline_baseline: useOfflineBaseline,
        simulate_outage: simulateOutage,
      }),
    }),

  resetNightScenario: () =>
    requestJson<{ removed: number; stats: IncidentStats }>(
      '/api/simulate-night/reset',
      { method: 'POST' },
    ),

  getLatestEvaluation: () =>
    requestJson<{ report: EvaluationMetricsReport }>('/api/evaluation/latest'),

  runEvaluation: (useDeterministicFallback?: boolean) =>
    requestJson<{ report: EvaluationMetricsReport }>('/api/evaluation/run', {
      method: 'POST',
      body: JSON.stringify({ use_deterministic_fallback: useDeterministicFallback }),
    }),
};
