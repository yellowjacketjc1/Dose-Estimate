import { useEffect, useMemo, useRef, useState } from 'react';
import {
  CONFINEMENT_TYPES,
  DISPERSIBILITY_TYPES,
  OCCUPANCY_TYPES,
  PHYSICAL_FORM_TYPES,
  PIF_RELEASE_TYPES,
  SPECIAL_FORM_TYPES,
  activityFromContamination,
  computeContainment,
  computePif,
  convertArea,
  defaultContainmentState,
  formatArea,
} from './calc/containmentCalculator';
import { EXTREMITY_DOSIMETRY_THRESHOLD_MREM, SUM_OF_FRACTIONS_LIMIT } from './calc/constants';
import {
  COMPUTED_TRIGGER_KEYS,
  MANUAL_TRIGGER_KEYS,
  TRIGGER_LABELS,
  calculateTaskTotals,
  computeGlobalTriggers,
  computeTriggerReasons,
  emptyExtremity,
  emptyNuclide,
  emptyTask,
  getDAC,
} from './calc/doseCalculator';
import { formatDose, formatNumber, formatSci } from './calc/format';
import { lookupDac, NUCLIDE_NAMES } from './calc/nuclides';
import {
  downloadJson,
  emptyEstimate,
  parseEstimateFile,
  serializeEstimate,
} from './calc/persistence';
import type {
  ContainmentState,
  EstimateFile,
  TaskData,
} from './calc/types';

type Tab = 'dose' | 'containment';

const RELEASE_OPTIONS = [
  { label: 'Gases, volatile liquids', value: 1 },
  { label: 'Nonvolatile powders', value: 0.1 },
  { label: 'Liquids, large area', value: 0.01 },
  { label: 'Solids, spotty', value: 0.001 },
  { label: 'Encapsulated', value: 0 },
];
const CONFINEMENT_OPTIONS = [
  { label: 'Open bench', value: 100 },
  { label: 'Bagged', value: 10 },
  { label: 'Fume hood', value: 1 },
  { label: 'Enhanced hood', value: 0.1 },
  { label: 'Glovebox / hot cell', value: 0.01 },
  { label: 'Custom', value: -1 },
];

export function App() {
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    const saved = localStorage.getItem('dose-theme');
    return saved === 'dark' ? 'dark' : 'light';
  });
  const [tab, setTab] = useState<Tab>('dose');
  const [estimate, setEstimate] = useState<EstimateFile>(() => emptyEstimate());
  const [activeIdx, setActiveIdx] = useState(-1);
  const [status, setStatus] = useState<string | null>(null);
  const [overrideDraft, setOverrideDraft] = useState<{ key: string; next: boolean } | null>(null);
  const [justification, setJustification] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem('dose-theme', theme);
  }, [theme]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('tab') === 'containment') setTab('containment');
    const qa = params.get('loadQa');
    if (!qa) return;
    if (!/^[A-Za-z0-9._\- ]+$/.test(qa) || qa.includes('..')) {
      setStatus(`Invalid QA file name: ${qa}`);
      return;
    }
    fetch(`/qa/${encodeURIComponent(qa)}`)
      .then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json();
      })
      .then((json) => applyImport(json, true))
      .catch((err: unknown) => setStatus(`Could not load QA file "${qa}": ${String(err)}`));
  }, []);

  const triggers = useMemo(() => computeGlobalTriggers(estimate.tasks), [estimate.tasks]);
  const reasons = useMemo(() => computeTriggerReasons(estimate.tasks), [estimate.tasks]);
  const finalTriggers = useMemo(() => {
    const out: Record<string, boolean> = { ...triggers } as unknown as Record<string, boolean>;
    for (const [k, v] of Object.entries(estimate.triggerOverrides)) out[k] = v;
    return out;
  }, [triggers, estimate.triggerOverrides]);

  function updateEstimate(patch: Partial<EstimateFile> | ((prev: EstimateFile) => EstimateFile)) {
    setEstimate((prev) => (typeof patch === 'function' ? patch(prev) : { ...prev, ...patch }));
  }

  function updateTask(index: number, patch: Partial<TaskData> | ((task: TaskData) => TaskData)) {
    updateEstimate((prev) => {
      const tasks = prev.tasks.slice();
      const current = tasks[index];
      tasks[index] = typeof patch === 'function' ? patch(current) : { ...current, ...patch };
      return { ...prev, tasks };
    });
  }

  function addTask() {
    updateEstimate((prev) => {
      const next = emptyTask();
      if (prev.tasks[0]) {
        next.nuclides = prev.tasks[0].nuclides.map((n) => ({
          name: n.name,
          contam: 0,
          customDAC: n.customDAC ?? null,
        }));
      }
      return { ...prev, tasks: [...prev.tasks, next] };
    });
    setActiveIdx(estimate.tasks.length);
  }

  function applyImport(raw: unknown, quiet = false) {
    const parsed = parseEstimateFile(raw);
    if (parsed.error) {
      setStatus(parsed.error);
      return;
    }
    setEstimate({
      ...emptyEstimate(),
      ...parsed.file,
      containment: parsed.file.containment ?? defaultContainmentState(),
    });
    setActiveIdx(parsed.file.tasks.length ? 0 : -1);
    if (!quiet) setStatus('File loaded.');
  }

  function saveFile() {
    const json = serializeEstimate({ ...estimate, ui: { activeIdx } });
    downloadJson(json, `dose_assessment_${Date.now()}.json`);
    setStatus('File downloaded.');
  }

  function newEstimate() {
    setEstimate(emptyEstimate());
    setActiveIdx(-1);
    setStatus('New estimate.');
  }

  function requestOverride(key: string, next: boolean) {
    const computed = Boolean((triggers as unknown as Record<string, boolean>)[key]);
    const isComputed = (COMPUTED_TRIGGER_KEYS as readonly string[]).includes(key);
    if (!isComputed) {
      updateEstimate((prev) => ({
        ...prev,
        triggerOverrides: next
          ? { ...prev.triggerOverrides, [key]: next }
          : Object.fromEntries(Object.entries(prev.triggerOverrides).filter(([k]) => k !== key)),
      }));
      return;
    }
    if (computed === next) {
      updateEstimate((prev) => {
        const triggerOverrides = { ...prev.triggerOverrides };
        const overrideJustifications = { ...prev.overrideJustifications };
        delete triggerOverrides[key];
        delete overrideJustifications[key];
        return { ...prev, triggerOverrides, overrideJustifications };
      });
      return;
    }
    setOverrideDraft({ key, next });
    setJustification('');
  }

  const activeTask = activeIdx >= 0 ? estimate.tasks[activeIdx] : null;
  const activeTotals = activeTask ? calculateTaskTotals(activeTask) : null;

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <strong>Dose Estimate</strong>
          <span>RPP-742</span>
        </div>
        <div className="tabs">
          <button className={`tab ${tab === 'dose' ? 'active' : ''}`} onClick={() => setTab('dose')}>
            Dose estimate
          </button>
          <button
            className={`tab ${tab === 'containment' ? 'active' : ''}`}
            onClick={() => {
              setTab('containment');
              updateEstimate((prev) => {
                const containment = { ...(prev.containment ?? defaultContainmentState()) };
                const names = [
                  ...new Set(
                    prev.tasks.flatMap((t) => t.nuclides.map((n) => n.name).filter((n): n is string => !!n)),
                  ),
                ];
                const blank = containment.sourceTerm.every((r) => !r.name);
                if (blank && names.length) {
                  containment.sourceTerm = names
                    .filter((n) => lookupDac(n) != null)
                    .map((n) => ({
                      name: n,
                      fraction: names.length === 1 ? 1 : 0,
                      dac: lookupDac(n) ?? 0,
                    }));
                }
                const cValues = prev.tasks.map((t) => t.mpifC).filter((c) => c > 0);
                if (cValues.length && containment.selectedConfinement === CONFINEMENT_TYPES[4].name) {
                  const counts = new Map<number, number>();
                  for (const c of cValues) counts.set(c, (counts.get(c) ?? 0) + 1);
                  const most = [...counts.entries()].sort((a, b) => b[1] - a[1])[0][0];
                  const match = CONFINEMENT_TYPES.find((c) => c.pifC === most);
                  if (match) {
                    containment.selectedConfinement = match.name;
                    containment.fa = String(match.defaultFa);
                  }
                }
                return { ...prev, containment };
              });
            }}
          >
            Containment
          </button>
        </div>
        <div className="topbar-spacer" />
        <div className="actions">
          {tab === 'dose' && (
            <button className="btn" onClick={newEstimate}>
              Reset
            </button>
          )}
          <button className="btn" onClick={() => fileRef.current?.click()}>
            Load
          </button>
          <button className="btn" onClick={saveFile}>
            Save
          </button>
          <button className="btn" onClick={() => window.print()}>
            Print
          </button>
          <button
            className="icon-btn"
            onClick={() => setTheme(theme === 'light' ? 'dark' : 'light')}
            aria-label={theme === 'light' ? 'Dark' : 'Light'}
          >
            {theme === 'light' ? 'Dark' : 'Light'}
          </button>
        </div>
        <input
          ref={fileRef}
          type="file"
          accept="application/json,.json"
          hidden
          onChange={async (e) => {
            const file = e.target.files?.[0];
            if (!file) return;
            try {
              applyImport(JSON.parse(await file.text()));
            } catch (err) {
              setStatus(`Failed to load file: ${String(err)}`);
            }
            e.target.value = '';
          }}
        />
      </header>

      {status && (
        <div className="notice no-print" style={{ margin: '10px 18px 0' }}>
          {status}
          <button className="btn ghost" style={{ float: 'right', padding: '2px 8px' }} onClick={() => setStatus(null)}>
            Dismiss
          </button>
        </div>
      )}

      {tab === 'dose' ? (
        <>
          <div className="project-strip">
            <div className="field">
              <label>WCD</label>
              <input
                value={estimate.projectInfo.workOrder}
                onChange={(e) =>
                  updateEstimate({ projectInfo: { ...estimate.projectInfo, workOrder: e.target.value } })
                }
              />
            </div>
            <div className="field">
              <label>Description</label>
              <input
                value={estimate.projectInfo.description}
                onChange={(e) =>
                  updateEstimate({ projectInfo: { ...estimate.projectInfo, description: e.target.value } })
                }
              />
            </div>
            <div className="field">
              <label>Date</label>
              <input
                type="date"
                value={estimate.projectInfo.date}
                onChange={(e) =>
                  updateEstimate({ projectInfo: { ...estimate.projectInfo, date: e.target.value } })
                }
              />
            </div>
            <div className="field">
              <label>Preparer</label>
              <input
                value={estimate.projectInfo.preparer}
                onChange={(e) =>
                  updateEstimate({ projectInfo: { ...estimate.projectInfo, preparer: e.target.value } })
                }
              />
            </div>
          </div>

          <div className="workspace">
            <aside className="rail">
              <button
                className={`summary-item ${activeIdx < 0 ? 'active' : ''}`}
                onClick={() => setActiveIdx(-1)}
              >
                <strong>Summary</strong>
                <span>
                  {estimate.tasks.length} {estimate.tasks.length === 1 ? 'task' : 'tasks'}
                </span>
              </button>
              <h2>Tasks</h2>
              {estimate.tasks.map((task, i) => (
                <button
                  key={i}
                  className={`task-item ${activeIdx === i ? 'active' : ''}`}
                  onClick={() => setActiveIdx(i)}
                >
                  <strong>{task.title || `Task ${i + 1}`}</strong>
                  <span className="num">{formatDose(calculateTaskTotals(task).individualEffective)} mrem</span>
                </button>
              ))}
              <button className="btn" style={{ width: '100%', marginTop: 8 }} onClick={addTask}>
                Add task
              </button>
            </aside>

            <main className="main">
              {activeIdx < 0 || !activeTask || !activeTotals ? (
                <>
                  <div className="telemetry-mobile">
                    <div className="telemetry-card">
                      <SummaryTelemetry estimate={estimate} triggers={triggers} />
                    </div>
                  </div>
                  <SummaryView
                  estimate={estimate}
                  triggers={finalTriggers}
                  reasons={reasons}
                  justifications={estimate.overrideJustifications}
                  onToggle={requestOverride}
                />
                </>
              ) : (
                <>
                  <div className="telemetry-mobile">
                    <div className="telemetry-card">
                      <DoseTelemetry task={activeTask} totals={activeTotals} />
                    </div>
                  </div>
                  <TaskEditor
                    task={activeTask}
                    totals={activeTotals}
                    onChange={(next) => updateTask(activeIdx, next)}
                    onRemove={() => {
                      updateEstimate((prev) => ({
                        ...prev,
                        tasks: prev.tasks.filter((_, i) => i !== activeIdx),
                      }));
                      setActiveIdx(-1);
                    }}
                  />
                </>
              )}
            </main>

            <aside className="telemetry">
              {activeTask && activeTotals ? (
                <DoseTelemetry task={activeTask} totals={activeTotals} />
              ) : (
                <SummaryTelemetry estimate={estimate} triggers={triggers} />
              )}
            </aside>
          </div>
        </>
      ) : (
        <ContainmentView
          state={estimate.containment ?? defaultContainmentState()}
          onChange={(containment) => updateEstimate({ containment })}
        />
      )}

      {overrideDraft && (
        <div className="dialog-backdrop">
          <div className="dialog">
            <h3>Override justification</h3>
            <p className="notice">
              {TRIGGER_LABELS[overrideDraft.key]} will be set to{' '}
              {overrideDraft.next ? 'required' : 'not required'}.
            </p>
            <textarea
              rows={4}
              value={justification}
              onChange={(e) => setJustification(e.target.value)}
              placeholder="Why is the computed trigger being overridden?"
            />
            <div className="dialog-actions">
              <button className="btn" onClick={() => setOverrideDraft(null)}>
                Cancel
              </button>
              <button
                className="btn primary"
                onClick={() => {
                  if (!justification.trim()) return;
                  updateEstimate((prev) => ({
                    ...prev,
                    triggerOverrides: { ...prev.triggerOverrides, [overrideDraft.key]: overrideDraft.next },
                    overrideJustifications: {
                      ...prev.overrideJustifications,
                      [overrideDraft.key]: justification.trim(),
                    },
                  }));
                  setOverrideDraft(null);
                }}
              >
                Override
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function Hint({ text }: { text: string }) {
  return (
    <span className="hint" tabIndex={0} onMouseDown={(e) => e.preventDefault()} onClick={(e) => e.stopPropagation()}>
      <span className="hint-mark" aria-hidden="true">i</span>
      <span className="hint-pop">{text}</span>
    </span>
  );
}

function tone(value: number, warnAt: number, limit: number): '' | 'warn' | 'danger' {
  if (value > limit) return 'danger';
  if (value > warnAt) return 'warn';
  return '';
}

function TriggerBar({
  label,
  status,
  note,
  fraction,
  level,
}: {
  label: string;
  status: string;
  note?: string;
  fraction: number;
  level: '' | 'warn' | 'danger';
}) {
  return (
    <div className={`trigger-row ${level}`}>
      <header>
        <b>{label}</b>
        <em>{status}</em>
      </header>
      <div className="bar">
        <i style={{ width: `${Math.min(100, Math.max(0, fraction * 100))}%` }} />
      </div>
      {note ? <p className="trigger-note">{note}</p> : null}
    </div>
  );
}

function DoseTelemetry({
  task,
  totals,
}: {
  task: TaskData;
  totals: ReturnType<typeof calculateTaskTotals>;
}) {
  const tede = totals.individualEffective;
  const internal = task.workers > 0 ? totals.collectiveInternal / task.workers : 0;
  const external = task.workers > 0 ? totals.collectiveExternal / task.workers : 0;
  const dacHrs = totals.totalDacFractionWithResp * task.hours;
  const air = tone(dacHrs, 12, 40);
  const alara = tone(tede, 250, 500);
  const effectiveC = task.mpifC === -1 ? (task.mpifCCustom ?? 0) : task.mpifC;
  return (
    <>
      <div className={`hero ${alara}`}>
        <div className="hero-label">Total TEDE</div>
        <div className="hero-value">{formatDose(tede)}</div>
        <div className="hero-unit">mrem per person</div>
      </div>
      <div className="stat-grid">
        <div className={`stat ${tone(internal, 40, 100)}`}>
          <span>Internal CEDE</span>
          <strong>{formatDose(internal)} mrem</strong>
          <span className="num">{formatNumber(dacHrs)} DAC-hr</span>
        </div>
        <div className="stat">
          <span>External DDE</span>
          <strong>{formatDose(external)} mrem</strong>
        </div>
        <div className={`stat ${tone(totals.individualExtremity, 500, 5000)}`}>
          <span>Extremity / skin</span>
          <strong>{formatDose(totals.individualExtremity)} mrem</strong>
        </div>
        <div className="stat">
          <span>mPIF</span>
          <strong>{totals.mPIF > 0 ? totals.mPIF.toExponential(2) : '—'}</strong>
        </div>
      </div>
      <TriggerBar
        label="Air sampling"
        status={air === 'danger' ? 'Required' : air === 'warn' ? 'Approaching' : 'Not indicated'}
        note="Fires above 40 protected DAC-hours, or when a respirator is prescribed."
        fraction={dacHrs / 40}
        level={air}
      />
      <TriggerBar
        label="ALARA review"
        status={alara === 'danger' ? 'Required' : alara === 'warn' ? 'Approaching' : 'Not indicated'}
        note="Individual total effective dose review starts above 500 mrem."
        fraction={tede / 500}
        level={alara}
      />
      <details className="formula">
        <summary>10 CFR 835 formulas and assumptions</summary>
        <pre>{`mPIF = 1e-6 × R × C × D × O × S × U
     = 1e-6 × ${task.mpifR ?? '—'} × ${effectiveC || '—'} × ${task.mpifD || '—'} × 1 × ${task.mpifS || '—'} × ${task.mpifU || '—'}
     = ${totals.mPIF > 0 ? totals.mPIF.toExponential(3) : 'not set'}

C_air (µCi/mL) = (dpm/100 cm² ÷ 100) × mPIF × 1/100 × 1/2.22e6
DAC fraction = C_air / (DAC × PFE)
CEDE = DAC fraction × (person-hours / 2000) × 5000 / PFR
DDE  = dose rate × person-hours
A respirator (PFR > 1) multiplies both doses by 1.15.
One DAC-year is 2,000 hours and 5,000 mrem.`}</pre>
      </details>
    </>
  );
}

function SummaryTelemetry({
  estimate,
  triggers,
}: {
  estimate: EstimateFile;
  triggers: ReturnType<typeof computeGlobalTriggers>;
}) {
  const tede = triggers.totalIndividualEffectiveDose;
  const alara = triggers.alaraReview ? 'danger' : tone(tede, 250, 500);
  const air = triggers.airSampling ? 'danger' : tone(triggers.maxDacHrsWithResp, 12, 40);
  return (
    <>
      <div className={`hero ${alara}`}>
        <div className="hero-label">Total TEDE</div>
        <div className="hero-value">{formatDose(tede)}</div>
        <div className="hero-unit">mrem across {estimate.tasks.length} {estimate.tasks.length === 1 ? 'task' : 'tasks'}</div>
      </div>
      <div className="stat-grid">
        <div className="stat">
          <span>Collective</span>
          <strong>{formatDose(triggers.totalCollectiveDose)}</strong>
          <span>person-mrem</span>
        </div>
        <div className={`stat ${tone(triggers.maxDacHrsWithResp, 12, 40)}`}>
          <span>Max DAC-hours</span>
          <strong>{formatNumber(triggers.maxDacHrsWithResp)}</strong>
        </div>
      </div>
      <TriggerBar
        label="Air sampling"
        status={triggers.airSampling ? 'Required' : 'Not indicated'}
        fraction={triggers.maxDacHrsWithResp / 40}
        level={air}
      />
      <TriggerBar
        label="ALARA review"
        status={triggers.alaraReview ? 'Required' : 'Not indicated'}
        fraction={tede / 500}
        level={alara}
      />
    </>
  );
}

function TaskEditor({
  task,
  totals,
  onChange,
  onRemove,
}: {
  task: TaskData;
  totals: ReturnType<typeof calculateTaskTotals>;
  onChange: (task: TaskData) => void;
  onRemove: () => void;
}) {
  const set = (patch: Partial<TaskData>) => onChange({ ...task, ...patch });
  return (
    <>
      <section className="card">
        <h3>This task</h3>
        <p className="lede">Name the work, then say who is there and for how long.</p>
        <div className="grid-2">
          <div className="stack">
            <label>Task</label>
            <input value={task.title} placeholder="What are they doing?" onChange={(e) => set({ title: e.target.value })} />
          </div>
          <div className="stack">
            <label>Location</label>
            <input value={task.location} placeholder="Room or hood" onChange={(e) => set({ location: e.target.value })} />
          </div>
          <div className="stack">
            <label>People</label>
            <input className="num" inputMode="numeric" value={task.workers} onChange={(e) => set({ workers: Math.max(0, Number(e.target.value) || 0) })} />
          </div>
          <div className="stack">
            <label>Hours each <span className="unit">hr</span></label>
            <input className="num" inputMode="decimal" value={task.hours} onChange={(e) => set({ hours: Math.max(0, Number(e.target.value) || 0) })} />
          </div>
        </div>
        <p className="quiet">{formatNumber(totals.personHours)} person-hours</p>
        <button className="btn" onClick={onRemove}>Remove task</button>
      </section>

      <section className="card">
        <h3>Contamination</h3>
        <p className="lede">Pick the nuclide and the loose surface activity. Dose stays at zero until an airborne factor is set below.</p>
        {task.nuclides.map((n, i) => (
          <div className="nuclide-row" key={i}>
            <input
              list="nuclide-options"
              aria-label="Nuclide"
              placeholder="Nuclide"
              value={n.name ?? ''}
              onChange={(e) => {
                const nuclides = task.nuclides.slice();
                nuclides[i] = { ...n, name: e.target.value || null };
                set({ nuclides });
              }}
            />
            <input
              className="num"
              aria-label="Contamination"
              placeholder="dpm/100 cm²"
              value={n.contam || ''}
              onChange={(e) => {
                const nuclides = task.nuclides.slice();
                nuclides[i] = { ...n, contam: Number(e.target.value) || 0 };
                set({ nuclides });
              }}
            />
            {n.name === 'Other' ? (
              <input
                className="num"
                aria-label="Custom DAC"
                placeholder="DAC"
                value={n.customDAC ?? ''}
                onChange={(e) => {
                  const nuclides = task.nuclides.slice();
                  nuclides[i] = { ...n, customDAC: Number(e.target.value) || null };
                  set({ nuclides });
                }}
              />
            ) : (
              <input className="num" readOnly aria-label="DAC" value={n.name ? formatSci(getDAC(n)) : ''} placeholder="DAC" />
            )}
            <button className="btn" onClick={() => set({ nuclides: task.nuclides.filter((_, idx) => idx !== i) })}>Remove</button>
          </div>
        ))}
        <button className="btn" onClick={() => set({ nuclides: [...task.nuclides, emptyNuclide()] })}>Add nuclide</button>
      </section>

      <details className="fold" open={totals.mPIF <= 0}>
        <summary>
          Airborne factor (mPIF)
          <Hint text="How much loose contamination becomes airborne. mPIF = 1e-6 × release × confinement × dispersibility × special form × uncertainty. Occupancy is fixed at 1 for a task estimate." />
        </summary>
        <div className="grid-2">
          <div className="stack">
            <label>Release <Hint text="How readily the material leaves its form. Gases are 1. Encapsulated material does not become airborne." /></label>
            <select value={task.mpifR ?? ''} onChange={(e) => set({ mpifR: e.target.value === '' ? null : Number(e.target.value) })}>
              <option value="">Choose</option>
              {RELEASE_OPTIONS.map((opt) => (
                <option key={opt.label} value={opt.value}>{opt.label} ({opt.value})</option>
              ))}
            </select>
          </div>
          <div className="stack">
            <label>Confinement <Hint text="How well the work is enclosed. Open bench is 100. A glovebox is 0.01." /></label>
            <select value={task.mpifC || ''} onChange={(e) => set({ mpifC: Number(e.target.value) })}>
              <option value="">Choose</option>
              {CONFINEMENT_OPTIONS.map((opt) => (
                <option key={opt.label} value={opt.value}>{opt.label}{opt.value === -1 ? '' : ` (${opt.value})`}</option>
              ))}
            </select>
          </div>
          {task.mpifC === -1 && (
            <div className="stack">
              <label>Custom confinement</label>
              <input className="num" value={task.mpifCCustom ?? ''} onChange={(e) => set({ mpifCCustom: Number(e.target.value) || null })} />
            </div>
          )}
          <div className="stack">
            <label>Dispersibility</label>
            <select value={task.mpifD || ''} onChange={(e) => set({ mpifD: Number(e.target.value) })}>
              <option value="">Choose</option>
              <option value={1}>Ordinary (1)</option>
              <option value={10}>Extra dusty (10)</option>
            </select>
          </div>
          <div className="stack">
            <label>Special form <Hint text="Sealed special-form sources use 0.1. Everything else is 1." /></label>
            <select value={task.mpifS || ''} onChange={(e) => set({ mpifS: Number(e.target.value) })}>
              <option value="">Choose</option>
              <option value={1}>Normal (1)</option>
              <option value={0.1}>Special form (0.1)</option>
            </select>
          </div>
          <div className="stack">
            <label>Uncertainty <Hint text="A whole number from 1 to 10. Higher means you are less sure of the source term." /></label>
            <select value={task.mpifU || ''} onChange={(e) => set({ mpifU: Number(e.target.value) })}>
              <option value="">Choose</option>
              {Array.from({ length: 10 }, (_, i) => i + 1).map((n) => (
                <option key={n} value={n}>{n}</option>
              ))}
            </select>
          </div>
        </div>
        <p className="quiet">mPIF {totals.mPIF > 0 ? totals.mPIF.toExponential(2) : 'is not set yet'}</p>
      </details>

      <section className="card">
        <h3>External dose rate</h3>
        <p className="lede">Whole-body rate at the work position, before any respirator time penalty.</p>
        <div className="stack">
          <label>Dose rate <span className="unit">mrem/hr</span></label>
          <input className="num" inputMode="decimal" value={task.doseRate || ''} onChange={(e) => set({ doseRate: Math.max(0, Number(e.target.value) || 0) })} />
        </div>
      </section>

      <details className="fold" open={task.pfe !== 1 || task.pfr !== 1}>
        <summary>
          Protection
          <Hint text="Engineering controls (PFE) and the respirator assigned protection factor (PFR) divide the airborne dose. A respirator also adds a 15% time penalty." />
        </summary>
        <div className="grid-2">
          <div className="stack">
            <label>Engineering (PFE)</label>
            <select value={task.pfe} onChange={(e) => set({ pfe: Number(e.target.value) })}>
              <option value={1}>None (1)</option>
              <option value={1000}>Type I hood (1,000)</option>
              <option value={100000}>Type II (100,000)</option>
            </select>
          </div>
          <div className="stack">
            <label>Respirator (PFR) <Hint text="Assigned protection factor. None is 1, an air-purifying respirator is 50, and a powered air-purifying respirator is 1,000." /></label>
            <select value={[1, 50, 1000].includes(task.pfr) ? task.pfr : ''} onChange={(e) => set({ pfr: Number(e.target.value) })}>
              {![1, 50, 1000].includes(task.pfr) && <option value="">Imported {task.pfr}</option>}
              <option value={1}>None (1)</option>
              <option value={50}>APR (50)</option>
              <option value={1000}>PAPR (1,000)</option>
            </select>
          </div>
        </div>
        {task.mpifC > 0 && task.mpifC <= 0.1 && task.pfe === 1 && (
          <div className="notice warn" style={{ marginTop: 10 }}>This work is well enclosed, but no engineering control is selected.</div>
        )}
        {![1, 50, 1000].includes(task.pfr) && (
          <div className="notice warn" style={{ marginTop: 10 }}>Imported respirator factor {task.pfr} is still used in the dose.</div>
        )}
      </details>

      <details className="fold" open={task.extremities.length > 0}>
        <summary>
          Hands and skin
          <Hint text="Enter a contact dose rate and time. A ring is indicated at 500 mrem. ALARA review for the extremity starts at 5,000 mrem." />
        </summary>
        {task.extremities.map((entry, i) => (
          <div className="nuclide-row" key={i}>
            <input
              list="nuclide-options"
              placeholder="Nuclide"
              value={entry.nuclide ?? ''}
              onChange={(e) => {
                const extremities = task.extremities.slice();
                extremities[i] = { ...entry, nuclide: e.target.value };
                set({ extremities });
              }}
            />
            <input className="num" placeholder="mrem/hr" value={entry.doseRate || ''} onChange={(e) => {
              const extremities = task.extremities.slice();
              extremities[i] = { ...entry, doseRate: Number(e.target.value) || 0 };
              set({ extremities });
            }} />
            <input className="num" placeholder="hours" value={entry.time || ''} onChange={(e) => {
              const extremities = task.extremities.slice();
              extremities[i] = { ...entry, time: Number(e.target.value) || 0 };
              set({ extremities });
            }} />
            <button className="btn" onClick={() => set({ extremities: task.extremities.filter((_, idx) => idx !== i) })}>Remove</button>
          </div>
        ))}
        <button className="btn" onClick={() => set({ extremities: [...task.extremities, emptyExtremity()] })}>Add entry</button>
        {totals.individualExtremity >= EXTREMITY_DOSIMETRY_THRESHOLD_MREM && (
          <div className="notice warn" style={{ marginTop: 10 }}>Extremity dose is at least 500 mrem. A ring dosimeter is indicated.</div>
        )}
      </details>
      <datalist id="nuclide-options">
        {NUCLIDE_NAMES.map((name) => (
          <option key={name} value={name} />
        ))}
      </datalist>
    </>
  );
}

function SummaryView({
  estimate,
  triggers,
  reasons,
  justifications,
  onToggle,
}: {
  estimate: EstimateFile;
  triggers: Record<string, boolean>;
  reasons: Record<string, string>;
  justifications: Record<string, string>;
  onToggle: (key: string, next: boolean) => void;
}) {
  if (estimate.tasks.length === 0) {
    return (
      <div className="empty">
        <h3>Start with one task</h3>
        <p>Add the work on the left. The dose updates as you type.</p>
      </div>
    );
  }
  return (
    <>
      <section className="card">
        <h3>All tasks</h3>
        <table className="table">
          <thead>
            <tr><th>Task</th><th>Person-hr</th><th>TEDE</th><th>Collective</th></tr>
          </thead>
          <tbody>
            {estimate.tasks.map((task, i) => {
              const tot = calculateTaskTotals(task);
              return (
                <tr key={i}>
                  <td>{task.title || `Task ${i + 1}`}</td>
                  <td className="num">{formatNumber(tot.personHours)}</td>
                  <td className="num">{formatDose(tot.individualEffective)}</td>
                  <td className="num">{formatDose(tot.collectiveEffective)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>
      <TriggerList title="Air sampling" keys={['sampling1', 'sampling2', 'sampling3', 'sampling4', 'sampling5', 'camsRequired']} triggers={triggers} reasons={reasons} justifications={justifications} onToggle={onToggle} />
      <TriggerList title="ALARA review" keys={['alara1', 'alara2', 'alara3', 'alara4', 'alara5', 'alara6', 'alara7', 'alara8']} triggers={triggers} reasons={reasons} justifications={justifications} onToggle={onToggle} />
    </>
  );
}

function TriggerList({
  title,
  keys,
  triggers,
  reasons,
  justifications,
  onToggle,
}: {
  title: string;
  keys: string[];
  triggers: Record<string, boolean>;
  reasons: Record<string, string>;
  justifications: Record<string, string>;
  onToggle: (key: string, next: boolean) => void;
}) {
  return (
    <details className="fold" open={keys.some((key) => triggers[key])}>
      <summary>{title}</summary>
      {keys.map((key) => (
        <label className="check" key={key}>
          <input type="checkbox" checked={Boolean(triggers[key])} onChange={(e) => onToggle(key, e.target.checked)} />
          <span>
            <strong>{TRIGGER_LABELS[key]}</strong>
            {reasons[key] && <small>{reasons[key]}</small>}
            {justifications[key] && <small>Override: {justifications[key]}</small>}
            {(MANUAL_TRIGGER_KEYS as readonly string[]).includes(key) && <small>You decide this one.</small>}
          </span>
        </label>
      ))}
    </details>
  );
}

function ContainmentView({
  state,
  onChange,
}: {
  state: ContainmentState;
  onChange: (state: ContainmentState) => void;
}) {
  const confinement = CONFINEMENT_TYPES.find((c) => c.name === state.selectedConfinement) ?? CONFINEMENT_TYPES[4];
  const form = PHYSICAL_FORM_TYPES.find((f) => f.name === state.selectedForm) ?? PHYSICAL_FORM_TYPES[2];
  const release = PIF_RELEASE_TYPES.find((r) => r.name === state.selectedPifRelease) ?? PIF_RELEASE_TYPES[2];
  const occupancy = OCCUPANCY_TYPES.find((o) => o.name === state.selectedOccupancy) ?? OCCUPANCY_TYPES[1];
  const dispersibility = DISPERSIBILITY_TYPES.find((d) => d.name === state.selectedDispersibility) ?? DISPERSIBILITY_TYPES[0];
  const special = SPECIAL_FORM_TYPES.find((s) => s.name === state.selectedSpecialForm) ?? SPECIAL_FORM_TYPES[0];
  const activity = state.useContaminationInput
    ? activityFromContamination(Number(state.contamination), Number(state.area), state.areaInCm2)
    : Number(state.totalActivity) || null;
  const volume = Number(state.volume);
  const mixing = Number(state.mixing);
  const fa = Number(state.fa);
  const fr = Number(state.fr);
  const uncertainty = Number(state.uncertainty) || 1;
  const pif = computePif({ r: release.value, c: confinement.pifC, d: dispersibility.value, o: occupancy.value, s: special.value, u: uncertainty });
  const result = activity && volume && mixing && fa && fr
    ? computeContainment({
        activity, volume, mixing, fa, fr, uncertainty,
        rows: state.sourceTerm.map((r) => ({ fraction: r.fraction, dac: r.dac })),
        pif,
      })
    : null;
  const fractionSum = state.sourceTerm.reduce((s, r) => s + r.fraction, 0);
  const set = (patch: Partial<ContainmentState>) => onChange({ ...state, ...patch });
  const sof = result?.sumOfFractions ?? 0;
  const containLevel: '' | 'warn' | 'danger' = result?.isSufficient == null ? '' : result.isSufficient ? '' : 'danger';
  const bioFraction = result?.bioassayThreshold ? (activity ?? 0) / result.bioassayThreshold : 0;
  const bioLevel: '' | 'warn' | 'danger' = result?.bioassayRequired ? 'danger' : bioFraction > 0.5 ? 'warn' : '';

  const telemetry = (
    <>
      <div className={`hero ${containLevel}`}>
        <div className="hero-label">Containment</div>
        <div className="hero-value">{result?.sumOfFractions != null ? result.sumOfFractions.toExponential(2) : '—'}</div>
        <div className="hero-unit">sum of fractions</div>
      </div>
      <div className="stat-grid">
        <div className={`stat ${bioLevel}`}>
          <span>Bioassay threshold</span>
          <strong>{result?.bioassayThreshold != null ? result.bioassayThreshold.toExponential(2) : '—'}</strong>
          <span>µCi</span>
        </div>
        <div className="stat">
          <span>PIF</span>
          <strong>{pif.toExponential(2)}</strong>
        </div>
      </div>
      <TriggerBar
        label="Containment sufficiency"
        status={result?.isSufficient == null ? 'Need more inputs' : result.isSufficient ? 'Sufficient' : 'Not sufficient'}
        note="Sufficient when room air stays at or below 2% of a DAC."
        fraction={sof / SUM_OF_FRACTIONS_LIMIT}
        level={containLevel === 'danger' ? 'danger' : sof / SUM_OF_FRACTIONS_LIMIT > 0.5 ? 'warn' : ''}
      />
      <TriggerBar
        label="Bioassay — 2% ALI"
        status={result?.bioassayRequired == null ? 'Need a release path' : result.bioassayRequired ? 'Required' : 'Not required'}
        note="Required when the activity that can be released exceeds 2% of the annual limit on intake."
        fraction={bioFraction}
        level={bioLevel}
      />
      <details className="formula">
        <summary>10 CFR 835 formulas and assumptions</summary>
        <pre>{`Sum of fractions = Σ (activity × fraction × fr × fa × U) / (2000 × volume × mixing × DAC)
Limit = 0.02 (2% of a DAC)
PIF = R × C × D × O × S × U × 1e-6 = ${pif.toExponential(3)}
ALI (µCi) = DAC × 2.4e9 mL
Bioassay threshold = 0.02 / (PIF × Σ fraction/ALI)`}</pre>
      </details>
    </>
  );

  return (
    <div className="containment">
      <main className="main">
        <div className="telemetry-mobile"><div className="telemetry-card">{telemetry}</div></div>
        <section className="card">
          <h3>What is in the room?</h3>
          <p className="lede">Enter the activity directly, or calculate it from a contamination survey.</p>
          <div className="choice-row" style={{ marginBottom: 12 }}>
            <button className={`choice ${!state.useContaminationInput ? 'active' : ''}`} onClick={() => set({ useContaminationInput: false })}>Activity</button>
            <button className={`choice ${state.useContaminationInput ? 'active' : ''}`} onClick={() => set({ useContaminationInput: true })}>From a survey</button>
          </div>
          {state.useContaminationInput ? (
            <div className="grid-2">
              <div className="stack">
                <label>Loose activity <span className="unit">dpm/100 cm²</span></label>
                <input className="num" value={state.contamination} onChange={(e) => set({ contamination: e.target.value })} />
              </div>
              <div className="stack">
                <label>Area <span className="unit">{state.areaInCm2 ? 'cm²' : 'ft²'}</span></label>
                <input className="num" value={state.area} onChange={(e) => set({ area: e.target.value })} />
              </div>
              <div className="choice-row">
                <button className={`choice ${!state.areaInCm2 ? 'active' : ''}`} onClick={() => {
                  if (!state.areaInCm2) return;
                  const entered = Number(state.area);
                  set({ areaInCm2: false, area: entered > 0 ? formatArea(convertArea(entered, false)) : state.area });
                }}>ft²</button>
                <button className={`choice ${state.areaInCm2 ? 'active' : ''}`} onClick={() => {
                  if (state.areaInCm2) return;
                  const entered = Number(state.area);
                  set({ areaInCm2: true, area: entered > 0 ? formatArea(convertArea(entered, true)) : state.area });
                }}>cm²</button>
              </div>
              <p className="quiet">Activity {activity != null ? `${activity.toExponential(3)} µCi` : '—'}</p>
            </div>
          ) : (
            <div className="stack">
              <label>Total activity <span className="unit">µCi</span></label>
              <input className="num" value={state.totalActivity} onChange={(e) => set({ totalActivity: e.target.value })} />
            </div>
          )}
          <div style={{ height: 12 }} />
          {state.sourceTerm.map((row, i) => (
            <div className="nuclide-row" key={i}>
              <input list="nuclide-options" placeholder="Nuclide" value={row.name} onChange={(e) => {
                const sourceTerm = state.sourceTerm.slice();
                sourceTerm[i] = { ...row, name: e.target.value, dac: lookupDac(e.target.value) ?? 0 };
                set({ sourceTerm });
              }} />
              <input className="num" placeholder="Fraction" aria-label="Fraction" value={row.fraction || ''} onChange={(e) => {
                const sourceTerm = state.sourceTerm.slice();
                sourceTerm[i] = { ...row, fraction: Number(e.target.value) || 0 };
                set({ sourceTerm });
              }} />
              <input className="num" readOnly value={row.dac ? formatSci(row.dac) : ''} placeholder="DAC" />
              <button className="btn" onClick={() => set({ sourceTerm: state.sourceTerm.filter((_, idx) => idx !== i) })}>Remove</button>
            </div>
          ))}
          <button className="btn" onClick={() => set({ sourceTerm: [...state.sourceTerm, { name: '', fraction: 0, dac: 0 }] })}>Add nuclide</button>
          {Math.abs(fractionSum - 1) > 0.001 && state.sourceTerm.some((r) => r.fraction > 0) && (
            <div className="notice warn" style={{ marginTop: 10 }}>Fractions add up to {fractionSum.toFixed(2)}. They should add up to 1.</div>
          )}
        </section>

        <details className="fold">
          <summary>Enclosure, room, and release <Hint text="These set how much of the activity can reach the air. Defaults match an open bench with liquid." /></summary>
          <div className="grid-2">
            <div className="stack">
              <label>Enclosure</label>
              <select value={state.selectedConfinement} onChange={(e) => {
                const match = CONFINEMENT_TYPES.find((c) => c.name === e.target.value);
                set({ selectedConfinement: e.target.value, fa: match ? String(match.defaultFa) : state.fa });
              }}>
                {CONFINEMENT_TYPES.map((c) => <option key={c.name}>{c.name}</option>)}
              </select>
            </div>
            <div className="stack">
              <label>Physical form <Hint text="Volatiles release fully. Powders and liquids release less." /></label>
              <select value={state.selectedForm} onChange={(e) => {
                const match = PHYSICAL_FORM_TYPES.find((f) => f.name === e.target.value);
                set({ selectedForm: e.target.value, fr: match ? String(match.defaultFr) : state.fr });
              }}>
                {PHYSICAL_FORM_TYPES.map((f) => <option key={f.name}>{f.name}</option>)}
              </select>
            </div>
            <div className="stack">
              <label>Release fraction (fr) <Hint text="The share of the material that can leave its form." /></label>
              <input className="num" value={state.fr} onChange={(e) => set({ fr: e.target.value })} />
            </div>
            <div className="stack">
              <label>Airborne fraction (fa)</label>
              <input className="num" value={state.fa} onChange={(e) => set({ fa: e.target.value })} />
            </div>
            <div className="stack">
              <label>Room volume <span className="unit">cm³</span></label>
              <input className="num" value={state.volume} onChange={(e) => set({ volume: e.target.value })} />
            </div>
            <div className="stack">
              <label>Mixing</label>
              <input className="num" value={state.mixing} onChange={(e) => set({ mixing: e.target.value })} />
            </div>
            <div className="stack">
              <label>How it gets out</label>
              <select value={state.selectedPifRelease} onChange={(e) => set({ selectedPifRelease: e.target.value })}>
                {PIF_RELEASE_TYPES.map((r) => <option key={r.name}>{r.name}</option>)}
              </select>
            </div>
            <div className="stack">
              <label>How often</label>
              <select value={state.selectedOccupancy} onChange={(e) => set({ selectedOccupancy: e.target.value })}>
                {OCCUPANCY_TYPES.map((o) => <option key={o.name}>{o.name}</option>)}
              </select>
            </div>
            <div className="stack">
              <label>Extra dispersible</label>
              <select value={state.selectedDispersibility} onChange={(e) => set({ selectedDispersibility: e.target.value })}>
                {DISPERSIBILITY_TYPES.map((d) => <option key={d.name}>{d.name}</option>)}
              </select>
            </div>
            <div className="stack">
              <label>Special form</label>
              <select value={state.selectedSpecialForm} onChange={(e) => set({ selectedSpecialForm: e.target.value })}>
                {SPECIAL_FORM_TYPES.map((s) => <option key={s.name}>{s.name}</option>)}
              </select>
            </div>
            <div className="stack">
              <label>Uncertainty</label>
              <input className="num" value={state.uncertainty} onChange={(e) => set({ uncertainty: e.target.value })} />
            </div>
          </div>
          {Number(state.fr) === form.minFr && (
            <div className="stack" style={{ marginTop: 12 }}>
              <label>Why the lowest release fraction</label>
              <textarea value={state.frJustification} onChange={(e) => set({ frJustification: e.target.value })} />
            </div>
          )}
        </details>
        <datalist id="nuclide-options">
          {NUCLIDE_NAMES.map((name) => <option key={name} value={name} />)}
        </datalist>
      </main>
      <aside className="telemetry">{telemetry}</aside>
    </div>
  );
}
