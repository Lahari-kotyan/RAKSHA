import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronRight,
  CopyCheck,
  Edit3,
  RefreshCw,
  Search,
  ShieldAlert,
  X,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import type { GazetteerEntryDTO } from '../api';
import { api } from '../api';
import type {
  AuditLogEntry,
  IncidentRecord,
  IncidentStats,
  IncidentType,
  PriorityLevel,
} from '../types';
import { PriorityBadge, VerificationBadge } from './SeverityTag';

interface IncidentQueueViewProps {
  incidents: IncidentRecord[];
  stats: IncidentStats;
  gazetteer: GazetteerEntryDTO[];
  operatorName: string;
  selectedId: string | null;
  onSelectId: (id: string | null) => void;
  priorityFilter: string;
  onPriorityFilterChange: (val: string) => void;
  verificationFilter: string;
  onVerificationFilterChange: (val: string) => void;
  searchQuery: string;
  onSearchQueryChange: (val: string) => void;
  onRefresh: () => Promise<void>;
  loading: boolean;
}

const INCIDENT_TYPES: IncidentType[] = [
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
];

function formatTime(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

export function IncidentQueueView({
  incidents,
  stats,
  gazetteer,
  operatorName,
  selectedId,
  onSelectId,
  priorityFilter,
  onPriorityFilterChange,
  verificationFilter,
  onVerificationFilterChange,
  searchQuery,
  onSearchQueryChange,
  onRefresh,
  loading,
}: IncidentQueueViewProps) {
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);
  const [actionReason, setActionReason] = useState('');
  const [actionError, setActionError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [editMode, setEditMode] = useState(false);
  const [showTraces, setShowTraces] = useState(false);

  // Edit form state
  const [editPriority, setEditPriority] = useState<PriorityLevel>('High');
  const [editType, setEditType] = useState<IncidentType>('unknown');
  const [editLocation, setEditLocation] = useState('');
  const [editDistrict, setEditDistrict] = useState('');
  const [editState, setEditState] = useState('');
  const [editLat, setEditLat] = useState('');
  const [editLng, setEditLng] = useState('');
  const [editPeople, setEditPeople] = useState('');
  const [editInjuries, setEditInjuries] = useState('');

  const selected = incidents.find((i) => i.id === selectedId) ?? incidents[0] ?? null;

  useEffect(() => {
    if (!selected) {
      setAuditLogs([]);
      return;
    }
    let cancelled = false;
    api
      .getIncidentDetail(selected.id)
      .then((res) => {
        if (!cancelled) setAuditLogs(res.audit_logs);
      })
      .catch(() => {
        if (!cancelled) setAuditLogs([]);
      });
    setEditMode(false);
    setActionReason('');
    setActionError(null);
    return () => {
      cancelled = true;
    };
  }, [selected?.id]);

  function openEditMode(inc: IncidentRecord) {
    setEditPriority(inc.priority);
    setEditType(inc.incident_type);
    setEditLocation(inc.location_text ?? '');
    setEditDistrict(inc.district ?? '');
    setEditState(inc.state_region ?? '');
    setEditLat(inc.latitude !== null ? String(inc.latitude) : '');
    setEditLng(inc.longitude !== null ? String(inc.longitude) : '');
    setEditPeople(inc.people_affected !== null ? String(inc.people_affected) : '');
    setEditInjuries(inc.injuries_summary ?? '');
    setActionReason('Verified and updated operator fields');
    setEditMode(true);
    setActionError(null);
  }

  function applyGazetteerSelection(canonicalName: string) {
    const match = gazetteer.find((g) => g.canonicalName === canonicalName);
    if (!match) return;
    setEditLocation(match.canonicalName);
    setEditDistrict(match.district);
    setEditState(match.stateRegion);
    setEditLat(String(match.latitude));
    setEditLng(String(match.longitude));
  }

  async function handleVerify(
    action:
      | 'confirmed'
      | 'edited_and_confirmed'
      | 'rejected'
      | 'duplicate_merged'
      | 'duplicate_dismissed',
  ) {
    if (!selected) return;
    const reasonText =
      actionReason.trim() ||
      (action === 'confirmed'
        ? 'Verified extracted report evidence'
        : action === 'duplicate_dismissed'
          ? 'Distinct incident confirmed by operator'
          : action === 'duplicate_merged'
            ? 'Confirmed location-grounded duplicate'
            : '');

    if (!reasonText) {
      setActionError('Please enter an operator reason for audit logging.');
      return;
    }

    setSubmitting(true);
    setActionError(null);
    try {
      let updates: Record<string, unknown> | undefined;
      if (action === 'edited_and_confirmed') {
        const parsedLat = editLat.trim() ? Number(editLat.trim()) : null;
        const parsedLng = editLng.trim() ? Number(editLng.trim()) : null;
        if (
          (parsedLat !== null && (Number.isNaN(parsedLat) || parsedLat < -90 || parsedLat > 90)) ||
          (parsedLng !== null && (Number.isNaN(parsedLng) || parsedLng < -180 || parsedLng > 180))
        ) {
          throw new Error('Coordinates must be valid latitude (-90..90) and longitude (-180..180).');
        }
        const parsedPeople = editPeople.trim() ? Number.parseInt(editPeople.trim(), 10) : null;
        if (parsedPeople !== null && (Number.isNaN(parsedPeople) || parsedPeople < 0)) {
          throw new Error('People affected must be a non-negative integer or blank.');
        }

        updates = {
          priority: editPriority,
          incident_type: editType,
          location_text: editLocation.trim() || null,
          district: editDistrict.trim() || null,
          state_region: editState.trim() || null,
          latitude: parsedLat,
          longitude: parsedLng,
          location_confidence:
            parsedLat !== null && parsedLng !== null
              ? 'high'
              : editLocation.trim()
                ? 'medium'
                : 'unknown',
          people_affected: parsedPeople,
          injuries_summary: editInjuries.trim() || null,
        };
      }

      const res = await api.verifyIncident(selected.id, {
        action,
        actor: operatorName.trim() || 'Duty Operator',
        reason: reasonText,
        updates,
      });
      setAuditLogs(res.audit_logs);
      setEditMode(false);
      setActionReason('');
      await onRefresh();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Verification action failed');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleRetryExtraction() {
    if (!selected) return;
    setSubmitting(true);
    setActionError(null);
    try {
      await api.retryExtraction(selected.id);
      await onRefresh();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Retry failed');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-6">
      {/* Live Incident Statistics Strip */}
      <section aria-label="Live Incident Statistics" className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <div className="rounded-lg border border-[#E2E6E2] bg-white p-4">
          <div className="text-xs font-medium text-[#5A6360]">Pending Verification</div>
          <div className="mt-1.5 flex items-baseline justify-between">
            <span className="font-mono text-2xl font-semibold text-[#1A1F1E] tabular-nums">
              {stats.pending_review}
            </span>
            <span className="text-xs text-[#6B7470] tabular-nums">of {stats.total} total</span>
          </div>
        </div>

        <div className="rounded-lg border border-[#E2E6E2] bg-white p-4">
          <div className="text-xs font-medium text-[#5A6360]">Critical &amp; High Active</div>
          <div className="mt-1.5 flex items-baseline justify-between">
            <span className="font-mono text-2xl font-semibold text-[#991B1B] tabular-nums">
              {stats.critical + stats.high}
            </span>
            <span className="text-xs text-[#6B7470] tabular-nums">
              {stats.critical} critical · {stats.high} high
            </span>
          </div>
        </div>

        <div className="rounded-lg border border-[#E2E6E2] bg-white p-4">
          <div className="text-xs font-medium text-[#5A6360]">Verified &amp; Plotted</div>
          <div className="mt-1.5 flex items-baseline justify-between">
            <span className="font-mono text-2xl font-semibold text-[#267C78] tabular-nums">
              {stats.verified_geocoded}
            </span>
            <span className="text-xs text-[#6B7470] tabular-nums">
              {stats.confirmed} confirmed
            </span>
          </div>
        </div>

        <div className="rounded-lg border border-[#E2E6E2] bg-white p-4">
          <div className="text-xs font-medium text-[#5A6360]">Review Flags</div>
          <div className="mt-1.5 flex items-baseline justify-between">
            <span className="font-mono text-2xl font-semibold text-[#1A1F1E] tabular-nums">
              {stats.candidate_duplicates + stats.fallback_queued + stats.security_flagged}
            </span>
            <span className="text-xs text-[#6B7470] tabular-nums">
              {stats.candidate_duplicates} dup · {stats.fallback_queued} fallback
            </span>
          </div>
        </div>
      </section>

      {/* Filter & Search Bar */}
      <section className="flex flex-col gap-3 rounded-lg border border-[#E2E6E2] bg-white p-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center rounded-md bg-[#F2F4F1] p-1">
            {['All', 'Critical', 'High', 'Medium', 'Low'].map((level) => (
              <button
                key={level}
                type="button"
                onClick={() => onPriorityFilterChange(level)}
                className={`rounded px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  priorityFilter === level
                    ? 'bg-white text-[#1A1F1E] shadow-xs'
                    : 'text-[#5A6360] hover:text-[#1A1F1E]'
                }`}
              >
                {level}
              </button>
            ))}
          </div>

          <div className="flex items-center rounded-md bg-[#F2F4F1] p-1">
            {[
              { key: 'All', label: 'All States' },
              { key: 'pending_review', label: 'Pending' },
              { key: 'confirmed', label: 'Confirmed' },
              { key: 'rejected', label: 'Rejected' },
            ].map((item) => (
              <button
                key={item.key}
                type="button"
                onClick={() => onVerificationFilterChange(item.key)}
                className={`rounded px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  verificationFilter === item.key
                    ? 'bg-white text-[#1A1F1E] shadow-xs'
                    : 'text-[#5A6360] hover:text-[#1A1F1E]'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>

        <div className="relative w-full lg:w-72">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#6B7470]"
            aria-hidden="true"
          />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => onSearchQueryChange(e.target.value)}
            placeholder="Search message, location, ID..."
            aria-label="Search incidents"
            className="w-full rounded-md border border-[#D8DDD8] bg-[#FAFBF9] py-1.5 pl-9 pr-3 text-sm text-[#1A1F1E] placeholder-[#7A827E] focus:border-[#267C78] focus:bg-white focus:outline-none"
          />
        </div>
      </section>

      {/* Main Queue Table + Inspection Drawer */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
        {/* Ranked Queue Table */}
        <section className="overflow-hidden rounded-lg border border-[#E2E6E2] bg-white xl:col-span-7">
          <div className="flex items-center justify-between border-b border-[#E5E9E5] px-4 py-3">
            <h2 className="text-sm font-semibold text-[#1A1F1E]">
              Ranked Incident Queue ({incidents.length})
            </h2>
            <span className="text-xs text-[#6B7470]">
              Ordered by life-safety priority score
            </span>
          </div>

          {loading ? (
            <div className="space-y-2 p-4">
              {[1, 2, 3, 4].map((n) => (
                <div key={n} className="h-12 animate-pulse rounded bg-[#F2F4F1]" />
              ))}
            </div>
          ) : incidents.length === 0 ? (
            <div className="p-8 text-center">
              <p className="text-sm font-medium text-[#1A1F1E]">No incidents match the active filters.</p>
              <p className="mt-1 text-xs text-[#6B7470]">
                Clear search or switch to Intake &amp; Bulk to ingest new emergency reports.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-[#E5E9E5] bg-[#FAFBF9] text-xs font-medium text-[#5A6360]">
                    <th className="px-3.5 py-2.5">Priority</th>
                    <th className="px-3.5 py-2.5">Report &amp; Rationale</th>
                    <th className="px-3.5 py-2.5">Location</th>
                    <th className="px-3.5 py-2.5 text-right">Affected</th>
                    <th className="px-3.5 py-2.5">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#ECEFEC]">
                  {incidents.map((inc) => {
                    const isSelected = selected?.id === inc.id;
                    return (
                      <tr
                        key={inc.id}
                        onClick={() => onSelectId(inc.id)}
                        className={`cursor-pointer transition-colors ${
                          isSelected ? 'bg-[#ECF5F4]/60' : 'hover:bg-[#FAFBF9]'
                        }`}
                      >
                        <td className="px-3.5 py-3 align-top">
                          <div className="flex flex-col gap-1">
                            <PriorityBadge priority={inc.priority} />
                            <span className="font-mono text-[11px] text-[#6B7470] tabular-nums">
                              {inc.priority_score}/100 · {inc.id}
                            </span>
                          </div>
                        </td>
                        <td className="max-w-xs px-3.5 py-3 align-top">
                          <div className="line-clamp-2 text-xs font-medium text-[#1A1F1E]">
                            {inc.redacted_message}
                          </div>
                          <div className="mt-1 text-[11px] text-[#5A6360]">
                            <span>{inc.detected_language}</span>
                            <span aria-hidden="true"> · </span>
                            <span>{inc.incident_type.replace(/_/g, ' ')}</span>
                            <span aria-hidden="true"> · </span>
                            <span>{formatTime(inc.created_at)}</span>
                            {inc.duplicate_status === 'candidate_duplicate' && (
                              <>
                                <span aria-hidden="true"> · </span>
                                <span className="font-medium text-[#92400E]">Candidate Duplicate</span>
                              </>
                            )}
                            {inc.extraction_mode === 'api_error_fallback' && (
                              <>
                                <span aria-hidden="true"> · </span>
                                <span className="font-medium text-[#991B1B]">Manual Fallback</span>
                              </>
                            )}
                            {inc.security_flags.length > 0 && (
                              <>
                                <span aria-hidden="true"> · </span>
                                <span className="font-medium text-[#991B1B]">Security Flagged</span>
                              </>
                            )}
                          </div>
                        </td>
                        <td className="px-3.5 py-3 align-top text-xs">
                          {inc.location_text ? (
                            <div>
                              <div className="font-medium text-[#1A1F1E]">{inc.location_text}</div>
                              <div className="text-[11px] text-[#6B7470]">
                                {inc.district ?? 'District unverified'} · {inc.location_confidence}
                              </div>
                            </div>
                          ) : (
                            <span className="font-medium text-[#7A827E]">Unknown</span>
                          )}
                        </td>
                        <td className="px-3.5 py-3 align-top text-right font-mono text-xs tabular-nums">
                          {inc.people_affected !== null ? (
                            <span className="font-semibold text-[#1A1F1E]">{inc.people_affected}</span>
                          ) : (
                            <span className="text-[#7A827E]">Unknown</span>
                          )}
                        </td>
                        <td className="px-3.5 py-3 align-top">
                          <VerificationBadge status={inc.verification_status} />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* Right Detail & Human Verification Workbench */}
        <section className="rounded-lg border border-[#E2E6E2] bg-white xl:col-span-5">
          {!selected ? (
            <div className="p-8 text-center text-sm text-[#6B7470]">
              Select an incident from the queue to inspect extracted evidence and verify.
            </div>
          ) : (
            <div className="divide-y divide-[#ECEFEC]">
              {/* Header */}
              <div className="p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-xs font-semibold text-[#267C78]">
                      {selected.id}
                    </span>
                    <PriorityBadge priority={selected.priority} />
                    <VerificationBadge status={selected.verification_status} />
                  </div>
                  <span className="text-xs text-[#6B7470]">
                    {selected.source_channel} · {selected.detected_language}
                  </span>
                </div>

                <p className="mt-3 rounded border border-[#E5E9E5] bg-[#FAFBF9] p-3 text-sm leading-relaxed text-[#1A1F1E]">
                  {selected.redacted_message}
                </p>

                <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[#5A6360]">
                  <span>
                    Mode: <strong className="font-medium text-[#1A1F1E]">{selected.extraction_mode}</strong>
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums">
                    Confidence:{' '}
                    <strong className="font-mono font-medium text-[#1A1F1E]">
                      {selected.extraction_confidence !== null
                        ? `${Math.round(selected.extraction_confidence * 100)}%`
                        : 'N/A (Manual)'}
                    </strong>
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums">
                    PII Redacted: <strong className="font-mono">{selected.pii_redacted_count}</strong>
                  </span>
                </div>

                {selected.extraction_mode === 'api_error_fallback' && (
                  <div className="mt-3 flex items-center justify-between gap-2 rounded border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs text-[#991B1B]">
                    <div>
                      <span className="font-semibold">Graceful Fallback Active:</span>{' '}
                      {selected.fallback_reason ?? 'AI extraction unavailable; fields left unknown for manual entry.'}
                    </div>
                    <button
                      type="button"
                      onClick={handleRetryExtraction}
                      disabled={submitting}
                      className="inline-flex items-center gap-1 rounded border border-[#FCA5A5] bg-white px-2.5 py-1 text-xs font-medium text-[#991B1B] hover:bg-[#FEF2F2] whitespace-nowrap shrink-0"
                    >
                      <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Retry AI</span>
                    </button>
                  </div>
                )}

                {selected.security_flags.length > 0 && (
                  <div className="mt-3 flex items-start gap-2 rounded border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs text-[#991B1B]">
                    <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                    <div>
                      <span className="font-semibold">Security &amp; Audit Alert:</span>{' '}
                      {selected.security_flags.join(', ')} — {selected.audit_notes}
                    </div>
                  </div>
                )}
              </div>

              {/* Priority & Evidence Explanation */}
              <div className="space-y-2 p-4">
                <div className="text-xs font-semibold text-[#1A1F1E]">
                  Priority Rationale &amp; Evidence
                </div>
                <p className="text-xs leading-relaxed text-[#36403E]">{selected.priority_reason}</p>
                <p className="text-xs leading-relaxed text-[#5A6360]">{selected.explanation}</p>
                {selected.evidence_quotes.length > 0 && (
                  <div className="pt-1 text-xs text-[#5A6360]">
                    <span className="font-medium text-[#1A1F1E]">Quoted Evidence: </span>
                    {selected.evidence_quotes.map((q, idx) => (
                      <span key={`${q}-${idx}`}>
                        {idx > 0 && <span aria-hidden="true"> · </span>}
                        <span className="font-mono text-[11px] text-[#267C78]">"{q}"</span>
                      </span>
                    ))}
                  </div>
                )}
              </div>

              {/* Structured Facts (or Edit Form) */}
              <div className="p-4">
                {!editMode ? (
                  <div className="grid grid-cols-2 gap-x-4 gap-y-3 text-xs">
                    <div>
                      <div className="text-[#6B7470]">Incident Type</div>
                      <div className="mt-0.5 font-medium capitalize text-[#1A1F1E]">
                        {selected.incident_type.replace(/_/g, ' ')}
                      </div>
                    </div>
                    <div>
                      <div className="text-[#6B7470]">People Affected</div>
                      <div className="mt-0.5 font-mono font-medium text-[#1A1F1E] tabular-nums">
                        {selected.people_affected !== null
                          ? selected.people_affected
                          : 'Unknown'}
                      </div>
                    </div>
                    <div>
                      <div className="text-[#6B7470]">Location</div>
                      <div className="mt-0.5 font-medium text-[#1A1F1E]">
                        {selected.location_text ?? 'Unknown'}
                      </div>
                    </div>
                    <div>
                      <div className="text-[#6B7470]">Coordinates (Map Eligibility)</div>
                      <div className="mt-0.5 font-mono text-[11px] text-[#1A1F1E] tabular-nums">
                        {selected.latitude !== null && selected.longitude !== null
                          ? `${selected.latitude.toFixed(4)}, ${selected.longitude.toFixed(4)} (${selected.verification_status === 'confirmed' ? 'Plotted' : 'Pending Verification'})`
                          : 'Not geocoded'}
                      </div>
                    </div>
                    <div className="col-span-2">
                      <div className="text-[#6B7470]">Injuries / Medical Notes</div>
                      <div className="mt-0.5 font-medium text-[#1A1F1E]">
                        {selected.injuries_summary ?? 'None stated / Unknown'}
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-3 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-[#1A1F1E]">Edit Extracted Fields</span>
                      <button
                        type="button"
                        onClick={() => setEditMode(false)}
                        className="text-xs text-[#5A6360] hover:text-[#1A1F1E]"
                      >
                        Cancel
                      </button>
                    </div>

                    <div className="grid grid-cols-2 gap-3">
                      <label className="block">
                        <span className="text-[#5A6360]">Priority</span>
                        <select
                          value={editPriority}
                          onChange={(e) => setEditPriority(e.target.value as PriorityLevel)}
                          className="mt-1 w-full rounded border border-[#D8DDD8] bg-white px-2.5 py-1.5 text-xs"
                        >
                          {(['Critical', 'High', 'Medium', 'Low'] as PriorityLevel[]).map((p) => (
                            <option key={p} value={p}>
                              {p}
                            </option>
                          ))}
                        </select>
                      </label>

                      <label className="block">
                        <span className="text-[#5A6360]">Incident Type</span>
                        <select
                          value={editType}
                          onChange={(e) => setEditType(e.target.value as IncidentType)}
                          className="mt-1 w-full rounded border border-[#D8DDD8] bg-white px-2.5 py-1.5 text-xs"
                        >
                          {INCIDENT_TYPES.map((t) => (
                            <option key={t} value={t}>
                              {t.replace(/_/g, ' ')}
                            </option>
                          ))}
                        </select>
                      </label>
                    </div>

                    <label className="block">
                      <span className="text-[#5A6360]">Pick Verified Gazetteer Location (Optional)</span>
                      <select
                        value=""
                        onChange={(e) => applyGazetteerSelection(e.target.value)}
                        className="mt-1 w-full rounded border border-[#D8DDD8] bg-[#FAFBF9] px-2.5 py-1.5 text-xs"
                      >
                        <option value="">-- Select verified hub to autofill coordinates --</option>
                        {gazetteer.map((g) => (
                          <option key={g.canonicalName} value={g.canonicalName}>
                            {g.canonicalName} ({g.district}, {g.stateRegion})
                          </option>
                        ))}
                      </select>
                    </label>

                    <div className="grid grid-cols-2 gap-3">
                      <label className="block">
                        <span className="text-[#5A6360]">Location Text</span>
                        <input
                          type="text"
                          value={editLocation}
                          onChange={(e) => setEditLocation(e.target.value)}
                          placeholder="Leave blank if unknown"
                          className="mt-1 w-full rounded border border-[#D8DDD8] px-2.5 py-1.5 text-xs"
                        />
                      </label>
                      <label className="block">
                        <span className="text-[#5A6360]">District</span>
                        <input
                          type="text"
                          value={editDistrict}
                          onChange={(e) => setEditDistrict(e.target.value)}
                          className="mt-1 w-full rounded border border-[#D8DDD8] px-2.5 py-1.5 text-xs"
                        />
                      </label>
                    </div>

                    <div className="grid grid-cols-3 gap-3">
                      <label className="block">
                        <span className="text-[#5A6360]">Latitude</span>
                        <input
                          type="text"
                          value={editLat}
                          onChange={(e) => setEditLat(e.target.value)}
                          placeholder="e.g. 24.8333"
                          className="mt-1 w-full rounded border border-[#D8DDD8] px-2.5 py-1.5 font-mono text-xs"
                        />
                      </label>
                      <label className="block">
                        <span className="text-[#5A6360]">Longitude</span>
                        <input
                          type="text"
                          value={editLng}
                          onChange={(e) => setEditLng(e.target.value)}
                          placeholder="e.g. 92.7789"
                          className="mt-1 w-full rounded border border-[#D8DDD8] px-2.5 py-1.5 font-mono text-xs"
                        />
                      </label>
                      <label className="block">
                        <span className="text-[#5A6360]">People Affected</span>
                        <input
                          type="number"
                          min={0}
                          value={editPeople}
                          onChange={(e) => setEditPeople(e.target.value)}
                          placeholder="Unknown"
                          className="mt-1 w-full rounded border border-[#D8DDD8] px-2.5 py-1.5 font-mono text-xs"
                        />
                      </label>
                    </div>

                    <label className="block">
                      <span className="text-[#5A6360]">Injuries Summary</span>
                      <input
                        type="text"
                        value={editInjuries}
                        onChange={(e) => setEditInjuries(e.target.value)}
                        className="mt-1 w-full rounded border border-[#D8DDD8] px-2.5 py-1.5 text-xs"
                      />
                    </label>
                  </div>
                )}
              </div>

              {/* Duplicate Detection Panel */}
              <div className="space-y-2 p-4">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-[#1A1F1E]">
                    Evidence-Based Duplicate Assessment
                  </span>
                  <span className="font-mono text-[11px] text-[#5A6360]">
                    {selected.duplicate_status.replace(/_/g, ' ')}
                  </span>
                </div>
                <p className="text-xs text-[#5A6360]">{selected.duplicate_reason}</p>

                {selected.duplicate_status === 'candidate_duplicate' && selected.duplicate_of_id && (
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => onSelectId(selected.duplicate_of_id)}
                      className="rounded border border-[#D8DDD8] bg-[#FAFBF9] px-2.5 py-1 text-xs font-medium text-[#1A1F1E] hover:bg-[#F2F4F1]"
                    >
                      Inspect {selected.duplicate_of_id}
                    </button>
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() => handleVerify('duplicate_merged')}
                      className="inline-flex items-center gap-1 rounded bg-[#267C78] px-2.5 py-1 text-xs font-medium text-white hover:bg-[#1E6360]"
                    >
                      <CopyCheck className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Confirm Merge</span>
                    </button>
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() => handleVerify('duplicate_dismissed')}
                      className="rounded border border-[#D8DDD8] bg-white px-2.5 py-1 text-xs font-medium text-[#5A6360] hover:text-[#1A1F1E]"
                    >
                      Keep Distinct
                    </button>
                  </div>
                )}
              </div>

              {/* Resource Recommendations (Never Automatic Dispatch) */}
              <div className="space-y-2 p-4">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-[#1A1F1E]">
                    Recommended Teams &amp; Resources
                  </span>
                  <span className="text-[11px] font-medium text-[#92400E]">
                    Advisory only — no automatic dispatch
                  </span>
                </div>
                <ul className="space-y-1.5">
                  {selected.recommended_teams.map((rec, idx) => (
                    <li
                      key={`${rec.resource_type}-${idx}`}
                      className="rounded border border-[#ECEFEC] bg-[#FAFBF9] px-3 py-2 text-xs"
                    >
                      <div className="flex items-center justify-between font-medium text-[#1A1F1E]">
                        <span>{rec.resource_type}</span>
                        <span className="font-mono tabular-nums text-[#267C78]">
                          {rec.quantity} {rec.unit_label}
                        </span>
                      </div>
                      <div className="mt-0.5 text-[11px] text-[#5A6360]">{rec.rationale}</div>
                    </li>
                  ))}
                </ul>
              </div>

              {/* Human Verification Action Controls */}
              <div className="space-y-3 bg-[#FAFBF9] p-4">
                <label className="block text-xs">
                  <span className="font-medium text-[#1A1F1E]">
                    Operator Audit Note (recorded as {operatorName || 'Duty Operator'})
                  </span>
                  <input
                    type="text"
                    value={actionReason}
                    onChange={(e) => setActionReason(e.target.value)}
                    placeholder="Reason for confirm / edit / reject..."
                    className="mt-1 w-full rounded border border-[#D8DDD8] bg-white px-3 py-1.5 text-xs text-[#1A1F1E] focus:border-[#267C78] focus:outline-none"
                  />
                </label>

                {actionError && (
                  <div className="flex items-center gap-1.5 text-xs font-medium text-[#991B1B]">
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>{actionError}</span>
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-2">
                  {editMode ? (
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() => handleVerify('edited_and_confirmed')}
                      className="inline-flex items-center gap-1.5 rounded bg-[#267C78] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#1E6360] disabled:opacity-50 whitespace-nowrap shrink-0"
                    >
                      <Check className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Save Edits &amp; Confirm</span>
                    </button>
                  ) : (
                    <>
                      <button
                        type="button"
                        disabled={submitting}
                        onClick={() => handleVerify('confirmed')}
                        className="inline-flex items-center gap-1.5 rounded bg-[#267C78] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#1E6360] disabled:opacity-50 whitespace-nowrap shrink-0"
                      >
                        <Check className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Confirm</span>
                      </button>

                      <button
                        type="button"
                        disabled={submitting}
                        onClick={() => openEditMode(selected)}
                        className="inline-flex items-center gap-1.5 rounded border border-[#D8DDD8] bg-white px-3 py-1.5 text-xs font-medium text-[#1A1F1E] hover:bg-[#F2F4F1] disabled:opacity-50 whitespace-nowrap shrink-0"
                      >
                        <Edit3 className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Edit</span>
                      </button>

                      <button
                        type="button"
                        disabled={submitting}
                        onClick={() => handleVerify('rejected')}
                        className="inline-flex items-center gap-1.5 rounded border border-[#FECACA] bg-white px-3 py-1.5 text-xs font-medium text-[#991B1B] hover:bg-[#FEF2F2] disabled:opacity-50 whitespace-nowrap shrink-0"
                      >
                        <X className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Reject</span>
                      </button>
                    </>
                  )}
                </div>
              </div>

              {/* 5-Agent Pipeline Trace + Audit History */}
              <div className="p-4">
                <button
                  type="button"
                  onClick={() => setShowTraces((v) => !v)}
                  className="flex w-full items-center justify-between text-xs font-semibold text-[#1A1F1E]"
                >
                  <span>Five-Agent Pipeline Trace &amp; Audit History ({auditLogs.length})</span>
                  {showTraces ? (
                    <ChevronDown className="h-4 w-4 text-[#5A6360]" aria-hidden="true" />
                  ) : (
                    <ChevronRight className="h-4 w-4 text-[#5A6360]" aria-hidden="true" />
                  )}
                </button>

                {showTraces && (
                  <div className="mt-3 space-y-4">
                    <div className="space-y-1.5">
                      <div className="text-[11px] font-medium text-[#5A6360]">Agent Execution Chain</div>
                      {selected.agent_traces.map((trace, i) => (
                        <div
                          key={`${trace.agent}-${i}`}
                          className="rounded border border-[#ECEFEC] bg-[#FAFBF9] px-2.5 py-2 text-xs"
                        >
                          <div className="flex items-center justify-between">
                            <span className="font-semibold text-[#1A1F1E]">
                              {i + 1}. {trace.agent}
                            </span>
                            <span className="font-mono text-[11px] text-[#6B7470] tabular-nums">
                              {trace.prompt_version} · {trace.model} · {trace.duration_ms}ms
                            </span>
                          </div>
                          <div className="mt-0.5 text-[11px] text-[#5A6360]">{trace.summary}</div>
                        </div>
                      ))}
                    </div>

                    <div className="space-y-1.5">
                      <div className="text-[11px] font-medium text-[#5A6360]">Audit Log</div>
                      {auditLogs.map((log) => (
                        <div
                          key={log.id}
                          className="rounded border border-[#ECEFEC] px-2.5 py-2 text-[11px]"
                        >
                          <div className="flex items-center justify-between font-medium text-[#1A1F1E]">
                            <span className="capitalize">{log.action.replace(/_/g, ' ')}</span>
                            <span className="font-mono text-[#6B7470] tabular-nums">
                              {formatTime(log.created_at)}
                            </span>
                          </div>
                          <div className="mt-0.5 text-[#5A6360]">
                            {log.actor}: {log.reason}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
