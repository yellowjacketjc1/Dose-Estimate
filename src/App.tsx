import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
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
  computeNuclideDose,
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

function levelFor(value: number, warn: number, danger: number): 'ok' | 'warn' | 'danger' {
  if (value > danger) return 'danger';
  if (value > warn) return 'warn';
  return 'ok';
}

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
              New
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
                <SummaryView
                  estimate={estimate}
                  triggers={finalTriggers}
                  reasons={reasons}
                  justifications={estimate.overrideJustifications}
                  onToggle={requestOverride}
                />
              ) : (
                <TaskEditor
                  task={activeTask}
                  totals={activeTotals}
                  compactReadout={<TaskReadout task={activeTask} totals={activeTotals} compact />}
                  onChange={(next) => updateTask(activeIdx, next)}
                  onRemove={() => {
                    updateEstimate((prev) => ({
                      ...prev,
                      tasks: prev.tasks.filter((_, i) => i !== activeIdx),
                    }));
                    setActiveIdx(-1);
                  }}
                />
              )}
            </main>

            <aside className="readout">
              {activeTask && activeTotals ? (
                <TaskReadout task={activeTask} totals={activeTotals} />
              ) : (
                <SummaryReadout estimate={estimate} triggers={triggers} />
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

function TaskEditor({
  task,
  totals,
  compactReadout,
  onChange,
  onRemove,
}: {
  task: TaskData;
  totals: ReturnType<typeof calculateTaskTotals>;
  compactReadout: ReactNode;
  onChange: (task: TaskData) => void;
  onRemove: () => void;
}) {
  const set = (patch: Partial<TaskData>) => onChange({ ...task, ...patch });
  return (
    <>
      <div className="compact-readout">{compactReadout}</div>
      <div className="card">
        <div className="grid-2">
          <div className="stack">
            <label>Task title</label>
            <input value={task.title} onChange={(e) => set({ title: e.target.value })} />
          </div>
          <div className="stack">
            <label>Location</label>
            <input value={task.location} onChange={(e) => set({ location: e.target.value })} />
          </div>
        </div>
        <div style={{ marginTop: 12 }}>
          <button className="btn" onClick={onRemove}>
            Remove task
          </button>
        </div>
      </div>

      <section className="card">
        <h3>Time</h3>
        <div className="grid-3">
          <div className="stack">
            <label>Workers</label>
            <input
              className="num"
              inputMode="numeric"
              value={task.workers}
              onChange={(e) => set({ workers: Math.max(0, Number(e.target.value) || 0) })}
            />
          </div>
          <div className="stack">
            <label>Hours each</label>
            <input
              className="num"
              inputMode="decimal"
              value={task.hours}
              onChange={(e) => set({ hours: Math.max(0, Number(e.target.value) || 0) })}
            />
          </div>
          <div className="stack">
            <label>Person-hours</label>
            <input className="num" readOnly value={formatNumber(totals.personHours)} />
          </div>
        </div>
      </section>

      <section className="card">
        <h3>mPIF</h3>
        <div className="stack">
          <label>Release factor (R)</label>
          <div className="choice-row">
            {RELEASE_OPTIONS.map((opt) => (
              <button
                key={opt.label}
                className={`choice ${task.mpifR === opt.value ? 'active' : ''}`}
                onClick={() => set({ mpifR: opt.value })}
              >
                {opt.label} · {opt.value}
              </button>
            ))}
          </div>
        </div>
        <div className="stack" style={{ marginTop: 10 }}>
          <label>Confinement (C)</label>
          <div className="choice-row">
            {CONFINEMENT_OPTIONS.map((opt) => (
              <button
                key={opt.label}
                className={`choice ${task.mpifC === opt.value ? 'active' : ''}`}
                onClick={() => set({ mpifC: opt.value })}
              >
                {opt.value === -1 ? opt.label : `${opt.label} · ${opt.value}`}
              </button>
            ))}
          </div>
        </div>
        {task.mpifC === -1 && (
          <div className="stack" style={{ marginTop: 10 }}>
            <label>Custom C</label>
            <input
              className="num"
              value={task.mpifCCustom ?? ''}
              onChange={(e) => set({ mpifCCustom: Number(e.target.value) || null })}
            />
          </div>
        )}
        <div className="grid-3" style={{ marginTop: 10 }}>
          <div className="stack">
            <label>Dispersibility (D)</label>
            <select value={task.mpifD || ''} onChange={(e) => set({ mpifD: Number(e.target.value) })}>
              <option value="">Select</option>
              <option value={1}>No added dispersibility (1)</option>
              <option value={10}>Enhanced dispersibility (10)</option>
            </select>
          </div>
          <div className="stack">
            <label>Uncertainty (U)</label>
            <select value={task.mpifU || ''} onChange={(e) => set({ mpifU: Number(e.target.value) })}>
              <option value="">Select</option>
              {Array.from({ length: 10 }, (_, i) => i + 1).map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </div>
          <div className="stack">
            <label>Special form (S)</label>
            <select value={task.mpifS || ''} onChange={(e) => set({ mpifS: Number(e.target.value) })}>
              <option value="">Select</option>
              <option value={0.1}>Special form (0.1)</option>
              <option value={1}>Normal form (1.0)</option>
            </select>
          </div>
        </div>
        <details className="formula">
          <summary>mPIF formula</summary>
          <pre>{`mPIF = 1e-6 × R × C × D × O × S × U
= 1e-6 × ${task.mpifR ?? '—'} × ${task.mpifC === -1 ? task.mpifCCustom ?? '—' : task.mpifC} × ${task.mpifD} × 1 × ${task.mpifS} × ${task.mpifU}
= ${totals.mPIF > 0 ? totals.mPIF.toExponential(3) : 'not set'}`}</pre>
        </details>
      </section>

      <section className="card">
        <h3>External dose</h3>
        <div className="stack">
          <label>Dose rate (mrem/hr)</label>
          <input
            className="num"
            inputMode="decimal"
            value={task.doseRate}
            onChange={(e) => set({ doseRate: Math.max(0, Number(e.target.value) || 0) })}
          />
        </div>
        <details className="formula">
          <summary>External dose formula</summary>
          <pre>{`Collective = dose rate × person-hours × respirator penalty
= ${task.doseRate} × ${totals.personHours} × ${totals.respiratorPenalty}
= ${formatDose(totals.collectiveExternal)} mrem`}</pre>
        </details>
      </section>

      <section className="card">
        <h3>Extremity / skin</h3>
        {task.extremities.map((entry, i) => (
          <div className="extremity-row" key={i}>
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
            <input
              className="num"
              placeholder="mrem/hr"
              value={entry.doseRate}
              onChange={(e) => {
                const extremities = task.extremities.slice();
                extremities[i] = { ...entry, doseRate: Number(e.target.value) || 0 };
                set({ extremities });
              }}
            />
            <input
              className="num"
              placeholder="hours"
              value={entry.time}
              onChange={(e) => {
                const extremities = task.extremities.slice();
                extremities[i] = { ...entry, time: Number(e.target.value) || 0 };
                set({ extremities });
              }}
            />
            <button
              className="btn"
              onClick={() => set({ extremities: task.extremities.filter((_, idx) => idx !== i) })}
            >
              Remove
            </button>
          </div>
        ))}
        <button className="btn" onClick={() => set({ extremities: [...task.extremities, emptyExtremity()] })}>
          Add extremity entry
        </button>
        {totals.individualExtremity >= EXTREMITY_DOSIMETRY_THRESHOLD_MREM && (
          <div className="notice warn" style={{ marginTop: 10 }}>
            Individual extremity dose is at or above {EXTREMITY_DOSIMETRY_THRESHOLD_MREM} mrem. Ring dosimetry is
            indicated.
          </div>
        )}
      </section>

      <section className="card">
        <h3>Protection factors</h3>
        <div className="grid-2">
          <div className="stack">
            <label>Engineering (PFE)</label>
            <div className="choice-row">
              {[
                [1, 'None'],
                [1000, 'Type I'],
                [100000, 'Type II'],
              ].map(([value, label]) => (
                <button
                  key={String(value)}
                  className={`choice ${task.pfe === value ? 'active' : ''}`}
                  onClick={() => set({ pfe: Number(value) })}
                >
                  {label} · {value}
                </button>
              ))}
            </div>
          </div>
          <div className="stack">
            <label>Respiratory (PFR)</label>
            <div className="choice-row">
              {[
                [1, 'None'],
                [50, 'APR'],
                [1000, 'PAPR'],
              ].map(([value, label]) => (
                <button
                  key={String(value)}
                  className={`choice ${task.pfr === value ? 'active' : ''}`}
                  onClick={() => set({ pfr: Number(value) })}
                >
                  {label} · {value}
                </button>
              ))}
            </div>
          </div>
        </div>
        {task.mpifC > 0 && task.mpifC <= 0.1 && task.pfe === 1 && (
          <div className="notice warn" style={{ marginTop: 10 }}>
            High confinement is selected, but engineering controls are set to none.
          </div>
        )}
        {![1, 1000, 100000].includes(task.pfe) && (
          <div className="notice warn" style={{ marginTop: 10 }}>
            Imported PFE {task.pfe} is outside the standard 1 / 1,000 / 100,000 choices and is still used in the dose math.
          </div>
        )}
        {![1, 50, 1000].includes(task.pfr) && (
          <div className="notice warn" style={{ marginTop: 10 }}>
            Imported PFR {task.pfr} is outside the standard 1 / 50 / 1,000 choices and is still used in the dose math.
          </div>
        )}
      </section>

      <section className="card">
        <h3>Internal dose</h3>
        {task.nuclides.map((n, i) => {
          const res = computeNuclideDose(n, task);
          return (
            <div key={i}>
              <div className="nuclide-row">
                <input
                  list="nuclide-options"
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
                  placeholder="dpm/100 cm²"
                  value={n.contam}
                  onChange={(e) => {
                    const nuclides = task.nuclides.slice();
                    nuclides[i] = { ...n, contam: Number(e.target.value) || 0 };
                    set({ nuclides });
                  }}
                />
                {n.name === 'Other' ? (
                  <input
                    className="num"
                    placeholder="Custom DAC"
                    value={n.customDAC ?? ''}
                    onChange={(e) => {
                      const nuclides = task.nuclides.slice();
                      nuclides[i] = { ...n, customDAC: Number(e.target.value) || null };
                      set({ nuclides });
                    }}
                  />
                ) : (
                  <input className="num" readOnly value={n.name ? formatSci(getDAC(n)) : '—'} />
                )}
                <button
                  className="btn"
                  onClick={() => set({ nuclides: task.nuclides.filter((_, idx) => idx !== i) })}
                >
                  Remove
                </button>
              </div>
              {n.name && (
                <div className="notice" style={{ marginBottom: 8 }}>
                  Air {formatSci(res.airConc)} µCi/mL · DAC fraction {formatSci(res.dacFractionEngOnly)} ·{' '}
                  {formatDose(res.individual)} mrem/person
                </div>
              )}
            </div>
          );
        })}
        <button className="btn" onClick={() => set({ nuclides: [...task.nuclides, emptyNuclide()] })}>
          Add nuclide
        </button>
        <details className="formula">
          <summary>Internal dose formula</summary>
          <pre>{`C_air = (contam/100) × mPIF × (1/100) × (1/2.22e6)
DAC-frac_eng = C_air / (DAC × PFE)
Collective = DAC-frac_eng × (person-hours/2000) × 5000 / PFR
Then × 1.15 if a respirator is prescribed.`}</pre>
        </details>
      </section>
      <datalist id="nuclide-options">
        {NUCLIDE_NAMES.map((name) => (
          <option key={name} value={name} />
        ))}
      </datalist>
    </>
  );
}

function TaskReadout({
  task,
  totals,
  compact = false,
}: {
  task: TaskData;
  totals: ReturnType<typeof calculateTaskTotals>;
  compact?: boolean;
}) {
  const indiv = totals.individualEffective;
  const dacHrs = totals.totalDacFractionWithResp * task.hours;
  return (
    <>
      {!compact && <div className="section-kicker">Live readout</div>}
      <Metric label="Individual effective" value={formatDose(indiv)} unit="mrem" level={levelFor(indiv, 250, 500)} pct={indiv / 500} />
      <Metric
        label="Collective effective"
        value={formatDose(totals.collectiveEffective)}
        unit="person-mrem"
        level={levelFor(totals.collectiveEffective, 400, 750)}
        pct={totals.collectiveEffective / 750}
      />
      <Metric
        label="DAC-hours (protected)"
        value={formatNumber(dacHrs)}
        unit="DAC-hr"
        level={levelFor(dacHrs, 40, 200)}
        pct={dacHrs / 40}
      />
      {compact ? null : (
        <>
          <Metric label="mPIF" value={totals.mPIF > 0 ? totals.mPIF.toExponential(2) : '—'} />
          <Metric label="Internal individual" value={formatDose(task.workers ? totals.collectiveInternal / task.workers : 0)} unit="mrem" />
          <Metric label="External individual" value={formatDose(task.workers ? totals.collectiveExternal / task.workers : 0)} unit="mrem" />
          <Metric
            label="Extremity individual"
            value={formatDose(totals.individualExtremity)}
            unit="mrem"
            level={levelFor(totals.individualExtremity, 500, 5000)}
          />
        </>
      )}
    </>
  );
}

function SummaryReadout({
  estimate,
  triggers,
}: {
  estimate: EstimateFile;
  triggers: ReturnType<typeof computeGlobalTriggers>;
}) {
  return (
    <>
      <div className="section-kicker">Estimate totals</div>
      <Metric
        label="Individual effective"
        value={formatDose(triggers.totalIndividualEffectiveDose)}
        unit="mrem"
        level={levelFor(triggers.totalIndividualEffectiveDose, 250, 500)}
        pct={triggers.totalIndividualEffectiveDose / 500}
      />
      <Metric
        label="Collective"
        value={formatDose(triggers.totalCollectiveDose)}
        unit="person-mrem"
        level={levelFor(triggers.totalCollectiveDose, 400, 750)}
        pct={triggers.totalCollectiveDose / 750}
      />
      <Metric
        label="Max DAC-hours"
        value={formatNumber(triggers.maxDacHrsWithResp)}
        unit="DAC-hr"
        level={levelFor(triggers.maxDacHrsWithResp, 40, 200)}
      />
      <div className={`notice ${triggers.alaraReview ? 'warn' : 'ok'}`} style={{ marginTop: 12 }}>
        ALARA review {triggers.alaraReview ? 'required' : 'not indicated'}
      </div>
      <div className={`notice ${triggers.airSampling ? 'warn' : 'ok'}`} style={{ marginTop: 8 }}>
        Air sampling {triggers.airSampling ? 'required' : 'not indicated'}
      </div>
      <p style={{ color: 'var(--ink-3)', fontSize: 12 }}>
        {estimate.tasks.length} {estimate.tasks.length === 1 ? 'task' : 'tasks'} in this estimate.
      </p>
    </>
  );
}

function Metric({
  label,
  value,
  unit,
  level,
  pct,
}: {
  label: string;
  value: string;
  unit?: string;
  level?: 'ok' | 'warn' | 'danger';
  pct?: number;
}) {
  return (
    <div className={`metric ${level ?? ''}`}>
      <div className="metric-label">{label}</div>
      <div className="metric-value">
        {value}
        {unit ? <span className="metric-unit">{unit}</span> : null}
      </div>
      {pct != null && (
        <div className={`bar ${level ?? ''}`}>
          <span style={{ width: `${Math.min(100, Math.max(0, pct * 100))}%` }} />
        </div>
      )}
    </div>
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
        <h3>No tasks yet</h3>
        <p>Add a task to begin the dose estimate.</p>
      </div>
    );
  }

  return (
    <>
      <div className="card">
        <h3>Task summary</h3>
        <table className="table">
          <thead>
            <tr>
              <th>Task</th>
              <th>Person-hr</th>
              <th>Individual</th>
              <th>Collective</th>
            </tr>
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
      </div>
      <TriggerGroup
        title="Air sampling"
        keys={['sampling1', 'sampling2', 'sampling3', 'sampling4', 'sampling5', 'camsRequired']}
        triggers={triggers}
        reasons={reasons}
        justifications={justifications}
        onToggle={onToggle}
      />
      <TriggerGroup
        title="ALARA review"
        keys={['alara1', 'alara2', 'alara3', 'alara4', 'alara5', 'alara6', 'alara7', 'alara8']}
        triggers={triggers}
        reasons={reasons}
        justifications={justifications}
        onToggle={onToggle}
      />
    </>
  );
}

function TriggerGroup({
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
    <div className="card">
      <h3>{title}</h3>
      {keys.map((key) => (
        <label className={`trigger ${triggers[key] ? 'on' : ''}`} key={key}>
          <input
            type="checkbox"
            checked={Boolean(triggers[key])}
            onChange={(e) => onToggle(key, e.target.checked)}
          />
          <span>
            <strong>{TRIGGER_LABELS[key]}</strong>
            {reasons[key] && <small>{reasons[key]}</small>}
            {justifications[key] && <small> Override: {justifications[key]}</small>}
            {(MANUAL_TRIGGER_KEYS as readonly string[]).includes(key) && <small> Manual trigger</small>}
          </span>
        </label>
      ))}
    </div>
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
  const dispersibility =
    DISPERSIBILITY_TYPES.find((d) => d.name === state.selectedDispersibility) ?? DISPERSIBILITY_TYPES[0];
  const special = SPECIAL_FORM_TYPES.find((s) => s.name === state.selectedSpecialForm) ?? SPECIAL_FORM_TYPES[0];

  const activity = state.useContaminationInput
    ? activityFromContamination(Number(state.contamination), Number(state.area), state.areaInCm2)
    : Number(state.totalActivity) || null;
  const volume = Number(state.volume);
  const mixing = Number(state.mixing);
  const fa = Number(state.fa);
  const fr = Number(state.fr);
  const uncertainty = Number(state.uncertainty) || 1;
  const pif = computePif({
    r: release.value,
    c: confinement.pifC,
    d: dispersibility.value,
    o: occupancy.value,
    s: special.value,
    u: uncertainty,
  });
  const result =
    activity && volume && mixing && fa && fr
      ? computeContainment({
          activity,
          volume,
          mixing,
          fa,
          fr,
          uncertainty,
          rows: state.sourceTerm.map((r) => ({ fraction: r.fraction, dac: r.dac })),
          pif,
        })
      : null;
  const fractionSum = state.sourceTerm.reduce((s, r) => s + r.fraction, 0);
  const faError = fa < confinement.minFa || fa > confinement.maxFa;
  const frError = fr < form.minFr || fr > form.maxFr;

  const set = (patch: Partial<ContainmentState>) => onChange({ ...state, ...patch });

  return (
    <div className="containment">
      <main className="main">
        <div className="compact-readout">
          <Metric label="PIF" value={pif.toExponential(2)} />
          <Metric
            label="Sum of fractions"
            value={result?.sumOfFractions != null ? result.sumOfFractions.toExponential(3) : '—'}
            level={result?.isSufficient == null ? undefined : result.isSufficient ? 'ok' : 'danger'}
          />
          <Metric
            label="Bioassay threshold"
            value={result?.bioassayThreshold != null ? result.bioassayThreshold.toExponential(3) : '—'}
            unit="µCi"
          />
        </div>
        <div className="card">
          <h3>Confinement</h3>
          <div className="choice-row">
            {CONFINEMENT_TYPES.map((c) => (
              <button
                key={c.name}
                className={`choice ${state.selectedConfinement === c.name ? 'active' : ''}`}
                onClick={() => set({ selectedConfinement: c.name, fa: String(c.defaultFa) })}
              >
                {c.name} · C={c.pifC}
              </button>
            ))}
          </div>
        </div>

        <div className="card">
          <h3>Source term and activity</h3>
          <div className="choice-row" style={{ marginBottom: 12 }}>
            <button
              className={`choice ${!state.useContaminationInput ? 'active' : ''}`}
              onClick={() => set({ useContaminationInput: false })}
            >
              Direct activity
            </button>
            <button
              className={`choice ${state.useContaminationInput ? 'active' : ''}`}
              onClick={() => set({ useContaminationInput: true })}
            >
              Contamination
            </button>
          </div>
          {state.useContaminationInput ? (
            <div className="grid-3">
              <div className="stack">
                <label>Contamination (dpm/100 cm²)</label>
                <input className="num" value={state.contamination} onChange={(e) => set({ contamination: e.target.value })} />
              </div>
              <div className="stack">
                <label>Area ({state.areaInCm2 ? 'cm²' : 'ft²'})</label>
                <input className="num" value={state.area} onChange={(e) => set({ area: e.target.value })} />
              </div>
              <div className="stack">
                <label>Area unit</label>
                <div className="choice-row">
                  <button
                    className={`choice ${!state.areaInCm2 ? 'active' : ''}`}
                    onClick={() => {
                      if (!state.areaInCm2) return;
                      const entered = Number(state.area);
                      set({
                        areaInCm2: false,
                        area: entered > 0 ? formatArea(convertArea(entered, false)) : state.area,
                      });
                    }}
                  >
                    ft²
                  </button>
                  <button
                    className={`choice ${state.areaInCm2 ? 'active' : ''}`}
                    onClick={() => {
                      if (state.areaInCm2) return;
                      const entered = Number(state.area);
                      set({
                        areaInCm2: true,
                        area: entered > 0 ? formatArea(convertArea(entered, true)) : state.area,
                      });
                    }}
                  >
                    cm²
                  </button>
                </div>
              </div>
              <div className="notice">Calculated activity: {activity != null ? `${activity.toExponential(3)} µCi` : '—'}</div>
            </div>
          ) : (
            <div className="stack">
              <label>Total activity (µCi)</label>
              <input className="num" value={state.totalActivity} onChange={(e) => set({ totalActivity: e.target.value })} />
            </div>
          )}

          {state.sourceTerm.map((row, i) => (
            <div className="nuclide-row" key={i} style={{ marginTop: 8 }}>
              <input
                list="nuclide-options"
                placeholder="Nuclide"
                value={row.name}
                onChange={(e) => {
                  const sourceTerm = state.sourceTerm.slice();
                  const name = e.target.value;
                  sourceTerm[i] = { ...row, name, dac: lookupDac(name) ?? 0 };
                  set({ sourceTerm });
                }}
              />
              <input
                className="num"
                placeholder="Fraction"
                value={row.fraction}
                onChange={(e) => {
                  const sourceTerm = state.sourceTerm.slice();
                  sourceTerm[i] = { ...row, fraction: Number(e.target.value) || 0 };
                  set({ sourceTerm });
                }}
              />
              <input className="num" readOnly value={row.dac ? formatSci(row.dac) : '—'} />
              <button
                className="btn"
                onClick={() => set({ sourceTerm: state.sourceTerm.filter((_, idx) => idx !== i) })}
              >
                Remove
              </button>
            </div>
          ))}
          <button
            className="btn"
            onClick={() => set({ sourceTerm: [...state.sourceTerm, { name: '', fraction: 0, dac: 0 }] })}
          >
            Add source term row
          </button>
          {Math.abs(fractionSum - 1) > 0.001 && (
            <div className="notice warn" style={{ marginTop: 10 }}>
              Source-term fractions sum to {fractionSum.toFixed(3)}; they should total 1.000.
            </div>
          )}
        </div>

        <div className="card">
          <h3>Release and room</h3>
          <div className="stack">
            <label>Physical form</label>
            <div className="choice-row">
              {PHYSICAL_FORM_TYPES.map((f) => (
                <button
                  key={f.name}
                  className={`choice ${state.selectedForm === f.name ? 'active' : ''}`}
                  onClick={() => set({ selectedForm: f.name, fr: String(f.defaultFr) })}
                >
                  {f.name}
                </button>
              ))}
            </div>
          </div>
          <div className="grid-3" style={{ marginTop: 10 }}>
            <div className="stack">
              <label>Volume (cm³)</label>
              <input className="num" value={state.volume} onChange={(e) => set({ volume: e.target.value })} />
            </div>
            <div className="stack">
              <label>Mixing factor</label>
              <input className="num" value={state.mixing} onChange={(e) => set({ mixing: e.target.value })} />
            </div>
            <div className="stack">
              <label>Uncertainty</label>
              <input className="num" value={state.uncertainty} onChange={(e) => set({ uncertainty: e.target.value })} />
            </div>
            <div className="stack">
              <label>Airborne release fraction fa</label>
              <input className="num" value={state.fa} onChange={(e) => set({ fa: e.target.value })} />
            </div>
            <div className="stack">
              <label>Release fraction fr</label>
              <input className="num" value={state.fr} onChange={(e) => set({ fr: e.target.value })} />
            </div>
          </div>
          {faError && <div className="notice warn" style={{ marginTop: 10 }}>fa is outside the range for this confinement.</div>}
          {frError && <div className="notice warn" style={{ marginTop: 10 }}>fr is outside the range for this physical form.</div>}
          {Number(state.fr) === form.minFr && (
            <div className="stack" style={{ marginTop: 10 }}>
              <label>Justification for minimum release fraction</label>
              <textarea
                rows={3}
                value={state.frJustification}
                onChange={(e) => set({ frJustification: e.target.value })}
              />
            </div>
          )}
        </div>

        <div className="card">
          <h3>PIF factors</h3>
          <div className="stack">
            <label>Release type (R)</label>
            <div className="choice-row">
              {PIF_RELEASE_TYPES.map((r) => (
                <button
                  key={r.name}
                  className={`choice ${state.selectedPifRelease === r.name ? 'active' : ''}`}
                  onClick={() => set({ selectedPifRelease: r.name })}
                >
                  {r.name} · {r.value}
                </button>
              ))}
            </div>
          </div>
          <div className="grid-3" style={{ marginTop: 10 }}>
            <div className="stack">
              <label>Occupancy (O)</label>
              <select value={state.selectedOccupancy} onChange={(e) => set({ selectedOccupancy: e.target.value })}>
                {OCCUPANCY_TYPES.map((o) => (
                  <option key={o.name}>{o.name}</option>
                ))}
              </select>
            </div>
            <div className="stack">
              <label>Dispersibility (D)</label>
              <select
                value={state.selectedDispersibility}
                onChange={(e) => set({ selectedDispersibility: e.target.value })}
              >
                {DISPERSIBILITY_TYPES.map((d) => (
                  <option key={d.name}>{d.name}</option>
                ))}
              </select>
            </div>
            <div className="stack">
              <label>Special form (S)</label>
              <select value={state.selectedSpecialForm} onChange={(e) => set({ selectedSpecialForm: e.target.value })}>
                {SPECIAL_FORM_TYPES.map((s) => (
                  <option key={s.name}>{s.name}</option>
                ))}
              </select>
            </div>
          </div>
          <details className="formula">
            <summary>Containment and bioassay formulas</summary>
            <pre>{`SOF = Σ (activity × fraction × fr × fa × U) / (2000 × volume × mixing × DAC)
Containment is sufficient when SOF ≤ ${SUM_OF_FRACTIONS_LIMIT}.
PIF = R × C × D × O × S × U × 1e-6
Bioassay threshold = 0.02 / (PIF × Σ fraction/ALI)
ALI = DAC × 2.4e9 mL`}</pre>
          </details>
        </div>
        <datalist id="nuclide-options">
          {NUCLIDE_NAMES.map((name) => (
            <option key={name} value={name} />
          ))}
        </datalist>
      </main>
      <aside className="readout">
        <div className="section-kicker">Containment readout</div>
        <Metric label="PIF" value={pif.toExponential(2)} />
        <Metric
          label="Sum of fractions"
          value={result?.sumOfFractions != null ? result.sumOfFractions.toExponential(3) : '—'}
          level={
            result?.isSufficient == null ? undefined : result.isSufficient ? 'ok' : 'danger'
          }
          pct={result?.sumOfFractions != null ? result.sumOfFractions / SUM_OF_FRACTIONS_LIMIT : undefined}
        />
        <div className={`notice ${result?.isSufficient == null ? '' : result.isSufficient ? 'ok' : 'danger'}`}>
          {result?.isSufficient == null
            ? 'Containment not evaluable yet'
            : result.isSufficient
              ? 'Containment is sufficient'
              : 'Containment is not sufficient'}
        </div>
        <Metric
          label="Bioassay threshold"
          value={result?.bioassayThreshold != null ? result.bioassayThreshold.toExponential(3) : '—'}
          unit="µCi"
        />
        <div
          className={`notice ${
            result?.bioassayRequired == null ? '' : result.bioassayRequired ? 'warn' : 'ok'
          }`}
          style={{ marginTop: 8 }}
        >
          {result?.bioassayRequired == null
            ? 'Bioassay not evaluable yet'
            : result.bioassayRequired
              ? 'Bioassay required'
              : 'Bioassay not required'}
        </div>
      </aside>
    </div>
  );
}
