import type {
  IndexingStatus,
  Job,
  JobDetail,
  Media,
  MediaLimits,
  Provider,
  SearchResult,
  Source,
  Workspace,
} from "../types/contracts";

export const API_URL = import.meta.env?.VITE_API_URL ?? "http://localhost:8000";

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${API_URL}${path}`, init);
  } catch {
    throw new ApiError(`Could not reach the API at ${API_URL}. Check that it is running.`, 0);
  }
  if (!response.ok) {
    let message = `Request failed (${response.status})`;
    let code: string | undefined;
    try {
      const body = (await response.json()) as {
        message?: string;
        error?: { message?: string; code?: string };
      };
      if (body.error?.message) message = body.error.message;
      else if (body.message) message = body.message;
      code = body.error?.code;
    } catch {
      // Keep the status-based fallback.
    }
    throw new ApiError(message, response.status, code);
  }
  return (await response.json()) as T;
}

export function mediaFileUrl(mediaId: string, workspaceId: string): string {
  return `${API_URL}/media/${encodeURIComponent(mediaId)}/file?workspaceId=${encodeURIComponent(workspaceId)}`;
}

export const mediaApi = {
  listProviders: () => request<Provider[]>("/providers"),
  listWorkspaces: () => request<Workspace[]>("/workspaces"),
  createWorkspace: (body: { name: string; description?: string }) =>
    request<Workspace>("/workspaces", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  updateWorkspace: (id: string, body: { name?: string; description?: string }) =>
    request<Workspace>(`/workspaces/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  deleteWorkspace: (id: string) =>
    request<{ deleted: true }>(`/workspaces/${id}`, { method: "DELETE" }),
  listMedia: (workspaceId?: string) =>
    request<Media[]>(
      `/media${workspaceId ? `?workspaceId=${encodeURIComponent(workspaceId)}` : ""}`,
    ),
  getMediaLimits: (workspaceId?: string) =>
    request<MediaLimits>(
      `/media/limits${workspaceId ? `?workspaceId=${encodeURIComponent(workspaceId)}` : ""}`,
    ),
  uploadMedia: (file: File, workspaceId?: string) => {
    const body = new FormData();
    body.append("file", file);
    if (workspaceId) body.append("workspaceId", workspaceId);
    return request<Media>("/media", { method: "POST", body });
  },
  importUrl: (body: { url: string; workspaceId?: string; rightsConfirmed: boolean }) =>
    request<Media>("/media/url", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  listJobs: (workspaceId?: string) =>
    request<Job[]>(`/jobs${workspaceId ? `?workspaceId=${encodeURIComponent(workspaceId)}` : ""}`),
  getJob: (id: string, workspaceId?: string) =>
    request<JobDetail>(
      `/jobs/${id}${workspaceId ? `?workspaceId=${encodeURIComponent(workspaceId)}` : ""}`,
    ),
  createJob: (body: {
    mediaId?: string;
    workspaceId?: string;
    sourceId?: string;
    sourceIds?: string[];
    goal: string;
    outputFormat: string;
    provider: string;
    externalTrafficAcknowledged?: boolean;
  }) =>
    request<{ id: string; status: string }>("/jobs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  cancelJob: (id: string, workspaceId?: string) =>
    request<{ id: string; status: string }>(
      `/jobs/${id}/cancel${workspaceId ? `?workspaceId=${encodeURIComponent(workspaceId)}` : ""}`,
      { method: "POST" },
    ),
  retryJob: (id: string, workspaceId?: string, externalTrafficAcknowledged?: boolean) =>
    request<{ id: string; status: string }>(
      `/jobs/${id}/retry${workspaceId ? `?workspaceId=${encodeURIComponent(workspaceId)}` : ""}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ externalTrafficAcknowledged }),
      },
    ),
  deleteJob: (id: string, workspaceId: string) =>
    request<{ deleted: true }>(`/jobs/${id}?workspaceId=${encodeURIComponent(workspaceId)}`, {
      method: "DELETE",
    }),
  listSources: (workspaceId: string) => request<Source[]>(`/workspaces/${workspaceId}/sources`),
  createSource: (
    workspaceId: string,
    body: {
      name: string;
      sourceType?: "media" | "url" | "text";
      mediaId?: string;
      externalUri?: string;
    },
  ) =>
    request<Source>(`/workspaces/${workspaceId}/sources`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  updateSource: (workspaceId: string, sourceId: string, body: { name?: string }) =>
    request<Source>(`/workspaces/${workspaceId}/sources/${sourceId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  deleteSource: (workspaceId: string, sourceId: string) =>
    request<{ deleted: true }>(`/workspaces/${workspaceId}/sources/${sourceId}`, {
      method: "DELETE",
    }),
  createTextSource: (
    workspaceId: string,
    body: { name: string; text: string; rightsConfirmed: boolean },
  ) =>
    request<Source>(`/workspaces/${workspaceId}/sources/text`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  uploadPdfSource: (workspaceId: string, file: File, rightsConfirmed: boolean) => {
    const body = new FormData();
    body.append("file", file);
    body.append("rightsConfirmed", String(rightsConfirmed));
    return request<Source>(`/workspaces/${workspaceId}/sources/pdf`, {
      method: "POST",
      body,
    });
  },
  search: (workspaceId: string, query: string) =>
    request<SearchResult[]>(`/workspaces/${workspaceId}/search?q=${encodeURIComponent(query)}`),
  previewRag: (workspaceId: string, query: string, sourceIds?: string[]) => {
    const scope = sourceIds?.length ? `&sourceIds=${encodeURIComponent(sourceIds.join(","))}` : "";
    return request<SearchResult[]>(
      `/workspaces/${workspaceId}/rag/preview?q=${encodeURIComponent(query)}${scope}`,
    );
  },
  indexingStatus: (workspaceId: string) =>
    request<IndexingStatus>(`/workspaces/${workspaceId}/indexing-status`),
};
