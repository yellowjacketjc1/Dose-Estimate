import {
  ALI_AIR_VOLUME_ML,
  CM2_PER_FT2,
  DPM_PER_MICROCURIE,
  SUM_OF_FRACTIONS_LIMIT,
  WORKING_HOURS_PER_YEAR,
} from './constants';
import type { ContainmentResult, SourceTermRow } from './types';

export function activityFromContamination(
  contamDpmPer100cm2: number,
  area: number,
  areaInCm2: boolean,
): number | null {
  if (contamDpmPer100cm2 <= 0 || area <= 0) return null;
  const areaCm2 = areaInCm2 ? area : area * CM2_PER_FT2;
  const totalDpm = contamDpmPer100cm2 * (areaCm2 / 100);
  return totalDpm / DPM_PER_MICROCURIE;
}

export function convertArea(area: number, toCm2: boolean): number {
  return toCm2 ? area * CM2_PER_FT2 : area / CM2_PER_FT2;
}

export function formatArea(area: number): string {
  if (!Number.isFinite(area)) return '';
  if (area === 0) return '0';
  const abs = Math.abs(area);
  let s: string;
  if (abs >= 1000) s = area.toFixed(1);
  else if (abs >= 1) s = area.toFixed(3);
  else s = area.toFixed(6);
  if (s.includes('.')) {
    s = s.replace(/0+$/, '').replace(/\.$/, '');
  }
  return s;
}

export function computePif(args: {
  r: number;
  c: number;
  d: number;
  o: number;
  s: number;
  u: number;
}): number {
  return args.r * args.c * args.d * args.o * args.s * args.u * 1e-6;
}

export function computeContainment(args: {
  activity: number;
  volume: number;
  mixing: number;
  fa: number;
  fr: number;
  uncertainty: number;
  rows: SourceTermRow[];
  pif?: number | null;
}): ContainmentResult {
  let totalResult = 0;
  let hasContribution = false;
  let hasUnresolvedRow = false;

  for (const row of args.rows) {
    if (row.fraction <= 0) continue;
    if (row.dac <= 0) {
      hasUnresolvedRow = true;
      continue;
    }
    const nuclideActivity = args.activity * row.fraction;
    const numerator = nuclideActivity * args.fr * args.fa * args.uncertainty;
    const denominator =
      WORKING_HOURS_PER_YEAR * args.volume * args.mixing * row.dac;
    if (denominator > 0) {
      totalResult += numerator / denominator;
      hasContribution = true;
    } else {
      hasUnresolvedRow = true;
    }
  }

  const containmentEvaluable = hasContribution && !hasUnresolvedRow;

  let sumRisk = 0;
  for (const row of args.rows) {
    if (row.fraction <= 0 || row.dac <= 0) continue;
    const ali = row.dac * ALI_AIR_VOLUME_ML;
    if (ali > 0) sumRisk += row.fraction / ali;
  }

  let threshold: number | null = null;
  if (
    sumRisk > 0 &&
    args.pif != null &&
    args.pif > 0 &&
    !hasUnresolvedRow
  ) {
    threshold = SUM_OF_FRACTIONS_LIMIT / (args.pif * sumRisk);
  }

  return {
    sumOfFractions: containmentEvaluable ? totalResult : null,
    isSufficient: containmentEvaluable
      ? totalResult <= SUM_OF_FRACTIONS_LIMIT
      : null,
    bioassayThreshold: threshold,
    bioassayRequired:
      threshold != null ? args.activity > threshold : null,
  };
}

export const CONFINEMENT_TYPES = [
  { name: 'Glovebox, hot cell', pifC: 0.01, defaultFa: 1e-8, minFa: 1e-8, maxFa: 1e-6 },
  { name: 'Enhanced fume hood (enclosed)', pifC: 0.1, defaultFa: 0.001, minFa: 0.001, maxFa: 0.01 },
  { name: 'Fume hood, bagged material', pifC: 1, defaultFa: 0.001, minFa: 0.001, maxFa: 0.01 },
  { name: 'Bagged/wrapped material, greenhouses', pifC: 10, defaultFa: 1, minFa: 1, maxFa: 1 },
  { name: 'Open benchtop or surface contamination', pifC: 100, defaultFa: 1, minFa: 1, maxFa: 1 },
] as const;

export const PHYSICAL_FORM_TYPES = [
  { name: 'Volatiles', defaultFr: 1, minFr: 1, maxFr: 1 },
  { name: 'Powders', defaultFr: 0.1, minFr: 0.01, maxFr: 0.1 },
  { name: 'Liquids', defaultFr: 0.01, minFr: 0.001, maxFr: 0.01 },
] as const;

export const PIF_RELEASE_TYPES = [
  { name: 'Gases, strongly volatile liquids', value: 1 },
  { name: 'Nonvolatile powders, somewhat volatile liquids', value: 0.1 },
  { name: 'Liquids', value: 0.01 },
  { name: 'General (large area) contamination', value: 0.01 },
  { name: 'Solids, spotty contamination', value: 0.001 },
  { name: 'Encapsulated material', value: 0 },
] as const;

export const OCCUPANCY_TYPES = [
  { name: 'Annually (1 time)', value: 1 },
  { name: 'Monthly (few times/yr)', value: 10 },
  { name: 'Weekly (10s times/yr)', value: 50 },
  { name: 'Daily (essentially daily)', value: 250 },
] as const;

export const DISPERSIBILITY_TYPES = [
  { name: 'No', value: 1 },
  { name: 'Yes', value: 10 },
] as const;

export const SPECIAL_FORM_TYPES = [
  { name: 'Normal', value: 1 },
  { name: 'Special Form', value: 0.1 },
] as const;

export function defaultContainmentState() {
  const confinement = CONFINEMENT_TYPES[4];
  const form = PHYSICAL_FORM_TYPES[2];
  return {
    selectedConfinement: confinement.name,
    selectedForm: form.name,
    selectedPifRelease: PIF_RELEASE_TYPES[2].name,
    selectedOccupancy: OCCUPANCY_TYPES[1].name,
    selectedDispersibility: DISPERSIBILITY_TYPES[0].name,
    selectedSpecialForm: SPECIAL_FORM_TYPES[0].name,
    useContaminationInput: false,
    areaInCm2: false,
    totalActivity: '',
    volume: '2.0E8',
    mixing: '0.6',
    fa: String(confinement.defaultFa),
    fr: String(form.defaultFr),
    uncertainty: '1',
    contamination: '',
    area: '',
    frJustification: '',
    sourceTerm: [{ name: '', fraction: 0, dac: 0 }],
  };
}
