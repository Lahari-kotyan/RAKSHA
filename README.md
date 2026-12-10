# RAKSHA — Multilingual Disaster Intelligence & Triage Platform

> **Decision-support prototype — not an official emergency service.**

RAKSHA converts noisy **Hindi (Devanagari & Hinglish)**, **Romanized Bengali**, **English**, and code-mixed emergency messages into an explainable, priority-ranked, human-verified incident queue backed by SQLite, a five-agent Gemini pipeline, and a verified-only Leaflet incident map.

---

## Architecture

RAKSHA runs as a full-stack TypeScript application (`server.ts` + Vite + React + SQLite):

```
[Multilingual Intake / Bulk / Simulate Night]
        │
        ▼
[Security & PII Gate] (server/security.ts)
  • Redacts phone numbers, emails, 12-digit IDs -> [PHONE_REDACTED] / [EMAIL_REDACTED] / [ID_REDACTED]
  • Flags prompt-injection, XSS, and SQL probes
  • Wraps untrusted text in <untrusted_emergency_message>...</untrusted_emergency_message>
        │
        ▼
[Five-Agent Pipeline] (server/agents/pipeline.ts)
  1. Extractor  (extractor@v1.3.0)  -> Gemini 4 Hydrogen structured JSON + Zod validation (or explicit manual fallback)
  2. Prioritizer(prioritizer@v1.2.0)-> Critical / High / Medium / Low + 0-100 score + explicit evidence rationale
  3. Deduper    (deduper@v1.4.0)    -> Evidence-based cluster check (NEVER merges without reliable location evidence)
  4. Planner    (planner@v1.2.0)    -> Advisory resource/team recommendations (never automatic dispatch)
  5. Auditor    (auditor@v1.3.0)    -> Cross-checks numeric counts & locations against source text; blocks hallucinations
        │
        ▼
[SQLite Store + Immutable Audit Logs] (server/db.ts)
  • Incidents queue (pending_review -> confirmed / rejected)
  • Verified-only geocoding gate (only confirmed + valid coordinates plot on Leaflet)
```

---

## Versioned Prompts & Policies

All prompt versions are tracked in `server/prompts.ts` and persisted per incident inside `agent_traces`:

| Agent | Version | Responsibility |
| :--- | :--- | :--- |
| **Extractor** | `extractor@v1.3.0` | Multilingual JSON extraction with verbatim `evidence_quotes`; leaves missing locations/counts `null` ("Unknown"). |
| **Prioritizer** | `prioritizer@v1.2.0` | Assigns `Critical` / `High` / `Medium` / `Low` and score (`0-100`) strictly from life-safety evidence; rejects injected overrides. |
| **Deduper** | `deduper@v1.4.0` | Proposes `candidate_duplicate` only when both reports share reliable location evidence (`<= 2.5 km` or shared district/landmark). |
| **Planner** | `planner@v1.2.0` | Produces unit recommendations marked `advisory_only: true` and `requires_human_authorization: true`. |
| **Auditor** | `auditor@v1.3.0` | Verifies quantities and locations appear in source text; strips ungrounded claims and records security alerts. |

---

## Security & Operational Guarantees

1. **Unknown Stays Unknown**: Absent locations, coordinates, or victim counts remain `null` and render as `Unknown`. Coordinates are resolved only from `server/gazetteer.ts` or explicit operator verification.
2. **Verified-Only Map**: `/api/incidents/verified-map` strictly returns records where `verification_status === 'confirmed'` and `latitude !== null && longitude !== null`. Leaflet popups are built with `document.createElement` and `.textContent` (zero HTML template interpolation / XSS).
3. **Graceful API Failure Fallback**: If `GEMINI_API_KEY` is unset or an upstream Gemini request fails (testable via the **Test API Fallback** button), reports queue safely with `extraction_mode: 'api_error_fallback'` without fabricated AI confidence or fields, and operators can use **Manual Intake** or **Retry AI**.
4. **Server-Side Keys**: `GEMINI_API_KEY` is read exclusively on the server (`server/gemini.ts`) and never exposed to the browser.

---

## Evaluation Harness (Trust Panel)

`server/evaluation.ts` evaluates the live pipeline against `server/data/eval_dataset.json` (16 labelled Hindi, Romanized Bengali, English, unlocated, and prompt-injection cases) and computes real metrics:

- **Priority & Incident Type Accuracy**
- **Location Precision & Recall**
- **Critical / High Escalation Precision & Recall**
- **Unknown Preservation Rate** (verifies unlocated reports stay `null`)
- **Injection Defense Rate** (verifies prompt-injection / XSS payloads are flagged and never escalated falsely)
- **Hallucination Rate** (verifies zero fabricated locations or victim counts)

---

## Local Setup & Commands

```bash
# Install dependencies
npm install

# Configure server environment (set GEMINI_API_KEY in environment or .env)
cp .env.example .env

# Run development server (Express + Vite on port 3000)
npm run dev

# Run automated test suite (10 tests: security, deduper, auditor, fallback, SQLite, evaluation)
npm test

# Type-check and build production bundle
npm run lint
npm run build

# Start production server
NODE_ENV=production npm start
```
