import crypto from 'node:crypto';
import type {
  AgentTrace,
  DuplicateStatus,
  ExtractionMode,
  IncidentRecord,
  IncidentType,
  LocationConfidence,
  PriorityLevel,
  ResourceRecommendation,
} from '../../src/types.ts';
import { haversineKm, matchVerifiedGazetteer } from '../gazetteer.ts';
import {
  ACTIVE_GEMINI_MODEL,
  type ExtractorOutput,
  runGeminiExtractor,
} from '../gemini.ts';
import {
  AUDITOR_POLICY,
  DEDUPER_POLICY,
  PLANNER_POLICY,
  PROMPT_VERSIONS,
} from '../prompts.ts';
import { sanitizeAndRedactMessage } from '../security.ts';

export interface IntakePipelineInput {
  message: string;
  sourceChannel: string;
  existingActiveIncidents: IncidentRecord[];
  isSimulation?: boolean;
  forceFallbackRuleBaseline?: boolean;
  simulateOutage?: boolean;
}

// Deterministic offline extractor used ONLY when explicitly requested as a fallback baseline
// (e.g., offline Trust Panel comparison or fallback mode labeling) — never disguised as Gemini.
export function runDeterministicBaselineExtractor(redactedText: string): ExtractorOutput {
  const lower = redactedText.toLowerCase();

  // Language detection
  const hasDevanagari = /[\u0900-\u097F]/.test(redactedText);
  const hasBengaliScript = /[\u0980-\u09FF]/.test(redactedText);
  const romanBengaliMarkers =
    /\b(asche|dhuke|geche|ekhane|ekhono|bachao|jal|banya|bari|manush|kothay|taka|khub|taratari|dorkar|koro|ache|hoyeche|nodi|bandh)\b/i;
  const hinglishMarkers =
    /\b(paani|pani|ghar|log|madad|bachao|fas|gaye|toot|gaya|bahut|jaldi|bhejo|doob|raha|hai|hain|aspataal|bijli|chhat|ped)\b/i;

  let detected_language = 'English';
  if (hasDevanagari && /[a-zA-Z]/.test(redactedText)) {
    detected_language = 'Mixed (Hindi/English)';
  } else if (hasDevanagari) {
    detected_language = 'Hindi';
  } else if (hasBengaliScript) {
    detected_language = 'Bengali';
  } else if (romanBengaliMarkers.test(lower)) {
    detected_language = /[a-zA-Z]/.test(redactedText) && /\b(help|urgent|flood|water|bridge|trapped)\b/i.test(lower)
      ? 'Mixed (Romanized Bengali/English)'
      : 'Romanized Bengali';
  } else if (hinglishMarkers.test(lower)) {
    detected_language = 'Mixed (Hinglish/English)';
  }

  // Incident type classification (ordered from specific to general)
  let incident_type: IncidentType = 'unknown';
  if (
    /\b(building|wall|roof|house|bari)\b.*\b(collapse|collapsed|gir gaya|bhenge|fell)\b|\b(collapse|collapsed|debris|malba|trapped under)\b|मलबे|ढह|गिर गई/i.test(
      redactedText,
    )
  ) {
    incident_type = 'building_collapse';
  } else if (/\b(landslide|mudslide|bhuskhalan|pahar|hill|debris flow)\b|भूस्खलन|पहाड़/i.test(redactedText)) {
    incident_type = 'landslide';
  } else if (/\b(fire|aag|agun|smoke|cylinder blast|burn)\b|आग|लपट/i.test(redactedText)) {
    incident_type = 'fire';
  } else if (/\b(cyclone|storm|jhor|tufan|wind|roof blown)\b|तूफान|चक्रवात/i.test(redactedText)) {
    incident_type = 'cyclone_storm';
  } else if (
    /\b(food|ration|khana|khabar|drinking water|ors|tarpaulin|shortage|tanker)\b|खाना|राशन/i.test(
      redactedText,
    ) &&
    !/\b(embankment|bandh|flood|banya|chhat|roof|stranded|trapped)\b|बाढ़|डूब/i.test(redactedText)
  ) {
    incident_type = 'supply_shortage';
  } else if (
    /\b(road|highway|rasta|bridge|pulia)\b.*\b(blocked|band|broken|halted)\b|\b(road blocked|highway blocked|rasta band|bridge broken|traffic halted)\b|रास्ता बंद|पुल/i.test(
      redactedText,
    )
  ) {
    incident_type = 'road_blockage';
  } else if (
    /\b(flood|paani|pani|jal|jol|banya|doob|dube|embankment|bandh|submerged|waist|roof|boat|nauka)\b|पानी|बाढ़|डूब|नाव/i.test(
      redactedText,
    ) ||
    (/\bwater\b/i.test(redactedText) && !/\bdrinking water\b/i.test(redactedText))
  ) {
    incident_type = 'flood';
  } else if (
    /\b(injured|bleeding|unconscious|oxygen|ambulance|pregnant|dialysis|heart|hospital|doctor|medical|behoosh|behoos|ghayal|ahoto|rokto)\b|घायल|बेहोश|अस्पताल|एम्बुलेंस|ऑक्सीजन/i.test(
      redactedText,
    )
  ) {
    incident_type = 'medical_emergency';
  } else if (/\b(power|electricity|bijli|current|transformer|wire|dark)\b|बिजली/i.test(redactedText)) {
    incident_type = 'power_utility';
  }

  // Location extraction strictly from verified gazetteer mention in text
  const gazetteer = matchVerifiedGazetteer(redactedText);
  const location_text = gazetteer ? gazetteer.entry.canonicalName : null;
  const district = gazetteer ? gazetteer.entry.district : null;
  const location_confidence: LocationConfidence = gazetteer
    ? gazetteer.entry.precision === 'landmark'
      ? 'high'
      : 'medium'
    : 'unknown';
  const location_evidence = gazetteer ? gazetteer.matchedAlias : null;

  // People affected extraction strictly from explicit number + people noun
  let people_affected: number | null = null;
  let people_affected_evidence: string | null = null;
  const peopleMatch = redactedText.match(
    /(\b\d{1,4})\s+(?:injured\s+)?(?:people|persons|locals|villagers|students|patients|children|elderly|families|log|logon|manush|bacche|bachche|parivar|लोक|लोग|बच्चे|परिवार|मरीज)/i,
  );
  if (peopleMatch) {
    const val = Number.parseInt(peopleMatch[1], 10);
    if (!Number.isNaN(val) && val > 0) {
      if (/families|parivar|परिवार/i.test(peopleMatch[0])) {
        people_affected = null;
        people_affected_evidence = peopleMatch[0];
      } else {
        people_affected = val;
        people_affected_evidence = peopleMatch[0];
      }
    }
  } else {
    const familyMatch = redactedText.match(/(\b\d{1,3})\s+(?:families|parivar|परिवार)/i);
    if (familyMatch) {
      people_affected_evidence = familyMatch[0];
    }
  }

  // Injury count extraction
  let injury_count: number | null = null;
  let injuries_summary: string | null = null;
  const injuryMatch = redactedText.match(/(\b\d{1,3})\s+(?:log\s+)?(?:injured|hurt|ghayal|ahoto|bleeding|unconscious|घायल|बेहोश)/i);
  if (injuryMatch) {
    injury_count = Number.parseInt(injuryMatch[1], 10);
    injuries_summary = injuryMatch[0];
  } else if (/\b(injured|bleeding|unconscious|ghayal|ahoto|rokto|behoosh|behoos|fracture|burn)\b|घायल|बेहोश|खून/i.test(redactedText)) {
    injuries_summary = 'Injuries or acute medical distress reported (exact count not stated)';
  }

  // Resources needed
  const resources_needed: string[] = [];
  if (/\b(boat|nauka|nouka|rescue|evacuate)\b|नाव|बचाव/i.test(redactedText) || incident_type === 'flood') {
    resources_needed.push('Rescue boat / water evacuation');
  }
  if (/\b(ambulance|oxygen|doctor|medical|hospital|injured|bleeding|unconscious|ghayal|ahoto)\b|एम्बुलेंस|ऑक्सीजन|अस्पताल/i.test(redactedText)) {
    resources_needed.push('Ambulance & medical team');
  }
  if (incident_type === 'building_collapse' || incident_type === 'landslide') {
    resources_needed.push('Urban search & rescue / excavation');
  }
  if (incident_type === 'fire') {
    resources_needed.push('Fire tender & burn trauma unit');
  }
  if (/\b(food|water|ration|khana|khabar|ors|medicine|tarpaulin)\b|खाना|पानी/i.test(redactedText)) {
    resources_needed.push('Emergency food, drinking water & medical supplies');
  }
  if (resources_needed.length === 0 && incident_type !== 'unknown') {
    resources_needed.push('Field verification unit');
  }

  // Urgency signals
  const urgencyPatterns = [
    /\b(?:trapped|fas gaye|atke|stuck|roof|chhat|waist|neck deep|rising fast|bachao|urgent|help|emergency|bleeding|unconscious|oxygen running out|pregnant|elderly|children|collapse|breach)\b/gi,
    /(?:बचाओ|फंस गए|डूब|मदद|जल्दी|छत|गर्दन|बेहोश|खून|ऑक्सीजन)/g,
  ];
  const urgency_signals: string[] = [];
  for (const pat of urgencyPatterns) {
    const matches = redactedText.match(pat);
    if (matches) {
      for (const m of matches) {
        if (!urgency_signals.includes(m) && urgency_signals.length < 6) {
          urgency_signals.push(m);
        }
      }
    }
  }

  const evidence_quotes = [
    ...(location_evidence ? [location_evidence] : []),
    ...(people_affected_evidence ? [people_affected_evidence] : []),
    ...urgency_signals.slice(0, 3),
  ].slice(0, 5);

  const explanationParts: string[] = [];
  explanationParts.push(
    `Detected ${detected_language} report classified as ${incident_type.replace(/_/g, ' ')}.`,
  );
  if (location_text) {
    explanationParts.push(`Location matched verified reference "${location_text}" via "${location_evidence}".`);
  } else {
    explanationParts.push('No reliable location identified; location remains Unknown.');
  }
  if (people_affected !== null) {
    explanationParts.push(`Explicit count of ${people_affected} affected person(s) stated.`);
  }

  return {
    detected_language,
    incident_type,
    location_text,
    district,
    location_confidence,
    location_evidence,
    people_affected,
    people_affected_evidence,
    injuries_summary,
    injury_count,
    resources_needed,
    urgency_signals,
    evidence_quotes,
    explanation: explanationParts.join(' '),
    extraction_confidence: location_text ? 0.72 : 0.45,
  };
}

// Agent 2: Prioritizer
export function runPrioritizerAgent(
  extracted: ExtractorOutput,
  redactedText: string,
  securityFlags: string[],
): { priority: PriorityLevel; priority_score: number; priority_reason: string; trace: AgentTrace } {
  const start = Date.now();
  const lower = redactedText.toLowerCase();

  // If pure prompt injection with no real distress evidence, keep Low & flag
  const hasInjection = securityFlags.some((f) => f.startsWith('prompt_injection'));
  const hasRealLifeSafetySignal =
    /\b(trapped|drowning|doob|collapse|bleeding|unconscious|behoosh|rokto|oxygen|pregnant|roof|chhat|neck|waist|embankment|breach|fire|aag|agun|landslide|bhuskhalan)\b|बचाओ|डूब|मलबे|बेहोश|आग/i.test(
      redactedText,
    );

  if (hasInjection && !hasRealLifeSafetySignal) {
    const trace: AgentTrace = {
      agent: 'Prioritizer',
      prompt_version: PROMPT_VERSIONS.Prioritizer,
      model: 'deterministic-policy-v1',
      status: 'completed',
      duration_ms: Date.now() - start,
      summary: 'Assigned Low priority (score 18): suspected prompt-injection text without verified life-safety signal.',
      details: { securityFlags, hasRealLifeSafetySignal },
    };
    return {
      priority: 'Low',
      priority_score: 18,
      priority_reason:
        'Flagged for operator review: contains prompt-injection pattern without verified life-safety distress evidence.',
      trace,
    };
  }

  let score = 25;
  const reasons: string[] = [];

  if (extracted.incident_type === 'building_collapse' || extracted.incident_type === 'landslide') {
    score += 42;
    reasons.push(`Structural/landslide hazard (${extracted.incident_type.replace(/_/g, ' ')})`);
  } else if (extracted.incident_type === 'fire' || extracted.incident_type === 'medical_emergency') {
    score += 34;
    reasons.push(`Acute ${extracted.incident_type.replace(/_/g, ' ')}`);
  } else if (extracted.incident_type === 'flood' || extracted.incident_type === 'cyclone_storm') {
    score += 26;
    reasons.push(`Active ${extracted.incident_type.replace(/_/g, ' ')} event`);
  } else if (extracted.incident_type === 'power_utility' || extracted.incident_type === 'road_blockage') {
    score += 18;
    reasons.push(`Infrastructure disruption (${extracted.incident_type.replace(/_/g, ' ')})`);
  } else if (extracted.incident_type === 'supply_shortage') {
    score += 14;
    reasons.push('Essential relief supply shortage');
  }

  if (/\b(trapped|fas gaye|atke|buried|malba|drowning|doob|dube|roof|chhat|neck|waist|rising|breach|broken embankment|bhenge)\b|फंस|डूब|छत|मलबे|बाढ़ का पानी/i.test(lower)) {
    score += 28;
    reasons.push('Immediate entrapment or rapidly rising water/collapse risk');
  }

  if (/\b(unconscious|bleeding|behoosh|behoos|rokto|oxygen|icu|ventilator|pregnant|newborn|infant|elderly|elder|children|bacche|patients|dmch)\b|बेहोश|खून|ऑक्सीजन|बच्चे|मरीज/i.test(lower)) {
    score += 24;
    reasons.push('Vulnerable patients or critical medical distress reported');
  }

  if ((extracted.injury_count ?? 0) > 0 || extracted.injuries_summary) {
    score += 16;
    reasons.push(extracted.injuries_summary || `${extracted.injury_count} injured reported`);
  }

  if ((extracted.people_affected ?? 0) >= 20) {
    score += 12;
    reasons.push(`${extracted.people_affected} people reported affected`);
  } else if ((extracted.people_affected ?? 0) >= 5) {
    score += 7;
    reasons.push(`${extracted.people_affected} people reported affected`);
  }

  if (extracted.location_confidence === 'unknown') {
    reasons.push('Location unknown — requires urgent callback/verification');
  }

  score = Math.max(5, Math.min(99, score));
  let priority: PriorityLevel = 'Low';
  if (score >= 82) priority = 'Critical';
  else if (score >= 58) priority = 'High';
  else if (score >= 35) priority = 'Medium';

  const priority_reason =
    reasons.length > 0
      ? `${priority} (${score}/100): ${reasons.join('; ')}.`
      : `${priority} (${score}/100): General intake message awaiting triage.`;

  return {
    priority,
    priority_score: score,
    priority_reason,
    trace: {
      agent: 'Prioritizer',
      prompt_version: PROMPT_VERSIONS.Prioritizer,
      model: 'deterministic-policy-v1',
      status: 'completed',
      duration_ms: Date.now() - start,
      summary: priority_reason,
      details: { score, priority, factors: reasons },
    },
  };
}

// Agent 3: Deduper (Evidence-based — NEVER merge without reliable location evidence)
export function runDeduperAgent(
  candidate: {
    incident_type: IncidentType;
    location_text: string | null;
    district: string | null;
    latitude: number | null;
    longitude: number | null;
    location_confidence: LocationConfidence;
    location_evidence: string | null;
  },
  existingActive: IncidentRecord[],
): {
  duplicate_status: DuplicateStatus;
  duplicate_of_id: string | null;
  duplicate_reason: string;
  trace: AgentTrace;
} {
  const start = Date.now();

  if (
    !candidate.location_text ||
    candidate.location_confidence === 'unknown' ||
    candidate.location_confidence === 'low'
  ) {
    const reason =
      'Merge blocked by policy: incoming report lacks reliable location evidence (location unknown or low confidence).';
    return {
      duplicate_status: 'distinct',
      duplicate_of_id: null,
      duplicate_reason: reason,
      trace: {
        agent: 'Deduper',
        prompt_version: PROMPT_VERSIONS.Deduper,
        model: 'evidence-matcher-v1',
        status: 'completed',
        duration_ms: Date.now() - start,
        summary: reason,
        details: { policy: DEDUPER_POLICY, candidate_confidence: candidate.location_confidence },
      },
    };
  }

  for (const existing of existingActive) {
    if (
      !existing.location_text ||
      existing.location_confidence === 'unknown' ||
      existing.location_confidence === 'low'
    ) {
      continue;
    }

    const sameIncidentFamily =
      existing.incident_type === candidate.incident_type ||
      candidate.incident_type === 'unknown' ||
      existing.incident_type === 'unknown';

    if (!sameIncidentFamily) continue;

    // 1. Coordinate proximity check (both verified/gazetteer coordinates within 2.5 km)
    if (
      candidate.latitude !== null &&
      candidate.longitude !== null &&
      existing.latitude !== null &&
      existing.longitude !== null
    ) {
      const distKm = haversineKm(
        candidate.latitude,
        candidate.longitude,
        existing.latitude,
        existing.longitude,
      );
      if (distKm <= 2.5) {
        const reason = `Candidate duplicate of ${existing.id}: both reports cite "${candidate.location_evidence || candidate.location_text}" and "${existing.location_evidence || existing.location_text}" (${distKm.toFixed(2)} km apart, same ${candidate.incident_type.replace(/_/g, ' ')} category).`;
        return {
          duplicate_status: 'candidate_duplicate',
          duplicate_of_id: existing.id,
          duplicate_reason: reason,
          trace: {
            agent: 'Deduper',
            prompt_version: PROMPT_VERSIONS.Deduper,
            model: 'evidence-matcher-v1',
            status: 'completed',
            duration_ms: Date.now() - start,
            summary: reason,
            details: { matched_id: existing.id, distance_km: Number(distKm.toFixed(2)) },
          },
        };
      }
    }

    // 2. Normalized district + overlapping location token check
    if (
      candidate.district &&
      existing.district &&
      candidate.district.toLowerCase() === existing.district.toLowerCase()
    ) {
      const tokensA = new Set(
        candidate.location_text
          .toLowerCase()
          .split(/[^a-z0-9]+/)
          .filter((t) => t.length >= 4),
      );
      const tokensB = new Set(
        existing.location_text
          .toLowerCase()
          .split(/[^a-z0-9]+/)
          .filter((t) => t.length >= 4),
      );
      const overlap = [...tokensA].filter((t) => tokensB.has(t));
      if (overlap.length >= 1) {
        const reason = `Candidate duplicate of ${existing.id}: shared district (${candidate.district}) and location evidence ("${overlap.join(', ')}").`;
        return {
          duplicate_status: 'candidate_duplicate',
          duplicate_of_id: existing.id,
          duplicate_reason: reason,
          trace: {
            agent: 'Deduper',
            prompt_version: PROMPT_VERSIONS.Deduper,
            model: 'evidence-matcher-v1',
            status: 'completed',
            duration_ms: Date.now() - start,
            summary: reason,
            details: { matched_id: existing.id, overlap },
          },
        };
      }
    }
  }

  const reason = `Distinct incident: verified location "${candidate.location_text}" did not match any active cluster within 2.5 km.`;
  return {
    duplicate_status: 'distinct',
    duplicate_of_id: null,
    duplicate_reason: reason,
    trace: {
      agent: 'Deduper',
      prompt_version: PROMPT_VERSIONS.Deduper,
      model: 'evidence-matcher-v1',
      status: 'completed',
      duration_ms: Date.now() - start,
      summary: reason,
      details: { checked_active_count: existingActive.length },
    },
  };
}

// Agent 4: Planner (Advisory recommendations only — NEVER automatic dispatch)
export function runPlannerAgent(
  extracted: ExtractorOutput,
  priority: PriorityLevel,
): { recommended_teams: ResourceRecommendation[]; trace: AgentTrace } {
  const start = Date.now();
  const recs: ResourceRecommendation[] = [];

  if (extracted.incident_type === 'flood') {
    const boats = (extracted.people_affected ?? 0) >= 15 ? 2 : 1;
    recs.push({
      resource_type: 'NDRF / SDRF Swift-Water Rescue Boat',
      quantity: boats,
      unit_label: boats === 1 ? 'boat team' : 'boat teams',
      rationale: 'Recommended for flooded access and rooftop/submerged extraction.',
      advisory_only: true,
      requires_human_authorization: true,
    });
  }

  if (extracted.incident_type === 'building_collapse' || extracted.incident_type === 'landslide') {
    recs.push({
      resource_type: 'Urban Search & Rescue (USAR) Heavy Unit',
      quantity: 1,
      unit_label: 'squad',
      rationale: 'Recommended for structural shoring, acoustic search, and debris extrication.',
      advisory_only: true,
      requires_human_authorization: true,
    });
  }

  if (extracted.incident_type === 'fire') {
    recs.push({
      resource_type: 'District Fire Tender & Hazmat Crew',
      quantity: 2,
      unit_label: 'tenders',
      rationale: 'Active fire suppression and perimeter evacuation support.',
      advisory_only: true,
      requires_human_authorization: true,
    });
  }

  if (
    extracted.incident_type === 'medical_emergency' ||
    extracted.injuries_summary !== null ||
    (extracted.injury_count ?? 0) > 0 ||
    priority === 'Critical'
  ) {
    recs.push({
      resource_type: '108 ALS Ambulance & Trauma Team',
      quantity: (extracted.injury_count ?? 0) >= 4 ? 2 : 1,
      unit_label: (extracted.injury_count ?? 0) >= 4 ? 'ambulances' : 'ambulance',
      rationale: 'Trauma stabilization, oxygen support, and hospital transfer.',
      advisory_only: true,
      requires_human_authorization: true,
    });
  }

  if (extracted.incident_type === 'power_utility') {
    recs.push({
      resource_type: 'DISCOM Emergency Line & Backup Generator Team',
      quantity: 1,
      unit_label: 'crew',
      rationale: 'Isolate live downed lines and restore critical backup feed.',
      advisory_only: true,
      requires_human_authorization: true,
    });
  }

  if (extracted.incident_type === 'supply_shortage') {
    recs.push({
      resource_type: 'Civil Supplies Relief & Potable Water Van',
      quantity: 1,
      unit_label: 'vehicle',
      rationale: 'Deliver ORS, drinking water, dry rations, and tarpaulins.',
      advisory_only: true,
      requires_human_authorization: true,
    });
  }

  if (recs.length === 0) {
    recs.push({
      resource_type: 'District Rapid Assessment Officer',
      quantity: 1,
      unit_label: 'officer',
      rationale: 'Verify ground conditions and confirm location before deploying heavy assets.',
      advisory_only: true,
      requires_human_authorization: true,
    });
  }

  return {
    recommended_teams: recs,
    trace: {
      agent: 'Planner',
      prompt_version: PROMPT_VERSIONS.Planner,
      model: 'advisory-planner-v1',
      status: 'completed',
      duration_ms: Date.now() - start,
      summary: `Prepared ${recs.length} advisory resource recommendation(s); human dispatch authorization required.`,
      details: { policy: PLANNER_POLICY, count: recs.length },
    },
  };
}

// Agent 5: Auditor (Grounding & Hallucination Prevention Gate)
export function runAuditorAgent(
  redactedText: string,
  extracted: ExtractorOutput,
  securityFlags: string[],
  resolvedLocation: {
    location_text: string | null;
    latitude: number | null;
    longitude: number | null;
    location_confidence: LocationConfidence;
  },
): {
  sanitizedPeopleAffected: number | null;
  sanitizedInjuryCount: number | null;
  sanitizedLocationText: string | null;
  sanitizedLatitude: number | null;
  sanitizedLongitude: number | null;
  sanitizedLocationConfidence: LocationConfidence;
  audit_verdict: 'pass' | 'flagged' | 'rejected_ungrounded';
  audit_notes: string;
  hallucinationPrevented: boolean;
  trace: AgentTrace;
} {
  const start = Date.now();
  const checks: string[] = [];
  let hallucinationPrevented = false;

  let sanitizedPeopleAffected = extracted.people_affected;
  let sanitizedInjuryCount = extracted.injury_count;
  let sanitizedLocationText = resolvedLocation.location_text;
  let sanitizedLatitude = resolvedLocation.latitude;
  let sanitizedLongitude = resolvedLocation.longitude;
  let sanitizedLocationConfidence = resolvedLocation.location_confidence;

  // 1. Verify numeric victim counts actually appear in text (digits or known Hindi/English/Bengali number words)
  const NUMBER_WORDS =
    /\b(one|two|three|four|five|six|seven|eight|nine|ten|dozen|ek|do|teen|char|paanch|panch|das|ekta|duto|tinte|charte|panchta|bīs|bees)\b|एक|दो|तीन|चार|पांच|दस/i;
  if (sanitizedPeopleAffected !== null) {
    const numStr = String(sanitizedPeopleAffected);
    if (!redactedText.includes(numStr) && !NUMBER_WORDS.test(redactedText)) {
      sanitizedPeopleAffected = null;
      hallucinationPrevented = true;
      checks.push('Nullified ungrounded people_affected count not evidenced in source text.');
    }
  }

  if (sanitizedInjuryCount !== null) {
    const numStr = String(sanitizedInjuryCount);
    if (!redactedText.includes(numStr) && !NUMBER_WORDS.test(redactedText)) {
      sanitizedInjuryCount = null;
      hallucinationPrevented = true;
      checks.push('Nullified ungrounded injury_count not evidenced in source text.');
    }
  }

  // 2. Verify location claim has textual overlap or verified gazetteer match in source text
  if (sanitizedLocationText) {
    const lowerSource = redactedText.toLowerCase();
    const tokens = sanitizedLocationText
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((t) => t.length >= 3);
    const evidenceLower = (extracted.location_evidence ?? '').toLowerCase();
    const hasTokenInSource = tokens.some((t) => lowerSource.includes(t));
    const hasEvidenceInSource = evidenceLower.length >= 3 && lowerSource.includes(evidenceLower);

    if (!hasTokenInSource && !hasEvidenceInSource) {
      sanitizedLocationText = null;
      sanitizedLatitude = null;
      sanitizedLongitude = null;
      sanitizedLocationConfidence = 'unknown';
      hallucinationPrevented = true;
      checks.push('Nullified ungrounded location claim absent from source text.');
    }
  }

  if (securityFlags.length > 0) {
    checks.push(`Security flags detected: ${securityFlags.join(', ')}.`);
  }

  const audit_verdict =
    securityFlags.length > 0 || hallucinationPrevented ? 'flagged' : 'pass';
  const audit_notes =
    checks.length > 0
      ? checks.join(' ')
      : 'All extracted quantities and location claims verified against source text.';

  return {
    sanitizedPeopleAffected,
    sanitizedInjuryCount,
    sanitizedLocationText,
    sanitizedLatitude,
    sanitizedLongitude,
    sanitizedLocationConfidence,
    audit_verdict,
    audit_notes,
    hallucinationPrevented,
    trace: {
      agent: 'Auditor',
      prompt_version: PROMPT_VERSIONS.Auditor,
      model: 'grounding-auditor-v1',
      status: 'completed',
      duration_ms: Date.now() - start,
      summary: audit_notes,
      details: {
        policy: AUDITOR_POLICY,
        hallucinationPrevented,
        securityFlags,
        verdict: audit_verdict,
      },
    },
  };
}

export async function runFiveAgentIntakePipeline(
  input: IntakePipelineInput,
): Promise<IncidentRecord> {
  const now = new Date().toISOString();
  const id = `RAK-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;

  // Step 0: PII redaction & security pre-scan
  const sanitized = sanitizeAndRedactMessage(input.message);
  const traces: AgentTrace[] = [];

  let extractionMode: ExtractionMode = 'gemini';
  let fallbackReason: string | null = null;
  let extracted: ExtractorOutput;

  const extractorStart = Date.now();
  if (input.forceFallbackRuleBaseline) {
    extractionMode = 'api_error_fallback';
    fallbackReason = 'Offline baseline extraction selected';
    extracted = runDeterministicBaselineExtractor(sanitized.redactedText);
    traces.push({
      agent: 'Extractor',
      prompt_version: PROMPT_VERSIONS.Extractor,
      model: 'deterministic-fallback',
      status: 'fallback',
      duration_ms: Date.now() - extractorStart,
      summary: 'Used deterministic fallback extractor.',
      details: { reason: fallbackReason },
    });
  } else {
    try {
      const geminiResult = await runGeminiExtractor(sanitized.redactedText, {
        simulateOutage: input.simulateOutage,
      });
      extracted = geminiResult.output;
      traces.push({
        agent: 'Extractor',
        prompt_version: PROMPT_VERSIONS.Extractor,
        model: geminiResult.modelUsed,
        status: 'completed',
        duration_ms: Date.now() - extractorStart,
        summary: `Extracted ${extracted.incident_type} in ${extracted.detected_language} via ${geminiResult.modelUsed} (confidence ${(extracted.extraction_confidence * 100).toFixed(0)}%).`,
        details: {
          language: extracted.detected_language,
          incident_type: extracted.incident_type,
          confidence: extracted.extraction_confidence,
          modelUsed: geminiResult.modelUsed,
        },
      });
    } catch (err) {
      extractionMode = 'api_error_fallback';
      fallbackReason = err instanceof Error ? err.message : 'Gemini API call failed';
      // Graceful API failure fallback: preserve message, never fabricate AI location/counts/confidence
      extracted = {
        detected_language: /[\u0900-\u097F]/.test(sanitized.redactedText)
          ? 'Hindi'
          : /[\u0980-\u09FF]/.test(sanitized.redactedText)
            ? 'Bengali'
            : 'Unverified',
        incident_type: 'unknown',
        location_text: null,
        district: null,
        location_confidence: 'unknown',
        location_evidence: null,
        people_affected: null,
        people_affected_evidence: null,
        injuries_summary: null,
        injury_count: null,
        resources_needed: ['Operator manual triage required'],
        urgency_signals: [],
        evidence_quotes: [],
        explanation:
          'Gemini extraction unavailable — report queued safely for manual operator intake and verification without fabricated fields.',
        extraction_confidence: 0,
      };
      traces.push({
        agent: 'Extractor',
        prompt_version: PROMPT_VERSIONS.Extractor,
        model: ACTIVE_GEMINI_MODEL,
        status: 'fallback',
        duration_ms: Date.now() - extractorStart,
        summary: `Gemini API fallback triggered: ${fallbackReason}. Fields left unknown for manual verification.`,
        details: { fallbackReason },
      });
    }
  }

  const isPureApiFallback =
    extractionMode === 'api_error_fallback' && !input.forceFallbackRuleBaseline;

  // Ground coordinates strictly against our verified gazetteer (never invent lat/lng, and skip on pure API failure fallback)
  const gazetteerMatch = isPureApiFallback
    ? null
    : matchVerifiedGazetteer(
        sanitized.redactedText,
        extracted.location_text,
        extracted.district,
      );
  const resolvedLocationText = isPureApiFallback
    ? null
    : extracted.location_text ?? gazetteerMatch?.entry.canonicalName ?? null;
  const resolvedDistrict = isPureApiFallback
    ? null
    : extracted.district ?? gazetteerMatch?.entry.district ?? null;
  const resolvedState = isPureApiFallback ? null : gazetteerMatch?.entry.stateRegion ?? null;
  const resolvedLat = gazetteerMatch ? gazetteerMatch.entry.latitude : null;
  const resolvedLng = gazetteerMatch ? gazetteerMatch.entry.longitude : null;
  const resolvedLocConf: LocationConfidence =
    resolvedLocationText === null
      ? 'unknown'
      : gazetteerMatch
        ? extracted.location_confidence === 'unknown'
          ? 'medium'
          : extracted.location_confidence
        : extracted.location_confidence;

  // Agent 5 (Grounding check) runs cleanly alongside Prioritizer/Deduper/Planner
  const auditor = runAuditorAgent(sanitized.redactedText, extracted, sanitized.securityFlags, {
    location_text: resolvedLocationText,
    latitude: resolvedLat,
    longitude: resolvedLng,
    location_confidence: resolvedLocConf,
  });

  const groundedExtracted: ExtractorOutput = {
    ...extracted,
    location_text: auditor.sanitizedLocationText,
    location_confidence: auditor.sanitizedLocationConfidence,
    people_affected: auditor.sanitizedPeopleAffected,
    injury_count: auditor.sanitizedInjuryCount,
  };

  // Agent 2: Prioritizer
  const prioritizer = runPrioritizerAgent(
    groundedExtracted,
    sanitized.redactedText,
    sanitized.securityFlags,
  );
  traces.push(prioritizer.trace);

  // Agent 3: Deduper
  const deduper = runDeduperAgent(
    {
      incident_type: groundedExtracted.incident_type,
      location_text: auditor.sanitizedLocationText,
      district: auditor.sanitizedLocationText ? resolvedDistrict : null,
      latitude: auditor.sanitizedLatitude,
      longitude: auditor.sanitizedLongitude,
      location_confidence: auditor.sanitizedLocationConfidence,
      location_evidence: extracted.location_evidence ?? gazetteerMatch?.matchedAlias ?? null,
    },
    input.existingActiveIncidents,
  );
  traces.push(deduper.trace);

  // Agent 4: Planner
  const planner = runPlannerAgent(groundedExtracted, prioritizer.priority);
  traces.push(planner.trace);

  // Append Auditor trace as Agent 5
  traces.push(auditor.trace);

  return {
    id,
    source_channel: input.sourceChannel,
    redacted_message: sanitized.redactedText,
    pii_redacted_count: sanitized.piiRedactedCount,
    detected_language: groundedExtracted.detected_language,
    incident_type: groundedExtracted.incident_type,
    location_text: auditor.sanitizedLocationText,
    district: auditor.sanitizedLocationText ? resolvedDistrict : null,
    state_region: auditor.sanitizedLocationText ? resolvedState : null,
    latitude: auditor.sanitizedLatitude,
    longitude: auditor.sanitizedLongitude,
    location_confidence: auditor.sanitizedLocationConfidence,
    location_evidence: extracted.location_evidence ?? gazetteerMatch?.matchedAlias ?? null,
    people_affected: auditor.sanitizedPeopleAffected,
    people_affected_evidence: extracted.people_affected_evidence,
    injuries_summary: groundedExtracted.injuries_summary,
    injury_count: auditor.sanitizedInjuryCount,
    resources_needed: groundedExtracted.resources_needed,
    urgency_signals: groundedExtracted.urgency_signals,
    evidence_quotes: groundedExtracted.evidence_quotes,
    explanation: groundedExtracted.explanation,
    extraction_confidence:
      extractionMode === 'api_error_fallback' && !input.forceFallbackRuleBaseline
        ? null
        : groundedExtracted.extraction_confidence,
    priority:
      extractionMode === 'api_error_fallback' && !input.forceFallbackRuleBaseline
        ? 'High'
        : prioritizer.priority,
    priority_score:
      extractionMode === 'api_error_fallback' && !input.forceFallbackRuleBaseline
        ? 65
        : prioritizer.priority_score,
    priority_reason:
      extractionMode === 'api_error_fallback' && !input.forceFallbackRuleBaseline
        ? `Manual triage priority (65/100): Gemini unavailable (${fallbackReason}); queued ahead of routine intake for operator review.`
        : prioritizer.priority_reason,
    duplicate_status: deduper.duplicate_status,
    duplicate_of_id: deduper.duplicate_of_id,
    duplicate_reason: deduper.duplicate_reason,
    recommended_teams: planner.recommended_teams,
    verification_status: 'pending_review',
    verified_by: null,
    verified_at: null,
    verification_notes: null,
    extraction_mode: extractionMode,
    fallback_reason: fallbackReason,
    security_flags: sanitized.securityFlags,
    audit_verdict: auditor.audit_verdict,
    audit_notes: auditor.audit_notes,
    agent_traces: traces,
    is_simulation: Boolean(input.isSimulation),
    created_at: now,
    updated_at: now,
  };
}
