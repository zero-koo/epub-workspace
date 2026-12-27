// @vitest-environment jsdom
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ADAPTERS, element, errorCodeOf } from "./adapters.js";

let server: Server;
let origin: string;
let requests: string[] = [];

beforeAll(async () => {
  server = createServer((request, response) => {
    requests.push(request.url ?? "");
    response.end("<!ENTITY x 'leaked'>");
  });
  await new Promise<void>((done) => {
    server.listen(0, "127.0.0.1", done);
  });
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

beforeEach(() => {
  requests = [];
});

afterAll(() => {
  server.close();
});

const settle = () => new Promise((done) => setTimeout(done, 50));

const REJECTED: readonly [title: string, doctype: () => string][] = [
  ["파일을 읽는 XXE", () => `<!DOCTYPE p [<!ENTITY x SYSTEM "file:///etc/passwd">]>`],
  ["주소를 읽는 XXE", () => `<!DOCTYPE p [<!ENTITY x SYSTEM "${origin}/xxe">]>`],
  ["매개변수 엔티티", () => `<!DOCTYPE p [<!ENTITY % e SYSTEM "${origin}/pe"> %e;]>`],
  [
    "billion laughs",
    () =>
      `<!DOCTYPE p [<!ENTITY a "ha">${Array.from({ length: 9 }, (_, i) => `<!ENTITY a${i} "${`&a${i ? i - 1 : ""};`.repeat(10)}">`).join("")}<!ENTITY x "&a8;">]>`,
  ],
  ["외부 DTD(SYSTEM)", () => `<!DOCTYPE p SYSTEM "${origin}/x.dtd">`],
  ["외부 DTD(모르는 PUBLIC)", () => `<!DOCTYPE p PUBLIC "-//X//DTD X//EN" "${origin}/x.dtd">`],
  [
    "아는 DTD 에 덧붙인 내부 서브셋",
    () => `<!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.1//EN" "${origin}/x.dtd" [<!ENTITY x "a">]>`,
  ],
  ["빈 내부 서브셋", () => "<!DOCTYPE p []>"],
  ["주석 뒤의 DOCTYPE", () => `<!-- a --><?b c?>\n<!DOCTYPE p [<!ENTITY x "a">]>`],
  ["DOCTYPE 둘", () => "<!DOCTYPE p><!DOCTYPE p>"],
  ["이름이 아닌 DOCTYPE", () => "<!DOCTYPE 1p>"],
  ["닫지 않은 DOCTYPE", () => "<!DOCTYPE p "],
];

const ACCEPTED: readonly [title: string, doctype: () => string][] = [
  ["HTML5", () => "<!DOCTYPE html>"],
  ["HTML5 legacy-compat", () => `<!DOCTYPE html SYSTEM "about:legacy-compat">`],
  [
    "XHTML 1.1",
    () => `<!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.1//EN"\n  "${origin}/xhtml11.dtd">`,
  ],
  [
    "XHTML 1.0 Strict",
    () => `<!DOCTYPE html PUBLIC '-//W3C//DTD XHTML 1.0 Strict//EN' '${origin}/strict.dtd'>`,
  ],
  ["SVG 1.1", () => `<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "${origin}/svg11.dtd">`],
  ["NCX", () => `<!DOCTYPE ncx PUBLIC "-//NISO//DTD ncx 2005-1//EN" "${origin}/ncx.dtd">`],
];

describe.each(ADAPTERS)("DOCTYPE ($platform)", ({ adapter: { parseXML } }) => {
  it.each(REJECTED)("예외를 던지고 요청하지 않는다: %s", async (_, doctype) => {
    expect(errorCodeOf(() => parseXML(`${doctype()}<p>&x;</p>`))).toBe("doctype");
    await settle();
    expect(requests).toStrictEqual([]);
  });

  it.each(ACCEPTED)("버리고 읽으며 요청하지 않는다: %s", async (_, doctype) => {
    expect(parseXML(`<?xml version="1.0"?>\n${doctype()}\n<p>a&nbsp;b</p>`)).toStrictEqual(
      element("", "p", [], ["a\u00A0b"]),
    );
    await settle();
    expect(requests).toStrictEqual([]);
  });

  it("루트 안의 DOCTYPE 은 예외다", () => {
    expect(errorCodeOf(() => parseXML("<p><!DOCTYPE p></p>"))).toBe("doctype");
  });
});

it("서버는 요청이 오면 센다", async () => {
  await fetch(`${origin}/control`);
  expect(requests).toStrictEqual(["/control"]);
});
