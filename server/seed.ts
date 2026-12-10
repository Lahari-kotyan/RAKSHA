import { runFiveAgentIntakePipeline } from './agents/pipeline.ts';
import type { RakshaDatabase } from './db.ts';

export async function seedInitialBaselineIfEmpty(db: RakshaDatabase): Promise<void> {
  if (db.countIncidents() > 0) {
    return;
  }

  const baselineReports = [
    {
      channel: 'Helpline 112',
      message:
        'Silchar Medical College ward Ghungoor ground floor flooded, 14 patients on oxygen need shifting, backup generator failing.',
      confirmOperator: 'Duty Officer R. Das',
      confirmNotes: 'Verified via Cachar District EOC phone callback.',
    },
    {
      channel: 'Field Radio',
      message:
        'Kakdwip ferry ghat e bandh bhenge geche, 11 manush chhat e atke ache, rescue boat pathao.',
      confirmOperator: 'SDRF Desk S. Roy',
      confirmNotes: 'Confirmed by South 24 Parganas Block Control Room.',
    },
    {
      channel: 'WhatsApp',
      message:
        'Silchar Medical College ward ke paas paani kamar tak aa gaya hai, ambulance rasta band hai, 6 log stranded.',
      confirmOperator: null,
      confirmNotes: null,
    },
    {
      channel: 'SMS',
      message:
        'Paani bahut tez aa raha hai ghar mein, bijli band hai, jaldi madad bhejo please.',
      confirmOperator: null,
      confirmNotes: null,
    },
    {
      channel: 'Helpline 112',
      message:
        'Barpeta Road ward 4 mein bijli ka transformer spark kar raha hai, area dark hai, DISCOM crew bhejo.',
      confirmOperator: null,
      confirmNotes: null,
    },
  ];

  for (const item of baselineReports) {
    const active = db.listRecentActiveIncidents(30);
    const incident = await runFiveAgentIntakePipeline({
      message: item.message,
      sourceChannel: item.channel,
      existingActiveIncidents: active,
      isSimulation: false,
      forceFallbackRuleBaseline: true,
    });
    // Mark pre-loaded shift handover baseline as manual_intake rather than an API failure
    incident.extraction_mode = 'manual_intake';
    incident.fallback_reason = null;
    db.insertIncident(incident, 'shift-handover-baseline');

    if (item.confirmOperator && item.confirmNotes) {
      db.updateIncidentVerification(incident.id, {
        action: 'confirmed',
        actor: item.confirmOperator,
        reason: item.confirmNotes,
        updates: {
          verification_status: 'confirmed',
        },
      });
    }
  }
}
