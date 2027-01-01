/** 한국 웹소설에서 자주 쓰지만 자판에 없는 글자. 여덟 칸씩 한 줄이다(docs/SCREENS.md §9.10). */
export const CHARACTERS = [
  // 작품 이름, 속말, 상태창
  { text: "「", name: "여는 낫표" },
  { text: "」", name: "닫는 낫표" },
  { text: "『", name: "여는 겹낫표" },
  { text: "』", name: "닫는 겹낫표" },
  { text: "【", name: "여는 검은 괄호" },
  { text: "】", name: "닫는 검은 괄호" },
  { text: "《", name: "여는 겹화살괄호" },
  { text: "》", name: "닫는 겹화살괄호" },
  // 따옴표와 괄호
  { text: "“", name: "여는 큰따옴표" },
  { text: "”", name: "닫는 큰따옴표" },
  { text: "‘", name: "여는 작은따옴표" },
  { text: "’", name: "닫는 작은따옴표" },
  { text: "〈", name: "여는 홑화살괄호" },
  { text: "〉", name: "닫는 홑화살괄호" },
  { text: "〔", name: "여는 거북 괄호" },
  { text: "〕", name: "닫는 거북 괄호" },
  // 문장 안
  { text: "…", name: "말줄임표" },
  { text: "—", name: "줄표" },
  { text: "～", name: "물결표" },
  { text: "·", name: "가운뎃점" },
  { text: "※", name: "참고표" },
  { text: "→", name: "오른쪽 화살표" },
  { text: "♡", name: "하트" },
  { text: "♪", name: "음표" },
  // 장면 전환과 장식
  { text: "＊", name: "별표" },
  { text: "★", name: "검은 별" },
  { text: "☆", name: "흰 별" },
  { text: "◆", name: "검은 마름모" },
  { text: "◇", name: "흰 마름모" },
  { text: "■", name: "검은 네모" },
  { text: "□", name: "흰 네모" },
  { text: "●", name: "검은 동그라미" },
] as const;
