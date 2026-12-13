import assert from "node:assert/strict";
import test from "node:test";
import type { Source } from "../src/shared/types/contracts";
import { isProcessable, sourceState } from "../src/entities/source/model/source";
import { describeImportError } from "../src/features/source-add/model/importUrl";
import { ApiError } from "../src/shared/api/mediaApi";
import { limitCopy } from "../src/entities/media/model/media";

const base: Source = {
  id: "s",
  workspaceId: "w",
  name: "n",
  sourceType: "media",
  mediaId: "m",
  status: "ready",
  createdAt: "",
  updatedAt: "",
};

test("source state distinguishes retained, processing, cleaned up, unavailable", () => {
  assert.equal(sourceState(base), "retained");
  assert.equal(sourceState(base, new Set(["s"])), "processing");
  assert.equal(sourceState({ ...base, mediaFileStatus: "deleted" }), "cleaned_up");
  assert.equal(sourceState({ ...base, status: "failed" }), "unavailable");
  assert.equal(sourceState({ ...base, mediaId: undefined }), null);
});

test("cleaned up sources cannot start new jobs", () => {
  assert.equal(isProcessable({ ...base, mediaFileStatus: "deleted" }), false);
  assert.equal(isProcessable(base), true);
});

test("limit copy uses the server value and structured errors are explained", () => {
  const copy = limitCopy({ limitGb: 250, pendingGb: 10, remainingGb: 240 });
  assert.match(copy, /250 GB/);
  assert.match(copy, /240 GB remaining/);
  assert.match(
    describeImportError(new ApiError("x", 413, "UPLOAD_BATCH_TOO_LARGE"), "f"),
    /retained original media/,
  );
});
