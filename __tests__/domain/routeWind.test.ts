import {
  computeRouteWindAnalysis,
  initialBearingDeg,
} from '@/domain/routeWind';

describe('routeWind', () => {
  const rome = { latitude: 41.9028, longitude: 12.4964 };
  // ~1.11 km due North
  const north1km = { latitude: 41.9128, longitude: 12.4964 };
  // ~1.11 km due South
  const south1km = { latitude: 41.8928, longitude: 12.4964 };

  it('computes accurate bearing and distance', () => {
    expect(Math.round(initialBearingDeg(rome, north1km))).toBe(0);
    expect(Math.round(initialBearingDeg(rome, south1km))).toBe(180);

    const res = computeRouteWindAnalysis({
      origin: rome,
      target: north1km,
      windSpeedKmh: 0,
      gustKmh: 0,
      windFromDeg: 0,
      maxHorizontalSpeedKmh: 50,
      nominalFlightTimeMin: 30,
    });
    expect(res.distanceM).toBeGreaterThan(1050);
    expect(res.distanceM).toBeLessThan(1150);
    expect(res.bearingDeg).toBe(0);
    expect(res.returnBearingDeg).toBe(180);
    expect(res.status).toBe('GO');
  });

  it('detects tailwind outbound and dangerous headwind on return leg', () => {
    // Wind blowing FROM North (0 deg) at 22 km/h -> flying South (180 deg) has tailwind out, headwind return!
    const res = computeRouteWindAnalysis({
      origin: rome,
      target: south1km,
      windSpeedKmh: 22,
      gustKmh: 30,
      windFromDeg: 0,
      maxHorizontalSpeedKmh: 50,
      nominalFlightTimeMin: 30,
    });

    expect(res.headwindOutKmh).toBeCloseTo(-22, 0);
    expect(res.headwindReturnKmh).toBeCloseTo(22, 0);
    expect(res.crosswindKmh).toBeCloseTo(0, 0);
    expect(res.groundSpeedOutKmh).toBeGreaterThan(res.groundSpeedReturnKmh);
    expect(res.returnMin!).toBeGreaterThan(res.outboundMin!);
    expect(res.status).toBe('CAUTION');
  });

  it('computes pure crosswind when flying perpendicular to wind', () => {
    // Wind FROM East (90 deg), flying North (0 deg) -> pure crosswind
    const res = computeRouteWindAnalysis({
      origin: rome,
      target: north1km,
      windSpeedKmh: 15,
      gustKmh: 20,
      windFromDeg: 90,
      maxHorizontalSpeedKmh: 50,
      nominalFlightTimeMin: 30,
    });

    expect(Math.abs(res.headwindOutKmh)).toBeLessThan(0.5);
    expect(res.crosswindKmh).toBeCloseTo(15, 0);
    expect(res.groundSpeedOutKmh).toBeCloseTo(res.groundSpeedReturnKmh, 1);
  });

  it('returns NO_GO when route exceeds battery budget', () => {
    // ~15 km due North -> round trip 30 km, impossible on a 30 min battery
    const farNorth = { latitude: 42.0378, longitude: 12.4964 };
    const res = computeRouteWindAnalysis({
      origin: rome,
      target: farNorth,
      windSpeedKmh: 10,
      gustKmh: 15,
      windFromDeg: 0,
      maxHorizontalSpeedKmh: 50,
      nominalFlightTimeMin: 30,
    });

    expect(res.status).toBe('NO_GO');
    expect(res.roundTripBatteryPct!).toBeGreaterThan(78);
  });
});
