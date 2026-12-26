export interface DecodedText {
  text: string;
  /** 읽을 수 없는 바이트를 `U+FFFD` 로 바꿨다. */
  isDamaged: boolean;
}

/**
 * 글 파일의 바이트를 글자로 읽는다.
 *
 * 선언보다 바이트를 먼저 믿는다. EUC-KR 이라고 적고 UTF-8 로 저장한 책이 있고, EUC-KR 로 쓴 한글이 우연히 올바른 UTF-8 이 되는
 * 일은 거의 없다.
 */
export function decodeText(bytes: Uint8Array): DecodedText {
  const utf16 = utf16Of(bytes);
  if (utf16 !== undefined) {
    return decode(utf16, bytes);
  }
  const text = decode("utf-8", bytes);
  const declared = text.isDamaged ? declaredEncoding(bytes) : undefined;
  if (declared === undefined) {
    return text;
  }
  const other = decode(declared, bytes);
  if (!MULTI_BYTE.test(declared)) {
    // 한 바이트 인코딩은 무엇이든 읽어서 깨진 수로 견줄 수 없다. UTF-8 이 아닌 글은 여러 바이트 글자로 거의 읽히지 않는다.
    return countOf(WIDE, text.text) > damageOf(text.text) ? text : other;
  }
  // 몇 바이트만 깨진 책은 어느 쪽으로도 온전히 읽히지 않는다. 덜 깨지는 쪽이 원래 인코딩이다.
  return damageOf(other.text) < damageOf(text.text) ? other : text;
}

function decode(encoding: string, bytes: Uint8Array): DecodedText {
  try {
    return { text: new TextDecoder(encoding, { fatal: true }).decode(bytes), isDamaged: false };
  } catch {
    return { text: new TextDecoder(encoding).decode(bytes), isDamaged: true };
  }
}

const MULTI_BYTE = /^(?:utf-8|euc-|gb|big5|shift_jis|iso-2022-)/u;
const DAMAGE = /\u{FFFD}/gu;
/** 온전히 읽힌 여러 바이트 글자. */
const WIDE = /[^\p{ASCII}\u{FFFD}]/gu;

const countOf = (pattern: RegExp, text: string) => text.match(pattern)?.length ?? 0;
const damageOf = (text: string) => countOf(DAMAGE, text);

const LESS_THAN = 0x3c;

/** UTF-16 은 BOM 이나 첫 글자 `<` 로 안다. */
function utf16Of([first, second]: Uint8Array): string | undefined {
  if ((first === 0xff && second === 0xfe) || (first === LESS_THAN && second === 0)) {
    return "utf-16le";
  }
  if ((first === 0xfe && second === 0xff) || (first === 0 && second === LESS_THAN)) {
    return "utf-16be";
  }
}

const DECLARATION_BYTES = 200;
const DECLARED = /^<\?xml[^>]*?\sencoding\s*=\s*["'](?<label>[\w.:-]+)["']/u;
/** 표준 이름은 아니지만 한국 책에 있는 것. */
const KOREAN_CODE_PAGE = /^(?:cp949|ms949|uhc)$/iu;

function declaredEncoding(bytes: Uint8Array): string | undefined {
  const head = new TextDecoder("latin1").decode(bytes.subarray(0, DECLARATION_BYTES));
  const label = DECLARED.exec(head)?.groups?.label;
  if (label === undefined) {
    return;
  }
  try {
    const { encoding } = new TextDecoder(KOREAN_CODE_PAGE.test(label) ? "euc-kr" : label);
    // 선언을 한 바이트씩 읽을 수 있었으니 UTF-16 은 아니다.
    return encoding.startsWith("utf-16") ? undefined : encoding;
  } catch {
    // 모르는 이름이다.
  }
}
