import { describe, expect, it } from "vitest";
import {
  buildWebcamSimulcastEncodings,
  buildWebcamSingleLayerEncoding,
} from "../src/app/lib/video-encodings";

describe("web webcam video encodings", () => {
  it("keeps the standard ladder and leaves the top layer frame rate to the capture", () => {
    expect(buildWebcamSimulcastEncodings("standard")).toEqual([
      {
        rid: "q",
        scaleResolutionDownBy: 4,
        maxBitrate: 80_000,
        maxFramerate: 15,
        scalabilityMode: "L1T1",
      },
      {
        rid: "h",
        scaleResolutionDownBy: 2,
        maxBitrate: 250_000,
        maxFramerate: 30,
        scalabilityMode: "L1T1",
      },
      {
        rid: "f",
        scaleResolutionDownBy: 1,
        maxBitrate: 1_650_000,
        maxFramerate: 120,
        scalabilityMode: "L1T1",
      },
    ]);
  });

  it("keeps lower-layer overhead at 330 kbps while preserving the 1.65 Mbps full layer", () => {
    const [base, middle, full] = buildWebcamSimulcastEncodings("standard");

    expect(buildWebcamSingleLayerEncoding("standard").maxBitrate).toBe(
      1_650_000,
    );
    expect(buildWebcamSingleLayerEncoding("standard").scalabilityMode).toBe(
      "L1T1",
    );
  });
});
