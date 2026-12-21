import { emptyTask } from './doseCalculator';
import { lookupDac, NUCLIDE_TABLE } from './nuclides';
import type {
  ContainmentState,
  EstimateFile,
  ExtremityEntry,
  NuclideEntry,
  ProjectInfo,
  TaskData,
} from './types';
import { defaultContainmentState } from './containmentCalculator';

const ALLOWED_PFR = new Set([1, 50, 1000]);
const ALLOWED_PFE = new Set([1, 1000, 100000]);
const ALLOWED_R = new Set([0, 1, 0.1, 0.01, 0.001]);
const ALLOWED_C = new Set([0, 100, 10, 1, 0.1, 0.01]);
const ALLOWED_D = new Set([0, 1, 10]);
const ALLOWED_S = new Set([0, 0.1, 1]);

function nearlyEqual(a: number, b: number): boolean {
  return Math.abs(a - b) <= 1e-9;
}

function isAllowed(value: number, allowed: Set<number>): boolean {
  return [...allowed].some((v) => nearlyEqual(value, v));
}

function asNumber(value: unknown, fallback: number): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const n = Number(value);
    if (Number.isFinite(n)) return n;
  }
  return fallback;
}

export function parseTask(raw: unknown): TaskData {
  const j = (raw ?? {}) as Record<string, unknown>;
  const base = emptyTask();
  const nuclidesRaw = Array.isArray(j.nuclides) ? j.nuclides : [];
  const extremitiesRaw = Array.isArray(j.extremities) ? j.extremities : [];

  const nuclides: NuclideEntry[] =
    nuclidesRaw.length === 0
      ? [ { name: null, contam: 0, customDAC: null } ]
      : nuclidesRaw.map((item) => {
          const n = (item ?? {}) as Record<string, unknown>;
          return {
            name: typeof n.name === 'string' ? n.name : null,
            contam: asNumber(n.contam, 0),
            customDAC: n.customDAC == null ? null : asNumber(n.customDAC, 0),
          };
        });

  const extremities: ExtremityEntry[] = extremitiesRaw.map((item) => {
    const e = (item ?? {}) as Record<string, unknown>;
    return {
      nuclide: typeof e.nuclide === 'string' ? e.nuclide : null,
      doseRate: asNumber(e.doseRate, 0),
      time: asNumber(e.time, 0),
      contam: asNumber(e.contam, 0),
    };
  });

  return {
    ...base,
    title: typeof j.title === 'string' ? j.title : '',
    location: typeof j.location === 'string' ? j.location : '',
    workers: asNumber(j.workers, 1),
    hours: asNumber(j.hours, 1),
    mpifR: j.mpifR == null ? null : asNumber(j.mpifR, 0),
    mpifC: asNumber(j.mpifC, 0),
    mpifCCustom: j.mpifCCustom == null ? null : asNumber(j.mpifCCustom, 0),
    mpifD: asNumber(j.mpifD, 0),
    mpifO: 1,
    mpifS: asNumber(j.mpifS, 0),
    mpifU: asNumber(j.mpifU, 0),
    doseRate: asNumber(j.doseRate, 0),
    pfr: asNumber(j.pfr, 1),
    pfe: asNumber(j.pfe, 1),
    nuclides,
    extremities,
    sectionExpansionStates:
      j.sectionExpansionStates && typeof j.sectionExpansionStates === 'object'
        ? { ...base.sectionExpansionStates, ...(j.sectionExpansionStates as Record<string, boolean>) }
        : base.sectionExpansionStates,
    sectionNotes:
      j.sectionNotes && typeof j.sectionNotes === 'object'
        ? (j.sectionNotes as Record<string, string>)
        : {},
  };
}

export function validateTask(t: TaskData): string | null {
  if (t.workers < 0) return `Workers must be ≥ 0 (got ${t.workers}).`;
  if (t.hours < 0) return `Hours must be ≥ 0 (got ${t.hours}).`;
  if (t.doseRate < 0) return `Dose rate must be ≥ 0 (got ${t.doseRate}).`;
  if (!isAllowed(t.pfr, ALLOWED_PFR) && t.pfr !== 0.1) {
    // Legacy QA files used APF-style 0.1; accept any positive PFR on import
    // but keep the UI choices at 1 / 50 / 1000.
    if (!(t.pfr > 0)) return `PFR must be > 0 (got ${t.pfr}).`;
  }
  if (!isAllowed(t.pfe, ALLOWED_PFE) && !(t.pfe > 0 && t.pfe <= 1)) {
    if (!(t.pfe > 0)) return `PFE must be > 0 (got ${t.pfe}).`;
  }
  if (t.mpifR != null && !isAllowed(t.mpifR, ALLOWED_R)) {
    return `mPIF Release Factor (R) must be one of 0, 0.001, 0.01, 0.1, 1 (got ${t.mpifR}).`;
  }
  if (t.mpifC !== -1 && !isAllowed(t.mpifC, ALLOWED_C)) {
    return `mPIF Confinement Factor (C) is not a supported selection (got ${t.mpifC}).`;
  }
  if (t.mpifC === -1 && t.mpifCCustom != null && (!(t.mpifCCustom > 0) || !Number.isFinite(t.mpifCCustom))) {
    return `Custom mPIF Confinement Factor (C) must be > 0 (got ${t.mpifCCustom}).`;
  }
  if (!isAllowed(t.mpifD, ALLOWED_D)) {
    return `mPIF Dispersibility (D) must be 0, 1, or 10 (got ${t.mpifD}).`;
  }
  if (t.mpifU !== 0) {
    const rounded = Math.round(t.mpifU);
    if (Math.abs(t.mpifU - rounded) > 1e-9 || rounded < 1 || rounded > 10) {
      return `mPIF Uncertainty (U) must be an integer 1–10 (got ${t.mpifU}).`;
    }
  }
  if (!isAllowed(t.mpifS, ALLOWED_S)) {
    return `mPIF Special Form (S) must be 0, 0.1, or 1 (got ${t.mpifS}).`;
  }
  for (const n of t.nuclides) {
    if (n.contam < 0) return `Contamination must be ≥ 0 (got ${n.contam}).`;
    if (n.name != null && n.name !== '' && !(n.name in NUCLIDE_TABLE)) {
      return `Nuclide "${n.name}" is not a supported selection.`;
    }
    if (n.name === 'Other' && n.customDAC != null && n.customDAC <= 0) {
      return `Custom DAC for "Other" must be > 0 when provided (got ${n.customDAC}).`;
    }
  }
  return null;
}

export function parseEstimateFile(raw: unknown): { file: EstimateFile; error: string | null } {
  const j = (raw ?? {}) as Record<string, unknown>;
  const project = (j.projectInfo ?? {}) as Record<string, unknown>;
  const projectInfo: ProjectInfo = {
    workOrder: typeof project.workOrder === 'string' ? project.workOrder : '',
    date: typeof project.date === 'string' ? project.date : '',
    description: typeof project.description === 'string' ? project.description : '',
    preparer: typeof project.preparer === 'string' ? project.preparer : '',
  };
  const tasks = Array.isArray(j.tasks) ? j.tasks.map(parseTask) : [];
  for (const t of tasks) {
    const err = validateTask(t);
    if (err) return { file: emptyEstimate(), error: err };
  }
  const triggerOverrides =
    j.triggerOverrides && typeof j.triggerOverrides === 'object'
      ? (j.triggerOverrides as Record<string, boolean>)
      : {};
  const overrideJustifications =
    j.overrideJustifications && typeof j.overrideJustifications === 'object'
      ? (j.overrideJustifications as Record<string, string>)
      : {};
  const ui = j.ui && typeof j.ui === 'object' ? (j.ui as { activeIdx: number }) : undefined;
  const containment = j.containment
    ? parseContainment(j.containment)
    : undefined;
  return {
    file: {
      projectInfo,
      tasks,
      ui,
      triggerOverrides,
      overrideJustifications,
      containment,
    },
    error: null,
  };
}

function parseContainment(raw: unknown): ContainmentState {
  const base = defaultContainmentState();
  const j = (raw ?? {}) as Record<string, unknown>;
  const controllers = (j.controllers ?? {}) as Record<string, unknown>;
  const sourceTerm = Array.isArray(j.sourceTerm)
    ? j.sourceTerm.map((row) => {
        const r = (row ?? {}) as Record<string, unknown>;
        const name = typeof r.name === 'string' ? r.name : '';
        const dac = lookupDac(name) ?? asNumber(r.dac, 0);
        return { name, fraction: asNumber(r.fraction, 0), dac };
      })
    : base.sourceTerm;
  return {
    ...base,
    selectedConfinement:
      typeof j.selectedConfinement === 'string' ? j.selectedConfinement : base.selectedConfinement,
    selectedForm: typeof j.selectedForm === 'string' ? j.selectedForm : base.selectedForm,
    selectedPifRelease:
      typeof j.selectedPifRelease === 'string' ? j.selectedPifRelease : base.selectedPifRelease,
    selectedOccupancy:
      typeof j.selectedOccupancy === 'string' ? j.selectedOccupancy : base.selectedOccupancy,
    selectedDispersibility:
      typeof j.selectedDispersibility === 'string'
        ? j.selectedDispersibility
        : base.selectedDispersibility,
    selectedSpecialForm:
      typeof j.selectedSpecialForm === 'string' ? j.selectedSpecialForm : base.selectedSpecialForm,
    useContaminationInput: Boolean(j.useContaminationInput),
    areaInCm2: Boolean(j.areaInCm2),
    totalActivity: String(controllers.totalActivity ?? j.totalActivity ?? base.totalActivity),
    volume: String(controllers.volume ?? j.volume ?? base.volume),
    mixing: String(controllers.mixing ?? j.mixing ?? base.mixing),
    fa: String(controllers.fa ?? j.fa ?? base.fa),
    fr: String(controllers.fr ?? j.fr ?? base.fr),
    uncertainty: String(controllers.uncertainty ?? j.uncertainty ?? base.uncertainty),
    contamination: String(controllers.contamination ?? j.contamination ?? ''),
    area: String(controllers.area ?? j.area ?? ''),
    frJustification: String(controllers.frJustification ?? j.frJustification ?? ''),
    sourceTerm: sourceTerm.length ? sourceTerm : base.sourceTerm,
  };
}

export function emptyEstimate(): EstimateFile {
  return {
    projectInfo: { workOrder: '', date: '', description: '', preparer: '' },
    tasks: [],
    triggerOverrides: {},
    overrideJustifications: {},
    containment: defaultContainmentState(),
  };
}

export function serializeEstimate(file: EstimateFile): string {
  const containment = file.containment;
  return JSON.stringify(
    {
      projectInfo: file.projectInfo,
      tasks: file.tasks.map((t) => ({
        title: t.title,
        location: t.location,
        workers: t.workers,
        hours: t.hours,
        mpifR: t.mpifR,
        mpifC: t.mpifC,
        mpifCCustom: t.mpifCCustom,
        mpifD: t.mpifD,
        mpifO: 1,
        mpifS: t.mpifS,
        mpifU: t.mpifU,
        doseRate: t.doseRate,
        pfr: t.pfr,
        pfe: t.pfe,
        nuclides: t.nuclides.map((n) => ({
          name: n.name,
          contam: n.contam,
          ...(n.name === 'Other' && n.customDAC != null ? { customDAC: n.customDAC } : {}),
        })),
        extremities: t.extremities,
        sectionExpansionStates: t.sectionExpansionStates,
        sectionNotes: t.sectionNotes,
      })),
      ui: file.ui ?? { activeIdx: file.tasks.length ? 0 : -1 },
      triggerOverrides: file.triggerOverrides,
      overrideJustifications: file.overrideJustifications,
      ...(containment
        ? {
            containment: {
              selectedConfinement: containment.selectedConfinement,
              selectedForm: containment.selectedForm,
              selectedPifRelease: containment.selectedPifRelease,
              selectedOccupancy: containment.selectedOccupancy,
              selectedDispersibility: containment.selectedDispersibility,
              selectedSpecialForm: containment.selectedSpecialForm,
              useContaminationInput: containment.useContaminationInput,
              areaInCm2: containment.areaInCm2,
              controllers: {
                totalActivity: containment.totalActivity,
                volume: containment.volume,
                mixing: containment.mixing,
                fa: containment.fa,
                fr: containment.fr,
                uncertainty: containment.uncertainty,
                contamination: containment.contamination,
                area: containment.area,
                frJustification: containment.frJustification,
              },
              sourceTerm: containment.sourceTerm,
            },
          }
        : {}),
    },
    null,
    2,
  );
}

export function downloadJson(json: string, filename: string): void {
  const blob = new Blob([json], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
