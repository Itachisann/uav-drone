import { estimateRealFlightTime } from '@/domain';

describe('estimateRealFlightTime', () => {
  it('returns usable baseline (~80% of nominal) in warm calm sea-level conditions', () => {
    const res = estimateRealFlightTime({
      nominalFlightTimeMin: 34,
      tempC: 22,
      windSpeedKmh: 0,
      gustKmh: 0,
      maxHorizontalSpeedKmh: 57,
      elevationMslM: 100,
    });
    expect(res.estimatedMin).toBe(27);
    expect(res.tempPenaltyPct).toBe(0);
    expect(res.windPenaltyPct).toBe(0);
    expect(res.altitudePenaltyPct).toBe(0);
    expect(res.status).toBe('GO');
  });

  it('applies LiPo cold derating below 15 °C and advises battery warm-up', () => {
    const res = estimateRealFlightTime({
      nominalFlightTimeMin: 34,
      tempC: 0,
      windSpeedKmh: 5,
      gustKmh: 8,
      maxHorizontalSpeedKmh: 57,
      elevationMslM: 300,
    });
    expect(res.tempPenaltyPct).toBe(24);
    expect(res.estimatedMin).toBeLessThan(21);
    expect(res.status).toBe('CAUTION');
    expect(res.advice.toLowerCase()).toContain('fredd');
  });

  it('applies wind drag penalty under strong winds and gusts', () => {
    const calm = estimateRealFlightTime({
      nominalFlightTimeMin: 30,
      tempC: 20,
      windSpeedKmh: 5,
      gustKmh: 7,
      maxHorizontalSpeedKmh: 55,
    });
    const windy = estimateRealFlightTime({
      nominalFlightTimeMin: 30,
      tempC: 20,
      windSpeedKmh: 32,
      gustKmh: 44,
      maxHorizontalSpeedKmh: 55,
    });
    expect(windy.windPenaltyPct).toBeGreaterThanOrEqual(20);
    expect(windy.estimatedMin).toBeLessThan(calm.estimatedMin - 4);
  });

  it('applies high-altitude MSL penalty above 1500 m', () => {
    const res = estimateRealFlightTime({
      nominalFlightTimeMin: 34,
      tempC: 18,
      windSpeedKmh: 0,
      gustKmh: 0,
      maxHorizontalSpeedKmh: 57,
      elevationMslM: 3000,
    });
    expect(res.altitudePenaltyPct).toBe(6);
    expect(res.estimatedMin).toBe(26);
  });

  it('flags NO_GO when extreme cold and strong wind reduce endurance severely', () => {
    const res = estimateRealFlightTime({
      nominalFlightTimeMin: 18,
      tempC: -10,
      windSpeedKmh: 35,
      gustKmh: 45,
      maxHorizontalSpeedKmh: 50,
    });
    expect(res.status).toBe('NO_GO');
    expect(res.estimatedMin).toBeLessThan(8);
  });
});
