export const DAILY_WIRD_POOL_POINTS = 30;

export type NormalizedWirdGrade = '10' | '9' | '8' | '7' | 'إعادة';

export interface ParsedWirdGrade {
  normalized: NormalizedWirdGrade;
  numericScore: number;
  isRepeat: boolean;
}

export interface EvaluatedWirdItem {
  wirdId: number;
  grade: NormalizedWirdGrade;
  numericScore: number;
  isRepeat: boolean;
  unitPointsRaw: number;
  unitPoints: number;
  rawPoints: number;
  points: number;
}

export interface EvaluatedWirdSession {
  totalWirdsInSession: number;
  unitPointsRaw: number;
  unitPoints: number;
  items: EvaluatedWirdItem[];
  totalRawPoints: number;
  totalPoints: number;
}

export function roundToOneDecimal(value: number): number {
  if (!Number.isFinite(value)) return 0;
  const rounded = Math.round((value + Number.EPSILON) * 10) / 10;
  return Object.is(rounded, -0) || rounded === 0 ? 0 : rounded;
}

export function formatPointsSigned(value: number): string {
  const rounded = roundToOneDecimal(value);
  if (rounded > 0) return `+${rounded}`;
  return String(rounded);
}

export function normalizeWirdGrade(rawGrade: unknown): ParsedWirdGrade | null {
  if (rawGrade === null || rawGrade === undefined) return null;
  const str = String(rawGrade).trim();
  if (!str) return null;

  if (str === 'repeat' || str === 'إعادة' || str === 'اعادة' || str === '<7') {
    return {
      normalized: 'إعادة',
      numericScore: 0,
      isRepeat: true,
    };
  }

  const num = Number(str);
  if (!Number.isFinite(num)) return null;

  if (num === 10) return { normalized: '10', numericScore: 10, isRepeat: false };
  if (num === 9) return { normalized: '9', numericScore: 9, isRepeat: false };
  if (num === 8) return { normalized: '8', numericScore: 8, isRepeat: false };
  if (num === 7) return { normalized: '7', numericScore: 7, isRepeat: false };

  if (num >= 0 && num < 7) {
    return {
      normalized: 'إعادة',
      numericScore: Math.max(0, Math.trunc(num)),
      isRepeat: true,
    };
  }

  return null;
}

export function calculateWirdMultiplier(parsed: ParsedWirdGrade): number {
  if (parsed.isRepeat || parsed.numericScore < 7) return -1;
  if (parsed.numericScore === 10) return 1;
  if (parsed.numericScore === 9) return 2 / 3;
  if (parsed.numericScore === 8) return 1 / 3;
  if (parsed.numericScore === 7) return 0;
  return -1;
}

export function evaluateWirdSession(
  inputs: Array<{ wirdId: number; grade: unknown }>,
  totalWirdsInSession: number
): EvaluatedWirdSession {
  const n = Math.max(1, Math.trunc(totalWirdsInSession) || inputs.length || 1);
  const unitPointsRaw = DAILY_WIRD_POOL_POINTS / n;
  const unitPoints = roundToOneDecimal(unitPointsRaw);

  const items: EvaluatedWirdItem[] = [];
  let totalRawPoints = 0;

  for (const input of inputs) {
    const parsed = normalizeWirdGrade(input.grade);
    if (!parsed) {
      throw new Error('الدرجة غير صالحة. اختر: 10 أو 9 أو 8 أو 7 أو إعادة (أو أقل من 7).');
    }
    const mult = calculateWirdMultiplier(parsed);
    const rawPoints = unitPointsRaw * mult;
    const points = roundToOneDecimal(rawPoints);
    totalRawPoints += rawPoints;
    items.push({
      wirdId: input.wirdId,
      grade: parsed.normalized,
      numericScore: parsed.numericScore,
      isRepeat: parsed.isRepeat,
      unitPointsRaw,
      unitPoints,
      rawPoints,
      points,
    });
  }

  return {
    totalWirdsInSession: n,
    unitPointsRaw,
    unitPoints,
    items,
    totalRawPoints,
    totalPoints: roundToOneDecimal(totalRawPoints),
  };
}

export interface SessionWirdLike {
  id: number;
  status: string;
  target_date: string;
  parent_wird_id?: number | null;
  graded_at?: string | null;
  session_wird_count?: number | null;
}

export function partitionStudentWirds<T extends SessionWirdLike>(
  wirds: T[],
  todayCairo: string,
  explicitlySelectedIds?: Set<number>
): {
  currentSessionPending: T[];
  nextSessionPending: T[];
  sessionTotalWirds: number;
} {
  const gradedTodayIds = new Set<number>();
  for (const w of wirds) {
    if (w.status === 'graded' && w.graded_at && w.graded_at.slice(0, 10) === todayCairo) {
      gradedTodayIds.add(w.id);
    }
  }

  const allPending = wirds.filter((w) => w.status === 'pending');
  const currentSessionPending: T[] = [];
  const nextSessionPending: T[] = [];

  for (const w of allPending) {
    const isExplicit = explicitlySelectedIds?.has(w.id) ?? false;
    const isCreatedFromTodaysGraded = Boolean(w.parent_wird_id && gradedTodayIds.has(w.parent_wird_id));
    if (!isExplicit && isCreatedFromTodaysGraded) {
      nextSessionPending.push(w);
    } else {
      currentSessionPending.push(w);
    }
  }

  let lockedCount = 0;
  for (const w of currentSessionPending) {
    if (w.session_wird_count && w.session_wird_count > lockedCount) {
      lockedCount = w.session_wird_count;
    }
  }

  const sessionTotalWirds = Math.max(lockedCount, currentSessionPending.length);

  return {
    currentSessionPending,
    nextSessionPending,
    sessionTotalWirds,
  };
}
