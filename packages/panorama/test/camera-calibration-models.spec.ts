import { describe, expect, it } from 'vitest';
import { hasAccuratePanoramaCalibration, projectLensCpu } from '../src/calibrated-renderer';
import { createRealtimeStitchCalibration } from '../src/realtime-renderer';
import type { PanoramaAssetManifest, PanoramaLens, PanoramaVideoTrack } from '../src/wasm-processor';

function makeTrack(id: number, width = 512, height = 512): PanoramaVideoTrack {
  return {
    id,
    codec: 'avc1',
    decoderConfig: '01640033',
    width,
    height,
    timescale: 30,
    samples: [{ offset: 0, size: 1, pts: 0, duration: 1, key: true }]
  };
}

describe('additional fisheye and equirectangular camera calibration models (Track B > M1)', () => {
  it('projects equidistant (Kannala-Brandt) fisheye rays accurately with and without k1..k4 radial distortion', () => {
    const baseLens: PanoramaLens = {
      width: 512,
      height: 512,
      fx: 160,
      fy: 160,
      cx: 256,
      cy: 256,
      radial: [0, 0, 0, 0],
      extrinsicQuaternion: [1, 0, 0, 0]
    };

    // Optical axis (0, 0, 1) -> principal point (256.5 / 512, 256.5 / 512)
    const center = projectLensCpu([0, 0, 1], baseLens, 'equidistant');
    expect(center).toBeDefined();
    expect(center![0]).toBeCloseTo(256.5 / 512, 6);
    expect(center![1]).toBeCloseTo(256.5 / 512, 6);

    // 45 degrees off-axis in +X: r = fx * (pi / 4)
    const s = Math.SQRT1_2;
    const deg45 = projectLensCpu([s, 0, s], baseLens, 'equidistant');
    expect(deg45).toBeDefined();
    const expectedX = 256 + 160 * (Math.PI / 4);
    expect(deg45![0]).toBeCloseTo((expectedX + 0.5) / 512, 6);
    expect(deg45![1]).toBeCloseTo(256.5 / 512, 6);

    // With Kannala-Brandt distortion k1 = -0.05, k2 = 0.01
    const distortedLens: PanoramaLens = { ...baseLens, radial: [-0.05, 0.01, 0, 0] };
    const theta = Math.PI / 4;
    const thetaD = theta * (1 - 0.05 * theta ** 2 + 0.01 * theta ** 4);
    const distorted = projectLensCpu([s, 0, s], distortedLens, 'equidistant');
    expect(distorted).toBeDefined();
    expect(distorted![0]).toBeCloseTo((256 + 160 * thetaD + 0.5) / 512, 6);

    // Behind hemisphere (> 99 deg) returns undefined
    expect(projectLensCpu([0, 0, -1], baseLens, 'equidistant')).toBeUndefined();
  });

  it('validates dual-lens equidistant calibration and adapts it to StitchCalibration', () => {
    const manifest: PanoramaAssetManifest = {
      vendor: 'unknown',
      cameraModel: 'Generic Equidistant 360',
      format: 'insv',
      textureOrigin: 'top-left',
      projection: { kind: 'equidistant' },
      calibrationSource: 'embedded',
      confidence: 'high',
      tracks: [makeTrack(1, 1024, 512)],
      lenses: [
        {
          sourceTrackId: 1,
          sourceRect: { x: 0, y: 0, width: 0.5, height: 1 },
          width: 512,
          height: 512,
          fx: 150,
          fy: 150,
          cx: 256,
          cy: 256,
          radial: [-0.02, 0.004, 0, 0],
          extrinsicQuaternion: [1, 0, 0, 0]
        },
        {
          sourceTrackId: 1,
          sourceRect: { x: 0.5, y: 0, width: 0.5, height: 1 },
          width: 512,
          height: 512,
          fx: 150,
          fy: 150,
          cx: 256,
          cy: 256,
          radial: [-0.02, 0.004, 0, 0],
          extrinsicQuaternion: [0, 0, 1, 0]
        }
      ],
      warnings: []
    };

    expect(hasAccuratePanoramaCalibration(manifest)).toBe(true);
    const stitch = createRealtimeStitchCalibration(manifest);
    expect(stitch).toBeDefined();
    expect(stitch?.front.projectionModel).toBe('equidistant');
    expect(stitch?.back.projectionModel).toBe('equidistant');
    expect(stitch?.front.radial).toEqual([-0.02, 0.004, 0, 0]);
    expect(stitch?.imageSize).toEqual([1024, 512]);
  });

  it('projects equirectangular 360 rays across cardinal directions, poles, and yaw extrinsics', () => {
    const identityLens: PanoramaLens = {
      width: 2048,
      height: 1024,
      extrinsicQuaternion: [1, 0, 0, 0]
    };

    // Forward (+Z) -> (0.5, 0.5)
    const fwd = projectLensCpu([0, 0, 1], identityLens, 'equirectangular')!;
    expect(fwd[0]).toBeCloseTo(0.5, 6);
    expect(fwd[1]).toBeCloseTo(0.5, 6);

    // Right (+X) -> (0.75, 0.5), Left (-X) -> (0.25, 0.5)
    const right = projectLensCpu([1, 0, 0], identityLens, 'equirectangular')!;
    const left = projectLensCpu([-1, 0, 0], identityLens, 'equirectangular')!;
    expect(right[0]).toBeCloseTo(0.75, 6);
    expect(right[1]).toBeCloseTo(0.5, 6);
    expect(left[0]).toBeCloseTo(0.25, 6);
    expect(left[1]).toBeCloseTo(0.5, 6);

    // Zenith (+Y) -> v = 0, Nadir (-Y) -> v = 1
    expect(projectLensCpu([0, 1, 0], identityLens, 'equirectangular')![1]).toBeCloseTo(0, 6);
    expect(projectLensCpu([0, -1, 0], identityLens, 'equirectangular')![1]).toBeCloseTo(1, 6);

    // 90 deg yaw rotation around Y axis shifts forward (+Z) to u = 0.25
    const yaw90Lens: PanoramaLens = {
      ...identityLens,
      extrinsicQuaternion: [Math.SQRT1_2, 0, Math.SQRT1_2, 0]
    };
    const rotated = projectLensCpu([0, 0, 1], yaw90Lens, 'equirectangular')!;
    expect(rotated[0]).toBeCloseTo(0.25, 6);
    expect(rotated[1]).toBeCloseTo(0.5, 6);
  });
});
