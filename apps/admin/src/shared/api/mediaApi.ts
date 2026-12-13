import type { Job, JobDetail, Media, SearchResult, Source, Workspace } from "../types/contracts";

export const API_URL = import.meta.env.VITE_API_URL ?? "http://localhost:8000";

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${API_URL}${path}`, init);
  if (!response.ok) {
    let message = `Request failed (${response.status})`;
    try {
      const body = (await response.json()) as { message?: string };
      if (body.message) message = body.message;
    } catch {
      // Keep the status-based fallback.
    }
    throw new Error(message);
  }
  return (await response.json()) as T;
}

export const mediaApi = {
  listWorkspaces: () => request<Workspace[]>("/workspaces"),
  createWorkspace: (body: { name: string; description?: string }) =>
    request<Workspace>("/workspaces", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  listSources: (workspaceId?: string) =>
    request<Source[]>(`/sources${workspaceId ? `?workspaceId=${encodeURIComponent(workspaceId)}` : ""}`),
  search: (q: string, workspaceId?: string) =>
    request<SearchResult[]>(`/search?q=${encodeURIComponent(q)}${workspaceId ? `&workspaceId=${encodeURIComponent(workspaceId)}` : ""}`),
  listMedia: () => request<Media[]>("/media"),
  uploadMedia: (file: File) => {
    const body = new FormData();
    body.append("file", file);
    return request<Media>("/media", { method: "POST", body });
  },
  listJobs: () => request<Job[]>("/jobs"),
  getJob: (id: string) => request<JobDetail>(`/jobs/${id}`),
  createJob: (body: { mediaId: string; workspaceId?: string; sourceId?: string; goal: string; outputFormat: string; provider: string }) =>
    request<{ id: string; status: string }>("/jobs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  cancelJob: (id: string) => request<{ id: string; status: string }>(`/jobs/${id}/cancel`, { method: "POST" }),
  retryJob: (id: string) => request<{ id: string; status: string }>(`/jobs/${id}/retry`, { method: "POST" }),
  listWorkspaces: () => request<Workspace[]>("/workspaces"),
  createWorkspace: (body: { name: string; description?: string }) =>
    request<Workspace>("/workspaces", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  listSources: (workspaceId: string) =>
    request<Source[]>(`/workspaces/${workspaceId}/sources`),
  createSource: (workspaceId: string, body: { name: string; sourceType?: "media" | "url" | "text"; mediaId?: string; externalUri?: string }) =>
    request<Source>(`/workspaces/${workspaceId}/sources`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  search: (workspaceId: string, query: string) =>
    request<SearchResult[]>(`/workspaces/${workspaceId}/search?q=${encodeURIComponent(query)}`),
};
