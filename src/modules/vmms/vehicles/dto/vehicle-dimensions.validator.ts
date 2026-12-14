import {
  ValidatorConstraint,
  type ValidatorConstraintInterface,
} from 'class-validator';

const numericMeasurementPattern = /^(?:\d+(?:\.\d+)?|\.\d+)$/;
const feetAndInchesPattern =
  /^(\d+(?:\.\d+)?)\s*['′]\s*(\d+(?:\.\d+)?)\s*(?:"|″)?$/;
const explicitUnitPattern = /^(ft|feet|m|cm|in|inch|inches)$/i;

function normalizeUnit(unit: string): string {
  const normalized = unit.toLowerCase();
  if (normalized === 'feet') return 'ft';
  if (normalized === 'inch' || normalized === 'inches') return 'in';
  return normalized;
}

function parseMeasurement(
  value: string,
  inheritedUnit?: string,
): { unit: string; valid: boolean } | null {
  const normalizedValue = value.trim();
  const feetAndInches = normalizedValue.match(feetAndInchesPattern);
  if (feetAndInches) {
    const feet = Number(feetAndInches[1]);
    const inches = Number(feetAndInches[2]);
    const unit = 'ft';
    return {
      unit,
      valid:
        (!inheritedUnit || normalizeUnit(inheritedUnit) === unit) &&
        inches < 12 &&
        (feet > 0 || inches > 0),
    };
  }

  const explicitUnitMatch = normalizedValue.match(
    /\s+(ft|feet|m|cm|in|inch|inches)$/i,
  );
  const number = explicitUnitMatch
    ? normalizedValue.slice(0, explicitUnitMatch.index).trim()
    : normalizedValue;
  const unit = explicitUnitMatch?.[1] ?? inheritedUnit;
  if (!unit || !explicitUnitPattern.test(unit)) return null;

  return {
    unit: normalizeUnit(unit),
    valid:
      (!inheritedUnit ||
        normalizeUnit(inheritedUnit) === normalizeUnit(unit)) &&
      numericMeasurementPattern.test(number) &&
      Number(number) > 0,
  };
}

/** Validates three positive L x W x H measurements with explicit consistent units. */
export function isValidVehicleDimensions(value: string): boolean {
  const dimensions = value
    .trim()
    .replace(/\.$/, '')
    .split(/[x×]/i)
    .map((part) => part.trim());
  if (dimensions.length !== 3) return false;

  const lastUnit = dimensions[2].match(
    /\s+(ft|feet|m|cm|in|inch|inches)$/i,
  )?.[1];
  const measurements = dimensions.map((dimension) =>
    parseMeasurement(dimension, lastUnit),
  );
  if (measurements.some((measurement) => !measurement || !measurement.valid))
    return false;

  return measurements.every(
    (measurement) => measurement?.unit === measurements[0]?.unit,
  );
}

@ValidatorConstraint({ name: 'isVehicleDimensions', async: false })
export class IsVehicleDimensionsConstraint implements ValidatorConstraintInterface {
  validate(value: unknown): boolean {
    return typeof value === 'string' && isValidVehicleDimensions(value);
  }

  defaultMessage(): string {
    return 'dimensions must contain three positive L x W x H measurements with the same explicit unit (for example, 14 FT x 6 FT x 7 FT)';
  }
}
