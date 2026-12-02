"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import {
  DIFFICULTIES,
  DIFFICULTY_LABELS,
  EXERCISE_CATEGORIES,
  EXERCISE_CATEGORY_LABELS,
  type ContentJob,
  type ContentJobStatus,
  type Difficulty,
  type ExerciseCategory,
} from "@yconic/shared-types";
import { LoginRequired } from "@/user/components/creator-ui";
import { Button, ICONS, INPUT_CLASS, Section } from "@/user/components/ui";
import { createCreatorApi, creatorErrorMessage } from "@/user/lib/creator-api";
import { usePage, usePageCommands, useShell } from "@/user/lib/shell";

/** 분석 단계마다 올린 사람에게 보여 줄 말. 실제로 하는 일을 적는다 (음성 파일은 이때 만들지 않는다) */
const STAGE_MESSAGES: Record<ContentJobStatus, string> = {
  QUEUED: "분석 차례를 기다리고 있습니다.",
  ANALYZING_VIDEO: "영상에서 장면을 뽑고 있습니다.",
  EXTRACTING_STEPS: "강사가 하는 말을 받아 적고 있습니다.",
  GENERATING_SCRIPT: "AI가 단계를 나누고 음성 안내를 쓰고 있습니다.",
  GENERATING_TTS: "음성 안내를 정리하고 있습니다.",
  COMPLETED: "분석이 끝났습니다.",
  FAILED: "분석에 실패했습니다.",
};

const POLL_MS = 1200;

/** 진행 막대. 숫자는 글자로도 적는다 */
function ProgressBar({ label, percent }: { label: string; percent: number }) {
  const value = Math.max(0, Math.min(100, Math.round(percent)));
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-baseline justify-between gap-4 text-[19px] font-bold">
        <span>{label}</span>
        <span className="tabular-nums text-accent">{value}%</span>
      </div>
      <div role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={value} className="h-3 overflow-hidden rounded-full bg-line">
        <div className="h-full rounded-full bg-accent transition-[width] duration-500" style={{ width: `${value}%` }} />
      </div>
    </div>
  );
}

/**
 * 새 콘텐츠 만들기 (/my/contents/new).
 * 영상 파일을 고르고 "분석 시작" → 올리기 → AI 분석 → 끝나면 확인 화면으로 간다.
 */
export default function NewContentPage() {
  const { account, say } = useShell();
  const router = useRouter();
  const api = useMemo(() => createCreatorApi(), []);
  const [title, setTitle] = useState("");
  const [category, setCategory] = useState<ExerciseCategory>("STRENGTH");
  const [difficulty, setDifficulty] = useState<Difficulty>("BEGINNER");
  const [note, setNote] = useState("");
  const [file, setFile] = useState<File | null>(null);
  /** 올리는 중이면 0~1, 아니면 null */
  const [uploading, setUploading] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [job, setJob] = useState<ContentJob | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  usePage({ mode: "supply", title: "새 콘텐츠 만들기", chips: ["분석 시작", "내 콘텐츠"] });

  const analyzing = !!job && job.status !== "COMPLETED" && job.status !== "FAILED";
  const busy = uploading !== null || analyzing;

  // 작업이 끝날 때까지 상태를 확인한다
  useEffect(() => {
    if (!job || job.status === "COMPLETED" || job.status === "FAILED") return;
    const timer = window.setTimeout(() => {
      api
        .getJob(job.id)
        .then((next) => {
          setJob(next);
          if (next.status === "COMPLETED" && next.contentId) {
            void say("분석이 끝났습니다. 단계별 안내를 확인하고 공개를 요청해 주세요.");
            router.replace(`/my/contents/${encodeURIComponent(next.contentId)}`);
          }
          if (next.status === "FAILED") {
            setJob(null);
            setError(`분석에 실패했습니다. ${next.failureReason ?? ""} 다른 영상으로 다시 시도해 주세요.`);
            void say("분석에 실패했습니다. 다른 영상으로 다시 시도해 주세요.");
          }
        })
        .catch((e) => {
          setJob(null);
          setError(creatorErrorMessage(e));
        });
    }, POLL_MS);
    return () => window.clearTimeout(timer);
  }, [api, job, router, say]);

  // 올리는 중에 창을 닫으려 하면 브라우저가 한 번 묻는다 (닫으면 올리기가 끊긴다)
  useEffect(() => {
    if (uploading === null) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [uploading]);

  async function start() {
    if (busy) return;
    if (!file) {
      setError("운동 영상 파일을 골라 주세요.");
      void say("먼저 운동 영상 파일을 골라 주세요.");
      return;
    }
    if (!title.trim()) {
      setError("운동 이름을 적어 주세요.");
      void say("운동 이름을 먼저 적어 주세요.");
      return;
    }
    setError(null);
    setUploading(0);
    void say("영상을 올리고 분석을 시작합니다.");
    let videoId: string | null = null;
    try {
      const video = await api.uploadVideo(file, (f) => setUploading(f));
      videoId = video.id;
      const created = await api.createJob({ videoId, title: title.trim(), category, difficulty, requestNote: note.trim() });
      setJob(created);
    } catch (e) {
      // 작업을 만들지 못했으면 올린 영상을 지운다
      if (videoId) await api.deleteVideo(videoId).catch(() => undefined);
      setError(creatorErrorMessage(e));
      void say(`분석을 시작하지 못했습니다. ${creatorErrorMessage(e)}`);
    } finally {
      setUploading(null);
    }
  }

  usePageCommands((text) => {
    if (text.includes("분석")) {
      void start();
      return true;
    }
    return false;
  });

  if (!account) return <LoginRequired />;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    void start();
  };

  const working = busy || job?.status === "COMPLETED";
  return (
    <>
      {working && (
        <Section id="progress-title" title={uploading !== null ? "1 / 2  영상을 올리고 있습니다" : "2 / 2  AI가 영상을 분석하고 있습니다"}>
          <div role="status" className="flex flex-col gap-4 rounded-2xl border-2 border-info bg-panel px-5 py-[22px]">
            {uploading !== null ? (
              <>
                <ProgressBar label="영상 올리기" percent={uploading * 100} />
                <p className="m-0 text-[19px]">
                  <b>{file?.name}</b> 파일을 올리고 있습니다. 다 올라갈 때까지 이 화면을 닫지 마세요.
                </p>
              </>
            ) : (
              <>
                <ProgressBar label="AI 분석" percent={job?.progress ?? 0} />
                <p className="m-0 text-[19px]">{job ? STAGE_MESSAGES[job.status] : ""}</p>
                <p className="m-0 text-[17px] text-ink-3">
                  영상 길이만큼 걸립니다 (4분 영상이면 3~4분). 끝나면 확인 화면으로 넘어갑니다. 이 화면을 떠나도 분석은 계속되고, 끝나면 내 콘텐츠에 나타납니다.
                </p>
              </>
            )}
          </div>
        </Section>
      )}
      {/* 올리는 동안에도 폼은 그대로 둔다(감추기만). 실패했을 때 고른 파일과 적은 내용이 남아 있게 */}
      <Section id="new-title" title="운동 영상 올리기" className={working ? "hidden" : ""}>
        <ol className="m-0 flex list-none flex-wrap gap-x-6 gap-y-1 p-0 text-[18px] text-ink-2">
          <li>
            <b className="text-accent">1.</b> 영상을 올리면
          </li>
          <li>
            <b className="text-accent">2.</b> AI가 단계를 나누고 음성 안내를 씁니다
          </li>
          <li>
            <b className="text-accent">3.</b> 확인하고 공개를 요청하면 운영자가 공개합니다
          </li>
        </ol>
        <form ref={formRef} onSubmit={submit} noValidate className="flex flex-col gap-5">
          <label htmlFor="new-video" className="flex flex-col gap-2">
            <span className="text-[21px] font-bold">운동 영상 파일</span>
            <input
              id="new-video"
              type="file"
              accept="video/*"
              onChange={(e) => {
                const f = e.target.files?.[0] ?? null;
                setFile(f);
                if (f) void say(`${f.name} 파일을 골랐습니다.`);
              }}
              aria-describedby="new-video-help"
              className="min-h-[68px] w-full rounded-2xl border-[3px] border-dashed border-control bg-panel p-[18px] text-[18px] text-ink"
            />
            <span id="new-video-help" className="text-[17px] text-ink-3">
              {file ? `선택됨: ${file.name}` : "mp4나 webm 영상을 골라 주세요."}
            </span>
          </label>
          <label htmlFor="new-title-input" className="flex flex-col gap-2">
            <span className="text-[21px] font-bold">운동 이름</span>
            <input id="new-title-input" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} placeholder="예: 사이드 레그 레이즈" className={INPUT_CLASS} />
          </label>
          <div className="flex flex-wrap gap-4">
            <label htmlFor="new-category" className="flex min-w-[200px] flex-1 flex-col gap-2">
              <span className="text-[21px] font-bold">분류</span>
              <select id="new-category" value={category} onChange={(e) => setCategory(e.target.value as ExerciseCategory)} className={INPUT_CLASS}>
                {EXERCISE_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {EXERCISE_CATEGORY_LABELS[c]}
                  </option>
                ))}
              </select>
            </label>
            <label htmlFor="new-difficulty" className="flex min-w-[200px] flex-1 flex-col gap-2">
              <span className="text-[21px] font-bold">난이도</span>
              <select id="new-difficulty" value={difficulty} onChange={(e) => setDifficulty(e.target.value as Difficulty)} className={INPUT_CLASS}>
                {DIFFICULTIES.map((d) => (
                  <option key={d} value={d}>
                    {DIFFICULTY_LABELS[d]}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <label htmlFor="new-note" className="flex flex-col gap-2">
            <span className="text-[21px] font-bold">AI에게 전할 말 (선택)</span>
            <textarea
              id="new-note"
              rows={2}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="예: 의자를 잡고 하는 동작입니다."
              className="w-full rounded-2xl border-[3px] border-ink bg-bg px-4 py-3.5 text-[19px] leading-normal text-ink placeholder:text-ink-3"
            />
          </label>
          {error && (
            <p role="alert" className="m-0 rounded-2xl border-2 border-warn bg-warn-tint px-[18px] py-4 font-bold text-warn-ink">
              {error}
            </p>
          )}
          <Button type="submit" tone="primary" size="xl" icon={ICONS.upload}>
            올리고 분석 시작
          </Button>
        </form>
      </Section>
    </>
  );
}
