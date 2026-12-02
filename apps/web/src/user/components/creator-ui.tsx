"use client";

import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef } from "react";
import type { ContentStatus, MyContent } from "@yconic/shared-types";
import { useShell } from "@/user/lib/shell";

/**
 * 올린 사람에게 보여 줄 상태 이름. 관리자 화면과 같은 말을 쓴다 (공개 · 비공개 · 공개 요청 · 보관).
 * 올린 사람이 할 일이 있는 상태는 그 일을 이름에 적는다.
 */
export const CREATOR_STATUS_LABELS: Record<ContentStatus, string> = {
  DRAFT: "비공개",
  IN_REVIEW: "공개 요청",
  CHANGES_REQUESTED: "비공개 · 고쳐 주세요",
  APPROVED: "비공개 · 곧 공개",
  PUBLISHED: "공개",
  ARCHIVED: "보관",
};

/** 올린 사람에게 보여 줄 상태 설명 */
export function creatorStatusNote(c: Pick<MyContent, "status" | "reviewComment">): string {
  const notes: Record<ContentStatus, string> = {
    DRAFT: "아직 나만 볼 수 있습니다. 내용을 확인하고 공개를 요청해 주세요.",
    IN_REVIEW: "공개를 요청했습니다. 운영자가 확인하면 운동하기 화면에 나타납니다.",
    CHANGES_REQUESTED: `운영자가 고쳐 달라고 했습니다: ${c.reviewComment ?? "내용을 다시 확인해 주세요."}`,
    APPROVED: "운영자가 확인했습니다. 곧 공개됩니다.",
    PUBLISHED: "공개 중입니다. 운동하기 화면에 나타납니다.",
    ARCHIVED: "보관되었습니다. 운동하기 화면에 나오지 않습니다.",
  };
  return notes[c.status];
}

/** 상태 표시. 색만으로 알리지 않고 글자로 적는다 */
export function CreatorStatusBadge({ status }: { status: ContentStatus }) {
  const tone =
    status === "PUBLISHED"
      ? "border-accent bg-accent-tint text-accent"
      : status === "CHANGES_REQUESTED"
        ? "border-warn bg-warn-tint text-warn-ink"
        : status === "IN_REVIEW" || status === "APPROVED"
          ? "border-info bg-panel text-info"
          : "border-control bg-panel text-ink-2";
  return <span className={`inline-flex min-h-[36px] flex-none items-center rounded-full border-2 px-3.5 text-[17px] font-bold ${tone}`}>{CREATOR_STATUS_LABELS[status]}</span>;
}

/** 초를 "1:05"처럼 적는다 */
export function clock(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/**
 * 영상에서 한 단계만 보여 준다. 그 단계가 시작하는 곳에서 열리고, 재생하면 끝나는 곳에서 멈춘다.
 * 끝난 곳에서 다시 재생하면 그 단계의 처음부터 다시 본다. 다른 곳으로 옮겨서 보는 것은 막지 않는다.
 */
export function StepClip({ url, startSec, endSec, label }: { url: string; startSec: number; endSec: number; label: string }) {
  const ref = useRef<HTMLVideoElement>(null);
  /** 방금 본 시각. 끝을 지나는 순간에만 멈추려고 기억한다 */
  const lastRef = useRef(startSec);
  return (
    <video
      ref={ref}
      src={url}
      controls
      playsInline
      preload="metadata"
      aria-label={label}
      className="aspect-video w-full rounded-xl border-2 border-control bg-black"
      onLoadedMetadata={() => {
        if (ref.current) ref.current.currentTime = startSec;
        lastRef.current = startSec;
      }}
      onPlay={() => {
        const v = ref.current;
        if (v && Math.abs(v.currentTime - endSec) < 0.3) v.currentTime = startSec;
      }}
      onTimeUpdate={() => {
        const v = ref.current;
        if (!v) return;
        if (!v.paused && lastRef.current < endSec && v.currentTime >= endSec) {
          v.pause();
          v.currentTime = endSec;
        }
        lastRef.current = v.currentTime;
      }}
    />
  );
}

/**
 * 로그인이 필요한 화면(콘텐츠 올리기, 내 동작)에서 로그인 전이면 로그인 화면으로 보낸다 (시안 D 흐름 B2).
 * 로그인하면 원래 가려던 화면으로 돌아온다 (/account?next=).
 * 브라우저에 남은 로그인을 읽기 전에는 보내지 않는다 (새로 고치면 로그인되어 있어도 로그인 화면으로 가던 문제).
 */
export function LoginRequired() {
  const router = useRouter();
  const pathname = usePathname() ?? "/";
  const { accountReady } = useShell();
  useEffect(() => {
    if (accountReady) router.replace(`/account?next=${encodeURIComponent(pathname)}`);
  }, [accountReady, pathname, router]);
  if (!accountReady) return null;
  return <p className="m-0 text-[18px] text-ink-2">로그인 화면으로 가는 중이에요.</p>;
}
