import { formatLanguage } from "./format.js";

/** 고르는 칸에 있는 책의 언어. 나머지는 책 정보에서 적는다. */
export const LISTED_LANGUAGES = ["ko", "en", "ja", "zh-Hans", "zh-Hant"] as const;
export type ListedLanguage = (typeof LISTED_LANGUAGES)[number];

export const LANGUAGE_OPTIONS = LISTED_LANGUAGES.map((value) => ({
  value,
  label: formatLanguage(value),
}));
