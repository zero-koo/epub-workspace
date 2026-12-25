/** Pillow 로 만든 너비 7, 높이 3 의 이미지. 우리가 만든 바이트가 아니라서 판별이 실제 형식과 맞는지 본다. */

const decode = (base64: string) =>
  Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));

/** PNG */
export const png = decode(
  "iVBORw0KGgoAAAANSUhEUgAAAAcAAAADCAIAAADQoYKSAAAAG0lEQVR4nGM8IafBgAGYGBgYLB5dRxNlxKoWAKXiBBKVoRLgAAAAAElFTkSuQmCC",
);
/** JPEG */
export const jpeg = decode(
  "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDABsSFBcUERsXFhceHBsgKEIrKCUlKFE6PTBCYFVlZF9VXVtqeJmBanGQc1tdhbWGkJ6jq62rZ4C8ybqmx5moq6T/2wBDARweHigjKE4rK06kbl1upKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKT/wAARCAADAAcDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwCjRRRWB7B//9k=",
);
/** EXIF 가 앞에 있는 점진 JPEG */
export const progressiveJpeg = decode(
  "/9j/4AAQSkZJRgABAQAAAQABAAD/4QAiRXhpZgAATU0AKgAAAAgAAQEOAAIAAAACeAAAAAAAAAD/2wBDABsSFBcUERsXFhceHBsgKEIrKCUlKFE6PTBCYFVlZF9VXVtqeJmBanGQc1tdhbWGkJ6jq62rZ4C8ybqmx5moq6T/2wBDARweHigjKE4rK06kbl1upKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKT/wgARCAADAAcDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAP/xAAVAQEBAAAAAAAAAAAAAAAAAAADBP/aAAwDAQACEAMQAAABgDs//8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABBQJ//8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAgBAwEBPwF//8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAgBAgEBPwF//8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQAGPwJ//8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPyF//9oADAMBAAIAAwAAABAL/8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAgBAwEBPxB//8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAgBAgEBPxB//8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxB//9k=",
);
/** GIF */
export const gif = decode("R0lGODdhBwADAIEAAMgeKAAA/wAAAAAAACwAAAAABwADAAAIDAABCBwoMADBgwMDAgA7");
/** 손실 WebP */
export const webp = decode(
  "UklGRjgAAABXRUJQVlA4ICwAAABwAQCdASoHAAMABABoJbACdAFAAAD+6mmB59gvGLDw2v/43j/Jd/bvn0AAAA==",
);
/** 무손실 WebP */
export const losslessWebp = decode("UklGRiIAAABXRUJQVlA4TBUAAAAvBoAAAA8wHoP8lP/5Dx687y+i/1EA");
/** EXIF 가 붙은 확장 WebP */
export const extendedWebp = decode(
  "UklGRmwAAABXRUJQVlA4WAoAAAAIAAAABgAAAgAAVlA4ICwAAABwAQCdASoHAAMABABoJbACdAFAAAD+6mmB59gvGLDw2v/43j/Jd/bvn0AAAEVYSUYaAAAATU0AKgAAAAgAAQEOAAIAAAACeAAAAAAAAAA=",
);

/** 글자 하나가 바이트 하나다. */
export const bytesOf = (text: string) =>
  Uint8Array.from(text, (character) => character.charCodeAt(0));

export const joined = (...parts: Uint8Array[]) =>
  Uint8Array.from(parts.flatMap((part) => [...part]));

/** 헤더에 적힌 크기만 바꾼 PNG. */
export function pngOf(width: number, height: number): Uint8Array {
  const bytes = png.slice();
  const view = new DataView(bytes.buffer);
  view.setUint32(16, width);
  view.setUint32(20, height);
  return bytes;
}

/** 앞부분만 진짜인 폰트. */
export const woff2 = joined(bytesOf("wOF2"), new Uint8Array(44));
