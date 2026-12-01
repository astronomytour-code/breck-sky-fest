import { AngleFromSun, Body, Equator, Horizon, Illumination, Observer } from 'astronomy-engine';

export interface SkyLocation {
  name: string;
  latitude: number;
  longitude: number;
  elevation: number;
  timeZone: string;
}

export const locations = {
  breckenridge: { name: 'Breckenridge, CO', latitude: 39.482, longitude: -106.046, elevation: 2926, timeZone: 'America/Denver' },
  frisco: { name: 'Frisco, CO', latitude: 39.575, longitude: -106.098, elevation: 2773, timeZone: 'America/Denver' },
  boulder: { name: 'Boulder, CO', latitude: 40.015, longitude: -105.270, elevation: 1624, timeZone: 'America/Denver' },
  denver: { name: 'Denver, CO', latitude: 39.739, longitude: -104.990, elevation: 1609, timeZone: 'America/Denver' },
} satisfies Record<string, SkyLocation>;

const targets = [
  { body: Body.Mercury, name: 'Mercury', tip: 'Mercury is small and easy to lose in twilight. Use the direction and height together, and look for a single bright point.' },
  { body: Body.Venus, name: 'Venus', tip: 'Venus outshines every star in the night sky. Look for a brilliant white point in the direction shown.' },
  { body: Body.Mars, name: 'Mars', tip: 'Look for its rusty orange tint. Several stars have a similar color, so use the given direction and height to pick it out.' },
  { body: Body.Jupiter, name: 'Jupiter', tip: 'Look for a bright white point. If you have steady binoculars, check for tiny points lined up alongside it. Those are some of its four largest moons.' },
  { body: Body.Saturn, name: 'Saturn', tip: 'Look for a soft golden point. Its rings take a telescope to make out.' },
  { body: Body.Moon, name: 'The Moon', tip: 'Start with the bright edge. Along the boundary between light and shadow, sunlight can bring crater rims into relief.' },
];

const directions = [
  'North', 'North-northeast', 'Northeast', 'East-northeast',
  'East', 'East-southeast', 'Southeast', 'South-southeast',
  'South', 'South-southwest', 'Southwest', 'West-southwest',
  'West', 'West-northwest', 'Northwest', 'North-northwest',
];
const minute = 60_000;
const step = 5 * minute;
const windowSteps = 3;

export function compassDirection(azimuth: number) {
  return directions[Math.round(azimuth / 22.5) % directions.length];
}

function localParts(date: Date, timeZone: string) {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone, year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', hourCycle: 'h23',
  });
  const parts = Object.fromEntries(formatter.formatToParts(date).map(({ type, value }) => [type, value]));
  return {
    year: Number(parts.year), month: Number(parts.month) - 1, day: Number(parts.day),
    hour: Number(parts.hour), minutes: Number(parts.minute),
  };
}

function localNoon(year: number, month: number, day: number, timeZone: string) {
  const wallNoon = Date.UTC(year, month, day, 12);
  let instant = wallNoon;
  // Recheck the offset after the first adjustment in case a clock change lies between the two instants.
  for (let attempt = 0; attempt < 2; attempt++) {
    const local = localParts(new Date(instant), timeZone);
    instant += wallNoon - Date.UTC(local.year, local.month, local.day, local.hour, local.minutes);
  }
  return instant;
}

function horizontalPosition(body: Body, time: Date, observer: Observer) {
  const { ra, dec } = Equator(body, time, observer, true, true);
  return Horizon(time, observer, ra, dec);
}

export function getTonight(location: SkyLocation, now = new Date()) {
  const observer = new Observer(location.latitude, location.longitude, location.elevation);
  const { year, month, day, hour } = localParts(now, location.timeZone);
  const beforeDawn = hour < 12 && horizontalPosition(Body.Sun, now, observer).altitude < -6;
  const eveningDay = day - Number(beforeDawn);
  const night = localNoon(year, month, eveningDay, location.timeZone);
  const nightEnd = localNoon(year, month, eveningDay + 1, location.timeZone);
  const firstSample = Math.ceil(Math.max(night, now.getTime()) / step) * step;

  const samples = [];
  for (let time = firstSample; time <= nightEnd; time += step) {
    const date = new Date(time);
    samples.push({ date, sunAltitude: horizontalPosition(Body.Sun, date, observer).altitude });
  }

  let best: {
    name: string;
    tip: string;
    start: Date;
    altitude: number;
    azimuth: number;
    score: number;
  } | null = null;

  const reference = new Date(Math.max(firstSample, night + 9 * 60 * minute));
  for (const { body, name, tip } of targets) {
    const isMoon = body === Body.Moon;
    const { mag, phase_fraction } = Illumination(body, reference);
    if (AngleFromSun(body, reference) < 15 || (isMoon && phase_fraction < 0.08)) continue;

    const twilightLimit = mag < -1 ? -8 : -10;
    const track = samples.map(({ date, sunAltitude }) => {
      if (sunAltitude > twilightLimit) return null;
      const position = horizontalPosition(body, date, observer);
      return position.altitude >= 15 ? position : null;
    });

    let visibleSteps = 0;
    for (let index = 0; index < track.length; index++) {
      visibleSteps = track[index] ? visibleSteps + 1 : 0;
      if (visibleSteps <= windowSteps) continue;

      const startIndex = index - windowSteps;
      const { altitude, azimuth } = track[startIndex]!;
      const brightness = isMoon ? 7 : 3 * Math.min(5, Math.max(0, 1 - mag));
      // Prefer a high, bright target, with a penalty of four points per hour of waiting.
      const score = Math.min(altitude, 65) * 0.34 + brightness - startIndex / 3;
      if (!best || score > best.score) {
        best = { name, tip, start: samples[startIndex].date, altitude, azimuth, score };
      }
    }
  }

  return { night: new Date(night), pick: best };
}
