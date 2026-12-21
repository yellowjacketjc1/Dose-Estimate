export interface NuclideEntry {
  name: string | null;
  contam: number;
  customDAC?: number | null;
}

export interface ExtremityEntry {
  nuclide: string | null;
  doseRate: number;
  time: number;
  contam: number;
}

export interface TaskData {
  title: string;
  location: string;
  workers: number;
  hours: number;
  mpifR: number | null;
  mpifC: number;
  mpifCCustom: number | null;
  mpifD: number;
  mpifO: number;
  mpifS: number;
  mpifU: number;
  doseRate: number;
  pfr: number;
  pfe: number;
  nuclides: NuclideEntry[];
  extremities: ExtremityEntry[];
  sectionExpansionStates: Record<string, boolean>;
  sectionNotes: Record<string, string>;
}

export interface ProjectInfo {
  workOrder: string;
  date: string;
  description: string;
  preparer: string;
}

export interface NuclideDoseResult {
  dac: number;
  airConc: number;
  dacFractionRaw: number;
  dacFractionEngOnly: number;
  dacFractionWithBoth: number;
  unprotected: number;
  afterPFE: number;
  collective: number;
  individual: number;
}

export interface TaskTotals {
  personHours: number;
  mPIF: number;
  totalDacFraction: number;
  totalDacFractionEngOnly: number;
  totalDacFractionWithResp: number;
  collectiveInternal: number;
  collectiveInternalUnprotected: number;
  collectiveInternalAfterPFE: number;
  collectiveExternal: number;
  collectiveEffective: number;
  individualEffective: number;
  respiratorPenalty: number;
  totalExtremityDose: number;
  individualExtremity: number;
  collectiveExtremity: number;
}

export interface GlobalTriggers {
  alara1: boolean;
  alara2: boolean;
  alara3: boolean;
  alara4: boolean;
  alara5: boolean;
  alara6: boolean;
  alara7: boolean;
  alara8: boolean;
  sampling1: boolean;
  sampling2: boolean;
  sampling3: boolean;
  sampling4: boolean;
  sampling5: boolean;
  sampling6: boolean;
  sampling7: boolean;
  camsRequired: boolean;
  alaraReview: boolean;
  airSampling: boolean;
  totalIndividualEffectiveDose: number;
  totalIndividualExtremityDose: number;
  totalCollectiveDose: number;
  maxDacHrsWithResp: number;
  maxDacHrsEngOnly: number;
  maxDacSpikeEngOnly: number;
  maxContamination: number;
  maxDoseRate: number;
  totalInternalDoseOnly: number;
}

export interface SourceTermRow {
  fraction: number;
  dac: number;
}

export interface ContainmentResult {
  sumOfFractions: number | null;
  isSufficient: boolean | null;
  bioassayThreshold: number | null;
  bioassayRequired: boolean | null;
}

export interface ContainmentState {
  selectedConfinement: string;
  selectedForm: string;
  selectedPifRelease: string;
  selectedOccupancy: string;
  selectedDispersibility: string;
  selectedSpecialForm: string;
  useContaminationInput: boolean;
  areaInCm2: boolean;
  totalActivity: string;
  volume: string;
  mixing: string;
  fa: string;
  fr: string;
  uncertainty: string;
  contamination: string;
  area: string;
  frJustification: string;
  sourceTerm: { name: string; fraction: number; dac: number }[];
}

export interface EstimateFile {
  projectInfo: ProjectInfo;
  tasks: TaskData[];
  ui?: { activeIdx: number };
  triggerOverrides: Record<string, boolean>;
  overrideJustifications: Record<string, string>;
  containment?: ContainmentState;
}
