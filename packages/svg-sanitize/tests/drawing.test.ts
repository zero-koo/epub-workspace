import { nodeXmlAdapter } from "@epub/xml/node";
import { expect, it } from "vitest";
import { sanitize, svg } from "./support.js";

/** 흔히 쓰는 것을 모은 그림. 정화할 것이 없다. */
const DRAWING = svg(
  `<title>그림</title><desc>설명</desc>
<defs>
  <style type="text/css">.line{fill:none;stroke:#333;stroke-width:2}#sun:hover{fill:gold}@media (prefers-color-scheme:dark){.line{stroke:white}}</style>
  <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1" gradientUnits="objectBoundingBox" gradientTransform="rotate(5)" spreadMethod="pad"><stop offset="0%" stop-color="#8cf"/><stop offset="100%" stop-color="white" stop-opacity=".5"/></linearGradient>
  <radialGradient id="sun" cx=".5" cy=".5" r=".5" fx=".4" fy=".4" fr=".1" xlink:href="#sky"/>
  <pattern id="dots" width="4" height="4" patternUnits="userSpaceOnUse" patternTransform="scale(2)" patternContentUnits="userSpaceOnUse"><circle cx="2" cy="2" r="1"/></pattern>
  <clipPath id="clip" clipPathUnits="userSpaceOnUse"><path d="M0 0H90V90z" clip-rule="evenodd"/></clipPath>
  <mask id="mask" maskUnits="userSpaceOnUse" maskContentUnits="userSpaceOnUse" x="0" y="0" width="90" height="90" mask-type="alpha"><rect width="90" height="90" fill="white"/></mask>
  <marker id="arrow" viewBox="0 0 4 4" refX="2" refY="2" markerWidth="4" markerHeight="4" markerUnits="strokeWidth" orient="auto-start-reverse"><path d="M0 0L4 2L0 4z"/></marker>
  <filter id="shadow" x="-20%" y="-20%" width="140%" height="140%" filterUnits="objectBoundingBox" primitiveUnits="userSpaceOnUse" color-interpolation-filters="sRGB">
    <feGaussianBlur in="SourceAlpha" stdDeviation="2" result="blur" edgeMode="none"/><feOffset dx="1" dy="1"/><feColorMatrix type="matrix" values="1 0 0 0 0 0 1 0 0 0 0 0 1 0 0 0 0 0 .5 0"/>
    <feComponentTransfer><feFuncA type="table" tableValues="0 1"/></feComponentTransfer>
    <feSpecularLighting surfaceScale="5" specularConstant=".7" specularExponent="20" lighting-color="#fff"><feSpotLight x="1" y="2" z="3" pointsAtX="4" pointsAtY="5" pointsAtZ="6" limitingConeAngle="30"/></feSpecularLighting>
    <feTurbulence baseFrequency=".1" numOctaves="2" seed="1" stitchTiles="stitch"/><feDisplacementMap in2="blur" scale="2" xChannelSelector="R" yChannelSelector="G"/>
    <feFlood flood-color="red" flood-opacity=".5"/><feComposite operator="arithmetic" in2="blur" k1="0" k2="1" k3="1" k4="0"/><feBlend in2="blur" mode="multiply"/><feMorphology operator="dilate" radius="1"/><feConvolveMatrix order="3" kernelMatrix="1 0 0 0 1 0 0 0 1" divisor="3" bias="0" targetX="1" targetY="1" preserveAlpha="true"/><feDropShadow dx="1" dy="1" stdDeviation="1"/><feImage href="#dot"/><feTile/>
    <feMerge><feMergeNode in="blur"/><feMergeNode in="SourceGraphic"/></feMerge>
  </filter>
  <symbol id="star" viewBox="0 0 10 10" preserveAspectRatio="xMidYMid meet"><polygon points="5,0 10,10 0,3 10,3 0,10"/></symbol>
  <circle id="dot" r="2"/>
</defs>
<rect width="100" height="100" rx="3" fill="url(#sky)" fill-opacity=".9" transform="translate(1 2) rotate(3)" transform-origin="50 50"/>
<g clip-path="url(#clip)" mask="url(#mask)" filter="url(#shadow)" opacity=".8" style="mix-blend-mode:multiply;isolation:isolate">
  <ellipse cx="5" cy="5" rx="3" ry="2" fill="url(#sun)" stroke="url(#dots) red" stroke-dasharray="1 2" stroke-linecap="round" stroke-linejoin="bevel" vector-effect="non-scaling-stroke" paint-order="stroke"/>
  <polyline class="line" points="0 0 1 1" marker-start="url(#arrow)" marker-mid="url(#arrow)" marker-end="url(#arrow)"/><line x1="0" y1="0" x2="9" y2="9" stroke="red"/>
</g>
<use href="#star" x="5" y="5" width="10" height="10"/><use xlink:href="#dot" x="9"/>
<path id="curve" d="M10 80C40 10 65 10 95 80S150 150 180 80" pathLength="100" shape-rendering="crispEdges"/>
<text x="5" y="20" dx="1" rotate="5" font-family="'Noto Sans KR', serif" font-size="12" font-weight="bold" text-anchor="middle" dominant-baseline="central" letter-spacing="1" writing-mode="vertical-rl" xml:lang="ko" xml:space="preserve">검은 <tspan fill="red" baseline-shift="super" text-decoration="underline">별</tspan>  &amp; 바다<textPath href="#curve" startOffset="50%" method="align" spacing="auto" side="right" textLength="50" lengthAdjust="spacingAndGlyphs">길 위의 글</textPath></text>
<switch><text systemLanguage="ko">안녕</text><text>Hello</text></switch>
<svg x="5" y="5" width="10" height="10" viewBox="0 0 1 1" overflow="visible"><rect width="1" height="1"/></svg>`,
  ' version="1.1" width="100" height="100" viewBox="0 0 100 100"',
);

it("정화할 것이 없는 그림은 뜻이 같은 XML 로 나온다", async () => {
  const { canonicalizeXHTML } = nodeXmlAdapter;
  // `spacing` 은 DOMPurify 의 목록에 없고 브라우저도 쓰지 않는다. `:hover` 는 그림에서 일어나지 않지만 규칙은 남는다.
  expect(canonicalizeXHTML(await sanitize(DRAWING))).toBe(
    canonicalizeXHTML(DRAWING.replace(' spacing="auto"', "")),
  );
});
