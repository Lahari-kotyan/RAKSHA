export interface GazetteerEntry {
  canonicalName: string;
  district: string;
  stateRegion: string;
  latitude: number;
  longitude: number;
  aliases: string[];
  precision: 'landmark' | 'town' | 'district';
}

export const VERIFIED_GAZETTEER: GazetteerEntry[] = [
  // Assam & North-East Flood Belt
  {
    canonicalName: 'Silchar Medical College Ward',
    district: 'Cachar',
    stateRegion: 'Assam',
    latitude: 24.7828,
    longitude: 92.7852,
    aliases: ['silchar medical', 'smch silchar', 'ghungoor', 'silchar'],
    precision: 'landmark',
  },
  {
    canonicalName: 'Bethukandi Embankment, Silchar',
    district: 'Cachar',
    stateRegion: 'Assam',
    latitude: 24.8333,
    longitude: 92.7789,
    aliases: ['bethukandi', 'barak embankment', 'rangirkhari', 'tarapur silchar'],
    precision: 'landmark',
  },
  {
    canonicalName: 'Barpeta Road Ward 4',
    district: 'Barpeta',
    stateRegion: 'Assam',
    latitude: 26.4986,
    longitude: 90.9687,
    aliases: ['barpeta road', 'barpeta', 'howly', 'sorbhog'],
    precision: 'town',
  },
  {
    canonicalName: 'Majuli River Island (Kamalabari)',
    district: 'Majuli',
    stateRegion: 'Assam',
    latitude: 26.9544,
    longitude: 94.1667,
    aliases: ['majuli', 'kamalabari', 'garamur'],
    precision: 'town',
  },
  {
    canonicalName: 'Jorhat Town Station Sector',
    district: 'Jorhat',
    stateRegion: 'Assam',
    latitude: 26.7509,
    longitude: 94.2037,
    aliases: ['jorhat', 'nematighat', 'neamati'],
    precision: 'town',
  },
  {
    canonicalName: 'Dhubri Riverfront',
    district: 'Dhubri',
    stateRegion: 'Assam',
    latitude: 26.0189,
    longitude: 89.9857,
    aliases: ['dhubri', 'gauripur', 'bilasipara'],
    precision: 'town',
  },
  {
    canonicalName: 'Guwahati Fancy Bazar / Bharalumukh',
    district: 'Kamrup Metropolitan',
    stateRegion: 'Assam',
    latitude: 26.1844,
    longitude: 91.7358,
    aliases: ['guwahati', 'bharalumukh', 'fancy bazar', 'maligaon', 'zoo road guwahati'],
    precision: 'town',
  },

  // West Bengal & Sundarbans Cyclone/Flood Belt
  {
    canonicalName: 'Kakdwip Ferry Ghat',
    district: 'South 24 Parganas',
    stateRegion: 'West Bengal',
    latitude: 21.8764,
    longitude: 88.1852,
    aliases: ['kakdwip', 'namkhana', 'sagar island', 'gangasagar', 'kakdwip ghat'],
    precision: 'landmark',
  },
  {
    canonicalName: 'Gosaba Block, Sundarbans',
    district: 'South 24 Parganas',
    stateRegion: 'West Bengal',
    latitude: 22.1652,
    longitude: 88.8033,
    aliases: ['gosaba', 'sundarbans', 'sundarban', 'basanti', 'patharpratima'],
    precision: 'town',
  },
  {
    canonicalName: 'Howrah Shibpur Ward 34',
    district: 'Howrah',
    stateRegion: 'West Bengal',
    latitude: 22.5673,
    longitude: 88.3168,
    aliases: ['howrah', 'shibpur', 'santragachi', 'bally', 'liluah'],
    precision: 'town',
  },
  {
    canonicalName: 'Salt Lake Sector V, Kolkata',
    district: 'North 24 Parganas',
    stateRegion: 'West Bengal',
    latitude: 22.5735,
    longitude: 88.4331,
    aliases: ['salt lake', 'kolkata', 'rajarhat', 'tollygunge', 'behala'],
    precision: 'town',
  },
  {
    canonicalName: 'Haldia Dock Zone',
    district: 'Purba Medinipur',
    stateRegion: 'West Bengal',
    latitude: 22.0257,
    longitude: 88.0583,
    aliases: ['haldia', 'digha', 'contai', 'kanthi'],
    precision: 'town',
  },

  // Bihar Flood Plain
  {
    canonicalName: 'Darbhanga Medical Hospital Road',
    district: 'Darbhanga',
    stateRegion: 'Bihar',
    latitude: 26.1357,
    longitude: 85.9022,
    aliases: ['darbhanga', 'dmch darbhanga', 'laheriasarai', 'kusheswar asthan'],
    precision: 'landmark',
  },
  {
    canonicalName: 'Muzaffarpur Junction Sector',
    district: 'Muzaffarpur',
    stateRegion: 'Bihar',
    latitude: 26.1209,
    longitude: 85.3647,
    aliases: ['muzaffarpur', 'motipur', 'kanti', 'aurai'],
    precision: 'town',
  },
  {
    canonicalName: 'Patna Kankarbagh',
    district: 'Patna',
    stateRegion: 'Bihar',
    latitude: 25.5999,
    longitude: 85.1585,
    aliases: ['patna', 'kankarbagh', 'rajendra nagar patna', 'danapur'],
    precision: 'town',
  },

  // Himalayan & Coastal Disaster Hubs
  {
    canonicalName: 'Joshimath Marwari Ward',
    district: 'Chamoli',
    stateRegion: 'Uttarakhand',
    latitude: 30.5506,
    longitude: 79.566,
    aliases: ['joshimath', 'chamoli', 'karanprayag', 'badrinath highway'],
    precision: 'town',
  },
  {
    canonicalName: 'Dehradun Sahastradhara Road',
    district: 'Dehradun',
    stateRegion: 'Uttarakhand',
    latitude: 30.3547,
    longitude: 78.0812,
    aliases: ['dehradun', 'sahastradhara', 'rishikesh', 'haridwar'],
    precision: 'town',
  },
  {
    canonicalName: 'Wayanad Meppadi Chooralmala',
    district: 'Wayanad',
    stateRegion: 'Kerala',
    latitude: 11.5567,
    longitude: 76.1352,
    aliases: ['wayanad', 'meppadi', 'chooralmala', 'mundakkai', 'kalpetta'],
    precision: 'landmark',
  },
  {
    canonicalName: 'Puri Coastline Sector',
    district: 'Puri',
    stateRegion: 'Odisha',
    latitude: 19.8135,
    longitude: 85.8312,
    aliases: ['puri', 'konark', 'satapada', 'balasore', 'paradip'],
    precision: 'town',
  },
  {
    canonicalName: 'Kurla West LBS Marg, Mumbai',
    district: 'Mumbai Suburban',
    stateRegion: 'Maharashtra',
    latitude: 19.0726,
    longitude: 72.8794,
    aliases: ['kurla', 'sion', 'andheri subway', 'mumbai', 'thane'],
    precision: 'town',
  },
];

export interface GazetteerMatch {
  entry: GazetteerEntry;
  matchedAlias: string;
}

export function matchVerifiedGazetteer(
  text: string,
  extractedLocation?: string | null,
  extractedDistrict?: string | null,
): GazetteerMatch | null {
  const haystacks = [extractedLocation, extractedDistrict, text]
    .filter((v): v is string => Boolean(v && v.trim().length > 0))
    .map((v) => v.toLowerCase());

  if (haystacks.length === 0) {
    return null;
  }

  // Prefer longest alias match across structured location first, then full text
  let bestMatch: GazetteerMatch | null = null;
  let bestScore = 0;

  for (const entry of VERIFIED_GAZETTEER) {
    for (const alias of entry.aliases) {
      const escaped = alias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const wordRegex = new RegExp(`\\b${escaped}\\b`, 'i');
      for (let idx = 0; idx < haystacks.length; idx++) {
        if (wordRegex.test(haystacks[idx])) {
          const priorityWeight = idx === 0 ? 100 : idx === 1 ? 80 : 50;
          const score = priorityWeight + alias.length;
          if (score > bestScore) {
            bestScore = score;
            bestMatch = { entry, matchedAlias: alias };
          }
        }
      }
    }
  }

  return bestMatch;
}

export function haversineKm(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number,
): number {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}
