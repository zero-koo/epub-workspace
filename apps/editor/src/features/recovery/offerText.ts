import { formatMoment } from "../../lib/format.js";
import { type Draft, readDraft } from "./draft.js";
import type { Offer } from "./offers.js";

export interface OfferText {
  title: string;
  more?: string;
}

/** 경우마다의 문구(docs/SCREENS.md §9.6 의 표). */
export function offerText({ draft, situation }: Offer, now: number): OfferText {
  const at = formatMoment(draft.writtenAt, now);
  const left = `${at}에 쓰던 글이 저장되지 않은 채 남아 있습니다.`;
  switch (situation) {
    case "unchanged":
      return { title: left };
    case "ahead":
      return {
        title: left,
        more: "그 뒤에 다른 탭이나 기기에서 저장한 글도 있습니다. 되살리면 지금 글은 버전 기록에 남습니다.",
      };
    case "no-chapter":
      return {
        title: `${at}에 쓰던 챕터가 지워졌습니다.`,
        more: "쓰던 글을 새 챕터로 되살릴 수 있습니다.",
      };
    case "no-book":
      return {
        title: "쓰던 책이 휴지통에 있거나 지워졌습니다.",
        more: "쓰던 글을 새 책으로 되살릴 수 있습니다.",
      };
  }
}

const EXCERPT_CHARACTERS = 80;

/** 한 챕터에 기록이 여럿일 때 무엇이 다른지 알아보게 하는 글의 앞부분. 문단 사이는 한 칸 띄운다. */
export function excerptOf(draft: Draft): string {
  const characters = Array.from(textOf(readDraft(draft)).replaceAll(/\s+/gu, " ").trim());
  return characters.length > EXCERPT_CHARACTERS
    ? `${characters.slice(0, EXCERPT_CHARACTERS).join("")}…`
    : characters.join("");
}

interface TextTree {
  type: string;
  text?: string;
  content?: readonly TextTree[];
}

const textOf = ({ type, text, content = [] }: TextTree): string =>
  type === "text" ? (text ?? "") : `${content.map(textOf).join("")} `;
