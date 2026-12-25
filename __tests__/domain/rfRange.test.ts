import {
  buildRfSamplingGrid,
  buildWindStreamlines,
  computeRthPolygon,
  computeTerrainRfPolygon,
  estimateDroneRfRangeM,
  solarAzimuthDeg,
} from '@/domain';

describe('terrain-aware RF coverage & wind streamlines', () => {
  const AMELIA = { latitude: 42.557, longitude: 12.413, elevationM: 406 };

  it('builds a 97-point single-request sampling grid (1 center + 24 rays x 4 rings)', () => {
    const grid = buildRfSamplingGrid(AMELIA, 2500);
    expect(grid.azimuthsDeg).toHaveLength(24);
    expect(grid.ringsM).toHaveLength(4);
    expect(grid.samplePoints).toHaveLength(97);
  });

  it('produces full range over flat terrain and clips behind a mountain ridge', () => {
    const grid = buildRfSamplingGrid(AMELIA, 2500);
    // Flat terrain at 400 m MSL everywhere
    const flatElevs = new Array(97).fill(400);
    const flatResult = computeTerrainRfPolygon(grid, flatElevs, 120);
    expect(flatResult.polygon).toHaveLength(24);
    expect(flatResult.minRangeM).toBe(2500);
    expect(flatResult.maxRangeM).toBe(2500);
    expect(flatResult.blockedDirectionsCount).toBe(0);

    // Put a 650 m mountain ridge on ray 0 (North) at ring 1 (750 m)
    const hillyElevs = [...flatElevs];
    hillyElevs[1 + 0 * 4 + 1] = 650;
    const hillyResult = computeTerrainRfPolygon(grid, hillyElevs, 120);
    expect(hillyResult.blockedDirectionsCount).toBe(1);
    expect(hillyResult.minRangeM).toBeLessThan(750);
    expect(hillyResult.maxRangeM).toBe(2500);
  });

  it('builds 5 directional wind streamlines with arrowheads', () => {
    const lines = buildWindStreamlines(AMELIA, 180, 22, 650);
    expect(lines).toHaveLength(5);
    expect(lines[2].shaft).toHaveLength(2);
    // Wind from South (180°) flows North -> end latitude > start latitude
    expect(lines[2].shaft[1].latitude).toBeGreaterThan(lines[2].shaft[0].latitude);
  });

  it('computes asymmetrical RTH envelope (longer upwind than downwind) and scales beyond 3.2 km for long-endurance drones', () => {
    const rth = computeRthPolygon(AMELIA, 270, 22, 57.6, 34);
    expect(rth.polygon).toHaveLength(36);
    expect(rth.upwindRangeM).toBeGreaterThan(rth.downwindRangeM);

    const calmLong = computeRthPolygon(AMELIA, 0, 3, 57.6, 34);
    const calmShort = computeRthPolygon(AMELIA, 0, 3, 57.6, 18);
    expect(calmLong.upwindRangeM).toBeGreaterThan(5000);
    expect(calmLong.upwindRangeM).toBeGreaterThan(calmShort.upwindRangeM);

    // Solar noon in summer in Italy should be roughly South (~180°)
    const azNoon = solarAzimuthDeg(AMELIA, Date.UTC(2026, 5, 21, 11, 10));
    expect(azNoon).toBeGreaterThan(150);
    expect(azNoon).toBeLessThan(210);
  });

  it('scales CE radio range per drone model (O4 10 km vs O2/O3 6 km)', () => {
    const o4 = estimateDroneRfRangeM({
      id: 'dji-lito-1',
      brand: 'DJI',
      name: 'DJI Lito 1',
      series: 'LITO',
      uasClass: 'C0',
      takeoffWeightG: 249,
      maxWindResistanceMs: 10.7,
      maxHorizontalSpeedMs: 16,
      maxServiceCeilingM: 4000,
      operatingTempC: [-10, 40],
      maxFlightTimeMin: 34,
      gnss: ['GPS'],
      ipRating: null,
      sourceUrl: '',
      verifiedAt: '',
    });
    expect(o4.maxRangeM).toBe(10000);
    expect(o4.linkLabel).toBe('O4 CE');

    const grid10k = buildRfSamplingGrid(AMELIA, o4.maxRangeM);
    expect(grid10k.ringsM[3]).toBe(10000);
  });
});
