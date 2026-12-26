"use client";
import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useToast } from "@/components/ui/toast";
import { Card, CardBody, CardHeader } from "@/components/ui/kit";
import { Trash2, Upload } from "@/lib/icons";
import { getToken } from "@/lib/api";
import { CloneStatus } from "@/components/echo/CloneStatus";
import { StyleDnaViewer } from "@/components/echo/StyleDnaViewer";
import { Waveform } from "@/components/echo/Waveform";
import {
  echoMediaUrl,
  fetchEchoTwin,
  importEchoSourceR2,
  pollEchoTwinBuild,
  removeEchoSource,
  startEchoTwinBuild,
  uploadEchoSource,
  type EchoBuildJob,
} from "@/lib/echo";

export function TwinStudio() {
  const qc = useQueryClient();
  const { toast } = useToast();
  const [token, setToken] = useState<string | null>(null);
  const [r2Key, setR2Key] = useState("");
  const [dragging, setDragging] = useState(false);
  const [activeJob, setActiveJob] = useState<EchoBuildJob | null>(null);

  useEffect(() => {
    void getToken().then(setToken);
  }, []);

  const { data, isLoading, error } = useQuery({
    queryKey: ["echo", "twin"],
    queryFn: fetchEchoTwin,
  });

  useEffect(() => {
    if (data?.build_job) setActiveJob(data.build_job);
  }, [data?.build_job]);

  const jobRunning = !!activeJob && ["queued", "transcribing", "extracting", "cloning"].includes(activeJob.status);

  useQuery({
    queryKey: ["echo", "twin-build", activeJob?.job_id],
    queryFn: () => pollEchoTwinBuild(activeJob!.job_id),
    enabled: !!activeJob?.job_id && jobRunning,
    refetchInterval: 2_000,
    select: res => {
      setActiveJob(res);
      if (res.status === "ready" || res.status === "failed") {
        void qc.invalidateQueries({ queryKey: ["echo", "twin"] });
      }
      return res;
    },
  });

  const uploadMut = useMutation({
    mutationFn: uploadEchoSource,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["echo", "twin"] });
      toast({ title: "Recording added.", variant: "success" });
    },
    onError: (err: { response?: { data?: { detail?: string } } }) => {
      toast({ title: err?.response?.data?.detail || "Could not upload recording.", variant: "error" });
    },
  });

  const importMut = useMutation({
    mutationFn: importEchoSourceR2,
    onSuccess: () => {
      setR2Key("");
      void qc.invalidateQueries({ queryKey: ["echo", "twin"] });
      toast({ title: "Recording imported from R2.", variant: "success" });
    },
    onError: (err: { response?: { data?: { detail?: string } } }) => {
      toast({ title: err?.response?.data?.detail || "Could not import R2 key.", variant: "error" });
    },
  });

  const removeMut = useMutation({
    mutationFn: removeEchoSource,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["echo", "twin"] });
      toast({ title: "Recording removed.", variant: "success" });
    },
  });

  const buildMut = useMutation({
    mutationFn: () => startEchoTwinBuild({ rep_name: data?.rep_name, language: data?.language }),
    onSuccess: res => {
      setActiveJob({ job_id: res.job_id, status: res.status, stage: res.status, error: null });
      toast({ title: "Twin rebuild queued.", variant: "success" });
    },
    onError: (err: { response?: { data?: { detail?: string } } }) => {
      toast({ title: err?.response?.data?.detail || "Could not start twin rebuild.", variant: "error" });
    },
  });

  const handleFiles = (files: FileList | null) => {
    if (!files) return;
    Array.from(files).forEach(f => uploadMut.mutate(f));
  };

  if (isLoading) {
    return <div className="h-80 rounded-[calc(var(--radius)+4px)] border border-[var(--haip-border)] bg-[var(--haip-surface)]" />;
  }

  if (error || !data) {
    return (
      <div className="rounded-xl border border-[var(--haip-status-danger-bg)] bg-[var(--haip-status-danger-bg)] px-4 py-3 text-[13.5px] text-[var(--haip-status-danger-fg)]">
        Could not load Voice Twin Studio.
      </div>
    );
  }

  const refUrl = echoMediaUrl(data.reference.url, token);

  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1.65fr)_minmax(280px,1fr)] lg:items-start">
      <div className="space-y-4">
        <Card>
          <CardHeader tone="plain" title="1. Source recordings" description="Add real rep calls for diarization and voice cloning" />
          <CardBody className="space-y-3 pt-1">
            <label
              onDragOver={e => {
                e.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={e => {
                e.preventDefault();
                setDragging(false);
                handleFiles(e.dataTransfer.files);
              }}
              className={`flex min-h-[112px] cursor-pointer flex-col items-center justify-center rounded-xl border border-dashed p-5 text-center transition-colors ${
                dragging
                  ? "border-primary bg-[var(--haip-primary-tint)]"
                  : "border-[var(--haip-border-strong)] bg-[var(--haip-surface)] hover:border-primary"
              }`}
            >
              <Upload size={20} className="text-primary" />
              <span className="mt-2 text-[13.5px] font-semibold text-[var(--haip-fg)]">
                Drop call recordings or click to upload
              </span>
              <span className="mt-0.5 text-[12px] text-[var(--haip-fg-subtle)]">
                MP3, WAV, M4A, OGG, FLAC, or WEBM (up to 25 MB each, max 20 files)
              </span>
              <input
                type="file"
                accept="audio/*"
                multiple
                className="sr-only"
                onChange={e => {
                  handleFiles(e.target.files);
                  e.target.value = "";
                }}
              />
            </label>

            <form
              onSubmit={e => {
                e.preventDefault();
                if (r2Key.trim()) importMut.mutate(r2Key.trim());
              }}
              className="flex flex-col gap-2 sm:flex-row"
            >
              <input
                value={r2Key}
                onChange={e => setR2Key(e.target.value)}
                placeholder="Import from R2 key (workspace-scoped)"
                aria-label="Import from R2 key"
                className="h-11 flex-1 rounded-xl border border-[var(--haip-border)] bg-[var(--haip-card)] px-3.5 text-[14px] text-[var(--haip-fg)] placeholder:text-[var(--haip-fg-subtle)] focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20"
              />
              <button
                type="submit"
                disabled={!r2Key.trim() || importMut.isPending}
                className="min-h-11 rounded-xl border border-[var(--haip-border)] bg-[var(--haip-card)] px-4 text-[13.5px] font-semibold text-[var(--haip-fg)] hover:border-[var(--haip-border-strong)] disabled:opacity-50"
              >
                Import from R2
              </button>
            </form>

            {data.sources.length === 0 ? (
              <p className="pt-1 text-[13px] text-[var(--haip-fg-subtle)]">
                Add a few recordings of your best rep. 20 minutes of real calls is enough.
              </p>
            ) : (
              <ul className="divide-y divide-[var(--haip-border)] rounded-xl border border-[var(--haip-border)]">
                {data.sources.map(src => (
                  <li key={src.source_id} className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-[13px]">
                    <div className="min-w-0">
                      <div className="truncate font-medium text-[var(--haip-fg)]">{src.filename}</div>
                      <div className="text-[12px] tabular-nums text-[var(--haip-fg-subtle)]">
                        {src.origin === "r2" ? "Imported from R2" : "Uploaded"}
                        {src.size_bytes ? ` · ${(src.size_bytes / 1024 / 1024).toFixed(1)} MB` : ""}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => removeMut.mutate(src.source_id)}
                      aria-label={`Remove ${src.filename}`}
                      className="flex size-10 shrink-0 items-center justify-center rounded-lg text-[var(--haip-icon-neutral)] hover:bg-[var(--hover-bg)] hover:text-[var(--haip-status-danger-fg)]"
                    >
                      <Trash2 size={16} />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </CardBody>
        </Card>

        <Card>
          <CardHeader tone="plain" title="2. Reference clip" description="Denoised solo-rep sample used for voice cloning" />
          <CardBody className="pt-1">
            {data.reference.exists ? (
              <div className="space-y-2">
                <Waveform
                  peaks={data.reference.peaks}
                  src={refUrl}
                  durationSeconds={data.reference.duration_s}
                  label="Voice reference audio"
                />
                <p className="text-[12px] tabular-nums text-[var(--haip-fg-subtle)]">
                  {data.reference.sample_rate ? `${Math.round(data.reference.sample_rate / 1000)} kHz` : "24 kHz"} · solo rep speech, denoised
                  {data.fillers > 0 ? ` · ${data.fillers} filler clip${data.fillers === 1 ? "" : "s"}` : ""}
                </p>
              </div>
            ) : (
              <p className="text-[13px] text-[var(--haip-fg-subtle)]">
                No reference clip rendered yet. Run a rebuild once source recordings are added.
              </p>
            )}
          </CardBody>
        </Card>

        <Card>
          <CardHeader tone="plain" title="3. Voice clone" description="Offline build via Sarvam & Gemini" />
          <CardBody className="pt-1">
            <CloneStatus
              clone={data.clone}
              job={activeJob}
              rebuilding={buildMut.isPending}
              canRebuild={data.sources.length > 0}
              onRebuild={() => buildMut.mutate()}
            />
          </CardBody>
        </Card>
      </div>

      <div className="lg:sticky lg:top-4">
        <StyleDnaViewer dna={data.style_dna} />
      </div>
    </div>
  );
}
