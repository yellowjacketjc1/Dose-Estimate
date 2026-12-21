import { describe, expect, it } from 'vitest';
import {
  calculateTaskTotals,
  computeGlobalTriggers,
  computeMPIF,
  computeNuclideDose,
  emptyTask,
} from '../calc/doseCalculator';
import {
  activityFromContamination,
  computeContainment,
} from '../calc/containmentCalculator';
import type { ExtremityEntry, NuclideEntry, TaskData } from '../calc/types';

function mk(overrides: Partial<TaskData> & { mpif?: number } = {}): TaskData {
  const { mpif = 1e-5, ...rest } = overrides;
  return {
    ...emptyTask(),
    workers: 1,
    hours: 1,
    mpifR: mpif / 1e-6,
    mpifC: 1,
    mpifD: 1,
    mpifS: 1,
    mpifU: 1,
    ...rest,
  };
}

function close(got: number, exp: number, rel = 0.005) {
  if (exp === 0) expect(Math.abs(got)).toBeLessThan(1e-12);
  else expect(Math.abs(got - exp) / Math.abs(exp)).toBeLessThan(rel);
}

describe('RPP-742 QA workbook cross-check', () => {
  it('covers TC-01 through TC-41', () => {
    close(
      computeMPIF({ ...emptyTask(), mpifR: 0.1, mpifC: 100, mpifD: 1, mpifS: 1, mpifU: 1 }),
      1e-5,
    );
    close(
      computeMPIF({ ...emptyTask(), mpifR: 1, mpifC: 0.1, mpifD: 10, mpifS: 0.1, mpifU: 3 }),
      3e-7,
    );
    close(
      computeMPIF({ ...emptyTask(), mpifR: 0, mpifC: 100, mpifD: 1, mpifS: 1, mpifU: 1 }),
      0,
    );

    let t = mk({ workers: 3, hours: 6, doseRate: 15 });
    let tot = calculateTaskTotals(t);
    close(tot.personHours, 18);
    close(tot.collectiveExternal, 270);
    close(tot.collectiveExternal / 3, 90);

    t = mk({ workers: 2, hours: 3, doseRate: 5, pfr: 50 });
    tot = calculateTaskTotals(t);
    close(tot.collectiveExternal, 34.5);
    close(tot.collectiveExternal / 2, 17.25);

    const extremities: ExtremityEntry[] = [
      { nuclide: null, doseRate: 75, time: 2, contam: 0 },
      { nuclide: null, doseRate: 25, time: 1, contam: 0 },
    ];
    tot = calculateTaskTotals(mk({ workers: 4, extremities }));
    close(tot.individualExtremity, 175);
    close(tot.collectiveExtremity, 700);

    tot = calculateTaskTotals(mk({ workers: 0, hours: 10, doseRate: 10 }));
    close(tot.personHours, 0);
    close(tot.individualEffective, 0);
    close(tot.collectiveExternal, 0);

    t = mk({
      workers: 10,
      hours: 1,
      nuclides: [{ name: 'Cs-137', contam: 5000 } satisfies NuclideEntry],
    });
    let res = computeNuclideDose(t.nuclides[0], t);
    close(res.airConc, 2.252e-12);
    close(res.dacFractionRaw, 2.815e-5);
    close(calculateTaskTotals(t).collectiveInternal, 7.038e-4);

    t = mk({
      workers: 10,
      hours: 1,
      pfe: 1000,
      nuclides: [{ name: 'Cs-137', contam: 5000 }],
    });
    res = computeNuclideDose(t.nuclides[0], t);
    close(res.dacFractionEngOnly, 2.815e-8);
    close(calculateTaskTotals(t).collectiveInternal, 7.038e-7);

    t = mk({
      workers: 10,
      hours: 1,
      nuclides: [
        { name: 'Cs-137', contam: 5000 },
        { name: 'Am-241', contam: 5000 },
      ],
    });
    tot = calculateTaskTotals(t);
    close(tot.totalDacFraction, 4.505e-1);
    close(tot.collectiveInternal, 1.126e1);

    t = mk({
      workers: 10,
      hours: 1,
      nuclides: [{ name: 'Other', contam: 10000, customDAC: 1e-9 }],
    });
    res = computeNuclideDose(t.nuclides[0], t);
    close(res.dacFractionRaw, 4.505e-3);
    close(calculateTaskTotals(t).collectiveInternal, 1.126e-1);

    t = mk({
      workers: 10,
      hours: 1,
      nuclides: [{ name: 'Cs-137', contam: 0 }],
    });
    res = computeNuclideDose(t.nuclides[0], t);
    close(res.airConc, 0);
    close(res.dacFractionRaw, 0);

    t = mk({
      workers: 1,
      hours: 1,
      nuclides: [{ name: 'Pu-239', contam: 5000 }],
    });
    res = computeNuclideDose(t.nuclides[0], t);
    close(res.dacFractionRaw, 4.505e-1);
    close(res.dac, 5e-12);

    t = mk({
      nuclides: [{ name: 'Pu-239', contam: 5000 }],
      pfe: 1000,
      pfr: 50,
    });
    res = computeNuclideDose(t.nuclides[0], t);
    close(res.dacFractionEngOnly, 4.505e-4);
    close(res.dacFractionWithBoth, 9.009e-6);

    t = mk({ nuclides: [{ name: 'Pu-239', contam: 5000 }], pfe: 100000 });
    res = computeNuclideDose(t.nuclides[0], t);
    close(res.dacFractionEngOnly, 4.505e-6);

    t = mk({
      workers: 5,
      hours: 2,
      doseRate: 10,
      nuclides: [{ name: 'Cs-137', contam: 50000000 }],
    });
    tot = calculateTaskTotals(t);
    close(tot.collectiveEffective, 107.04);
    close(tot.individualEffective, 21.41);

    const t1 = mk({
      workers: 10,
      hours: 1,
      doseRate: 5,
      nuclides: [{ name: 'Cs-137', contam: 50000000 }],
    });
    const t2 = mk({
      workers: 5,
      hours: 2,
      doseRate: 2,
      nuclides: [{ name: 'Cs-137', contam: 50000000 }],
    });
    let g = computeGlobalTriggers([t1, t2]);
    close(g.totalCollectiveDose, 84.08);
    close(g.totalIndividualEffectiveDose, 11.11);

    t = mk({
      workers: 1,
      hours: 4,
      doseRate: 10,
      pfr: 50,
      nuclides: [{ name: 'Cs-137', contam: 50000000 }],
    });
    tot = calculateTaskTotals(t);
    close(tot.collectiveEffective, 46.06, 0.01);

    t = mk({
      workers: 0,
      hours: 10,
      doseRate: 100,
      nuclides: [{ name: 'Cs-137', contam: 5000 }],
    });
    tot = calculateTaskTotals(t);
    close(tot.individualEffective, 0);
    close(tot.collectiveEffective, 0);

    let c = computeContainment({
      activity: 50,
      volume: 2e8,
      mixing: 0.6,
      fa: 1,
      fr: 1,
      uncertainty: 1,
      rows: [{ fraction: 1, dac: 8e-8 }],
    });
    close(c.sumOfFractions!, 2.604e-3);
    expect(c.isSufficient).toBe(true);

    c = computeContainment({
      activity: 384,
      volume: 2e8,
      mixing: 0.6,
      fa: 1,
      fr: 1,
      uncertainty: 1,
      rows: [{ fraction: 1, dac: 8e-8 }],
    });
    close(c.sumOfFractions!, 2.0e-2);
    expect(c.isSufficient).toBe(true);

    c = computeContainment({
      activity: 100,
      volume: 1e5,
      mixing: 0.6,
      fa: 1,
      fr: 0.01,
      uncertainty: 1,
      rows: [{ fraction: 1, dac: 8e-8 }],
    });
    close(c.sumOfFractions!, 1.042e-1);
    expect(c.isSufficient).toBe(false);

    c = computeContainment({
      activity: 0.01,
      volume: 2e8,
      mixing: 0.6,
      fa: 1,
      fr: 0.001,
      uncertainty: 1,
      rows: [
        { fraction: 0.5, dac: 8e-8 },
        { fraction: 0.5, dac: 5e-12 },
      ],
    });
    close(c.sumOfFractions!, 4.167e-6);

    const act = activityFromContamination(222000, 100, true)!;
    close(act, 1.0e-1);
    c = computeContainment({
      activity: act,
      volume: 2e8,
      mixing: 0.6,
      fa: 1,
      fr: 1,
      uncertainty: 1,
      rows: [{ fraction: 1, dac: 8e-8 }],
    });
    close(c.sumOfFractions!, 5.208e-6);

    t = mk({
      workers: 1,
      hours: 3,
      nuclides: [{ name: 'Pu-239', contam: 150000 }],
    });
    g = computeGlobalTriggers([t]);
    close(g.maxDacHrsWithResp, 40.54);
    expect(g.sampling1).toBe(true);
    expect(g.camsRequired).toBe(true);
    expect(g.sampling5).toBe(true);
    expect(g.alara6).toBe(true);
    expect(g.alara7).toBe(true);
    expect(g.alaraReview).toBe(true);
    expect(g.airSampling).toBe(true);

    g = computeGlobalTriggers([mk({ workers: 1, hours: 1, doseRate: 0.1, pfr: 50 })]);
    expect(g.sampling2).toBe(true);
    expect(g.alaraReview).toBe(false);

    t = mk({
      workers: 1,
      hours: 3,
      nuclides: [{ name: 'Pu-239', contam: 750000 }],
    });
    g = computeGlobalTriggers([t]);
    close(calculateTaskTotals(t).collectiveInternal, 506.76, 0.01);
    expect(g.sampling4).toBe(true);
    expect(g.alara5).toBe(true);

    t = mk({
      workers: 1,
      hours: 1,
      nuclides: [{ name: 'Pu-239', contam: 22200 }],
    });
    g = computeGlobalTriggers([t]);
    close(g.maxDacSpikeEngOnly, 2.0);
    close(g.maxDacHrsWithResp, 2.0);
    expect(g.sampling5).toBe(true);
    expect(g.sampling1).toBe(false);

    g = computeGlobalTriggers([mk({ workers: 1, hours: 10, doseRate: 54 })]);
    close(g.totalIndividualEffectiveDose, 540);
    expect(g.alara2).toBe(true);

    g = computeGlobalTriggers([
      mk({
        workers: 1,
        extremities: [{ nuclide: null, doseRate: 600, time: 10, contam: 0 }],
      }),
    ]);
    close(g.totalIndividualExtremityDose, 6000);
    expect(g.alara3).toBe(true);

    g = computeGlobalTriggers([mk({ workers: 10, hours: 10, doseRate: 8 })]);
    close(g.totalCollectiveDose, 800);
    expect(g.alara4).toBe(true);

    t = mk({
      workers: 1,
      hours: 3,
      pfr: 50,
      nuclides: [{ name: 'Pu-239', contam: 1110000 }],
    });
    g = computeGlobalTriggers([t]);
    close(g.maxDacHrsEngOnly, 300);
    close(g.maxDacHrsWithResp, 6);
    expect(g.alara5).toBe(true);
    expect(g.sampling1).toBe(false);

    t = mk({
      workers: 1,
      hours: 1,
      nuclides: [{ name: 'Cs-137', contam: 1100000 }],
    });
    g = computeGlobalTriggers([t]);
    close(g.maxContamination, 1.1);
    expect(g.alara6).toBe(true);

    t = mk({
      workers: 1,
      hours: 3,
      nuclides: [{ name: 'Pu-239', contam: 150000 }],
    });
    close(calculateTaskTotals(t).collectiveInternal, 101.35, 0.01);

    g = computeGlobalTriggers([mk({ workers: 1, hours: 0.01, doseRate: 10001 })]);
    expect(g.alara8).toBe(true);

    t = mk({
      workers: 1,
      hours: 2,
      doseRate: 0.5,
      mpif: 1e-7,
      nuclides: [{ name: 'Cs-137', contam: 5000 }],
    });
    g = computeGlobalTriggers([t]);
    expect(g.alaraReview).toBe(false);
    expect(g.airSampling).toBe(false);
    expect(g.camsRequired).toBe(false);
    close(calculateTaskTotals(t).individualEffective, 1.0, 0.02);
  });
});
