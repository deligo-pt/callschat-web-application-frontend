"use client";

import qrcode from "qrcode-generator";
import * as React from "react";

export type QrErrorCorrectionLevel = "L" | "M" | "Q" | "H";

export interface QrExcavationBounds {
  start: number;
  end: number; // inclusive
  size: number;
}

export interface QrMatrixData {
  moduleCount: number;
  modules: boolean[][];
  excavation: QrExcavationBounds | null;
}

export interface BrandedQrCodeProps {
  /** Exact payload string to encode (e.g., JSON `{ t, k }`) */
  value: string;
  /** Rendered pixel width/height of the QR SVG (square) */
  size?: number;
  /** ISO error correction level — defaults to "Q" (25% recovery) */
  level?: QrErrorCorrectionLevel;
  /** Primary dark ink for data modules and finder outer rings */
  fgColor?: string;
  /** Pure background surface color */
  bgColor?: string;
  /** Accent color for the 3 finder pattern inner eyes and center emblem squircle */
  eyeInnerColor?: string;
  /** Whether to excavate a clean center quiet zone and render the brand emblem */
  showLogo?: boolean;
  /** Accessible title/label for the center brand emblem */
  logoAlt?: string;
  /** Fraction of QR width to excavate for the logo + breathing margin (capped at 0.25) */
  excavateRatio?: number;
  /** Accessible label describing the QR code */
  ariaLabel?: string;
  className?: string;
}

const FINDER_SIZE = 7;
const MAX_SAFE_EXCAVATE_RATIO = 0.25;
const MIN_MODULES_FOR_EXCAVATION = 25;

// Configure UTF-8 byte encoding identical to react-qr-code so payloads encode identically
qrcode.stringToBytes = (text: string): number[] =>
  Array.from(new TextEncoder().encode(text));

/**
 * Checks whether a module coordinate belongs to one of the 3 ISO 7×7 finder patterns
 * (top-left, top-right, bottom-left).
 */
export function isFinderModule(
  row: number,
  col: number,
  moduleCount: number
): boolean {
  const inTopLeft = row < FINDER_SIZE && col < FINDER_SIZE;
  const inTopRight = row < FINDER_SIZE && col >= moduleCount - FINDER_SIZE;
  const inBottomLeft = row >= moduleCount - FINDER_SIZE && col < FINDER_SIZE;
  return inTopLeft || inTopRight || inBottomLeft;
}

/**
 * Computes a symmetrically centered, odd-width module excavation window
 * so the center brand emblem sits inside a crisp, uniform white quiet zone
 * without half-clipped modules touching its border.
 */
export function computeExcavationBounds(
  moduleCount: number,
  excavateRatio: number
): QrExcavationBounds | null {
  if (moduleCount < MIN_MODULES_FOR_EXCAVATION || excavateRatio <= 0) {
    return null;
  }

  const clampedRatio = Math.min(excavateRatio, MAX_SAFE_EXCAVATE_RATIO);
  let holeModules = Math.floor(moduleCount * clampedRatio);

  // Match parity with moduleCount (always odd in ISO QR) for exact geometric symmetry
  if (holeModules % 2 === 0) {
    holeModules = Math.max(1, holeModules - 1);
  }

  if (holeModules < 5) {
    return null;
  }

  const start = Math.floor((moduleCount - holeModules) / 2);
  const end = start + holeModules - 1;

  return { start, end, size: holeModules };
}

/**
 * Generates the raw ISO QR boolean matrix along with the optional center excavation bounds.
 * Exported for deterministic unit testing and jsQR round-trip verification.
 */
export function generateQrMatrix(
  value: string,
  level: QrErrorCorrectionLevel = "Q",
  excavateRatio = 0.215
): QrMatrixData {
  const qr = qrcode(0, level);
  qr.addData(value);
  qr.make();

  const moduleCount = qr.getModuleCount();
  const modules: boolean[][] = Array.from({ length: moduleCount }, (_, row) =>
    Array.from({ length: moduleCount }, (_, col) => qr.isDark(row, col))
  );

  const excavation = computeExcavationBounds(moduleCount, excavateRatio);

  return { moduleCount, modules, excavation };
}

/**
 * Generates an SVG subpath string for a single soft-rounded square module.
 * Packing all data dots into one `<path>` avoids thousands of DOM nodes.
 */
function roundedSquareSubpath(
  x: number,
  y: number,
  size: number,
  radius: number
): string {
  const r = Math.min(radius, size / 2);
  const x0 = +(x + r).toFixed(3);
  const y0 = +y.toFixed(3);
  const straight = +(size - 2 * r).toFixed(3);
  const rr = +r.toFixed(3);

  return (
    `M${x0} ${y0}` +
    `h${straight}` +
    `a${rr} ${rr} 0 0 1 ${rr} ${rr}` +
    `v${straight}` +
    `a${rr} ${rr} 0 0 1 -${rr} ${rr}` +
    `h-${straight}` +
    `a${rr} ${rr} 0 0 1 -${rr} -${rr}` +
    `v-${straight}` +
    `a${rr} ${rr} 0 0 1 ${rr} -${rr}z`
  );
}

/**
 * Crisp pure-white CallsChat split speech-bubble vector mark
 * designed for high figure-ground contrast inside the solid brand-blue squircle.
 */
function CallsChatVectorMark({ label }: { label: string }) {
  return (
    <svg
      viewBox="0 0 64 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className="w-full h-full block"
      role="img"
      aria-label={label}
    >
      {/* Main C-shaped speech ring (clean radial diagonal cuts at top-right & bottom-right) */}
      <path
        d="M42.71 16.94 A18.25 18.25 0 1 0 39.07 46.61"
        stroke="#FFFFFF"
        strokeWidth="7.6"
        strokeLinecap="butt"
      />
      {/* Right-side split arc flowing seamlessly into the sharp bottom-right speech tail */}
      <path
        d="M48.99 18.49 A22.05 22.05 0 0 1 49.97 40.85 L54.6 54.1 L43.77 48.11 L40.89 40.54 A14.45 14.45 0 0 0 42.62 22.63 Z"
        fill="#FFFFFF"
      />
      {/* Three crisp centered typing dots */}
      <circle cx="22.5" cy="30.5" r="2.75" fill="#FFFFFF" />
      <circle cx="30.5" cy="30.5" r="2.75" fill="#FFFFFF" />
      <circle cx="38.5" cy="30.5" r="2.75" fill="#FFFFFF" />
    </svg>
  );
}

/**
 * Renders a modern, high-contrast SVG QR code with:
 * - Soft-rounded data dots (`#0F172A` default)
 * - 3 ISO-compliant squircle finder eyes with brand-blue inner centers
 * - Mathematically excavated pure-white breathing margin around a crisp flat `#037CFD` squircle logo badge
 */
export function BrandedQrCode({
  value,
  size = 240,
  level = "Q",
  fgColor = "#0F172A",
  bgColor = "#FFFFFF",
  eyeInnerColor = "#037CFD",
  showLogo = true,
  logoAlt = "CallsChat",
  excavateRatio = 0.215,
  ariaLabel = "Scan this QR code with CallsChat mobile app to log in",
  className,
}: BrandedQrCodeProps) {
  const { moduleCount, dataPath, finderOrigins, excavation } = React.useMemo(() => {
    const { moduleCount: count, modules, excavation: hole } = generateQrMatrix(
      value,
      level,
      showLogo ? excavateRatio : 0
    );

    // 0.88 module fill with 0.34 corner radius: crisp soft-rounded pebbles with high ink density for rapid camera lock
    const inset = 0.06;
    const dotSize = 0.88;
    const dotRadius = 0.34;
    const segments: string[] = [];

    for (let row = 0; row < count; row++) {
      for (let col = 0; col < count; col++) {
        if (!modules[row][col]) continue;
        if (isFinderModule(row, col, count)) continue;

        if (
          hole &&
          row >= hole.start &&
          row <= hole.end &&
          col >= hole.start &&
          col <= hole.end
        ) {
          continue;
        }

        segments.push(
          roundedSquareSubpath(col + inset, row + inset, dotSize, dotRadius)
        );
      }
    }

    const origins: ReadonlyArray<{ x: number; y: number; id: string }> = [
      { x: 0, y: 0, id: "tl" },
      { x: count - FINDER_SIZE, y: 0, id: "tr" },
      { x: 0, y: count - FINDER_SIZE, id: "bl" },
    ];

    return {
      moduleCount: count,
      dataPath: segments.join(""),
      finderOrigins: origins,
      excavation: hole,
    };
  }, [value, level, showLogo, excavateRatio]);

  // Size the solid brand-blue squircle at ~78% of the excavated hole width so a crisp,
  // uniform pure-white quiet halo separates the emblem from every surrounding QR dot.
  const shieldRatioPercent = excavation
    ? Math.round((excavation.size / moduleCount) * 78 * 10) / 10
    : 16.5;

  return (
    <div
      role="img"
      aria-label={ariaLabel}
      className={className}
      style={{
        position: "relative",
        width: "100%",
        height: "100%",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <svg
        width={size}
        height={size}
        viewBox={`0 0 ${moduleCount} ${moduleCount}`}
        xmlns="http://www.w3.org/2000/svg"
        shapeRendering="geometricPrecision"
        className="w-full h-full block"
        aria-hidden="true"
      >
        {/* Pure flat background canvas */}
        <rect
          x={0}
          y={0}
          width={moduleCount}
          height={moduleCount}
          fill={bgColor}
        />

        {/* Soft-rounded QR data modules (single optimized SVG path) */}
        <path d={dataPath} fill={fgColor} />

        {/* 3 ISO-compliant squircle finder patterns with brand-blue inner eyes */}
        {finderOrigins.map(({ x, y, id }) => (
          <g key={id} data-finder={id}>
            {/* 7×7 outer dark squircle ring */}
            <rect
              x={x}
              y={y}
              width={7}
              height={7}
              rx={1.85}
              ry={1.85}
              fill={fgColor}
            />
            {/* 5×5 pure white inner separation ring */}
            <rect
              x={x + 1}
              y={y + 1}
              width={5}
              height={5}
              rx={1.15}
              ry={1.15}
              fill={bgColor}
            />
            {/* 3×3 brand-blue squircle inner eye */}
            <rect
              x={x + 2}
              y={y + 2}
              width={3}
              height={3}
              rx={0.9}
              ry={0.9}
              fill={eyeInnerColor}
            />
          </g>
        ))}
      </svg>

      {/* High-contrast flat brand-blue squircle emblem seated cleanly inside the excavated white halo */}
      {showLogo && (
        <div
          data-testid="qr-center-emblem"
          style={{
            width: `${shieldRatioPercent}%`,
            height: `${shieldRatioPercent}%`,
            backgroundColor: eyeInnerColor,
          }}
          className="pointer-events-none absolute flex items-center justify-center rounded-[11px] p-[5px]"
        >
          <CallsChatVectorMark label={logoAlt} />
        </div>
      )}
    </div>
  );
}

export default BrandedQrCode;
