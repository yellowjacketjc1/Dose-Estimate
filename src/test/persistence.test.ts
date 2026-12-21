import { describe, expect, it } from 'vitest';
import { parseEstimateFile, serializeEstimate } from '../calc/persistence';
import { emptyTask } from '../calc/doseCalculator';

describe('estimate file persistence', () => {
  it('round-trips a saved assessment', () => {
    const original = {
      projectInfo: {
        workOrder: 'WCD-1',
        date: '2026-12-21',
        description: 'Hood work',
        preparer: 'A. Tech',
      },
      tasks: [
        {
          ...emptyTask(),
          title: 'Task A',
          mpifR: 0.1,
          mpifC: 100,
          mpifD: 1,
          mpifS: 1,
          mpifU: 1,
          nuclides: [{ name: 'Cs-137', contam: 5000, customDAC: null }],
        },
      ],
      triggerOverrides: { alara1: true },
      overrideJustifications: {},
    };
    const parsed = parseEstimateFile(JSON.parse(serializeEstimate(original)));
    expect(parsed.error).toBeNull();
    expect(parsed.file.projectInfo.workOrder).toBe('WCD-1');
    expect(parsed.file.tasks[0].nuclides[0].name).toBe('Cs-137');
    expect(parsed.file.triggerOverrides.alara1).toBe(true);
  });

  it('rejects an unsupported nuclide name', () => {
    const parsed = parseEstimateFile({
      tasks: [{ ...emptyTask(), nuclides: [{ name: 'Not-A-Nuclide', contam: 1 }] }],
    });
    expect(parsed.error).toMatch(/not a supported selection/);
  });
});
