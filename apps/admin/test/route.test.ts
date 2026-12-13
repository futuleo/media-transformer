import assert from "node:assert/strict";
import test from "node:test";
import {
  buildPath,
  isPlainLeftClick,
  parseRoute,
  ROOT_ROUTE,
  switchWorkspace,
  type Route,
} from "../src/shared/lib/route";

const routes: Route[] = [
  { workspaceId: "ws-1", view: "sources", jobId: null },
  { workspaceId: "ws-1", view: "outcomes", jobId: null },
  { workspaceId: "ws-1", view: "new", jobId: null },
  { workspaceId: "ws-1", view: "outcomes", jobId: "job-9" },
  { workspaceId: "ws-1", view: "search", jobId: null },
  { workspaceId: "a b/c", view: "outcomes", jobId: "j/1 ?" },
];

test("every screen has a real path and round-trips through the parser", () => {
  for (const route of routes) assert.deepEqual(parseRoute(buildPath(route)), route);
  assert.equal(buildPath(routes[0]), "/workspaces/ws-1/sources");
  assert.equal(buildPath(routes[2]), "/workspaces/ws-1/outcomes/new");
  assert.equal(buildPath(routes[3]), "/workspaces/ws-1/outcomes/job-9");
});

test("the wizard path is never read as an outcome id", () => {
  assert.deepEqual(parseRoute("/workspaces/ws/outcomes/new"), {
    workspaceId: "ws",
    view: "new",
    jobId: null,
  });
});

test("unknown, partial, or malformed paths resolve to the root route", () => {
  for (const path of [
    "/",
    "",
    "/foo",
    "/workspaces",
    "/workspaces/ws",
    "/workspaces/ws/unknown",
    "/workspaces/ws/sources/extra",
    "/workspaces/ws/outcomes/a/b",
    "/workspaces/%E0%A4%A/sources",
  ]) {
    assert.deepEqual(parseRoute(path), ROOT_ROUTE, path);
  }
  assert.deepEqual(parseRoute("/workspaces/ws/sources/"), {
    workspaceId: "ws",
    view: "sources",
    jobId: null,
  });
});

test("switching workspace keeps the section and drops the outcome selection", () => {
  const next = switchWorkspace({ workspaceId: "a", view: "outcomes", jobId: "job-1" }, "b");
  assert.deepEqual(next, { workspaceId: "b", view: "outcomes", jobId: null });
  assert.equal(buildPath({ workspaceId: null, view: "sources", jobId: null }), "/");
});

test("only plain left clicks are handled in-app", () => {
  const base = {
    button: 0,
    metaKey: false,
    ctrlKey: false,
    shiftKey: false,
    altKey: false,
    defaultPrevented: false,
  };
  assert.equal(isPlainLeftClick(base), true);
  for (const change of [
    { button: 1 },
    { metaKey: true },
    { ctrlKey: true },
    { shiftKey: true },
    { altKey: true },
    { defaultPrevented: true },
  ]) {
    assert.equal(isPlainLeftClick({ ...base, ...change }), false);
  }
});
