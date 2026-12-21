import { describe, expect, it } from 'vitest';
import {
  DEFAULT_ALPHA_DAC,
  DEFAULT_UNLISTED_NOBLE_GAS_LT_2H,
  DEFAULT_UNLISTED_NON_ALPHA_DAC,
  NUCLIDE_TABLE,
  aliFromDac,
} from '../calc/nuclides';
import { DPM_PER_MICROCURIE, MREM_PER_DAC_YEAR, WORKING_HOURS_PER_YEAR } from '../calc/constants';

/** Current 10 CFR 835 Appendix C air-immersion DACs (µCi/mL), eCFR 2026-12-17. */
const APPENDIX_C: Record<string, number> = {
  'Ar-37': 3,
  'Ar-39': 1e-3,
  'Ar-41': 3e-6,
  'Kr-74': 3e-6,
  'Kr-76': 1e-5,
  'Kr-77': 4e-6,
  'Kr-79': 1e-5,
  'Kr-81': 7e-4,
  'Kr-83m': 7e-2,
  'Kr-85': 7e-4,
  'Kr-85m': 2e-5,
  'Kr-87': 4e-6,
  'Kr-88': 1e-6,
  'Xe-120': 1e-5,
  'Xe-121': 2e-6,
  'Xe-122': 8e-5,
  'Xe-123': 6e-6,
  'Xe-125': 1e-5,
  'Xe-127': 1e-5,
  'Xe-129m': 2e-4,
  'Xe-131m': 5e-4,
  'Xe-133': 1e-4,
  'Xe-133m': 1e-4,
  'Xe-135': 1e-5,
  'Xe-135m': 1e-5,
  'Xe-138': 3e-6,
};

/** Spot-check of Appendix A DACs used by the dose engine (µCi/mL). */
const APPENDIX_A_SPOT: Record<string, number> = {
  'H-3': 2e-5,
  'C-14': 9e-7,
  'Co-60': 3e-8,
  'Sr-90': 7e-9,
  'Cs-137': 8e-8,
  'I-131': 1e-8,
  'U-238': 8e-11,
  'Pu-239': 5e-12,
  'Am-241': 5e-12,
  'Po-210': 2e-10,
  'Rn-222': 8e-8,
  'Ni-59': 6e-7,
  'Ni-63': 2e-7,
  'Ni-65': 8e-7,
};

describe('10 CFR 835 Appendix C', () => {
  it('matches every listed air-immersion DAC', () => {
    for (const [name, dac] of Object.entries(APPENDIX_C)) {
      expect(NUCLIDE_TABLE[name]?.dac, name).toBe(dac);
      expect(NUCLIDE_TABLE[name]?.appendix, name).toBe('C');
    }
  });

  it('uses 1e-6 µCi/mL for unlisted noble gases with half-life < 2 h', () => {
    expect(DEFAULT_UNLISTED_NOBLE_GAS_LT_2H).toBe(1e-6);
    expect(NUCLIDE_TABLE.Other_Noble_Gas_lt_2h.dac).toBe(1e-6);
  });
});

describe('10 CFR 835 Appendix A', () => {
  it('matches verified inhalation DAC spot checks', () => {
    for (const [name, dac] of Object.entries(APPENDIX_A_SPOT)) {
      expect(NUCLIDE_TABLE[name]?.dac, name).toBe(dac);
    }
  });

  it('uses the Appendix A unlisted-nuclide defaults', () => {
    expect(DEFAULT_ALPHA_DAC).toBe(2e-13);
    expect(DEFAULT_UNLISTED_NON_ALPHA_DAC).toBe(4e-11);
    expect(NUCLIDE_TABLE.Other.dac).toBe(2e-13);
    expect(NUCLIDE_TABLE['Nd-144'].dac).toBe(2e-13);
    expect(NUCLIDE_TABLE['Po-208'].dac).toBe(2e-13);
    expect(NUCLIDE_TABLE['Po-209'].dac).toBe(2e-13);
  });

  it('derives ALI from DAC × 2.4e9 mL', () => {
    expect(aliFromDac(8e-8)).toBeCloseTo(192, 9);
    expect(aliFromDac(5e-12)).toBeCloseTo(0.012, 12);
  });
});

describe('dose conversion constants', () => {
  it('uses 2.22e6 dpm/µCi, 2,000 h/yr, and 5,000 mrem/DAC-year', () => {
    expect(DPM_PER_MICROCURIE).toBe(2.22e6);
    expect(WORKING_HOURS_PER_YEAR).toBe(2000);
    expect(MREM_PER_DAC_YEAR).toBe(5000);
    expect((WORKING_HOURS_PER_YEAR * MREM_PER_DAC_YEAR) / WORKING_HOURS_PER_YEAR).toBe(5000);
  });
});
