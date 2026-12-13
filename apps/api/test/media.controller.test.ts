import assert from "node:assert/strict";
import test from "node:test";
import { BadRequestException } from "@nestjs/common";
import { MediaController } from "../src/media.controller.js";

test("health endpoint returns a stable response", () => {
  const controller = new MediaController();
  assert.deepEqual(controller.health(), { status: "ok" });
});

test("job creation validates a goal and supported output format", async () => {
  const controller = new MediaController();
  await assert.rejects(
    controller.createJob({ goal: "" }),
    (error: unknown) => error instanceof BadRequestException,
  );
  await assert.rejects(
    controller.createJob({
      goal: "Test",
      outputFormat: "unsupported" as never,
    }),
    /Supported formats/,
  );
});
