import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";

type Media = {
  id: string;
  original_name: string;
  duration_seconds: number | null;
};

type Job = {
  id: string;
  status: string;
  progress: number;
  output_format: string;
  error: string | null;
};

const api = "http://localhost:8000";

function App() {
  const [media, setMedia] = useState<Media[]>([]);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [goal, setGoal] = useState("Create a practical learning checklist");
  const [format, setFormat] = useState("checklist");

  async function refresh() {
    const [mediaResponse, jobsResponse] = await Promise.all([
      fetch(`${api}/media`),
      fetch(`${api}/jobs`),
    ]);
    setMedia(await mediaResponse.json());
    setJobs(await jobsResponse.json());
  }

  useEffect(() => {
    void refresh();
  }, []);

  async function upload(file: File) {
    const form = new FormData();
    form.append("file", file);
    await fetch(`${api}/media`, { method: "POST", body: form });
    await refresh();
  }

  async function createJob() {
    if (!media[0]) return;
    await fetch(`${api}/jobs`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        mediaId: media[0].id,
        goal,
        outputFormat: format,
        provider: "ollama",
      }),
    });
    await refresh();
  }

  return (
    <main style={{ maxWidth: 960, margin: "40px auto", fontFamily: "sans-serif" }}>
      <h1>Media Transformer</h1>

      <section>
        <h2>1. Upload</h2>
        <input
          type="file"
          accept="audio/*,video/*"
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) void upload(file);
          }}
        />
        {media.map((item) => (
          <p key={item.id}>
            {item.original_name}
            {item.duration_seconds ? ` — ${Math.round(item.duration_seconds)} sec` : ""}
          </p>
        ))}
      </section>

      <section>
        <h2>2. Goal and format</h2>
        <textarea
          value={goal}
          onChange={(event) => setGoal(event.target.value)}
          rows={4}
          style={{ width: "100%" }}
        />
        <select value={format} onChange={(event) => setFormat(event.target.value)}>
          <option value="summary">Summary</option>
          <option value="presentation">Presentation</option>
          <option value="checklist">Checklist</option>
          <option value="training">Training</option>
          <option value="research">Research</option>
        </select>
        <button type="button" onClick={() => void createJob()} disabled={!media[0]}>
          Start processing
        </button>
      </section>

      <section>
        <h2>Jobs</h2>
        {jobs.map((job) => (
          <article key={job.id} style={{ borderBottom: "1px solid #ddd", padding: "8px 0" }}>
            <strong>{job.output_format}</strong> — {job.status} ({Math.round(job.progress * 100)}%)
            {job.error ? <p>{job.error}</p> : null}
          </article>
        ))}
      </section>
    </main>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
