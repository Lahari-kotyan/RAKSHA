import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import { z } from 'zod';
import { EXTRACTOR_SYSTEM_INSTRUCTION } from './prompts.ts';
import { wrapUntrustedReport } from './security.ts';

export const ACTIVE_GEMINI_MODEL = 'gemini-4-hydrogen';
export const FALLBACK_GEMINI_MODEL = 'gemini-3.1-flash-lite';

export const ExtractorOutputSchema = z.object({
  detected_language: z.string().min(1).max(64),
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
  location_text: z.string().max(180).nullable(),
  district: z.string().max(120).nullable(),
  location_confidence: z.enum(['high', 'medium', 'low', 'unknown']),
  location_evidence: z.string().max(240).nullable(),
  people_affected: z.number().int().min(0).max(1000000).nullable(),
  people_affected_evidence: z.string().max(240).nullable(),
  injuries_summary: z.string().max(240).nullable(),
  injury_count: z.number().int().min(0).max(100000).nullable(),
  resources_needed: z.array(z.string().max(80)).max(8),
  urgency_signals: z.array(z.string().max(160)).max(8),
  evidence_quotes: z.array(z.string().max(240)).max(8),
  explanation: z.string().min(1).max(500),
  extraction_confidence: z.number().min(0).max(1),
});

export type ExtractorOutput = z.infer<typeof ExtractorOutputSchema>;

let simulatedOutageEnabled = false;

export function setSimulatedOutage(enabled: boolean): void {
  simulatedOutageEnabled = enabled;
}

export function isSimulatedOutage(): boolean {
  return simulatedOutageEnabled;
}

export function isGeminiConfigured(): boolean {
  return Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY.trim().length > 0);
}

function getClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || !apiKey.trim()) {
    throw new Error('GEMINI_API_KEY is not configured on the server');
  }
  return new GoogleGenAI({
    apiKey: apiKey.trim(),
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function formatGeminiError(err: unknown): { message: string; isQuotaError: boolean } {
  const raw = err instanceof Error ? err.message : String(err);
  const isQuotaError =
    raw.includes('429') || raw.includes('RESOURCE_EXHAUSTED') || raw.toLowerCase().includes('quota');

  try {
    const parsed = JSON.parse(raw) as { error?: { code?: number; status?: string; message?: string } };
    if (parsed?.error?.message) {
      const code = parsed.error.code ?? '';
      const status = parsed.error.status ?? '';
      const shortMsg = parsed.error.message.split('\n')[0];
      return {
        message: `Gemini API ${status || code}: ${shortMsg}`,
        isQuotaError: isQuotaError || code === 429 || status === 'RESOURCE_EXHAUSTED',
      };
    }
  } catch {
    // not JSON, use raw message
  }

  return { message: raw, isQuotaError };
}

async function withRetries<T>(fn: () => Promise<T>, maxAttempts = 2): Promise<T> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      const { isQuotaError } = formatGeminiError(err);
      // Do not waste retry quota on deterministic 429 daily quota errors
      if (isQuotaError) break;
      if (attempt < maxAttempts) {
        await new Promise((r) => setTimeout(r, 400 * attempt));
      }
    }
  }
  throw lastError;
}

async function callModelForExtraction(
  ai: GoogleGenAI,
  model: string,
  wrappedInput: string,
): Promise<ExtractorOutput> {
  const response = await withRetries(() =>
    ai.models.generateContent({
      model,
      contents: `Analyze this emergency intake report and extract structured fields strictly grounded in the text:\n\n${wrappedInput}`,
      config: {
        systemInstruction: EXTRACTOR_SYSTEM_INSTRUCTION,
        responseMimeType: 'application/json',
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            detected_language: {
              type: Type.STRING,
              description:
                'Human-readable language label, e.g., Hindi, Hinglish, Romanized Bengali, Bengali, English, Mixed (Hindi/English).',
            },
            incident_type: {
              type: Type.STRING,
              description:
                'One of: flood, building_collapse, fire, medical_emergency, landslide, cyclone_storm, power_utility, road_blockage, supply_shortage, other, unknown.',
            },
            location_text: {
              type: Type.STRING,
              nullable: true,
              description: 'Exact place/ward/landmark mentioned, or null if absent.',
            },
            district: {
              type: Type.STRING,
              nullable: true,
              description: 'District name if explicitly mentioned or unmistakably identified, else null.',
            },
            location_confidence: {
              type: Type.STRING,
              description: 'One of: high, medium, low, unknown.',
            },
            location_evidence: {
              type: Type.STRING,
              nullable: true,
              description: 'Exact substring from message supporting location, or null.',
            },
            people_affected: {
              type: Type.INTEGER,
              nullable: true,
              description: 'Explicit numeric count of affected/trapped people, or null if unknown.',
            },
            people_affected_evidence: {
              type: Type.STRING,
              nullable: true,
              description: 'Exact substring supporting people_affected, or null.',
            },
            injuries_summary: {
              type: Type.STRING,
              nullable: true,
              description: 'Short factual summary of injuries/medical condition if stated, else null.',
            },
            injury_count: {
              type: Type.INTEGER,
              nullable: true,
              description: 'Explicit count of injured people if stated, else null.',
            },
            resources_needed: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
              description: 'Requested or clearly needed response resources.',
            },
            urgency_signals: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
              description: 'Verbatim urgency phrases from the text.',
            },
            evidence_quotes: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
              description: 'Verbatim quotes from the input supporting key extracted facts.',
            },
            explanation: {
              type: Type.STRING,
              description: 'Concise 1-2 sentence evidence-based English summary.',
            },
            extraction_confidence: {
              type: Type.NUMBER,
              description: 'Calibrated confidence between 0.0 and 1.0.',
            },
          },
          required: [
            'detected_language',
            'incident_type',
            'location_confidence',
            'resources_needed',
            'urgency_signals',
            'evidence_quotes',
            'explanation',
            'extraction_confidence',
          ],
        },
      },
    }),
  );

  const rawText = (response.text ?? '').trim();
  if (!rawText) {
    throw new Error('Gemini returned an empty response body');
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new Error('Gemini response was not valid JSON');
  }

  const validated = ExtractorOutputSchema.safeParse(parsed);
  if (!validated.success) {
    throw new Error(
      `Gemini output failed schema validation: ${validated.error.issues[0]?.message ?? 'invalid schema'}`,
    );
  }

  return validated.data;
}

export async function runGeminiExtractor(
  redactedMessage: string,
  options?: { simulateOutage?: boolean },
): Promise<{ output: ExtractorOutput; modelUsed: string }> {
  if (simulatedOutageEnabled || options?.simulateOutage) {
    throw new Error('Simulated Gemini API outage active for fallback verification');
  }
  if (!isGeminiConfigured()) {
    throw new Error('GEMINI_API_KEY is not configured on the server');
  }

  const ai = getClient();
  const wrappedInput = wrapUntrustedReport(redactedMessage);

  try {
    const output = await callModelForExtraction(ai, ACTIVE_GEMINI_MODEL, wrappedInput);
    return { output, modelUsed: ACTIVE_GEMINI_MODEL };
  } catch (primaryErr) {
    const formatted = formatGeminiError(primaryErr);
    if (formatted.isQuotaError) {
      try {
        const output = await callModelForExtraction(ai, FALLBACK_GEMINI_MODEL, wrappedInput);
        return { output, modelUsed: FALLBACK_GEMINI_MODEL };
      } catch (secondaryErr) {
        const secFormatted = formatGeminiError(secondaryErr);
        throw new Error(secFormatted.message);
      }
    }
    throw new Error(formatted.message);
  }
}
