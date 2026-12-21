import { describe, expect, it } from 'vitest';
import {
  ALPHA_EMITTERS_NOT_NAMED_IN_APPENDIX_D,
  calculateTaskTotals,
  computeGlobalTriggers,
  computeMPIF,
  computeNuclideDose,
  computeTriggerReasons,
  emptyTask,
  getAppendixDBaseLevel,
  getDAC,
} from '../calc/doseCalculator';
import { EXTREMITY_DOSIMETRY_THRESHOLD_MREM, RESPIRATOR_TIME_PENALTY } from '../calc/constants';
import type { ExtremityEntry, NuclideEntry, TaskData } from '../calc/types';

function referenceTask(overrides: Partial<TaskData> = {}): TaskData {
  return {
    ...emptyTask(),
    workers: 2,
    hours: 4,
    mpifR: 0.1,
    mpifC: 100,
    mpifD: 1,
    mpifS: 1,
    mpifU: 1,
    ...overrides,
  };
}

describe('computeMPIF', () => {
  it('is the product of factors times 1e-6', () => {
    expect(computeMPIF(referenceTask())).toBeCloseTo(1e-5, 20);
  });

  it('returns 0 when any factor is unselected', () => {
    expect(computeMPIF(emptyTask())).toBe(0);
    expect(computeMPIF({ ...emptyTask(), mpifR: 0.1, mpifC: 100 })).toBe(0);
  });

  it('uses the custom C value when C is the -1 sentinel', () => {
    const t = {
      ...emptyTask(),
      mpifR: 1,
      mpifC: -1,
      mpifCCustom: 5,
      mpifD: 1,
      mpifS: 1,
      mpifU: 2,
    };
    expect(computeMPIF(t)).toBeCloseTo(1e-6 * 1 * 5 * 1 * 1 * 2, 20);
  });

  it('treats custom C without a value as not set', () => {
    const t = { ...emptyTask(), mpifR: 1, mpifC: -1, mpifD: 1, mpifS: 1, mpifU: 1 };
    expect(computeMPIF(t)).toBe(0);
  });

  it('treats encapsulated R=0 as not set, matching the QA workbook', () => {
    expect(
      computeMPIF({ ...emptyTask(), mpifR: 0, mpifC: 100, mpifD: 1, mpifS: 1, mpifU: 1 }),
    ).toBe(0);
  });
});

describe('getDAC', () => {
  it('reads the DAC table', () => {
    expect(getDAC({ name: 'Cs-137', contam: 0 })).toBe(8e-8);
    expect(getDAC({ name: 'Co-60', contam: 0 })).toBe(3e-8);
  });

  it('returns 0 when no nuclide is selected', () => {
    expect(getDAC({ name: null, contam: 0 })).toBe(0);
  });

  it('uses a custom DAC for Other, otherwise the alpha default', () => {
    expect(getDAC({ name: 'Other', contam: 0, customDAC: 4e-9 })).toBe(4e-9);
    expect(getDAC({ name: 'Other', contam: 0 })).toBe(2e-13);
  });

  it('falls back to the conservative alpha default for unknown names', () => {
    expect(getDAC({ name: 'Xx-999', contam: 0 })).toBe(2e-13);
  });
});

describe('getAppendixDBaseLevel', () => {
  it('maps the regulation categories', () => {
    expect(getAppendixDBaseLevel({ name: 'U-nat', contam: 0 })).toBe(1000);
    expect(getAppendixDBaseLevel({ name: 'Am-241', contam: 0 })).toBe(20);
    expect(getAppendixDBaseLevel({ name: 'Sr-90', contam: 0 })).toBe(200);
    expect(getAppendixDBaseLevel({ name: 'H-3', contam: 0 })).toBe(10000);
    expect(getAppendixDBaseLevel({ name: 'Cs-137', contam: 0 })).toBe(1000);
    expect(getAppendixDBaseLevel({ name: null, contam: 0 })).toBe(100);
  });

  it('keeps every named Appendix D row', () => {
    const named: Record<string, number> = {
      'U-235': 1000,
      'U-238': 1000,
      'Ra-226': 20,
      'Ra-228': 20,
      'Th-230': 20,
      'Th-228': 20,
      'Pa-231': 20,
      'Ac-227': 20,
      'I-125': 20,
      'I-129': 20,
      'Pu-239': 20,
      'Am-241': 20,
      'Cm-244': 20,
      'Np-237': 20,
      'Th-232': 200,
      'Sr-90': 200,
      'Ra-223': 200,
      'Ra-224': 200,
      'U-232': 200,
      'I-126': 200,
      'I-131': 200,
      'I-133': 200,
      'H-3': 10000,
    };
    for (const [name, level] of Object.entries(named)) {
      expect(getAppendixDBaseLevel({ name, contam: 0 })).toBe(level);
    }
  });

  it('never maps unnamed alpha emitters to the beta-gamma row', () => {
    for (const name of ALPHA_EMITTERS_NOT_NAMED_IN_APPENDIX_D) {
      expect(getAppendixDBaseLevel({ name, contam: 0 })).toBe(20);
    }
    expect(getAppendixDBaseLevel({ name: 'Po-210', contam: 0 })).toBe(20);
    expect(getAppendixDBaseLevel({ name: 'Pb-210', contam: 0 })).toBe(20);
  });

  it('treats Other as the conservative 20 dpm row', () => {
    expect(getAppendixDBaseLevel({ name: 'Other', contam: 0 })).toBe(20);
  });
});

describe('extremity dosimetry threshold', () => {
  it('keeps ring dosimetry at 500 mrem, below the ALARA extremity review', () => {
    expect(EXTREMITY_DOSIMETRY_THRESHOLD_MREM).toBe(500);
    expect(EXTREMITY_DOSIMETRY_THRESHOLD_MREM).toBeLessThan(5000);
  });

  it('does not fire alara3 at 500 mrem individual extremity', () => {
    const t = referenceTask({
      workers: 1,
      extremities: [{ nuclide: 'Sr/Y-90', doseRate: 250, time: 2, contam: 0 }],
    });
    expect(calculateTaskTotals(t).individualExtremity).toBeCloseTo(500, 9);
    expect(computeGlobalTriggers([t]).alara3).toBe(false);
  });
});

describe('computeNuclideDose', () => {
  it('matches the hand-computed Cs-137 chain', () => {
    const t = referenceTask();
    const n: NuclideEntry = { name: 'Cs-137', contam: 1000 };
    const res = computeNuclideDose(n, t);
    const expectedAirConc = (10 * 1e-5) / 100 / 2.22e6;
    expect(res.airConc).toBeCloseTo(expectedAirConc, 20);
    const expectedDacFrac = expectedAirConc / 8e-8;
    expect(res.dacFractionRaw).toBeCloseTo(expectedDacFrac, 16);
    const expectedCollective = expectedDacFrac * (8 / 2000) * 5000;
    expect(res.collective).toBeCloseTo(expectedCollective, 16);
    expect(res.individual).toBeCloseTo(expectedCollective / 2, 16);
  });

  it('divides DAC fraction and dose by PFE and PFR', () => {
    const t = referenceTask({ pfe: 1000, pfr: 50 });
    const res = computeNuclideDose({ name: 'Cs-137', contam: 1000 }, t);
    expect(res.dacFractionEngOnly).toBeCloseTo(res.dacFractionRaw / 1000, 16);
    expect(res.dacFractionWithBoth).toBeCloseTo(res.dacFractionRaw / 50000, 16);
    expect(res.collective).toBeCloseTo(res.afterPFE / 50, 16);
  });

  it('contributes zero when no nuclide is selected', () => {
    const res = computeNuclideDose({ name: null, contam: 1e9 }, referenceTask());
    expect(res.collective).toBe(0);
    expect(res.dacFractionRaw).toBe(0);
  });
});

describe('calculateTaskTotals', () => {
  it('computes external dose as rate times person-hours', () => {
    const totals = calculateTaskTotals(referenceTask({ doseRate: 10 }));
    expect(totals.personHours).toBe(8);
    expect(totals.collectiveExternal).toBeCloseTo(80, 9);
    expect(totals.individualEffective).toBeCloseTo(40, 9);
    expect(totals.respiratorPenalty).toBe(1);
  });

  it('applies the 15% respirator penalty to external and internal dose', () => {
    const noResp = calculateTaskTotals(referenceTask({ doseRate: 10 }));
    const withResp = calculateTaskTotals(referenceTask({ doseRate: 10, pfr: 50 }));
    expect(withResp.respiratorPenalty).toBe(RESPIRATOR_TIME_PENALTY);
    expect(withResp.collectiveExternal).toBeCloseTo(noResp.collectiveExternal * 1.15, 9);
  });

  it('yields zero individual dose with zero workers', () => {
    const totals = calculateTaskTotals(referenceTask({ workers: 0, doseRate: 10 }));
    expect(totals.individualEffective).toBe(0);
    expect(totals.collectiveExternal).toBe(0);
  });

  it('requires positive extremity rate and time', () => {
    const extremities: ExtremityEntry[] = [
      { nuclide: 'Cs-137', doseRate: 100, time: 2, contam: 0 },
      { nuclide: 'Cs-137', doseRate: 100, time: 0, contam: 0 },
    ];
    const totals = calculateTaskTotals(referenceTask({ extremities }));
    expect(totals.individualExtremity).toBeCloseTo(200, 9);
    expect(totals.collectiveExtremity).toBeCloseTo(400, 9);
  });
});

describe('computeGlobalTriggers', () => {
  it('fires alara2 on the sum of individual dose across tasks', () => {
    const tasks = [1, 2, 3].map(() =>
      referenceTask({ workers: 1, hours: 20, doseRate: 10 }),
    );
    const triggers = computeGlobalTriggers(tasks);
    expect(triggers.totalIndividualEffectiveDose).toBeCloseTo(600, 9);
    expect(triggers.alara2).toBe(true);
    expect(computeGlobalTriggers([tasks[0]]).alara2).toBe(false);
  });

  it('fires alara4 above 750 person-mrem', () => {
    expect(
      computeGlobalTriggers([referenceTask({ workers: 10, hours: 10, doseRate: 10 })]).alara4,
    ).toBe(true);
  });

  it('fires alara8 above 10 rem/hr', () => {
    expect(computeGlobalTriggers([referenceTask({ doseRate: 10001 })]).alara8).toBe(true);
    expect(computeGlobalTriggers([referenceTask({ doseRate: 9999 })]).alara8).toBe(false);
  });

  it('does not fire airborne triggers for unnamed nuclide rows', () => {
    const triggers = computeGlobalTriggers([
      referenceTask({ nuclides: [{ name: null, contam: 1e12 }] }),
    ]);
    expect(triggers.alara5).toBe(false);
    expect(triggers.sampling1).toBe(false);
    expect(triggers.maxDacHrsEngOnly).toBe(0);
  });

  it('fires sampling2 when any task prescribes a respirator', () => {
    expect(computeGlobalTriggers([referenceTask({ pfr: 50 })]).sampling2).toBe(true);
    expect(computeGlobalTriggers([referenceTask()]).sampling2).toBe(false);
  });
});

describe('computeTriggerReasons', () => {
  it('uses a combined-tasks reason when no single task exceeds 500 mrem', () => {
    const tasks = [1, 2, 3].map(() =>
      referenceTask({ workers: 1, hours: 20, doseRate: 10 }),
    );
    expect(computeTriggerReasons(tasks).alara2).toContain('All tasks combined');
  });

  it('uses a per-task reason when one task exceeds the limit alone', () => {
    const reasons = computeTriggerReasons([
      referenceTask({ workers: 1, hours: 60, doseRate: 10 }),
    ]);
    expect(reasons.alara2).toContain('Task 1');
  });
});
