import rawGreetings from "../data/greetings.json";

export type GreetingTimeSlot = "凌晨" | "早" | "上午" | "中" | "下午" | "晚" | "半夜";
export type GreetingSpecialDay =
  | "周末"
  | "法定节假日"
  | "平安夜"
  | "圣诞节"
  | "情人节"
  | "万圣节";
export type GreetingKind = "special" | "daily";

interface GreetingDataShape {
  theme: string;
  version: number;
  daily: Record<GreetingTimeSlot, string[]>;
  special_days: Record<GreetingSpecialDay, string[]>;
}

export const greetingData = rawGreetings as GreetingDataShape;

export interface GreetingPick {
  text: string;
  kind: GreetingKind;
  slot: GreetingTimeSlot;
  specialDay: GreetingSpecialDay | null;
}

export interface GreetingState {
  /** 最近一次显示节日 / 周末（二级）问候语的本地日期 YYYY-MM-DD。 */
  lastSpecialShownDate: string | null;
}

const STORAGE_KEY = "leafnote.greetings.v1";

/** 已知年份的中国法定节假日放假区间（含调休连休），以及调休上班的周末。 */
const STATUTORY_HOLIDAY_RANGES: Record<number, Array<[string, string]>> = {
  2024: [
    ["2024-01-01", "2024-01-01"],
    ["2024-02-10", "2024-02-17"],
    ["2024-04-04", "2024-04-06"],
    ["2024-05-01", "2024-05-05"],
    ["2024-06-08", "2024-06-10"],
    ["2024-09-15", "2024-09-17"],
    ["2024-10-01", "2024-10-07"],
  ],
  2025: [
    ["2025-01-01", "2025-01-01"],
    ["2025-01-28", "2025-02-04"],
    ["2025-04-04", "2025-04-06"],
    ["2025-05-01", "2025-05-05"],
    ["2025-05-31", "2025-06-02"],
    ["2025-10-01", "2025-10-08"],
  ],
  2026: [
    ["2026-01-01", "2026-01-03"],
    ["2026-02-15", "2026-02-23"],
    ["2026-04-04", "2026-04-06"],
    ["2026-05-01", "2026-05-05"],
    ["2026-06-19", "2026-06-21"],
    ["2026-09-25", "2026-09-27"],
    ["2026-10-01", "2026-10-07"],
  ],
  2027: [
    ["2027-01-01", "2027-01-03"],
    ["2027-02-05", "2027-02-13"],
    ["2027-04-03", "2027-04-05"],
    ["2027-05-01", "2027-05-05"],
    ["2027-06-09", "2027-06-09"],
    ["2027-09-15", "2027-09-15"],
    ["2027-10-01", "2027-10-07"],
  ],
};

const MAKEUP_WORKDAYS = new Set([
  // 2024
  "2024-02-04", "2024-02-18", "2024-04-07", "2024-04-28", "2024-05-11",
  "2024-09-14", "2024-09-29", "2024-10-12",
  // 2025
  "2025-01-26", "2025-02-08", "2025-04-27", "2025-09-28", "2025-10-11",
  // 2026
  "2026-01-04", "2026-02-14", "2026-02-28", "2026-05-09", "2026-09-20", "2026-10-10",
  // 2027
  "2027-01-31", "2027-02-14", "2027-05-08", "2027-09-26", "2027-10-09",
]);

/** 表外年份的农历节日兜底日期（公历 [月, 日]）。 */
const LUNAR_FESTIVALS_FALLBACK: Record<
  number,
  { spring: [number, number]; dragonBoat: [number, number]; midAutumn: [number, number] }
> = {
  2028: { spring: [1, 26], dragonBoat: [5, 28], midAutumn: [10, 3] },
  2029: { spring: [2, 13], dragonBoat: [6, 16], midAutumn: [9, 22] },
  2030: { spring: [2, 3], dragonBoat: [6, 5], midAutumn: [9, 12] },
};

function pad2(value: number): string {
  return value.toString().padStart(2, "0");
}

export function localDateKey(date: Date): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

/** 一级问候语：按小时划分一天中的七个时段。 */
export function resolveTimeSlot(date: Date): GreetingTimeSlot {
  const hour = date.getHours();
  if (hour >= 5 && hour < 9) return "早";
  if (hour >= 9 && hour < 12) return "上午";
  if (hour >= 12 && hour < 14) return "中";
  if (hour >= 14 && hour < 18) return "下午";
  if (hour >= 18 && hour < 22) return "晚";
  if (hour >= 22) return "半夜";
  return "凌晨";
}

function isStatutoryHoliday(date: Date): boolean {
  const key = localDateKey(date);
  const year = date.getFullYear();
  const ranges = STATUTORY_HOLIDAY_RANGES[year];
  if (ranges) {
    return ranges.some(([start, end]) => key >= start && key <= end);
  }
  // 表外年份兜底：固定公历假期 + 近似农历节日区间。
  const month = date.getMonth() + 1;
  const day = date.getDate();
  if (month === 1 && day === 1) return true;
  if (month === 4 && day >= 4 && day <= 6) return true;
  if (month === 5 && day >= 1 && day <= 5) return true;
  if (month === 10 && day >= 1 && day <= 7) return true;
  const lunar = LUNAR_FESTIVALS_FALLBACK[year];
  if (lunar) {
    const inWindow = (target: [number, number], before: number, after: number) => {
      const start = new Date(year, target[0] - 1, target[1] - before);
      const end = new Date(year, target[0] - 1, target[1] + after);
      return date >= start && date <= end;
    };
    if (inWindow(lunar.spring, 1, 7)) return true;
    if (inWindow(lunar.dragonBoat, 0, 2)) return true;
    if (inWindow(lunar.midAutumn, 0, 2)) return true;
  }
  return false;
}

function isWeekend(date: Date): boolean {
  const day = date.getDay();
  if (day !== 0 && day !== 6) return false;
  return !MAKEUP_WORKDAYS.has(localDateKey(date));
}

/**
 * 二级问候语解析：节日（含法定节假日与特定节日）优先于周末；
 * 调休上班的周末按工作日处理；都不是时返回 null。
 */
export function resolveSpecialDay(date: Date): GreetingSpecialDay | null {
  const month = date.getMonth() + 1;
  const day = date.getDate();
  if (month === 2 && day === 14) return "情人节";
  if (month === 10 && day === 31) return "万圣节";
  if (month === 12 && day === 24) return "平安夜";
  if (month === 12 && day === 25) return "圣诞节";
  if (isStatutoryHoliday(date)) return "法定节假日";
  if (isWeekend(date)) return "周末";
  return null;
}

function pickFrom(pool: string[], random: () => number): string {
  const index = Math.min(pool.length - 1, Math.max(0, Math.floor(random() * pool.length)));
  return pool[index];
}

/**
 * 选择本次显示的问候语：
 * 优先节日 / 周末（二级，每天仅首次显示一次），否则回退到当前时段的一级问候语。
 */
export function pickGreetingForDate(
  date: Date,
  state: GreetingState,
  random: () => number = Math.random,
): { greeting: GreetingPick; state: GreetingState } {
  const today = localDateKey(date);
  const special = resolveSpecialDay(date);
  const slot = resolveTimeSlot(date);
  if (special && state.lastSpecialShownDate !== today) {
    return {
      greeting: {
        text: pickFrom(greetingData.special_days[special], random),
        kind: "special",
        slot,
        specialDay: special,
      },
      state: { lastSpecialShownDate: today },
    };
  }
  return {
    greeting: {
      text: pickFrom(greetingData.daily[slot], random),
      kind: "daily",
      slot,
      specialDay: null,
    },
    state,
  };
}

export function loadGreetingState(): GreetingState {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return { lastSpecialShownDate: null };
    const parsed = JSON.parse(raw) as Partial<GreetingState>;
    return {
      lastSpecialShownDate: typeof parsed.lastSpecialShownDate === "string" ? parsed.lastSpecialShownDate : null,
    };
  } catch {
    return { lastSpecialShownDate: null };
  }
}

export function saveGreetingState(state: GreetingState): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // 本地存储不可用时忽略，仅影响节日/周末每日一次的记录。
  }
}

/** 供界面触发使用：按当前时间选择问候语并记录二级问候语的当日显示状态。 */
export function nextGreeting(date: Date = new Date()): GreetingPick {
  const current = loadGreetingState();
  const { greeting, state } = pickGreetingForDate(date, current);
  if (state.lastSpecialShownDate !== current.lastSpecialShownDate) {
    saveGreetingState(state);
  }
  return greeting;
}
