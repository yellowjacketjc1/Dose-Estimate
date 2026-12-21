import {
  DEFAULT_ALPHA_DAC,
  DPM_PER_MICROCURIE,
  MREM_PER_DAC_YEAR,
  RESPIRATOR_TIME_PENALTY,
  WORKING_HOURS_PER_YEAR,
} from './constants';
import { lookupDac } from './nuclides';
import type {
  ExtremityEntry,
  GlobalTriggers,
  NuclideDoseResult,
  NuclideEntry,
  TaskData,
  TaskTotals,
} from './types';

export function emptyNuclide(): NuclideEntry {
  return { name: null, contam: 0, customDAC: null };
}

export function emptyExtremity(): ExtremityEntry {
  return { nuclide: null, doseRate: 0, time: 0, contam: 0 };
}

export function emptyTask(): TaskData {
  return {
    title: '',
    location: '',
    workers: 1,
    hours: 1,
    mpifR: null,
    mpifC: 0,
    mpifCCustom: null,
    mpifD: 0,
    mpifO: 1,
    mpifS: 0,
    mpifU: 0,
    doseRate: 0,
    pfr: 1,
    pfe: 1,
    nuclides: [emptyNuclide()],
    extremities: [],
    sectionExpansionStates: {
      timeEstimation: true,
      mpifCalculation: true,
      externalDose: true,
      extremityDose: false,
      protectionFactors: true,
      internalDose: true,
    },
    sectionNotes: {},
  };
}

/**
 * mPIF = 1e-6 × R × C × D × O × S × U.
 * Returns 0 as a sentinel meaning "not set" when any required factor is missing.
 */
export function computeMPIF(t: TaskData): number {
  const effectiveC = t.mpifC === -1 ? (t.mpifCCustom ?? 0) : t.mpifC;
  if (
    t.mpifR == null ||
    effectiveC <= 0 ||
    t.mpifD <= 0 ||
    t.mpifS <= 0 ||
    t.mpifU <= 0
  ) {
    return 0;
  }
  return 1e-6 * t.mpifR * effectiveC * t.mpifD * t.mpifO * t.mpifS * t.mpifU;
}

export function getDAC(n: NuclideEntry): number {
  if (n.name === 'Other' && n.customDAC != null && n.customDAC > 0) {
    return n.customDAC;
  }
  if (n.name == null) return 0;
  return lookupDac(n.name) ?? DEFAULT_ALPHA_DAC;
}

/**
 * Alpha- and spontaneous-fission-emitting nuclides in the DAC table that are
 * not named in 10 CFR 835 Appendix D. Appendix D's 1,000 dpm/100 cm² row is
 * "beta-gamma emitters (nuclides with decay modes other than alpha emission or
 * spontaneous fission)", so an alpha emitter must never fall through to it.
 */
export const ALPHA_EMITTERS_NOT_NAMED_IN_APPENDIX_D = new Set([
  'GD-148',
  'ND-144',
  'PB-210',
  'PO-208',
  'PO-209',
  'PO-210',
  'RA-225',
  'SM-147',
  'TH-227',
  'TH-229',
  'U-230',
  'U-233',
]);

/** Appendix D removable contamination base level (dpm/100 cm²). */
export function getAppendixDBaseLevel(n: NuclideEntry): number {
  const name = n.name?.toUpperCase();
  if (name == null) return 100;
  if (name === 'OTHER') return 20;

  if (
    name.includes('U-NAT') ||
    name === 'U-235' ||
    name === 'U-238' ||
    (name.startsWith('U-') &&
      (name.includes('235') || name.includes('238') || name.includes('NAT')))
  ) {
    return 1000;
  }

  if (
    name === 'RA-226' ||
    name === 'RA-228' ||
    name === 'TH-230' ||
    name === 'TH-228' ||
    name === 'PA-231' ||
    name === 'AC-227' ||
    name === 'I-125' ||
    name === 'I-129' ||
    name.startsWith('PU-') ||
    name.startsWith('AM-') ||
    name.startsWith('CM-') ||
    name.startsWith('NP-') ||
    name.startsWith('BK-') ||
    name.startsWith('CF-') ||
    name.startsWith('ES-') ||
    name.startsWith('FM-') ||
    ALPHA_EMITTERS_NOT_NAMED_IN_APPENDIX_D.has(name)
  ) {
    return 20;
  }

  if (
    name.includes('TH-NAT') ||
    name === 'TH-232' ||
    name === 'SR-90' ||
    name === 'RA-223' ||
    name === 'RA-224' ||
    name === 'U-232' ||
    name === 'I-126' ||
    name === 'I-131' ||
    name === 'I-133' ||
    (name.startsWith('TH-') && (name.includes('232') || name.includes('NAT')))
  ) {
    return 200;
  }

  if (name === 'H-3' || name === 'TRITIUM' || name.includes('TRITIUM')) {
    return 10000;
  }

  return 1000;
}

const ZERO_DOSE: NuclideDoseResult = {
  dac: 0,
  airConc: 0,
  dacFractionRaw: 0,
  dacFractionEngOnly: 0,
  dacFractionWithBoth: 0,
  unprotected: 0,
  afterPFE: 0,
  collective: 0,
  individual: 0,
};

export function computeNuclideDose(n: NuclideEntry, t: TaskData): NuclideDoseResult {
  const dac = getDAC(n);
  if (dac <= 0) return { ...ZERO_DOSE };

  const mPIF = computeMPIF(t);
  // Airborne concentration (µCi/mL): contamination (dpm/100 cm²) ÷ 100
  // (per cm²) × mPIF × 1/100 × 1/(2.22e6 dpm/µCi), per HPP 9.1.
  const airConc = (n.contam / 100) * mPIF * (1 / 100) * (1 / DPM_PER_MICROCURIE);
  const dacFractionRaw = airConc / dac;
  const pfe = t.pfe === 0 ? 1 : t.pfe;
  const pfr = t.pfr === 0 ? 1 : t.pfr;
  const dacFractionEngOnly = dacFractionRaw / pfe;
  const dacFractionWithBoth = dacFractionRaw / (pfe * pfr);

  const personHours = t.workers * t.hours;
  const unprotected =
    dacFractionRaw * (personHours / WORKING_HOURS_PER_YEAR) * MREM_PER_DAC_YEAR;
  const afterPFE =
    dacFractionEngOnly * (personHours / WORKING_HOURS_PER_YEAR) * MREM_PER_DAC_YEAR;
  const collective = afterPFE / pfr;

  return {
    dac,
    airConc,
    dacFractionRaw,
    dacFractionEngOnly,
    dacFractionWithBoth,
    unprotected,
    afterPFE,
    collective,
    individual: t.workers > 0 ? collective / t.workers : 0,
  };
}

export function calculateTaskTotals(t: TaskData): TaskTotals {
  const personHours = t.workers * t.hours;
  const mPIF = computeMPIF(t);

  let totalDacFraction = 0;
  let totalDacFractionEngOnly = 0;
  let totalDacFractionWithResp = 0;
  let totalCollectiveInternal = 0;
  let totalCollectiveInternalUnprotected = 0;
  let totalCollectiveInternalAfterPFE = 0;

  for (const n of t.nuclides) {
    const res = computeNuclideDose(n, t);
    totalDacFraction += res.dacFractionEngOnly;
    totalDacFractionEngOnly += res.dacFractionEngOnly;
    totalDacFractionWithResp += res.dacFractionWithBoth;
    totalCollectiveInternal += res.collective;
    totalCollectiveInternalUnprotected += res.unprotected;
    totalCollectiveInternalAfterPFE += res.afterPFE;
  }

  const respiratorPenalty = t.pfr > 1 ? RESPIRATOR_TIME_PENALTY : 1;
  const collectiveExternal = t.doseRate * personHours * respiratorPenalty;
  const collectiveInternalWithPenalty = totalCollectiveInternal * respiratorPenalty;
  const collectiveEffective = collectiveExternal + collectiveInternalWithPenalty;
  const individualEffective = t.workers > 0 ? collectiveEffective / t.workers : 0;

  let totalExtremityDose = 0;
  for (const e of t.extremities) {
    if (e.doseRate > 0 && e.time > 0) {
      totalExtremityDose += e.doseRate * e.time;
    }
  }

  const individualExtremity = t.workers > 0 ? totalExtremityDose : 0;
  const collectiveExtremity = totalExtremityDose * t.workers;

  return {
    personHours,
    mPIF,
    totalDacFraction,
    totalDacFractionEngOnly,
    totalDacFractionWithResp,
    collectiveInternal: collectiveInternalWithPenalty,
    collectiveInternalUnprotected: totalCollectiveInternalUnprotected,
    collectiveInternalAfterPFE: totalCollectiveInternalAfterPFE,
    collectiveExternal,
    collectiveEffective,
    individualEffective,
    respiratorPenalty,
    totalExtremityDose: collectiveExtremity,
    individualExtremity,
    collectiveExtremity,
  };
}

export function computeGlobalTriggers(tasks: TaskData[]): GlobalTriggers {
  let totalIndividualEffectiveDose = 0;
  let totalIndividualExtremityDose = 0;
  let totalCollectiveDose = 0;
  let maxDacHrsWithResp = 0;
  let maxDacSpikeEngOnly = 0;
  let maxDacHrsEngOnly = 0;
  let maxContamination = 0;
  let maxDoseRate = 0;

  for (const t of tasks) {
    const totals = calculateTaskTotals(t);
    const individualExternal =
      t.workers > 0 ? totals.collectiveExternal / t.workers : 0;
    const individualInternal =
      t.workers > 0 ? totals.collectiveInternal / t.workers : 0;
    totalIndividualEffectiveDose += individualExternal + individualInternal;
    totalIndividualExtremityDose += totals.individualExtremity;
    totalCollectiveDose += totals.collectiveEffective;
    maxDoseRate = Math.max(maxDoseRate, t.doseRate);

    let taskDacWithResp = 0;
    let taskDacEngOnly = 0;
    for (const n of t.nuclides) {
      const res = computeNuclideDose(n, t);
      if (res.dac <= 0) continue;
      taskDacWithResp += res.dacFractionWithBoth;
      taskDacEngOnly += res.dacFractionEngOnly;
      const appendixDBase = getAppendixDBaseLevel(n);
      const contamRatio = n.contam / (appendixDBase * 1000);
      maxContamination = Math.max(maxContamination, contamRatio);
      maxDacSpikeEngOnly = Math.max(maxDacSpikeEngOnly, taskDacEngOnly);
    }

    maxDacHrsWithResp = Math.max(maxDacHrsWithResp, taskDacWithResp * t.hours);
    maxDacHrsEngOnly = Math.max(maxDacHrsEngOnly, taskDacEngOnly * t.hours);
  }

  const alara2 = totalIndividualEffectiveDose > 500;
  const alara3 = totalIndividualExtremityDose > 5000;
  const alara4 = totalCollectiveDose > 750;
  const alara5 = maxDacHrsEngOnly > 200 || maxDacSpikeEngOnly > 1000;
  const alara6 = maxContamination > 1;
  const alara8 = maxDoseRate > 10000;

  let totalInternalDoseOnly = 0;
  for (const t of tasks) {
    const totals = calculateTaskTotals(t);
    totalInternalDoseOnly +=
      t.workers > 0 ? totals.collectiveInternal / t.workers : 0;
  }
  const alara7 = totalInternalDoseOnly > 100;
  const alara1 = false;

  const sampling1 = maxDacHrsWithResp > 40;
  const sampling2 = tasks.some((t) => t.pfr > 1);
  const sampling3 = false;
  const sampling4 = tasks.some((t) => {
    const totals = calculateTaskTotals(t);
    const individualInternal =
      t.workers > 0 ? totals.collectiveInternal / t.workers : 0;
    return individualInternal > 500;
  });
  const condition1 = maxDacHrsEngOnly / 40 > 0.3;
  const condition2 = maxDacSpikeEngOnly > 1;
  const sampling5 = condition1 || condition2;
  const sampling7 = sampling5;
  const sampling6 = false;
  const camsRequired = maxDacHrsWithResp > 40;

  const alaraReview =
    alara1 || alara2 || alara3 || alara4 || alara5 || alara6 || alara7 || alara8;
  const airSampling =
    sampling1 ||
    sampling2 ||
    sampling3 ||
    sampling4 ||
    sampling5 ||
    sampling6 ||
    sampling7;

  return {
    alara1,
    alara2,
    alara3,
    alara4,
    alara5,
    alara6,
    alara7,
    alara8,
    sampling1,
    sampling2,
    sampling3,
    sampling4,
    sampling5,
    sampling6,
    sampling7,
    camsRequired,
    alaraReview,
    airSampling,
    totalIndividualEffectiveDose,
    totalIndividualExtremityDose,
    totalCollectiveDose,
    maxDacHrsWithResp,
    maxDacHrsEngOnly,
    maxDacSpikeEngOnly,
    maxContamination,
    maxDoseRate,
    totalInternalDoseOnly,
  };
}

export function computeTriggerReasons(tasks: TaskData[]): Record<string, string> {
  const reasons: Record<string, string> = {};
  if (tasks.length === 0) return reasons;

  for (let i = 0; i < tasks.length; i++) {
    const t = tasks[i];
    const totals = calculateTaskTotals(t);
    let taskDacWithResp = 0;
    let taskDacEngOnly = 0;
    for (const n of t.nuclides) {
      const res = computeNuclideDose(n, t);
      if (res.dac <= 0) continue;
      taskDacWithResp += res.dacFractionWithBoth;
      taskDacEngOnly += res.dacFractionEngOnly;
    }
    const dacHrsWithResp = taskDacWithResp * t.hours;
    const dacHrsEngOnly = taskDacEngOnly * t.hours;

    if (dacHrsWithResp > 40) {
      reasons.sampling1 = `Task ${i + 1} (> ${dacHrsWithResp.toFixed(2)} DAC-hrs)`;
      reasons.camsRequired = `Task ${i + 1} (> ${dacHrsWithResp.toFixed(2)} DAC-hrs)`;
    }
    if (dacHrsEngOnly / 40 > 0.3) {
      reasons.sampling5 = `Task ${i + 1} (avg ${(dacHrsEngOnly / 40).toFixed(2)} DAC)`;
    }
    if (taskDacEngOnly > 1) {
      reasons.sampling5 = `${reasons.sampling5 ?? ''} spike by Task ${i + 1}`.trim();
    }
    if (totals.individualEffective > 500) {
      reasons.alara2 = `Task ${i + 1} individual effective > 500 mrem`;
    }
    if (t.workers > 0 && totals.totalExtremityDose / t.workers > 5000) {
      reasons.alara3 = `Task ${i + 1} extremity > 5000 mrem`;
    }
    if (totals.collectiveEffective > 750) {
      reasons.alara4 = `Task ${i + 1} collective > 750 mrem`;
    }
    if (taskDacEngOnly * t.hours > 200) {
      reasons.alara5 = `Task ${i + 1} DAC-hrs eng-only > 200`;
    }
    if (
      t.nuclides.some(
        (n) => getDAC(n) > 0 && n.contam / (getAppendixDBaseLevel(n) * 1000) > 1,
      )
    ) {
      reasons.alara6 = `Task ${i + 1} contamination > 1000x Appendix D`;
    }
    if (t.workers > 0 && totals.collectiveInternal / t.workers > 100) {
      reasons.alara7 = `Task ${i + 1} internal > 100 mrem`;
    }
    if (t.doseRate > 10000) {
      reasons.alara8 = `Task ${i + 1} dose rate > 10 rem/hr`;
    }
  }

  let sumIndEff = 0;
  let sumIndExt = 0;
  let sumIndInt = 0;
  for (const t of tasks) {
    const totals = calculateTaskTotals(t);
    sumIndEff += totals.individualEffective;
    sumIndExt += totals.individualExtremity;
    if (t.workers > 0) sumIndInt += totals.collectiveInternal / t.workers;
  }
  if (sumIndEff > 500 && reasons.alara2 == null) {
    reasons.alara2 = `All tasks combined: individual effective ${sumIndEff.toFixed(0)} mrem > 500`;
  }
  if (sumIndExt > 5000 && reasons.alara3 == null) {
    reasons.alara3 = `All tasks combined: extremity ${sumIndExt.toFixed(0)} mrem > 5000`;
  }
  if (sumIndInt > 100 && reasons.alara7 == null) {
    reasons.alara7 = `All tasks combined: internal ${sumIndInt.toFixed(0)} mrem > 100`;
  }

  return reasons;
}

export const TRIGGER_LABELS: Record<string, string> = {
  sampling1: 'Worker likely to exceed 40 DAC-hours per year',
  sampling2: 'Respiratory protection prescribed',
  sampling3: 'Air sample needed to estimate internal dose',
  sampling4: 'Estimated intake > 10% ALI or 500 mrem',
  sampling5: 'Airborne concentration > 0.3 DAC avg or >1 DAC spike',
  camsRequired: 'CAMs required (worker > 40 DAC-hrs)',
  alara1: 'Non-routine or complex work',
  alara2: 'Individual total effective dose > 500 mrem',
  alara3: 'Individual extremity/skin dose > 5,000 mrem',
  alara4: 'Collective dose > 750 person-mrem',
  alara5: 'Airborne >200 DAC-hrs or spike >1,000 DAC',
  alara6: 'Removable contamination > 1,000× Appendix D levels',
  alara7: 'Worker likely to receive internal dose > 100 mrem',
  alara8: 'Dose rates > 10 rem/hr at 30 cm',
  sampling6: 'Job-based air sampling trigger',
  sampling7: 'Airborne concentration trigger (derived)',
  alaraReview: 'ALARA review',
  airSampling: 'Air sampling',
};

export const COMPUTED_TRIGGER_KEYS = [
  'sampling1',
  'sampling2',
  'sampling4',
  'sampling5',
  'camsRequired',
  'alara2',
  'alara3',
  'alara4',
  'alara5',
  'alara6',
  'alara7',
  'alara8',
] as const;

export const MANUAL_TRIGGER_KEYS = ['sampling3', 'alara1'] as const;
