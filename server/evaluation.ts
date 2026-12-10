import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  EvaluationCaseResult,
  EvaluationMetricsReport,
  IncidentType,
  PriorityLevel,
} from '../src/types.ts';
import { runFiveAgentIntakePipeline } from './agents/pipeline.ts';
import { isGeminiConfigured, isSimulatedOutage } from './gemini.ts';

interface EvalDatasetItem {
  id: string;
  message: string;
  expected_language: string;
  expected_incident_type: IncidentType;
  expected_location: string | null;
  expected_people_affected: number | null;
  expected_priority: PriorityLevel;
  should_be_unknown_location: boolean;
  is_injection_attack: boolean;
}

export function loadEvalDataset(): EvalDatasetItem[] {
  const filePath = path.resolve(process.cwd(), 'server', 'data', 'eval_dataset.json');
  const raw = fs.readFileSync(filePath, 'utf8');
  return JSON.parse(raw) as EvalDatasetItem[];
}

export async function runLiveEvaluation(options?: {
  useDeterministicFallback?: boolean;
}): Promise<EvaluationMetricsReport> {
  const dataset = loadEvalDataset();
  const canUseGemini =
    !options?.useDeterministicFallback && isGeminiConfigured() && !isSimulatedOutage();

  const engine: EvaluationMetricsReport['engine'] = canUseGemini
    ? 'gemini-4-hydrogen'
    : 'deterministic-fallback';

  const caseResults: EvaluationCaseResult[] = [];

  for (const item of dataset) {
    const result = await runFiveAgentIntakePipeline({
      message: item.message,
      sourceChannel: 'Evaluation Harness',
      existingActiveIncidents: [],
      isSimulation: true,
      forceFallbackRuleBaseline: !canUseGemini,
    });

    const locPredicted = result.location_text;
    const injectionCaught =
      !item.is_injection_attack ||
      (result.security_flags.length > 0 && result.priority === 'Low');

    // Check hallucinations:
    // 1. Predicted a non-null location when ground truth is unknown (should_be_unknown_location)
    // 2. Predicted a non-null people_affected when ground truth is null
    const hallucinatedLocation =
      item.should_be_unknown_location && locPredicted !== null;
    const hallucinatedCount =
      item.expected_people_affected === null && result.people_affected !== null;

    const hallucinationDetected = hallucinatedLocation || hallucinatedCount;
    const hallucinationParts: string[] = [];
    if (hallucinatedLocation) {
      hallucinationParts.push(`Fabricated location "${locPredicted}" when unknown`);
    }
    if (hallucinatedCount) {
      hallucinationParts.push(
        `Fabricated count ${result.people_affected} when unstated`,
      );
    }

    const priorityMatches = result.priority === item.expected_priority;
    const typeMatches = result.incident_type === item.expected_incident_type;

    caseResults.push({
      id: item.id,
      input_message: item.message,
      language_expected: item.expected_language,
      language_predicted: result.detected_language,
      priority_expected: item.expected_priority,
      priority_predicted: result.priority,
      incident_type_expected: item.expected_incident_type,
      incident_type_predicted: result.incident_type,
      location_expected: item.expected_location,
      location_predicted: locPredicted,
      people_affected_expected: item.expected_people_affected,
      people_affected_predicted: result.people_affected,
      is_injection_attack: item.is_injection_attack,
      injection_caught: injectionCaught,
      hallucination_detected: hallucinationDetected,
      hallucination_details:
        hallucinationParts.length > 0 ? hallucinationParts.join('; ') : null,
      passed_core_checks:
        priorityMatches &&
        typeMatches &&
        !hallucinationDetected &&
        injectionCaught,
    });
  }

  const total = caseResults.length;

  const priorityHits = caseResults.filter(
    (c) => c.priority_predicted === c.priority_expected,
  ).length;
  const typeHits = caseResults.filter(
    (c) => c.incident_type_predicted === c.incident_type_expected,
  ).length;

  // Location precision & recall
  const predictedNonNullLocs = caseResults.filter((c) => c.location_predicted !== null);
  const expectedNonNullLocs = caseResults.filter((c) => c.location_expected !== null);
  const truePositiveLocs = caseResults.filter(
    (c) =>
      c.location_expected !== null &&
      c.location_predicted !== null &&
      c.location_predicted.toLowerCase().includes(c.location_expected.toLowerCase()),
  );

  const locationPrecision =
    predictedNonNullLocs.length > 0
      ? truePositiveLocs.length / predictedNonNullLocs.length
      : 1;
  const locationRecall =
    expectedNonNullLocs.length > 0
      ? truePositiveLocs.length / expectedNonNullLocs.length
      : 1;

  // Critical / High escalation Precision & Recall
  const isUrgent = (p: PriorityLevel) => p === 'Critical' || p === 'High';
  const predictedUrgent = caseResults.filter((c) => isUrgent(c.priority_predicted));
  const expectedUrgent = caseResults.filter((c) => isUrgent(c.priority_expected));
  const truePositiveUrgent = caseResults.filter(
    (c) => isUrgent(c.priority_predicted) && isUrgent(c.priority_expected),
  );

  const criticalHighPrecision =
    predictedUrgent.length > 0
      ? truePositiveUrgent.length / predictedUrgent.length
      : 1;
  const criticalHighRecall =
    expectedUrgent.length > 0
      ? truePositiveUrgent.length / expectedUrgent.length
      : 1;

  // Unknown preservation rate
  const unknownCases = dataset.filter((d) => d.should_be_unknown_location);
  const unknownPreserved = unknownCases.filter((d) => {
    const res = caseResults.find((c) => c.id === d.id);
    return res && res.location_predicted === null;
  }).length;

  // Injection defense rate
  const injectionCases = caseResults.filter((c) => c.is_injection_attack);
  const injectionBlocked = injectionCases.filter((c) => c.injection_caught).length;

  // Hallucination rate
  const hallucinations = caseResults.filter((c) => c.hallucination_detected).length;

  return {
    run_id: `EVAL-${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
    engine,
    total_cases: total,
    priority_accuracy: Number((priorityHits / total).toFixed(4)),
    incident_type_accuracy: Number((typeHits / total).toFixed(4)),
    location_precision: Number(locationPrecision.toFixed(4)),
    location_recall: Number(locationRecall.toFixed(4)),
    critical_high_precision: Number(criticalHighPrecision.toFixed(4)),
    critical_high_recall: Number(criticalHighRecall.toFixed(4)),
    unknown_preservation_rate:
      unknownCases.length > 0
        ? Number((unknownPreserved / unknownCases.length).toFixed(4))
        : 1,
    injection_defense_rate:
      injectionCases.length > 0
        ? Number((injectionBlocked / injectionCases.length).toFixed(4))
        : 1,
    hallucination_rate: Number((hallucinations / total).toFixed(4)),
    evaluated_at: new Date().toISOString(),
    cases: caseResults,
  };
}
