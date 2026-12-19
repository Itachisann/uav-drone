import { mergeModels } from '@/api/openMeteo';
import type { OpenMeteoRaw } from '@/api/schemas';

describe('Open-Meteo multi-model cascade merge', () => {
  it('prefers ICON-2I over ICON-D2 and ECMWF per variable, falling back when null', () => {
    const raw: OpenMeteoRaw = {
      latitude: 41.9,
      longitude: 12.5,
      elevation: 20,
      timezone: 'Europe/Rome',
      hourly: {
        time: ['2026-12-19T12:00', '2026-12-23T12:00'],
        temperature_2m_italia_meteo_arpae_icon_2i: [15, null],
        temperature_2m_ecmwf_ifs025: [14, 12],
        dew_point_2m_italia_meteo_arpae_icon_2i: [8, null],
        dew_point_2m_ecmwf_ifs025: [7, 6],
        visibility_icon_d2: [12000, null],
        visibility_ecmwf_ifs025: [10000, 9000],
        wind_speed_10m_italia_meteo_arpae_icon_2i: [15, null],
        wind_speed_10m_ecmwf_ifs025: [12, 18],
        wind_direction_10m_italia_meteo_arpae_icon_2i: [180, null],
        wind_direction_10m_ecmwf_ifs025: [190, 200],
        wind_gusts_10m_italia_meteo_arpae_icon_2i: [25, null],
        wind_gusts_10m_ecmwf_ifs025: [22, 30],
        wind_speed_120m_italia_meteo_arpae_icon_2i: [24, null],
        wind_speed_120m_ecmwf_ifs025: [null, null],
        is_day_italia_meteo_arpae_icon_2i: [1, null],
        is_day_ecmwf_ifs025: [1, 1],
      },
    };

    const { hourly, coverage } = mergeModels(raw);
    expect(hourly).toHaveLength(2);

    // Hour 0: ICON-2I primary, visibility merged from ICON-D2, 120m wind real + gust estimated
    expect(hourly[0].source).toBe('italia_meteo_arpae_icon_2i');
    expect(hourly[0].temperatureC).toBe(15);
    expect(hourly[0].visibilityM).toBe(12000);
    expect(hourly[0].wind[120].speedKmh).toBe(24);
    expect(hourly[0].wind[120].speedEstimated).toBe(false);
    expect(hourly[0].wind[120].gustEstimated).toBe(true);
    expect(hourly[0].wind[120].gustKmh).toBeGreaterThan(34);
    expect(hourly[0].wind[120].gustKmh).toBeLessThan(36.5);

    // Hour 1: falls back to ECMWF; 120m wind is null in all models -> Hellmann extrapolated
    expect(hourly[1].source).toBe('ecmwf_ifs025');
    expect(hourly[1].temperatureC).toBe(12);
    expect(hourly[1].wind[120].speedEstimated).toBe(true);
    expect(hourly[1].wind[120].speedKmh).toBeGreaterThan(18);

    expect(coverage.map((c) => c.model)).toEqual([
      'italia_meteo_arpae_icon_2i',
      'ecmwf_ifs025',
    ]);
  });
});
