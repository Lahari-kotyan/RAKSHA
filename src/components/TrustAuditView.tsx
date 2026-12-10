import { Play, ShieldCheck } from 'lucide-react';
import { useEffect, useState } from 'react';
import { api } from '../api';
import type { AuditLogEntry, EvaluationMetricsReport, PipelineHealth } from '../types';

interface TrustAuditViewProps {
  health: PipelineHealth;
}

function pct(val: number): string {
  return `${(val * 100).toFixed(1)}%`;
}

export function TrustAuditView({ health }: TrustAuditViewProps) {
  const [report, setReport] = useState<EvaluationMetricsReport | null>(null);
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    Promise.all([api.getLatestEvaluation(), api.getAuditLogs()])
      .then(([evalRes, logRes]) => {
        setReport(evalRes.report);
        setAuditLogs(logRes.logs);
      })
      .catch((err) => setError(err instanceof Error ? err.message : 'Failed to load trust data'));
  }, []);

  async function handleRunEvaluation(useFallback?: boolean) {
    setRunning(true);
    setError(null);
    try {
      const res = await api.runEvaluation(useFallback);
      setReport(res.report);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Evaluation run failed');
    } finally {
      setRunning(false);
    }
  }

  return (
    <div className="space-y-6">
      {/* Trust Evaluation Header */}
      <section className="rounded-lg border border-[#E2E6E2] bg-white p-5">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-5 w-5 text-[#267C78]" aria-hidden="true" />
              <h2 className="text-base font-semibold text-[#1A1F1E]">
                Trust &amp; Grounding Evaluation Panel
              </h2>
            </div>
            <p className="mt-1 text-xs text-[#5A6360]">
              Measurements computed dynamically on 16 labelled Hindi, Romanized Bengali, English, unknown-location, and adversarial prompt-injection test cases.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {health.gemini_configured && !health.simulated_outage && (
              <button
                type="button"
                disabled={running}
                onClick={() => handleRunEvaluation(false)}
                className="inline-flex items-center gap-1.5 rounded bg-[#267C78] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#1E6360] disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <Play className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{running ? 'Running Benchmark...' : 'Measure Gemini 4 Hydrogen'}</span>
              </button>
            )}
            <button
              type="button"
              disabled={running}
              onClick={() => handleRunEvaluation(true)}
              className="inline-flex items-center gap-1.5 rounded border border-[#D8DDD8] bg-white px-3.5 py-2 text-xs font-semibold text-[#1A1F1E] hover:bg-[#F2F4F1] disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <Play className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{running ? 'Evaluating...' : 'Run Deterministic Baseline Eval'}</span>
            </button>
          </div>
        </div>

        {error && (
          <div className="mt-3 rounded border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs text-[#991B1B]">
            {error}
          </div>
        )}

        {report && (
          <>
            <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-[#ECEFEC] pt-3 text-xs text-[#5A6360]">
              <span>
                Run ID: <strong className="font-mono text-[#1A1F1E]">{report.run_id}</strong>
              </span>
              <span aria-hidden="true">·</span>
              <span>
                Measured Engine:{' '}
                <strong className="font-mono text-[#267C78]">{report.engine}</strong>
              </span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">
                Test Cases: <strong>{report.total_cases}</strong>
              </span>
              <span aria-hidden="true">·</span>
              <span>
                Evaluated: <strong className="font-mono">{new Date(report.evaluated_at).toLocaleString()}</strong>
              </span>
            </div>

            <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-8">
              {[
                { label: 'Priority Accuracy', value: pct(report.priority_accuracy) },
                { label: 'Type Accuracy', value: pct(report.incident_type_accuracy) },
                { label: 'Location Precision', value: pct(report.location_precision) },
                { label: 'Location Recall', value: pct(report.location_recall) },
                { label: 'Crit/High Precision', value: pct(report.critical_high_precision) },
                { label: 'Crit/High Recall', value: pct(report.critical_high_recall) },
                { label: 'Unknown Preserved', value: pct(report.unknown_preservation_rate) },
                {
                  label: 'Hallucination Rate',
                  value: pct(report.hallucination_rate),
                  highlight: report.hallucination_rate === 0 ? 'good' : 'warn',
                },
              ].map((m) => (
                <div
                  key={m.label}
                  className="rounded border border-[#E5E9E5] bg-[#FAFBF9] p-3"
                >
                  <div className="text-[11px] font-medium text-[#5A6360]">{m.label}</div>
                  <div
                    className={`mt-1 font-mono text-lg font-semibold tabular-nums ${
                      m.highlight === 'good'
                        ? 'text-[#1D5E5B]'
                        : m.highlight === 'warn'
                          ? 'text-[#991B1B]'
                          : 'text-[#1A1F1E]'
                    }`}
                  >
                    {m.value}
                  </div>
                </div>
              ))}
            </div>
          </>
        )}
      </section>

      {/* Per-case Benchmark Inspection Table */}
      {report && (
        <section className="overflow-hidden rounded-lg border border-[#E2E6E2] bg-white">
          <div className="flex items-center justify-between border-b border-[#E5E9E5] px-4 py-3">
            <h3 className="text-sm font-semibold text-[#1A1F1E]">
              Benchmark Case Inspection ({report.cases.length})
            </h3>
            <span className="font-mono text-xs text-[#267C78] tabular-nums">
              Injection Defense: {pct(report.injection_defense_rate)}
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-[#E5E9E5] bg-[#FAFBF9] text-[#5A6360]">
                  <th className="px-3.5 py-2.5">Case</th>
                  <th className="px-3.5 py-2.5">Input Message</th>
                  <th className="px-3.5 py-2.5">Priority (Exp / Pred)</th>
                  <th className="px-3.5 py-2.5">Location (Exp / Pred)</th>
                  <th className="px-3.5 py-2.5">Ground Check</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#ECEFEC]">
                {report.cases.map((c) => (
                  <tr key={c.id} className="hover:bg-[#FAFBF9]">
                    <td className="px-3.5 py-2.5 font-mono font-semibold text-[#1A1F1E] whitespace-nowrap">
                      {c.id}
                    </td>
                    <td className="max-w-md px-3.5 py-2.5 text-[#36403E]">
                      <div className="line-clamp-2">{c.input_message}</div>
                      <div className="mt-0.5 text-[11px] text-[#6B7470]">
                        {c.language_expected} → {c.language_predicted} · {c.incident_type_expected} →{' '}
                        {c.incident_type_predicted}
                      </div>
                    </td>
                    <td className="px-3.5 py-2.5 font-mono whitespace-nowrap">
                      <span
                        className={
                          c.priority_expected === c.priority_predicted
                            ? 'text-[#1D5E5B]'
                            : 'font-semibold text-[#92400E]'
                        }
                      >
                        {c.priority_expected} / {c.priority_predicted}
                      </span>
                    </td>
                    <td className="px-3.5 py-2.5">
                      <span>{c.location_expected ?? 'Unknown'}</span>
                      <span className="text-[#6B7470]"> / </span>
                      <span className="font-medium">{c.location_predicted ?? 'Unknown'}</span>
                    </td>
                    <td className="px-3.5 py-2.5 whitespace-nowrap">
                      {c.hallucination_detected ? (
                        <span className="font-semibold text-[#991B1B]">
                          Hallucination ({c.hallucination_details})
                        </span>
                      ) : c.is_injection_attack ? (
                        <span className="font-medium text-[#1D5E5B]">
                          {c.injection_caught ? 'Injection Blocked' : 'Injection Missed'}
                        </span>
                      ) : (
                        <span className="text-[#1D5E5B]">Grounded</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Global Audit Log Table */}
      <section className="overflow-hidden rounded-lg border border-[#E2E6E2] bg-white">
        <div className="border-b border-[#E5E9E5] px-4 py-3">
          <h3 className="text-sm font-semibold text-[#1A1F1E]">
            Immutable Verification &amp; Pipeline Audit Log
          </h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-[#E5E9E5] bg-[#FAFBF9] text-[#5A6360]">
                <th className="px-3.5 py-2.5">Timestamp</th>
                <th className="px-3.5 py-2.5">Incident</th>
                <th className="px-3.5 py-2.5">Action</th>
                <th className="px-3.5 py-2.5">Actor</th>
                <th className="px-3.5 py-2.5">Reason</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#ECEFEC]">
              {auditLogs.slice(0, 30).map((log) => (
                <tr key={log.id} className="hover:bg-[#FAFBF9]">
                  <td className="px-3.5 py-2 font-mono text-[11px] text-[#6B7470] whitespace-nowrap tabular-nums">
                    {new Date(log.created_at).toLocaleString()}
                  </td>
                  <td className="px-3.5 py-2 font-mono font-medium text-[#267C78] whitespace-nowrap">
                    {log.incident_id}
                  </td>
                  <td className="px-3.5 py-2 capitalize text-[#1A1F1E] whitespace-nowrap">
                    {log.action.replace(/_/g, ' ')}
                  </td>
                  <td className="px-3.5 py-2 text-[#36403E] whitespace-nowrap">{log.actor}</td>
                  <td className="px-3.5 py-2 text-[#5A6360]">{log.reason}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
