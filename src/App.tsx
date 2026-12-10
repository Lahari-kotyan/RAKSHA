import { ShieldAlert } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import type { GazetteerEntryDTO } from './api';
import { api } from './api';
import { IncidentQueueView } from './components/IncidentQueueView';
import { IntakeView } from './components/IntakeView';
import { SimulateNightView } from './components/SimulateNightView';
import { TrustAuditView } from './components/TrustAuditView';
import { VerifiedMapView } from './components/VerifiedMapView';
import type { IncidentRecord, IncidentStats, PipelineHealth } from './types';

type TabKey = 'queue' | 'intake' | 'map' | 'replay' | 'trust';

const EMPTY_STATS: IncidentStats = {
  total: 0,
  pending_review: 0,
  confirmed: 0,
  rejected: 0,
  critical: 0,
  high: 0,
  medium: 0,
  low: 0,
  verified_geocoded: 0,
  candidate_duplicates: 0,
  fallback_queued: 0,
  security_flagged: 0,
};

export default function App() {
  const [activeTab, setActiveTab] = useState<TabKey>('queue');
  const [incidents, setIncidents] = useState<IncidentRecord[]>([]);
  const [stats, setStats] = useState<IncidentStats>(EMPTY_STATS);
  const [gazetteer, setGazetteer] = useState<GazetteerEntryDTO[]>([]);
  const [health, setHealth] = useState<PipelineHealth>({
    gemini_configured: false,
    simulated_outage: false,
    active_model: 'gemini-4-hydrogen',
    prompt_versions: {},
  });
  const [healthLoaded, setHealthLoaded] = useState(false);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [priorityFilter, setPriorityFilter] = useState('All');
  const [verificationFilter, setVerificationFilter] = useState('All');
  const [searchQuery, setSearchQuery] = useState('');
  const [operatorName, setOperatorName] = useState('Duty Officer A. Sen');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [gmpQuotaExceeded, setGmpQuotaExceeded] = useState(false);
  const [localSimulatedOutage, setLocalSimulatedOutage] = useState(false);

  useEffect(() => {
    const handleQuotaExceeded = () => setGmpQuotaExceeded(true);
    window.addEventListener('gmp-quota-exceeded', handleQuotaExceeded);
    return () => {
      window.removeEventListener('gmp-quota-exceeded', handleQuotaExceeded);
    };
  }, []);

  const refreshQueue = useCallback(async () => {
    try {
      const res = await api.listIncidents({
        priority: priorityFilter,
        verification_status: verificationFilter,
        search: searchQuery,
      });
      setIncidents(res.incidents);
      setStats(res.stats);
      setLoadError(null);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Failed to load incident queue');
    } finally {
      setLoading(false);
    }
  }, [priorityFilter, verificationFilter, searchQuery]);

  const refreshHealth = useCallback(async () => {
    try {
      const h = await api.getHealth();
      setHealth(h);
      setHealthLoaded(true);
    } catch {
      // ignore transient health check error
    }
  }, []);

  useEffect(() => {
    void refreshHealth();
    api
      .getGazetteer()
      .then((res) => setGazetteer(res.entries))
      .catch(() => setGazetteer([]));
  }, [refreshHealth]);

  useEffect(() => {
    void refreshQueue();
  }, [refreshQueue]);

  const effectiveHealth: PipelineHealth = {
    ...health,
    simulated_outage: health.simulated_outage || localSimulatedOutage,
  };

  async function handleEndOutageTest() {
    setLocalSimulatedOutage(false);
    if (health.simulated_outage) {
      try {
        await api.setSimulatedOutage(false);
        await refreshHealth();
      } catch {
        // ignore
      }
    }
  }

  async function handleToggleSimulatedOutage() {
    if (effectiveHealth.simulated_outage) {
      await handleEndOutageTest();
      return;
    }
    setLocalSimulatedOutage(true);
  }

  return (
    <div className="min-h-screen bg-[#F7F8F6] text-[#1A1F1E]">
      {gmpQuotaExceeded && (
        <div className="bg-amber-50 border-b border-amber-200 text-amber-900 px-4 py-2.5 text-xs md:text-sm text-center sticky top-0 z-50 shadow-sm">
          <span>
            Google Maps Platform quota reached. If you are the app owner, visit{' '}
            <a
              href="https://developers.google.com/maps/ai/ai-studio?utm_campaign=gmp_mcp_codeassist_v1_aistudio#quota_exceeded_errors"
              target="_blank"
              rel="noopener noreferrer"
              className="underline font-semibold text-amber-950 hover:text-amber-800"
            >
              maps developer site
            </a>{' '}
            for instructions to update your account.
          </span>
        </div>
      )}

      {/* Top Bar: 3 clean zones (Wordmark · 5 single-line nav tabs · 1 primary CTA) */}
      <header className="border-b border-[#E2E6E2] bg-white">
        <div className="mx-auto flex max-w-[1440px] items-center justify-between gap-8 px-6 py-3">
          <button
            type="button"
            onClick={() => setActiveTab('queue')}
            className="text-left text-lg font-bold tracking-tight text-[#1A1F1E] whitespace-nowrap shrink-0"
          >
            RAKSHA
          </button>

          <nav
            aria-label="Primary sections"
            className="flex items-center gap-6 overflow-x-auto text-sm font-medium"
          >
            {(
              [
                { key: 'queue', label: 'Operations Queue' },
                { key: 'intake', label: 'Intake & Bulk' },
                { key: 'map', label: 'Verified Map' },
                { key: 'replay', label: 'Simulate Night' },
                { key: 'trust', label: 'Trust & Audit' },
              ] as Array<{ key: TabKey; label: string }>
            ).map((tab) => {
              const active = activeTab === tab.key;
              return (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => setActiveTab(tab.key)}
                  className={`border-b-2 py-1 transition-colors whitespace-nowrap shrink-0 ${
                    active
                      ? 'border-[#267C78] text-[#1A1F1E]'
                      : 'border-transparent text-[#5A6360] hover:text-[#1A1F1E]'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </nav>

          <button
            type="button"
            onClick={() => setActiveTab('intake')}
            className="rounded-md bg-[#267C78] px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#1E6360] whitespace-nowrap shrink-0"
          >
            Log Incident
          </button>
        </div>
      </header>

      {/* Prominent Operational Disclaimer & Workspace Controls Bar */}
      <div className="border-b border-[#E2E6E2] bg-[#FAFBF9]">
        <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-4 px-6 py-2.5 text-xs">
          <div className="flex items-center gap-2 font-semibold text-[#7C2D12]">
            <ShieldAlert className="h-4 w-4 shrink-0 text-[#B45309]" aria-hidden="true" />
            <span>Decision-support prototype — not an official emergency service.</span>
          </div>

          <div className="flex flex-wrap items-center gap-4">
            <label className="flex items-center gap-2 text-[#5A6360]">
              <span>Operator:</span>
              <input
                type="text"
                value={operatorName}
                onChange={(e) => setOperatorName(e.target.value)}
                aria-label="Active operator name"
                className="w-40 rounded border border-[#D8DDD8] bg-white px-2 py-1 text-xs font-medium text-[#1A1F1E] focus:border-[#267C78] focus:outline-none"
              />
            </label>

            <span className="text-[#5A6360]">
              Pipeline:{' '}
              <strong className="font-mono text-[#1A1F1E]">
                {!healthLoaded
                  ? 'Checking...'
                  : effectiveHealth.simulated_outage
                    ? 'Outage Fallback Test'
                    : effectiveHealth.gemini_configured
                      ? effectiveHealth.active_model
                      : 'Manual Fallback (Key Unset)'}
              </strong>
            </span>

            <button
              type="button"
              onClick={handleToggleSimulatedOutage}
              className={`rounded border px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                effectiveHealth.simulated_outage
                  ? 'border-[#FECACA] bg-[#FEF2F2] text-[#991B1B]'
                  : 'border-[#D8DDD8] bg-white text-[#5A6360] hover:text-[#1A1F1E]'
              }`}
            >
              {effectiveHealth.simulated_outage ? 'End Outage Test' : 'Test API Fallback'}
            </button>
          </div>
        </div>
      </div>

      {/* Main Content Viewport */}
      <main className="mx-auto max-w-[1440px] px-6 py-6">
        {loadError && (
          <div className="mb-4 rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-xs font-medium text-[#991B1B]">
            {loadError}
          </div>
        )}

        {activeTab === 'queue' && (
          <IncidentQueueView
            incidents={incidents}
            stats={stats}
            gazetteer={gazetteer}
            operatorName={operatorName}
            selectedId={selectedId}
            onSelectId={setSelectedId}
            priorityFilter={priorityFilter}
            onPriorityFilterChange={setPriorityFilter}
            verificationFilter={verificationFilter}
            onVerificationFilterChange={setVerificationFilter}
            searchQuery={searchQuery}
            onSearchQueryChange={setSearchQuery}
            onRefresh={refreshQueue}
            loading={loading}
          />
        )}

        {activeTab === 'intake' && (
          <IntakeView
            health={effectiveHealth}
            healthLoaded={healthLoaded}
            gazetteer={gazetteer}
            operatorName={operatorName}
            onEndOutageTest={handleEndOutageTest}
            onIngested={async (id) => {
              await refreshQueue();
              if (id) {
                setSelectedId(id);
              }
            }}
          />
        )}

        {activeTab === 'map' && (
          <VerifiedMapView
            onOpenIncident={(id) => {
              setSelectedId(id);
              setActiveTab('queue');
            }}
          />
        )}

        {activeTab === 'replay' && (
          <SimulateNightView
            health={effectiveHealth}
            healthLoaded={healthLoaded}
            onUpdated={refreshQueue}
            onInspectIncident={(id) => {
              setSelectedId(id);
              setActiveTab('queue');
            }}
          />
        )}

        {activeTab === 'trust' && <TrustAuditView health={effectiveHealth} />}
      </main>
    </div>
  );
}
