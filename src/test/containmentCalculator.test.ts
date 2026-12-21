import { describe, expect, it } from 'vitest';
import {
  activityFromContamination,
  computeContainment,
  computePif,
  convertArea,
  formatArea,
} from '../calc/containmentCalculator';
import { ALI_AIR_VOLUME_ML, CM2_PER_FT2 } from '../calc/constants';

describe('convertArea', () => {
  it('converts ft² to cm² at 929.03', () => {
    expect(convertArea(10, true)).toBeCloseTo(9290.3, 9);
  });

  it('converts cm² to ft²', () => {
    expect(convertArea(9290.3, false)).toBeCloseTo(10, 9);
  });

  it('round-trips', () => {
    const there = convertArea(4, true);
    expect(convertArea(there, false)).toBeCloseTo(4, 12);
  });

  it('preserves derived activity across a unit switch', () => {
    const before = activityFromContamination(25000, 4, false)!;
    const after = activityFromContamination(25000, convertArea(4, true), true)!;
    expect(after).toBeCloseTo(before, 12);
  });
});

describe('formatArea', () => {
  it('trims float noise', () => {
    expect(formatArea(convertArea(4, true))).toBe('3716.1');
    expect(formatArea(10)).toBe('10');
  });

  it('keeps small ft² values readable', () => {
    const ft2 = convertArea(1, false);
    const s = formatArea(ft2);
    expect(s.includes('e')).toBe(false);
    expect(Number(s)).toBeCloseTo(ft2, 6);
  });

  it('handles zero and non-finite input', () => {
    expect(formatArea(0)).toBe('0');
    expect(formatArea(Number.POSITIVE_INFINITY)).toBe('');
    expect(formatArea(Number.NaN)).toBe('');
  });
});

describe('activityFromContamination', () => {
  it('uses 929.03 cm²/ft² by default', () => {
    const uci = activityFromContamination(1000, 10, false)!;
    expect(uci).toBeCloseTo((1000 * (9290.3 / 100)) / 2.22e6, 12);
  });

  it('uses cm² directly', () => {
    const uci = activityFromContamination(1000, 9290.3, true)!;
    const uciFt = activityFromContamination(1000, 10, false)!;
    expect(uci).toBeCloseTo(uciFt, 15);
  });

  it('is not evaluable for non-positive inputs', () => {
    expect(activityFromContamination(0, 10, false)).toBeNull();
    expect(activityFromContamination(1000, 0, false)).toBeNull();
  });
});

describe('computePif', () => {
  it('is the product of factors times 1e-6', () => {
    expect(computePif({ r: 0.01, c: 100, d: 1, o: 10, s: 1, u: 1 })).toBeCloseTo(
      0.01 * 100 * 10 * 1e-6,
      18,
    );
  });

  it('returns 0 for encapsulated material', () => {
    expect(computePif({ r: 0, c: 100, d: 1, o: 10, s: 1, u: 1 })).toBe(0);
  });
});

describe('computeContainment', () => {
  const activity = 100;
  const volume = 2e8;
  const mixing = 0.6;
  const fa = 1;
  const fr = 0.01;
  const dac = 8e-8;

  it('matches the hand-computed sum of fractions', () => {
    const result = computeContainment({
      activity,
      volume,
      mixing,
      fa,
      fr,
      uncertainty: 1,
      rows: [{ fraction: 1, dac }],
      pif: 1e-4,
    });
    const expected = (activity * fr * fa) / (2000 * volume * mixing * dac);
    expect(result.sumOfFractions).toBeCloseTo(expected, 16);
    expect(result.isSufficient).toBe(expected <= 0.02);
  });

  it('splits activity by fraction', () => {
    const whole = computeContainment({
      activity,
      volume,
      mixing,
      fa,
      fr,
      uncertainty: 1,
      rows: [{ fraction: 1, dac }],
    });
    const split = computeContainment({
      activity,
      volume,
      mixing,
      fa,
      fr,
      uncertainty: 1,
      rows: [
        { fraction: 0.5, dac },
        { fraction: 0.5, dac },
      ],
    });
    expect(split.sumOfFractions).toBeCloseTo(whole.sumOfFractions!, 16);
  });

  it('is not evaluable when a contributing row lacks a DAC', () => {
    const result = computeContainment({
      activity,
      volume,
      mixing,
      fa,
      fr,
      uncertainty: 1,
      rows: [
        { fraction: 0.5, dac },
        { fraction: 0.5, dac: 0 },
      ],
    });
    expect(result.sumOfFractions).toBeNull();
    expect(result.isSufficient).toBeNull();
    expect(result.bioassayRequired).toBeNull();
  });

  it('is not evaluable with zero contributing rows', () => {
    const result = computeContainment({
      activity,
      volume,
      mixing,
      fa,
      fr,
      uncertainty: 1,
      rows: [{ fraction: 0, dac }],
    });
    expect(result.sumOfFractions).toBeNull();
  });

  it('computes the bioassay threshold as 0.02 / (PIF × Σ fraction/ALI)', () => {
    const pif = 1e-4;
    const result = computeContainment({
      activity,
      volume,
      mixing,
      fa,
      fr,
      uncertainty: 1,
      rows: [{ fraction: 1, dac }],
      pif,
    });
    const ali = dac * ALI_AIR_VOLUME_ML;
    const expected = 0.02 / (pif * (1 / ali));
    expect(result.bioassayThreshold).toBeCloseTo(expected, 12);
    expect(result.bioassayRequired).toBe(activity > expected);
  });

  it('does not evaluate bioassay when PIF is zero or absent', () => {
    for (const pif of [null, 0]) {
      const result = computeContainment({
        activity,
        volume,
        mixing,
        fa,
        fr,
        uncertainty: 1,
        rows: [{ fraction: 1, dac }],
        pif,
      });
      expect(result.bioassayThreshold).toBeNull();
      expect(result.bioassayRequired).toBeNull();
    }
  });
});

describe('regulatory constants', () => {
  it('uses 929.03 cm² per ft²', () => {
    expect(CM2_PER_FT2).toBe(929.03);
  });

  it('uses 2.4e9 mL as the working-year breathing volume', () => {
    expect(ALI_AIR_VOLUME_ML).toBe(2.4e9);
    expect(1.2e6 * 2000).toBe(2.4e9);
  });
});
