import { useMemo } from "react";
import type {
  Job,
  JobDetail,
  Media,
  Provider,
  Source,
  Workspace,
} from "../../../shared/types/contracts";
import { mediaApi } from "../../../shared/api/mediaApi";
import { useInterval } from "../../../shared/lib/useInterval";
import { hasActiveJobs, isActiveStatus } from "../../../entities/job/model/job";
import { useResource } from "./useResource";

const EMPTY_WORKSPACES: Workspace[] = [];
const EMPTY_SOURCES: Source[] = [];
const EMPTY_MEDIA: Media[] = [];
const EMPTY_JOBS: Job[] = [];
const EMPTY_PROVIDERS: Provider[] = [];

export function useWorkspaces() {
  const resource = useResource(
    () => mediaApi.listWorkspaces(),
    "workspaces",
    "Workspaces could not be loaded.",
  );
  return { ...resource, workspaces: resource.data ?? EMPTY_WORKSPACES };
}

export function useProviders() {
  const resource = useResource(
    () => mediaApi.listProviders(),
    "providers",
    "Providers could not be loaded.",
  );
  return { ...resource, providers: resource.data ?? EMPTY_PROVIDERS };
}

/** Sources and their media for one workspace. */
export function useWorkspaceData(workspaceId: string) {
  const sources = useResource(
    () => mediaApi.listSources(workspaceId),
    workspaceId,
    "Sources could not be loaded.",
  );
  const media = useResource(
    () => mediaApi.listMedia(workspaceId),
    workspaceId,
    "Media could not be loaded.",
  );
  const indexing = useResource(
    () => mediaApi.indexingStatus(workspaceId).catch(() => null),
    workspaceId,
    "Indexing status could not be loaded.",
  );
  const limits = useResource(
    () => mediaApi.getMediaLimits(workspaceId),
    workspaceId,
    "The retained media limit could not be loaded.",
  );
  const processing = (indexing.data?.processingSourceCount ?? 0) > 0;
  useInterval(
    () => void Promise.all([sources.reload(true), indexing.reload(true)]),
    processing ? 3000 : null,
  );
  const status: "loading" | "ready" | "error" =
    sources.status === "error" || media.status === "error"
      ? "error"
      : sources.status === "loading" || media.status === "loading"
        ? "loading"
        : "ready";
  return {
    status,
    error: sources.error ?? media.error,
    sources: sources.data ?? EMPTY_SOURCES,
    media: media.data ?? EMPTY_MEDIA,
    indexing: indexing.data ?? null,
    limits: limits.data,
    limitsError: limits.status === "error" ? limits.error : null,
    reload: async () => {
      await Promise.all([sources.reload(), media.reload(), indexing.reload(true), limits.reload()]);
    },
    refresh: async () => {
      await Promise.all([
        sources.reload(true),
        media.reload(true),
        indexing.reload(true),
        limits.reload(true),
      ]);
    },
  };
}

/** Jobs poll quickly while any are active and slowly otherwise. */
export function useJobs(workspaceId: string) {
  const resource = useResource(
    () => mediaApi.listJobs(workspaceId),
    workspaceId,
    "Outcomes could not be loaded.",
  );
  const jobs = resource.data ?? EMPTY_JOBS;
  const delay = resource.status === "loading" ? null : hasActiveJobs(jobs) ? 3000 : 15000;
  useInterval(() => void resource.reload(true), delay);
  return { ...resource, jobs };
}

export function useJobDetail(workspaceId: string, jobId: string | null) {
  const resource = useResource<JobDetail | null>(
    () => (jobId ? mediaApi.getJob(jobId, workspaceId) : Promise.resolve(null)),
    `${workspaceId}:${jobId ?? ""}`,
    "Outcome details could not be loaded.",
  );
  const detail = useMemo(
    () => (resource.data && resource.data.id === jobId ? resource.data : null),
    [resource.data, jobId],
  );
  const active = detail ? isActiveStatus(detail.status) : false;
  useInterval(() => void resource.reload(true), active ? 2000 : null);
  return { ...resource, detail };
}
