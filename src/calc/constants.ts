/** Disintegrations per minute per µCi (3.7e4 Bq/µCi × 60 s/min). */
export const DPM_PER_MICROCURIE = 2.22e6;

/** Working hours per year used for DAC-hour conversions (10 CFR 835). */
export const WORKING_HOURS_PER_YEAR = 2000;

/** Committed effective dose (mrem) from one year at 1 DAC (2,000 DAC-hrs). */
export const MREM_PER_DAC_YEAR = 5000;

/** Respirator work-rate penalty applied when PFR > 1. */
export const RESPIRATOR_TIME_PENALTY = 1.15;

/**
 * Individual extremity/skin dose (mrem) at or above which extremity ring
 * dosimetry is required. Distinct from the 5,000 mrem ALARA extremity review.
 */
export const EXTREMITY_DOSIMETRY_THRESHOLD_MREM = 500;

/** Conservative alpha/spontaneous-fission default DAC (µCi/mL). */
export const DEFAULT_ALPHA_DAC = 2e-13;

/** cm² per ft². */
export const CM2_PER_FT2 = 929.03;

/**
 * Annual Limit on Intake conversion: ALI (µCi) = DAC (µCi/mL) × 2.4e9 mL,
 * the volume of air breathed in a working year (1.2 m³/h × 2,000 h).
 */
export const ALI_AIR_VOLUME_ML = 2.4e9;

/** Sum-of-fractions limit for containment sufficiency and bioassay (2% of ALI). */
export const SUM_OF_FRACTIONS_LIMIT = 0.02;

export const APP_VERSION = '2.0.0';
