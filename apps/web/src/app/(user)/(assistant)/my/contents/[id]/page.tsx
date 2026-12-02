"use client";

import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { canCreatorEdit, creatorSubmitBlockedReason, DIFFICULTY_LABELS, EXERCISE_CATEGORY_LABELS, findVisualOnlyPhrases, type MyContent } from "@yconic/shared-types";
import { clock, CreatorStatusBadge, creatorStatusNote, LoginRequired, StepClip } from "@/user/components/creator-ui";
import { Button, Icon, ICONS, INPUT_CLASS, Section } from "@/user/components/ui";
import { createCreatorApi, creatorErrorMessage } from "@/user/lib/creator-api";
import { usePage, usePageCommands, useShell } from "@/user/lib/shell";

const AREA_CLASS = "w-full resize-y rounded-2xl border-[3px] border-ink bg-bg px-4 py-3.5 text-[19px] leading-normal text-ink placeholder:text-ink-3 read-only:border-control read-only:bg-panel";

/** 주의사항은 한 줄에 하나씩 적는다 */
function lines(text: string): string[] {
  return text
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
}

/**
 * 콘텐츠 확인 (/my/contents/[id]).
 * 위에서부터: 상태 → 기본 정보(운동 이름·소개·주의사항) → 단계별 음성 안내 → 공개 요청.
 * 단계는 한 줄씩 보이고 누른 것만 펼쳐진다. 펼치면 그 단계의 영상과 안내가 나란히 보인다.
 * 공개 요청·공개 상태에서는 읽기만 한다.
 */
export default function MyContentPage() {
  const { account, say } = useShell();
  const router = useRouter();
  const params = useParams<{ id: string }>();
  const id = decodeURIComponent(params.id);
  const api = useMemo(() => createCreatorApi(), []);
  const [content, setContent] = useState<MyContent | null>(null);
  const [info, setInfo] = useState({ title: "", summary: "", precautions: "" });
  const [guides, setGuides] = useState<Record<string, string>>({});
  /** 펼친 단계. 한 번에 하나만 펼친다 */
  const [openId, setOpenId] = useState<string | null>(null);
  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** 오류가 난 곳. 그 단추 옆에 보여 준다 */
  const [errorAt, setErrorAt] = useState<"save" | "submit">("submit");
  const [saved, setSaved] = useState<string | null>(null);

  const load = useCallback((c: MyContent) => {
    setContent(c);
    setInfo({ title: c.title, summary: c.summary, precautions: c.precautions.join("\n") });
    setGuides(Object.fromEntries(c.segments.map((s) => [s.id, s.voiceGuide])));
    // 처음 열 때는 고칠 표현이 있는 단계를, 없으면 첫 단계를 펼친다
    setOpenId((cur) => cur ?? (c.segments.find((s) => findVisualOnlyPhrases(s.voiceGuide).length > 0) ?? c.segments[0])?.id ?? null);
  }, []);

  useEffect(() => {
    if (!account) return;
    let cancelled = false;
    api
      .getMyContent(id)
      .then((c) => !cancelled && load(c))
      .catch((e) => !cancelled && setError(creatorErrorMessage(e)));
    return () => {
      cancelled = true;
    };
  }, [account, api, id, load]);

  // 영상 주소. 못 받아도 글은 고칠 수 있다
  const video = content?.video ?? null;
  useEffect(() => {
    if (!video) return;
    let cancelled = false;
    api
      .getVideoPlaybackUrl(video)
      .then((url) => !cancelled && setVideoUrl(url))
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
    // 영상이 바뀔 때만 다시 받는다
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, video?.id]);

  const editable = content ? canCreatorEdit(content) : false;
  usePage({
    mode: "supply",
    title: content ? content.title : "콘텐츠 확인",
    chips: editable ? ["전체 미리 듣기", "공개 요청", "내 콘텐츠"] : ["내 콘텐츠", "새 콘텐츠"],
  });

  /** 지금 화면에 쓴 내용을 반영한 콘텐츠 (검사용) */
  const draft = useMemo(
    () =>
      content
        ? {
            ...content,
            title: info.title,
            summary: info.summary,
            precautions: lines(info.precautions),
            segments: content.segments.map((s) => ({ ...s, voiceGuide: guides[s.id] ?? s.voiceGuide })),
          }
        : null,
    [content, guides, info],
  );
  const infoChanged =
    !!content && !!draft && (draft.title.trim() !== content.title || draft.summary.trim() !== content.summary || draft.precautions.join("\n") !== content.precautions.join("\n"));
  const changedSegments = content ? content.segments.filter((s) => (guides[s.id] ?? s.voiceGuide) !== s.voiceGuide) : [];
  const changed = infoChanged || changedSegments.length > 0;

  // 저장하지 않고 창을 닫으려 하면 브라우저가 한 번 묻는다
  useEffect(() => {
    if (!changed) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [changed]);

  const previewAll = useCallback(() => {
    if (!draft) return;
    void say(`${draft.title}. ${draft.segments.map((s, i) => `${i + 1}단계, ${s.title}. ${s.voiceGuide || "안내 없음"}`).join(" ")}`);
  }, [draft, say]);

  /** 고친 것을 저장한다. 바뀐 것이 없으면 그대로 돌려준다 */
  const save = useCallback(async (): Promise<MyContent | null> => {
    if (!content || !draft || !changed) return content;
    const updated = await api.updateMyContent(content.id, {
      expectedVersion: content.version,
      ...(infoChanged ? { title: draft.title.trim(), summary: draft.summary.trim(), precautions: draft.precautions } : {}),
      segments: changedSegments.map((s) => ({ id: s.id, voiceGuide: guides[s.id] ?? "" })),
    });
    load(updated);
    return updated;
  }, [api, changed, changedSegments, content, draft, guides, infoChanged, load]);

  const run = useCallback(
    async (what: "save" | "submit") => {
      if (!content || !draft || busy) return;
      setError(null);
      setSaved(null);
      setErrorAt(what);
      const blocked = !draft.title.trim() ? "운동 이름을 적어 주세요." : what === "submit" ? creatorSubmitBlockedReason(draft, confirmed) : null;
      if (blocked) {
        setError(blocked);
        void say(blocked);
        return;
      }
      setBusy(true);
      try {
        const latest = await save();
        if (what === "save") {
          setSaved("저장했습니다.");
          void say("저장했습니다.");
          return;
        }
        const sent = await api.submitMyContent(content.id, { expectedVersion: latest!.version, confirmed });
        load(sent);
        void say(`${sent.title} 공개를 요청했습니다. 운영자가 확인하면 운동하기 화면에 나타납니다.`);
        router.push("/my/contents");
      } catch (e) {
        setError(creatorErrorMessage(e));
        void say(creatorErrorMessage(e));
      } finally {
        setBusy(false);
      }
    },
    [api, busy, confirmed, content, draft, load, router, save, say],
  );

  usePageCommands((text) => {
    if (!content) return false;
    if (/미리 듣기|들려줘|읽어줘/.test(text)) {
      previewAll();
      return true;
    }
    if (/공개 ?요청|검수/.test(text) && editable) {
      void run("submit");
      return true;
    }
    return false;
  });

  if (!account) return <LoginRequired />;
  if (error && !content) {
    return (
      <p role="alert" className="m-0 text-ink-2">
        콘텐츠를 불러오지 못했어요. {error}
      </p>
    );
  }
  if (!content || !draft) return <p className="m-0 text-ink-2">불러오는 중이에요.</p>;

  const findings = content.analysis?.findings ?? [];
  const visualSteps = draft.segments.filter((s) => findVisualOnlyPhrases(s.voiceGuide).length > 0).length;
  return (
    <>
      <section aria-label="상태" className={`flex flex-wrap items-center gap-x-4 gap-y-2 rounded-2xl border-2 bg-panel px-5 py-4 ${content.status === "CHANGES_REQUESTED" ? "border-warn" : "border-control"}`}>
        <CreatorStatusBadge status={content.status} />
        <p className="m-0 min-w-[240px] flex-1 text-[19px]">{creatorStatusNote(content)}</p>
      </section>

      <Section id="info-title" title="기본 정보">
        {editable ? (
          <>
            <label htmlFor="info-name" className="flex flex-col gap-2">
              <span className="text-[20px] font-bold">운동 이름</span>
              <input id="info-name" value={info.title} onChange={(e) => setInfo((v) => ({ ...v, title: e.target.value }))} maxLength={200} className={INPUT_CLASS} />
            </label>
            <label htmlFor="info-summary" className="flex flex-col gap-2">
              <span className="text-[20px] font-bold">운동 소개</span>
              <textarea
                id="info-summary"
                rows={2}
                value={info.summary}
                onChange={(e) => setInfo((v) => ({ ...v, summary: e.target.value }))}
                maxLength={2000}
                aria-describedby="info-summary-help"
                placeholder="예: 의자를 잡고 서서 다리를 옆으로 들어 올리는 엉덩이 운동입니다."
                className={AREA_CLASS}
              />
              <span id="info-summary-help" className="text-[17px] text-ink-3">
                운동을 고를 때 읽어 주는 글입니다. 어떤 운동인지 한두 문장으로 적어 주세요.
              </span>
            </label>
            <label htmlFor="info-precautions" className="flex flex-col gap-2">
              <span className="text-[20px] font-bold">주의사항</span>
              <textarea
                id="info-precautions"
                rows={3}
                value={info.precautions}
                onChange={(e) => setInfo((v) => ({ ...v, precautions: e.target.value }))}
                aria-describedby="info-precautions-help"
                placeholder="예: 무릎이 아프면 멈추고 쉬세요."
                className={AREA_CLASS}
              />
              <span id="info-precautions-help" className="text-[17px] text-ink-3">
                운동을 시작하기 전에 읽어 줍니다. 한 줄에 하나씩 적어 주세요.
              </span>
            </label>
          </>
        ) : (
          <dl className="m-0 flex flex-col gap-4 rounded-2xl border-2 border-control bg-panel px-5 py-4 text-[19px]">
            <div className="flex flex-col gap-1">
              <dt className="text-[17px] font-bold text-ink-3">운동 이름</dt>
              <dd className="m-0">{content.title}</dd>
            </div>
            <div className="flex flex-col gap-1">
              <dt className="text-[17px] font-bold text-ink-3">운동 소개</dt>
              <dd className="m-0">{content.summary || "아직 없습니다."}</dd>
            </div>
            <div className="flex flex-col gap-1">
              <dt className="text-[17px] font-bold text-ink-3">주의사항</dt>
              <dd className="m-0">
                {content.precautions.length ? (
                  <ul className="m-0 flex flex-col gap-1 pl-[22px]">
                    {content.precautions.map((p, i) => (
                      <li key={i}>{p}</li>
                    ))}
                  </ul>
                ) : (
                  "없습니다."
                )}
              </dd>
            </div>
          </dl>
        )}
        <p className="m-0 text-[17px] text-ink-3">
          {EXERCISE_CATEGORY_LABELS[content.category]} · {DIFFICULTY_LABELS[content.difficulty]} · 영상 {clock(content.video.durationSec)} · {content.video.fileName}
        </p>
      </Section>

      <Section id="draft-title" title={`단계별 음성 안내 (${draft.segments.length}단계)`}>
        <p className="m-0 text-[18px] text-ink-2">
          단계를 누르면 그 부분의 영상과 안내가 함께 보입니다. {editable ? "영상을 보면서, 화면을 보지 않아도 따라 할 수 있게 고쳐 주세요." : ""}
          {visualSteps > 0 && <span className="font-bold text-warn-ink"> 고칠 표현이 있는 단계가 {visualSteps}개 있습니다.</span>}
        </p>

        {findings.length > 0 && (
          <details open className="group rounded-2xl border-2 border-line bg-panel">
            <summary className="flex min-h-[56px] cursor-pointer list-none items-center justify-between gap-3 px-5 text-[19px] font-extrabold text-accent [&::-webkit-details-marker]:hidden">
              <span>AI가 찾은, 화면에서만 전달되던 정보 {findings.length}건</span>
              <span className="flex-none whitespace-nowrap text-[16px] font-bold text-ink-3 group-open:hidden">펼치기</span>
              <span className="hidden flex-none whitespace-nowrap text-[16px] font-bold text-ink-3 group-open:inline">접기</span>
            </summary>
            <ul className="m-0 flex flex-col gap-1.5 border-t-2 border-line py-4 pl-[42px] pr-5 text-[18px] text-ink-2">
              {findings.map((f, i) => (
                <li key={i}>
                  <span className="font-bold text-ink">{f.kind}.</span> {f.text}
                </li>
              ))}
            </ul>
            <p className="m-0 px-5 pb-4 text-[17px] text-ink-3">아래 음성 안내에 이 내용이 들어갔는지 확인해 주세요.</p>
          </details>
        )}

        <ol className="m-0 flex list-none flex-col gap-3 p-0">
          {draft.segments.map((s, i) => {
            const open = s.id === openId;
            const visual = findVisualOnlyPhrases(s.voiceGuide);
            const edited = changedSegments.some((c) => c.id === s.id);
            const fieldId = `draft-${s.id}`;
            const panelId = `panel-${s.id}`;
            return (
              <li key={s.id} className={`overflow-hidden rounded-2xl border-2 bg-panel ${open ? "border-accent" : "border-control"}`}>
                <h3 className="m-0">
                  <button
                    type="button"
                    aria-expanded={open}
                    aria-controls={panelId}
                    onClick={() => setOpenId(open ? null : s.id)}
                    className="flex min-h-[68px] w-full items-center gap-3 px-[18px] py-3 text-left text-ink hover:bg-hover"
                  >
                    <span className={`flex-none text-ink-3 transition-transform ${open ? "rotate-90" : ""}`}>
                      <Icon d={ICONS.next} size={22} />
                    </span>
                    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <span className="text-[20px] font-bold">
                        {i + 1}단계. {s.title}
                      </span>
                      {!open && <span className="truncate text-[17px] font-normal text-ink-2">{s.voiceGuide || "음성 안내 없음 (영상 소리 그대로)"}</span>}
                    </span>
                    {visual.length > 0 && <span className="flex-none rounded-full border-2 border-warn bg-warn-tint px-3 py-0.5 text-[15px] font-bold text-warn-ink">고칠 표현</span>}
                    {edited && <span className="flex-none rounded-full border-2 border-info px-3 py-0.5 text-[15px] font-bold text-info">고침</span>}
                    <span className="flex-none text-[16px] font-normal tabular-nums text-ink-3 max-[520px]:hidden">
                      {clock(s.startSec)}–{clock(s.endSec)}
                    </span>
                  </button>
                </h3>
                {open && (
                  <div id={panelId} className="grid grid-cols-[minmax(0,5fr)_minmax(0,6fr)] gap-5 border-t-2 border-line p-[18px] max-[760px]:grid-cols-1">
                    <div className="flex flex-col gap-2">
                      {videoUrl ? (
                        <StepClip key={s.id} url={videoUrl} startSec={s.startSec} endSec={s.endSec} label={`${i + 1}단계 영상`} />
                      ) : (
                        <p className="m-0 flex aspect-video w-full items-center justify-center rounded-xl border-2 border-control bg-bg px-4 text-center text-[17px] text-ink-3">영상을 불러오지 못했어요. 글은 고칠 수 있습니다.</p>
                      )}
                      <p className="m-0 text-[16px] text-ink-3">
                        영상의 {clock(s.startSec)}–{clock(s.endSec)} 부분입니다. 재생하면 이 단계가 끝나는 곳에서 멈춥니다.
                      </p>
                    </div>
                    <div className="flex flex-col gap-3">
                      <label htmlFor={fieldId} className="text-[18px] font-bold">
                        이 단계에서 읽어 주는 안내
                      </label>
                      <textarea
                        id={fieldId}
                        rows={5}
                        value={s.voiceGuide}
                        readOnly={!editable}
                        onChange={(e) => setGuides((g) => ({ ...g, [s.id]: e.target.value }))}
                        maxLength={2000}
                        aria-describedby={visual.length ? `${fieldId}-warn` : undefined}
                        placeholder="비워 두면 이 단계는 영상 소리 그대로 나옵니다."
                        className={AREA_CLASS}
                      />
                      {visual.length > 0 && (
                        <p id={`${fieldId}-warn`} className="m-0 rounded-xl border-2 border-warn bg-warn-tint px-4 py-3 text-[17px] text-warn-ink">
                          <span className="font-bold">고쳐야 할 표현.</span> {visual.map((v) => `"${v}"`).join(", ")}는 화면을 봐야 알 수 있습니다. 방향·위치·횟수를 말로 바꿔 주세요.
                        </p>
                      )}
                      <Button tone="soft" icon={ICONS.speaker} onClick={() => void say(`${i + 1}단계, ${s.title}. ${s.voiceGuide || "안내 없음"}`)}>
                        이 안내 들어 보기
                      </Button>
                    </div>
                  </div>
                )}
              </li>
            );
          })}
        </ol>
        <Button tone="info" size="lg" icon={ICONS.speakerWide} onClick={previewAll}>
          전체 미리 듣기
        </Button>
      </Section>

      {editable && (
        <Section id="submit-title" title="공개 요청">
          <label htmlFor="confirm-check" className="flex min-h-[68px] items-center gap-4 rounded-2xl border-2 border-control bg-panel px-[18px] py-4 text-[19px]">
            <input id="confirm-check" type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} className="h-8 w-8 flex-none accent-accent" />
            <span>동작 설명이 정확하고 안전한지 직접 확인했습니다.</span>
          </label>
          {error && errorAt === "submit" && (
            <p role="alert" className="m-0 rounded-2xl border-2 border-warn bg-warn-tint px-[18px] py-4 font-bold text-warn-ink">
              {error}
            </p>
          )}
          <Button tone="primary" size="xl" icon={ICONS.send} onClick={() => void run("submit")} disabled={busy} aria-busy={busy}>
            {busy ? "보내는 중…" : changed ? "저장하고 공개 요청하기" : "공개 요청하기"}
          </Button>
          <p className="m-0 text-[17px] text-ink-3">올린 사람은 직접 공개할 수 없습니다. 운영자가 확인하면 운동하기 화면에 나타납니다.</p>
        </Section>
      )}

      {/* 고친 것이 있으면 화면 아래에 붙어 따라온다 */}
      {editable && (changed || saved) && (
        <div role="region" aria-label="저장" className="sticky bottom-4 z-20 flex items-center gap-3 rounded-[22px] border-2 border-control bg-panel/95 px-5 py-3 shadow-[0_12px_40px_rgba(0,0,0,0.55)] backdrop-blur max-[520px]:px-4">
          {error && errorAt === "save" ? (
            <p role="alert" className="m-0 min-w-0 flex-1 text-[18px] font-bold text-warn-ink max-[520px]:text-[16px]">
              {error}
            </p>
          ) : (
            <p role="status" className={`m-0 min-w-0 flex-1 text-[18px] max-[520px]:text-[16px] ${changed ? "text-ink" : "text-info"}`}>
              {changed ? "저장하지 않은 변경이 있습니다." : saved}
            </p>
          )}
          {changed && (
            <Button tone="primary" block={false} icon={ICONS.check} onClick={() => void run("save")} disabled={busy} className="min-w-[160px] flex-none max-[520px]:min-w-[110px]">
              {busy ? "저장 중…" : "저장"}
            </Button>
          )}
        </div>
      )}
    </>
  );
}
