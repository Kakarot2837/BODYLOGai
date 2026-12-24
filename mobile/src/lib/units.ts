import type { UnitSystem } from '@/types/database';

const KG_PER_LB = 0.45359237;
const CM_PER_INCH = 2.54;

export function lbsToKg(lbs: number): number {
  return Number((lbs * KG_PER_LB).toFixed(2));
}

export function kgToLbs(kg: number): number {
  return Number((kg / KG_PER_LB).toFixed(1));
}

export function inchesToCm(inches: number): number {
  return Number((inches * CM_PER_INCH).toFixed(2));
}

export function cmToInches(cm: number): number {
  return Number((cm / CM_PER_INCH).toFixed(1));
}

export function ftInToCm(feet: number, inches: number): number {
  return inchesToCm(feet * 12 + inches);
}

export function cmToFtIn(cm: number): { feet: number; inches: number } {
  const totalInches = cm / CM_PER_INCH;
  const feet = Math.floor(totalInches / 12);
  const inches = Number((totalInches - feet * 12).toFixed(1));
  return { feet, inches };
}

export function formatWeight(weightKg: number, unitSystem: UnitSystem): string {
  if (unitSystem === 'imperial') {
    return `${kgToLbs(weightKg).toFixed(1)} lbs`;
  }
  return `${weightKg.toFixed(1)} kg`;
}

export function formatHeight(heightCm: number, unitSystem: UnitSystem): string {
  if (unitSystem === 'imperial') {
    const { feet, inches } = cmToFtIn(heightCm);
    return `${feet}' ${inches}"`;
  }
  return `${heightCm.toFixed(0)} cm`;
}

export function formatMeasurement(cm: number, unitSystem: UnitSystem): string {
  if (unitSystem === 'imperial') {
    return `${cmToInches(cm).toFixed(1)} in`;
  }
  return `${cm.toFixed(1)} cm`;
}

function formatSignedDelta(delta: number, unitLabel: string): string {
  const rounded = Number(delta.toFixed(1));
  if (Object.is(rounded, -0) || rounded === 0) {
    return `0.0 ${unitLabel}`;
  }
  const sign = rounded > 0 ? '+' : '';
  return `${sign}${rounded.toFixed(1)} ${unitLabel}`;
}

export function formatWeightDelta(
  currentKg: number,
  previousKg: number,
  unitSystem: UnitSystem
): string {
  if (unitSystem === 'imperial') {
    return formatSignedDelta(kgToLbs(currentKg) - kgToLbs(previousKg), 'lbs');
  }
  return formatSignedDelta(currentKg - previousKg, 'kg');
}

export function formatMeasurementDelta(
  currentCm: number,
  previousCm: number,
  unitSystem: UnitSystem
): string {
  if (unitSystem === 'imperial') {
    return formatSignedDelta(cmToInches(currentCm) - cmToInches(previousCm), 'in');
  }
  return formatSignedDelta(currentCm - previousCm, 'cm');
}

export function parseWeightInputToKg(
  raw: string,
  unitSystem: UnitSystem
): { ok: true; valueKg: number } | { ok: false; error: string } {
  const parsed = Number.parseFloat(raw.trim());
  if (unitSystem === 'imperial') {
    if (!Number.isFinite(parsed) || parsed < 55 || parsed > 770) {
      return { ok: false, error: 'Enter a valid weight in lbs (55 - 770).' };
    }
    return { ok: true, valueKg: lbsToKg(parsed) };
  }
  if (!Number.isFinite(parsed) || parsed < 25 || parsed > 350) {
    return { ok: false, error: 'Enter a valid weight in kg (25 - 350).' };
  }
  return { ok: true, valueKg: Number(parsed.toFixed(2)) };
}

export function parseMeasurementInputToCm(
  raw: string,
  label: string,
  unitSystem: UnitSystem
): { ok: true; valueCm: number | null } | { ok: false; error: string } {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: true, valueCm: null };
  }
  const parsed = Number.parseFloat(trimmed);
  if (unitSystem === 'imperial') {
    if (!Number.isFinite(parsed) || parsed < 4 || parsed > 120) {
      return { ok: false, error: `Enter a valid ${label} measurement in inches (4 - 120).` };
    }
    return { ok: true, valueCm: inchesToCm(parsed) };
  }
  if (!Number.isFinite(parsed) || parsed < 10 || parsed > 300) {
    return { ok: false, error: `Enter a valid ${label} measurement in cm (10 - 300).` };
  }
  return { ok: true, valueCm: Number(parsed.toFixed(2)) };
}
