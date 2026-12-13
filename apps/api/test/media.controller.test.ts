import assert from "node:assert/strict";
import test from "node:test";
import { MediaController } from "../src/media.controller.js";
import { HealthController } from "../src/health.controller.js";
import { MediaService } from "../src/media.service.js";

test("health endpoint returns a stable response", () => {
  const controller = new HealthController();
  assert.deepEqual(controller.get(), { status: "ok" });
});

test("media controller delegates list and upload to media service", async () => {
  const media = {
    id: "media-1",
    originalName: "sample.mp4",
    sha256: "abc",
    contentType: "video/mp4",
    sizeBytes: 12,
    createdAt: "2026-01-01T00:00:00.000Z",
  };
  const mediaService = Object.create(MediaService.prototype) as MediaService;
  Object.assign(mediaService, {
    list: () => [media],
    upload: (file: Express.Multer.File) => ({ ...media, originalName: file.originalname }),
  });
  const controller = new MediaController(mediaService);
  assert.deepEqual(controller.list(), [media]);
  const uploaded = await controller.upload({ originalname: "other.mp4" } as Express.Multer.File);
  assert.equal(uploaded.originalName, "other.mp4");
});

test("media service rejects an over-limit batch with 413 before writing", () => {
  const service = Object.create(MediaService.prototype) as MediaService;
  Object.assign(service, {
    limits: { maxBatchBytes: 100 },
    storage: { store: { pendingMediaBytes: () => 40 } },
  });
  const file = (size: number) => ({ size }) as Express.Multer.File;
  assert.doesNotThrow(() => service.checkLimits([file(30), file(30)], "w"));
  assert.throws(
    () => service.checkLimits([file(30), file(31)], "w"),
    (error: { getStatus?: () => number }) => error.getStatus?.() === 413,
  );
});

test("media limits report effective GB limit, pending and remaining", () => {
  const service = Object.create(MediaService.prototype) as MediaService;
  Object.assign(service, {
    limits: { maxBatchBytes: 100_000_000_000 },
    storage: {
      store: {
        getWorkspace: () => ({ id: "w" }),
        pendingMediaBytes: () => 40_000_000_000,
      },
    },
  });
  assert.deepEqual(service.limitsFor("w"), { limitGb: 100, pendingGb: 40, remainingGb: 60 });
});

test("discard maps active jobs to 409 and returns the released media", () => {
  const service = Object.create(MediaService.prototype) as MediaService;
  const store = { releaseMediaSource: (): unknown => ({ released: false, reason: "job_active" }) };
  const media = {
    id: "m",
    workspaceId: "w",
    originalName: "a",
    path: "/x",
    sha256: "h",
    createdAt: "",
  };
  Object.assign(service, {
    get: () => media,
    storage: { store },
  });
  assert.throws(
    () => service.discard("m", "w"),
    (error: { getStatus?: () => number }) => error.getStatus?.() === 409,
  );
  store.releaseMediaSource = () => ({ released: true });
  assert.equal(service.discard("m", "w").id, "m");
});
