/** 수와 시각을 적는 법(docs/SCREENS.md §3.4). 시각은 기기의 시간대를 따른다. */

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;

const COUNT = new Intl.NumberFormat("ko-KR");

/** `4,812` */
export const formatCount = (count: number): string => COUNT.format(count);

/** 유니코드 코드 포인트의 수. 서버도 이렇게 센다. */
export function countCharacters(text: string): number {
  let count = 0;
  for (const _ of text) {
    count += 1;
  }
  return count;
}

/** 오늘은 `14:32`, 어제는 `어제 14:32`, 그 전은 `12월 25일 14:32`, 다른 해는 `2025년 12월 25일 14:32`. */
export function formatMoment(at: number, now: number, timeZone?: string): string {
  const moment = partsOf(at, timeZone);
  const today = partsOf(now, timeZone);
  const time = `${moment.hour}:${moment.minute}`;
  switch (dayNumber(today) - dayNumber(moment)) {
    case 0:
      return time;
    case 1:
      return `어제 ${time}`;
    default:
      return `${dayText(moment, today)} ${time}`;
  }
}

/** `12월 25일`. 다른 해는 `2025년 12월 25일`. */
export const formatDay = (at: number, now: number, timeZone?: string): string =>
  dayText(partsOf(at, timeZone), partsOf(now, timeZone));

/** 저장한 지 얼마나 됐는지. `방금`, `12초 전`, `3분 전`, 1시간이 지나면 시각이다. */
export function formatSaveAge(savedAt: number, now: number, timeZone?: string): string {
  const age = now - savedAt;
  if (age < SECOND) {
    return "방금";
  }
  if (age < MINUTE) {
    return `${Math.floor(age / SECOND)}초 전`;
  }
  return age < HOUR ? `${Math.floor(age / MINUTE)}분 전` : formatMoment(savedAt, now, timeZone);
}

const LANGUAGES = new Intl.DisplayNames("ko", { type: "language", fallback: "code" });

/** 언어 태그의 한국어 이름. `ko` 는 `한국어`, `zh-Hans` 는 `중국어(간체)`. 태그가 아니면 그대로 준다. */
export function formatLanguage(tag: string): string {
  try {
    return LANGUAGES.of(tag) ?? tag;
  } catch {
    // 가져온 책의 언어는 태그가 아닐 수 있다.
    return tag;
  }
}

interface MomentParts {
  year: number;
  month: number;
  day: number;
  hour: string;
  minute: string;
}

function partsOf(at: number, timeZone: string | undefined): MomentParts {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      calendar: "gregory",
      numberingSystem: "latn",
      hourCycle: "h23",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      ...(timeZone !== undefined && { timeZone }),
    })
      .formatToParts(at)
      .map(({ type, value }) => [type, value]),
  );
  const { year, month, day, hour = "", minute = "" } = parts;
  return { year: Number(year), month: Number(month), day: Number(day), hour, minute };
}

/** 달력의 날을 이어진 번호로 바꾼다. 하루가 23시간이나 25시간인 날에도 어제는 1 차이다. */
const dayNumber = ({ year, month, day }: MomentParts): number =>
  Date.UTC(year, month - 1, day) / (24 * HOUR);

const dayText = ({ year, month, day }: MomentParts, today: MomentParts): string =>
  year === today.year ? `${month}월 ${day}일` : `${year}년 ${month}월 ${day}일`;
