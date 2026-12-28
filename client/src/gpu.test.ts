import { describe, expect, it } from "vitest";
import { cardName, framesASecond, isSoftware } from "./gpu";

describe("cardName: a graphics card in words a person knows", () => {
  it("takes the card out of the drawing layer's wrapping", () => {
    expect(
      cardName("ANGLE (AMD, AMD Radeon 780M Graphics (0x00001900) Direct3D11 vs_5_0 ps_5_0, D3D11)"),
    ).toBe("AMD Radeon 780M Graphics");
    expect(
      cardName(
        "ANGLE (NVIDIA, NVIDIA GeForce RTX 4060 Laptop GPU (0x000028E0) Direct3D11 vs_5_0 ps_5_0, D3D11)",
      ),
    ).toBe("NVIDIA GeForce RTX 4060 Laptop GPU");
    expect(cardName("ANGLE (Intel, Intel(R) UHD Graphics 620, OpenGL 4.6)")).toBe(
      "Intel(R) UHD Graphics 620",
    );
  });
  it("keeps a plain name, and says nothing when there is none", () => {
    expect(cardName("Apple M2")).toBe("Apple M2");
    expect(cardName("")).toBeNull();
    expect(cardName(null)).toBeNull();
  });
});

describe("framesASecond", () => {
  it("rounds down, so 34 ms is 29 frames, under the 30 the town needs", () => {
    expect(framesASecond(34)).toBe(29);
    expect(framesASecond(0)).toBe(0);
  });
});

describe("isSoftware: 3D drawn without a graphics card", () => {
  it("knows the browsers' and the systems' own", () => {
    for (const name of [
      "ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)",
      "llvmpipe (LLVM 15.0.7, 256 bits)",
      "ANGLE (Microsoft, Microsoft Basic Render Driver (0x0000008C) Direct3D11 vs_5_0 ps_5_0, D3D11)",
    ])
      expect(isSoftware(name), name).toBe(true);
  });
  it("leaves a graphics card, and one the browser won't name, to be measured", () => {
    for (const name of [
      "ANGLE (AMD, AMD Radeon 780M Graphics (0x00001900) Direct3D11 vs_5_0 ps_5_0, D3D11)",
      "Apple M2",
      "Mesa Intel(R) UHD Graphics",
      "",
      null,
    ])
      expect(isSoftware(name), String(name)).toBe(false);
  });
});
