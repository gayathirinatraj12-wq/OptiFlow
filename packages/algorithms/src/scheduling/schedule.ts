/**
 * Route timing (PRD FR-11):
 *   arrival_k      = departure_{k-1} + travel_k
 *   serviceStart_k = max(arrival_k, earliest_k)
 *   departure_k    = serviceStart_k + serviceDuration_k
 * A hard window is violated when serviceStart_k > latest_k; a soft window adds lateness.
 * The vehicle must be back at its depot by shift end. All times are epoch seconds.
 */
export interface ScheduleStop {
  earliest: number;
  latest: number;
  hard: boolean;
  serviceSec: number;
}

export interface ScheduleInput {
  /** Departure time from the depot. */
  startTime: number;
  /** Latest return time to the depot. */
  shiftEnd: number;
  stops: readonly ScheduleStop[];
  /**
   * Travel seconds per leg; length = stops.length + 1.
   * Leg 0 is depot → stop 0, leg k is stop k-1 → stop k, the last leg is the return to depot.
   */
  legSec: readonly number[];
}

export interface StopTiming {
  arrival: number;
  serviceStart: number;
  departure: number;
  waitSec: number;
  lateSec: number;
}

export type ScheduleViolationCode = 'WINDOW' | 'SHIFT' | 'UNREACHABLE';

export interface ScheduleViolation {
  /** Stop position, or -1 for the return-to-depot leg. */
  stop: number;
  code: ScheduleViolationCode;
}

export interface ScheduleResult {
  feasible: boolean;
  timings: StopTiming[];
  endTime: number;
  durationSec: number;
  latenessSec: number;
  waitSec: number;
  violations: ScheduleViolation[];
}

export function computeSchedule(input: ScheduleInput, stopOnFirstViolation = false): ScheduleResult {
  const { stops, legSec } = input;
  if (legSec.length !== stops.length + 1) {
    throw new RangeError('legSec must have exactly one more entry than stops');
  }
  const timings: StopTiming[] = [];
  const violations: ScheduleViolation[] = [];
  let t = input.startTime;
  let lateness = 0;
  let waiting = 0;
  const fail = (v: ScheduleViolation): boolean => {
    violations.push(v);
    return stopOnFirstViolation;
  };

  for (let k = 0; k < stops.length; k++) {
    const leg = legSec[k]!;
    if (!Number.isFinite(leg)) {
      if (fail({ stop: k, code: 'UNREACHABLE' })) break;
    }
    const s = stops[k]!;
    const arrival = t + leg;
    const serviceStart = Math.max(arrival, s.earliest);
    const late = Math.max(0, serviceStart - s.latest);
    const wait = serviceStart - arrival;
    if (late > 0) {
      if (s.hard) {
        if (fail({ stop: k, code: 'WINDOW' })) break;
      } else {
        lateness += late;
      }
    }
    waiting += Number.isFinite(wait) ? wait : 0;
    const departure = serviceStart + s.serviceSec;
    timings.push({ arrival, serviceStart, departure, waitSec: wait, lateSec: late });
    t = departure;
  }

  let endTime = Infinity;
  if (violations.length === 0 || !stopOnFirstViolation) {
    const back = legSec[stops.length]!;
    if (!Number.isFinite(back)) {
      fail({ stop: -1, code: 'UNREACHABLE' });
    } else {
      endTime = t + back;
      if (endTime > input.shiftEnd) fail({ stop: -1, code: 'SHIFT' });
    }
  }
  return {
    feasible: violations.length === 0,
    timings,
    endTime,
    durationSec: endTime - input.startTime,
    latenessSec: lateness,
    waitSec: waiting,
    violations,
  };
}
