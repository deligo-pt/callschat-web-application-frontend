import { render, screen } from "@testing-library/react";
import jsQR from "jsqr";
import * as React from "react";
import { describe, expect, it } from "vitest";
import {
  BrandedQrCode,
  computeExcavationBounds,
  generateQrMatrix,
  isFinderModule,
} from "../BrandedQrCode";

/**
 * Rasterizes the styled BrandedQrCode matrix (including pure-white 4-module quiet zone,
 * 0.88-fill soft-rounded dark dots, #0F172A finder rings, #037CFD brand-blue finder eyes,
 * the excavated white center halo, AND the solid #037CFD center squircle badge)
 * into an RGBA buffer for real jsQR decoding.
 */
function rasterizeBrandedQrToRgba(
  value: string,
  scale = 8,
  quietZoneModules = 4
): { data: Uint8ClampedArray; width: number; height: number } {
  const { moduleCount, modules, excavation } = generateQrMatrix(value, "Q", 0.215);
  const totalModules = moduleCount + quietZoneModules * 2;
  const width = totalModules * scale;
  const height = width;
  const data = new Uint8ClampedArray(width * height * 4);

  // Fill entire image with pure white (#FFFFFF)
  data.fill(255);

  const setPixel = (px: number, py: number, r: number, g: number, b: number) => {
    if (px < 0 || py < 0 || px >= width || py >= height) return;
    const idx = (py * width + px) * 4;
    data[idx] = r;
    data[idx + 1] = g;
    data[idx + 2] = b;
    data[idx + 3] = 255;
  };

  const fillRoundedBox = (
    modX: number,
    modY: number,
    modW: number,
    modH: number,
    modR: number,
    rgb: [number, number, number]
  ) => {
    const x0 = (quietZoneModules + modX) * scale;
    const y0 = (quietZoneModules + modY) * scale;
    const w = modW * scale;
    const h = modH * scale;
    const r = Math.min(modR * scale, w / 2, h / 2);

    const minX = Math.floor(x0);
    const maxX = Math.ceil(x0 + w);
    const minY = Math.floor(y0);
    const maxY = Math.ceil(y0 + h);

    for (let py = minY; py < maxY; py++) {
      const cy = py + 0.5;
      for (let px = minX; px < maxX; px++) {
        const cx = px + 0.5;
        if (cx < x0 || cx > x0 + w || cy < y0 || cy > y0 + h) continue;

        let dx = 0;
        let dy = 0;
        if (cx < x0 + r) dx = x0 + r - cx;
        else if (cx > x0 + w - r) dx = cx - (x0 + w - r);
        if (cy < y0 + r) dy = y0 + r - cy;
        else if (cy > y0 + h - r) dy = cy - (y0 + h - r);

        if (dx * dx + dy * dy <= r * r) {
          setPixel(px, py, rgb[0], rgb[1], rgb[2]);
        }
      }
    }
  };

  const fgRgb: [number, number, number] = [15, 23, 42]; // #0F172A
  const bgRgb: [number, number, number] = [255, 255, 255]; // #FFFFFF
  const eyeBlueRgb: [number, number, number] = [3, 124, 253]; // #037CFD

  // Render soft-rounded data modules (skipping 3 finder regions & excavated center hole)
  for (let row = 0; row < moduleCount; row++) {
    for (let col = 0; col < moduleCount; col++) {
      if (!modules[row][col]) continue;
      if (isFinderModule(row, col, moduleCount)) continue;
      if (
        excavation &&
        row >= excavation.start &&
        row <= excavation.end &&
        col >= excavation.start &&
        col <= excavation.end
      ) {
        continue;
      }

      fillRoundedBox(col + 0.06, row + 0.06, 0.88, 0.88, 0.34, fgRgb);
    }
  }

  // Render the 3 squircle finder eyes with brand-blue inner centers
  const finders = [
    { x: 0, y: 0 },
    { x: moduleCount - 7, y: 0 },
    { x: 0, y: moduleCount - 7 },
  ];
  for (const { x, y } of finders) {
    fillRoundedBox(x, y, 7, 7, 1.85, fgRgb);
    fillRoundedBox(x + 1, y + 1, 5, 5, 1.15, bgRgb);
    fillRoundedBox(x + 2, y + 2, 3, 3, 0.9, eyeBlueRgb);
  }

  // Render the solid brand-blue squircle badge (78% of excavated center hole) inside the white halo
  if (excavation) {
    const badgeSize = excavation.size * 0.78;
    const offset = excavation.start + (excavation.size - badgeSize) / 2;
    fillRoundedBox(offset, offset, badgeSize, badgeSize, 2.2, eyeBlueRgb);
  }

  return { data, width, height };
}

describe("BrandedQrCode", () => {
  // Realistic 123-byte mock QR login payload matching `{ t: 64-char hex, k: 44-char base64 }`
  const mockLoginPayload = JSON.stringify({
    t: "mock0123456789abcdef0123456789abcdef0123456789abcdef0123456789ab",
    k: "TW9ja0VwaGVtZXJhbFB1YmxpY0tleTMyQnl0ZXM9PT0=",
  });

  it("computes symmetric center excavation strictly under 5% of total matrix area", () => {
    const { moduleCount, excavation } = generateQrMatrix(mockLoginPayload, "Q", 0.215);

    expect(excavation).not.toBeNull();
    if (!excavation) return;

    // Exact center symmetry: equal modules on left/right and top/bottom
    expect(excavation.start).toBe(moduleCount - 1 - excavation.end);
    expect(excavation.size % 2).toBe(moduleCount % 2);

    // Excavated area stays under 5% (Level Q recovers 25%, leaving >20% headroom)
    const excavatedAreaRatio = (excavation.size * excavation.size) / (moduleCount * moduleCount);
    expect(excavatedAreaRatio).toBeLessThan(0.05);

    // Must never overlap any of the 3 ISO 7×7 finder regions
    for (let r = excavation.start; r <= excavation.end; r++) {
      for (let c = excavation.start; c <= excavation.end; c++) {
        expect(isFinderModule(r, c, moduleCount)).toBe(false);
      }
    }
  });

  it("caps unsafe excavation ratios and skips excavation for tiny matrices", () => {
    expect(computeExcavationBounds(21, 0.215)).toBeNull();

    const capped = computeExcavationBounds(53, 0.8);
    expect(capped).not.toBeNull();
    if (capped) {
      expect(capped.size / 53).toBeLessThanOrEqual(0.25);
    }
  });

  it("decodes back to the exact CallsChat QR login JSON payload via jsQR with center squircle rendered", () => {
    const { data, width, height } = rasterizeBrandedQrToRgba(mockLoginPayload);
    const decoded = jsQR(data, width, height);

    expect(decoded).not.toBeNull();
    expect(decoded?.data).toBe(mockLoginPayload);

    const parsed = JSON.parse(decoded!.data) as { t: string; k: string };
    expect(parsed.t).toHaveLength(64);
    expect(parsed.k).toBe("TW9ja0VwaGVtZXJhbFB1YmxpY0tleTMyQnl0ZXM9PT0=");
  });

  it("renders 3 brand-blue squircle finder eyes and crisp flat #037CFD center vector emblem", () => {
    const { container } = render(<BrandedQrCode value={mockLoginPayload} />);

    expect(
      screen.getByRole("img", {
        name: "Scan this QR code with CallsChat mobile app to log in",
      })
    ).toBeInTheDocument();

    const finders = container.querySelectorAll("g[data-finder]");
    expect(finders).toHaveLength(3);

    finders.forEach((finder) => {
      const rects = finder.querySelectorAll("rect");
      expect(rects).toHaveLength(3);
      expect(rects[2]).toHaveAttribute("fill", "#037CFD");
    });

    // Verify flat solid brand-blue squircle badge with inline pure-white vector mark
    const emblem = screen.getByTestId("qr-center-emblem");
    expect(emblem).toHaveStyle({ backgroundColor: "rgb(3, 124, 253)" });
    expect(emblem.className).not.toContain("shadow");

    const brandSvg = screen.getByRole("img", { name: "CallsChat" });
    expect(brandSvg.tagName.toLowerCase()).toBe("svg");
    expect(brandSvg.querySelectorAll('circle[fill="#FFFFFF"]')).toHaveLength(3);
  });

  it("omits center emblem when showLogo is false", () => {
    render(<BrandedQrCode value={mockLoginPayload} showLogo={false} />);
    expect(screen.queryByTestId("qr-center-emblem")).not.toBeInTheDocument();
  });
});
