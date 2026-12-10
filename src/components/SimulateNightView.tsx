import { Pause, Play, RotateCcw, SkipForward } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { NightScenarioEvent } from '../api';
import { api } from '../api';
import type { IncidentRecord, PipelineHealth } from '../types';
import { PriorityBadge } from './SeverityTag';

interface SimulateNightViewProps {
  health: PipelineHealth;
  healthLoaded: boolean;
  onUpdated: () => Promise<void>;
  onInspectIncident: (id: string) => void;
}

export function SimulateNightView({
  health,
  healthLoaded,
  onUpdated,
  onInspectIncident,
}: SimulateNightViewProps) {
  const [events, setEvents] = useState<NightScenarioEvent[]>([]);
  const [completed, setCompleted] = useState<Record<number, IncidentRecord>>({});
  const [currentStep, setCurrentStep] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speedMs, setSpeedMs] = useState<number>(2000);
  const [useOfflineBaseline, setUseOfflineBaseline] = useState(false);
  const [busyStep, setBusyStep] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  const playingRef = useRef(playing);
  playingRef.current = playing;

  useEffect(() => {
    if (healthLoaded) {
      setUseOfflineBaseline(!health.gemini_configured);
    }
  }, [healthLoaded, health.gemini_configured]);

  useEffect(() => {
    api
      .getNightScenario()
      .then((res) => setEvents(res.events))
      .catch((err) => setError(err instanceof Error ? err.message : 'Failed to load scenario'));
  }, []);

  async function executeStep(stepNum: number) {
    setBusyStep(stepNum);
    setError(null);
    try {
      const res = await api.runNightStep(stepNum, useOfflineBaseline, health.simulated_outage);
      setCompleted((prev) => ({ ...prev, [stepNum]: res.incident }));
      setCurrentStep(stepNum);
      await onUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to execute scenario step');
      setPlaying(false);
    } finally {
      setBusyStep(null);
    }
  }

  useEffect(() => {
    if (!playing) return;
    if (currentStep >= events.length) {
      setPlaying(false);
      return;
    }

    const timer = setTimeout(() => {
      if (!playingRef.current || busyStep !== null) return;
      const next = currentStep + 1;
      if (next <= events.length) {
        void executeStep(next);
      } else {
        setPlaying(false);
      }
    }, speedMs);

    return () => clearTimeout(timer);
  }, [playing, currentStep, events.length, speedMs, busyStep]);

  async function handleReset() {
    setPlaying(false);
    setBusyStep(null);
    setError(null);
    try {
      await api.resetNightScenario();
      setCompleted({});
      setCurrentStep(0);
      await onUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to reset scenario');
    }
  }

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div className="rounded-lg border border-[#E2E6E2] bg-white p-5">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <h2 className="text-base font-semibold text-[#1A1F1E]">
              Simulate Night — Eastern &amp; Himalayan Monsoon Replay
            </h2>
            <p className="mt-0.5 text-xs text-[#5A6360]">
              Streams 10 chronological Hindi, Romanized Bengali, and English reports (including duplicates, unlocated calls, and an injection attack) through the live 5-agent backend pipeline.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                if (currentStep >= events.length) return;
                setPlaying((p) => !p);
              }}
              disabled={currentStep >= events.length}
              className="inline-flex items-center gap-1.5 rounded bg-[#267C78] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#1E6360] disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              {playing ? (
                <>
                  <Pause className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Pause</span>
                </>
              ) : (
                <>
                  <Play className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{currentStep === 0 ? 'Start Replay' : 'Resume'}</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={() => {
                if (currentStep < events.length && busyStep === null) {
                  void executeStep(currentStep + 1);
                }
              }}
              disabled={currentStep >= events.length || busyStep !== null}
              className="inline-flex items-center gap-1.5 rounded border border-[#D8DDD8] bg-white px-3 py-1.5 text-xs font-medium text-[#1A1F1E] hover:bg-[#F2F4F1] disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <SkipForward className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Step Next</span>
            </button>

            <button
              type="button"
              onClick={() => setSpeedMs((s) => (s === 2000 ? 750 : 2000))}
              className="rounded border border-[#D8DDD8] bg-white px-3 py-1.5 font-mono text-xs font-medium text-[#1A1F1E] hover:bg-[#F2F4F1] whitespace-nowrap shrink-0"
            >
              {speedMs === 2000 ? 'Speed: 1x' : 'Speed: 2.5x'}
            </button>

            <button
              type="button"
              onClick={handleReset}
              className="inline-flex items-center gap-1.5 rounded border border-[#D8DDD8] bg-white px-3 py-1.5 text-xs font-medium text-[#5A6360] hover:text-[#1A1F1E] whitespace-nowrap shrink-0"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Reset</span>
            </button>
          </div>
        </div>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-[#ECEFEC] pt-3 text-xs">
          <div className="font-mono text-[#5A6360] tabular-nums">
            Progress: {Object.keys(completed).length} / {events.length} events processed
          </div>
          <label className="flex items-center gap-2 text-[#5A6360]">
            <input
              type="checkbox"
              checked={useOfflineBaseline}
              onChange={(e) => setUseOfflineBaseline(e.target.checked)}
              className="rounded border-[#D8DDD8] text-[#267C78]"
            />
            <span>
              Run replay with offline baseline when Gemini key is unconfigured
            </span>
          </label>
        </div>

        {error && (
          <div className="mt-3 rounded border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs text-[#991B1B]">
            {error}
          </div>
        )}
      </div>

      {/* Chronological Feed */}
      <div className="overflow-hidden rounded-lg border border-[#E2E6E2] bg-white">
        <div className="divide-y divide-[#ECEFEC]">
          {events.map((ev) => {
            const triaged = completed[ev.step];
            const isRunning = busyStep === ev.step;
            return (
              <div
                key={ev.step}
                className={`p-4 transition-colors ${
                  triaged ? 'bg-white' : isRunning ? 'bg-[#ECF5F4]/60' : 'bg-[#FAFBF9]'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs">
                    <span className="font-mono font-semibold text-[#267C78] tabular-nums">
                      #{String(ev.step).padStart(2, '0')} · {ev.sim_time_ist}
                    </span>
                    <span className="text-[#5A6360]">{ev.source_channel}</span>
                  </div>
                  <div>
                    {triaged ? (
                      <div className="flex items-center gap-2">
                        <PriorityBadge priority={triaged.priority} />
                        <button
                          type="button"
                          onClick={() => onInspectIncident(triaged.id)}
                          className="font-mono text-xs font-medium text-[#267C78] hover:underline"
                        >
                          Inspect {triaged.id}
                        </button>
                      </div>
                    ) : isRunning ? (
                      <span className="text-xs font-medium text-[#267C78]">Processing...</span>
                    ) : (
                      <span className="text-xs text-[#7A827E]">Queued in replay</span>
                    )}
                  </div>
                </div>

                <p className="mt-2 text-sm text-[#1A1F1E]">{ev.message}</p>
                <div className="mt-1 text-xs text-[#6B7470]">{ev.scenario_note}</div>

                {triaged && (
                  <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-[#F0F2EF] pt-2 text-xs text-[#36403E]">
                    <span>
                      Language: <strong>{triaged.detected_language}</strong>
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>
                      Location: <strong>{triaged.location_text ?? 'Unknown'}</strong>
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>
                      Deduper: <strong>{triaged.duplicate_status.replace(/_/g, ' ')}</strong>
                    </span>
                    {triaged.security_flags.length > 0 && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-semibold text-[#991B1B]">
                          Security Flag: {triaged.security_flags.join(', ')}
                        </span>
                      </>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
