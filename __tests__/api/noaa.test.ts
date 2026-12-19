import { parseNoaaKpFeed } from '@/api/noaa';

describe('NOAA SWPC Kp feed parser', () => {
  it('parses legacy array-of-arrays format with header row', () => {
    const raw = [
      ['time_tag', 'Kp', 'observed', 'noaa_scale'],
      ['2026-12-19 09:00:00', '3.33', 'observed', null],
      ['2026-12-19 12:00:00', '5.00', 'predicted', 'G1'],
    ];

    const parsed = parseNoaaKpFeed(raw, 'observed');
    expect(parsed).toHaveLength(2);
    expect(parsed[0].kp).toBeCloseTo(3.33, 2);
    expect(parsed[0].gScale).toBe(0);
    expect(parsed[0].kind).toBe('observed');
    expect(parsed[1].kp).toBe(5);
    expect(parsed[1].gScale).toBe(1);
    expect(parsed[1].kind).toBe('predicted');
  });

  it('parses modern array-of-objects format', () => {
    const raw = [
      { time_tag: '2026-12-19T12:00:00Z', kp_index: 6.33, observed: 'estimated' },
    ];

    const parsed = parseNoaaKpFeed(raw, 'observed');
    expect(parsed).toHaveLength(1);
    expect(parsed[0].kp).toBeCloseTo(6.33, 2);
    expect(parsed[0].gScale).toBe(2);
    expect(parsed[0].kind).toBe('estimated');
  });
});
