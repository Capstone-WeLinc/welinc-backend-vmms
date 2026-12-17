import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../../../shared/prisma.service';
import type { BmsTripEligibilityDto } from './bms-trip-eligibility.dto';

const TIME_ZONE = 'Asia/Manila';
const POLICY_VERSION = 'number-coding-v3';
// Reviewed against Presidential Proclamations 1006 (2026) and 1427 (2027),
// plus Proclamations 1189 and 1264 (2026 Eid holidays). Refresh this table when
// the Office of the President or MMDA publishes new dates. These are moving
// lunar holidays and one-off official suspensions; recurring holidays are
// calculated below. Add future Eid dates when their proclamations are issued.
const ADDITIONAL_NO_CODING_DATES = new Set([
  // 2026 moving holidays and official Metro Manila suspensions.
  '2026-02-17',
  '2026-03-20',
  '2026-05-27',
  '2026-11-02', // All Souls' Day, Proclamation 1006
  '2026-12-24', // Christmas Eve, Proclamation 1006
  '2026-11-16',
  '2026-11-17',
  '2026-11-18',
  // 2027 Chinese New Year, Proclamation 1427.
  '2027-02-06',
  '2027-11-02', // All Souls' Day, Proclamation 1427
  '2027-12-24', // Christmas Eve, Proclamation 1427
]);
// MMDA suspended coding from noon on Holy Wednesday, 2026-04-01.
const SUSPENSION_FROM_MINUTE = new Map([['2026-04-01', 12 * 60]]);
function easterSunday(year: number): Date {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(Date.UTC(year, month - 1, day));
}

function isRecurringNonWorkingHoliday(date: string): boolean {
  const year = Number(date.slice(0, 4));
  const monthDay = date.slice(5);
  const fixedDates = new Set([
    '01-01', // New Year's Day
    '04-09', // Araw ng Kagitingan
    '05-01', // Labor Day
    '06-12', // Independence Day
    '08-21', // Ninoy Aquino Day
    '11-01', // All Saints' Day
    '11-30', // Bonifacio Day
    '12-08', // Feast of the Immaculate Conception
    '12-25', // Christmas Day
    '12-30', // Rizal Day
    '12-31', // Last Day of the Year
  ]);
  if (fixedDates.has(monthDay)) return true;

  const heroesDay = new Date(Date.UTC(year, 7, 31));
  while (heroesDay.getUTCDay() !== 1)
    heroesDay.setUTCDate(heroesDay.getUTCDate() - 1);
  if (date === heroesDay.toISOString().slice(0, 10)) return true;

  const easter = easterSunday(year);
  return [-3, -2, -1].some((offset) => {
    const holiday = new Date(easter);
    holiday.setUTCDate(holiday.getUTCDate() + offset);
    return date === holiday.toISOString().slice(0, 10);
  });
}

const PLATE_ENDING_BY_WEEKDAY: readonly string[][] = [
  [],
  ['1', '2'],
  ['3', '4'],
  ['5', '6'],
  ['7', '8'],
  ['9', '0'],
  [],
] as const;

type RestrictedWindow = { start: string; end: string; timeZone: string };

export type NumberCodingCalendarException = {
  serviceDate: string | Date;
  scope: 'ALL_ROUTES' | 'MAKATI_ONLY';
  suspendFrom: string | null;
  suspendUntil: string | null;
};

function dateAndTimeToMinute(date: string, time: string): number {
  return (
    Date.parse(`${date}T00:00:00.000Z`) / 60_000 +
    Number(time.slice(0, 2)) * 60 +
    Number(time.slice(3, 5))
  );
}

function dateStringFromMinute(minute: number): string {
  return new Date(Math.floor(minute / 1440) * 86_400_000)
    .toISOString()
    .slice(0, 10);
}

function windowsForDate(
  date: string,
  plateEnding: string,
  routeIncludesMakati: boolean,
): Array<{ startMinute: number; endMinute: number; window: RestrictedWindow }> {
  if (
    ADDITIONAL_NO_CODING_DATES.has(date) ||
    isRecurringNonWorkingHoliday(date)
  )
    return [];
  const weekday = new Date(`${date}T00:00:00.000Z`).getUTCDay();
  if (weekday === 0 || weekday === 6) return [];
  if (
    !routeIncludesMakati &&
    !PLATE_ENDING_BY_WEEKDAY[weekday]?.includes(plateEnding)
  )
    return [];

  const intervals = routeIncludesMakati
    ? [[420, 1140]]
    : [
        [420, 600],
        [1020, 1200],
      ];
  const suspendedFrom = SUSPENSION_FROM_MINUTE.get(date) ?? Infinity;
  return intervals
    .filter(([startMinute]) => startMinute < suspendedFrom)
    .map(([startMinute, endMinute]) => ({
      startMinute,
      endMinute,
      window: {
        start: `${String(Math.floor(startMinute / 60)).padStart(2, '0')}:${String(startMinute % 60).padStart(2, '0')}`,
        end: `${String(Math.floor(endMinute / 60)).padStart(2, '0')}:${String(endMinute % 60).padStart(2, '0')}`,
        timeZone: TIME_ZONE,
      },
    }));
}

export function evaluateTripEligibility(
  plateNumber: string,
  trip: BmsTripEligibilityDto,
  calendarExceptions: readonly NumberCodingCalendarException[] = [],
): {
  eligible: boolean;
  reasonCode: 'NUMBER_CODING' | null;
  restrictedWindow: RestrictedWindow | null;
} {
  const dateTimestamp = Date.parse(`${trip.serviceDate}T00:00:00.000Z`);
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(trip.serviceDate) ||
    !Number.isFinite(dateTimestamp) ||
    new Date(dateTimestamp).toISOString().slice(0, 10) !== trip.serviceDate ||
    !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(trip.dispatchTime) ||
    !Number.isSafeInteger(trip.estimatedDrivingMinutes) ||
    trip.estimatedDrivingMinutes < 1 ||
    trip.estimatedDrivingMinutes > 1440 ||
    typeof trip.routeIncludesMakati !== 'boolean'
  ) {
    throw new BadRequestException(
      'Trip date, time, duration, or route context is invalid.',
    );
  }
  const lastDigit = plateNumber.replace(/\D/g, '').at(-1);
  if (!lastDigit) {
    throw new NotFoundException(
      'The active vehicle plate has no numeric ending.',
    );
  }

  const tripStart = dateAndTimeToMinute(trip.serviceDate, trip.dispatchTime);
  const tripEnd = tripStart + trip.estimatedDrivingMinutes;
  const firstDate = dateStringFromMinute(tripStart);
  const lastDate = dateStringFromMinute(tripEnd - 1);
  const startTimestamp = Date.parse(`${firstDate}T00:00:00.000Z`);
  const endTimestamp = Date.parse(`${lastDate}T00:00:00.000Z`);

  for (
    let timestamp = startTimestamp;
    timestamp <= endTimestamp;
    timestamp += 86_400_000
  ) {
    const date = new Date(timestamp).toISOString().slice(0, 10);
    const exceptions = calendarExceptions.filter((exception) => {
      const exceptionDate =
        exception.serviceDate instanceof Date
          ? exception.serviceDate.toISOString().slice(0, 10)
          : exception.serviceDate;
      return (
        exceptionDate === date &&
        (exception.scope === 'ALL_ROUTES' || trip.routeIncludesMakati)
      );
    });
    for (const restriction of windowsForDate(
      date,
      lastDigit,
      trip.routeIncludesMakati,
    )) {
      const windowStart =
        Date.parse(`${date}T00:00:00.000Z`) / 60_000 + restriction.startMinute;
      const windowEnd =
        Date.parse(`${date}T00:00:00.000Z`) / 60_000 + restriction.endMinute;
      let remaining = [{ start: windowStart, end: windowEnd }];
      for (const exception of exceptions) {
        const suspendStart = exception.suspendFrom
          ? dateAndTimeToMinute(date, exception.suspendFrom)
          : Date.parse(`${date}T00:00:00.000Z`) / 60_000;
        const suspendEnd = exception.suspendUntil
          ? dateAndTimeToMinute(date, exception.suspendUntil)
          : Date.parse(`${date}T00:00:00.000Z`) / 60_000 + 1440;
        remaining = remaining.flatMap((segment) => {
          if (suspendStart >= segment.end || suspendEnd <= segment.start) {
            return [segment];
          }
          const kept: Array<{ start: number; end: number }> = [];
          if (segment.start < suspendStart) {
            kept.push({ start: segment.start, end: suspendStart });
          }
          if (segment.end > suspendEnd) {
            kept.push({ start: suspendEnd, end: segment.end });
          }
          return kept;
        });
      }
      for (const segment of remaining) {
        if (tripStart < segment.end && tripEnd > segment.start) {
          const startMinute = segment.start % 1440;
          const endMinute = segment.end % 1440;
          return {
            eligible: false,
            reasonCode: 'NUMBER_CODING',
            restrictedWindow: {
              start: `${String(Math.floor(startMinute / 60)).padStart(2, '0')}:${String(startMinute % 60).padStart(2, '0')}`,
              end: `${String(Math.floor(endMinute / 60)).padStart(2, '0')}:${String(endMinute % 60).padStart(2, '0')}`,
              timeZone: TIME_ZONE,
            },
          };
        }
      }
    }
  }

  return { eligible: true, reasonCode: null, restrictedWindow: null };
}

@Injectable()
export class BmsTripEligibilityService {
  constructor(private readonly prisma: PrismaService) {}

  async evaluate(vehicleId: string, trip: BmsTripEligibilityDto) {
    const vehicle = await this.prisma.vehicle.findFirst({
      where: { id: vehicleId, isActive: true, deletedAt: null },
      select: { id: true, plateNumber: true },
    });
    if (!vehicle) throw new NotFoundException('Active VMMS vehicle not found.');

    // Validate the trip before constructing date filters for the database read.
    evaluateTripEligibility(vehicle.plateNumber, trip);
    const tripStart = dateAndTimeToMinute(trip.serviceDate, trip.dispatchTime);
    const tripEnd = tripStart + trip.estimatedDrivingMinutes;
    const firstDate = dateStringFromMinute(tripStart);
    const lastDate = dateStringFromMinute(tripEnd - 1);
    const [calendar, state] = await Promise.all([
      this.prisma.numberCodingException.findMany({
        where: {
          status: 'PUBLISHED',
          serviceDate: {
            gte: new Date(`${firstDate}T00:00:00.000Z`),
            lte: new Date(`${lastDate}T00:00:00.000Z`),
          },
        },
        select: {
          serviceDate: true,
          scope: true,
          suspendFrom: true,
          suspendUntil: true,
        },
      }),
      this.prisma.numberCodingCalendarState.findUnique({
        where: { id: 'default' },
        select: { revision: true },
      }),
    ]);
    const revision = state?.revision ?? 0;

    return {
      vehicleId: vehicle.id,
      ...evaluateTripEligibility(vehicle.plateNumber, trip, calendar),
      policyVersion: `${POLICY_VERSION}-r${revision}`,
      evaluatedAt: new Date().toISOString(),
    };
  }
}
