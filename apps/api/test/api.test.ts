import type { AuthAccount, ContentJob, ExerciseContent, LoginResponse, MyContent, PublishedExercise, VideoAsset } from "@yconic/shared-types";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { client, login, startTestServer, type TestServer } from "./helpers";

let s: TestServer;
const anon = () => client(s.baseUrl);
const editor = () => login(s.baseUrl, "editor@example.com", "editor1234");
const approver = () => login(s.baseUrl, "approver@example.com", "approver1234");
const superAdmin = () => login(s.baseUrl, "super@example.com", "super1234");

beforeAll(async () => {
  s = await startTestServer();
});
afterAll(async () => {
  await s?.close();
});
beforeEach(async () => {
  await s.reset();
});

function videoForm(name: string, durationSec = 95) {
  const form = new FormData();
  form.append("file", new Blob([new Uint8Array(1024)], { type: "video/mp4" }), name);
  form.append("durationSec", String(durationSec));
  form.append("width", "1280");
  form.append("height", "720");
  return form;
}

describe("로그인", () => {
  it("맞는 비밀번호면 토큰과 계정을 준다", async () => {
    const res = await anon().post<LoginResponse>("/auth/login", { email: "Editor@Example.com ", password: "editor1234" });
    expect(res.status).toBe(200);
    expect(res.body.account).toEqual({ id: "u-editor", name: "김편집", email: "editor@example.com", adminRole: "EDITOR" });
    const me = await client(s.baseUrl, res.body.token).get<AuthAccount>("/auth/me");
    expect(me.body.id).toBe("u-editor");
  });

  it("틀린 비밀번호와 없는 이메일은 401", async () => {
    expect((await anon().post("/auth/login", { email: "editor@example.com", password: "x" })).status).toBe(401);
    const res = await anon().post("/auth/login", { email: "nobody@example.com", password: "x" });
    expect(res.status).toBe(401);
    expect(res.body.code).toBe("UNAUTHORIZED");
  });

  it("공개 링크(Cloudflare)로 들어오면 관리자 계정은 로그인할 수 없고, 일반 회원은 된다", async () => {
    const viaLink = (email: string, password: string) =>
      fetch(`${s.baseUrl}/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "cf-connecting-ip": "203.0.113.7" },
        body: JSON.stringify({ email, password }),
      });
    const admin = await viaLink("super@example.com", "super1234");
    expect(admin.status).toBe(403);
    expect(((await admin.json()) as { message: string }).message).toMatch(/관리자 계정/);
    expect((await viaLink("member@example.com", "member1234")).status).toBe(200);

    // 시연할 때 PUBLIC_LINK_ADMIN_LOGIN=allow 로 켜면 공개 링크에서도 관리자로 들어갈 수 있다
    s.config.publicLinkAdminLogin = true;
    try {
      expect((await viaLink("super@example.com", "super1234")).status).toBe(200);
    } finally {
      s.config.publicLinkAdminLogin = false;
    }
  });

  it("로그아웃하면 토큰을 더 쓸 수 없다", async () => {
    const res = await anon().post<LoginResponse>("/auth/login", { email: "member@example.com", password: "member1234" });
    const me = client(s.baseUrl, res.body.token);
    expect((await me.post("/auth/logout")).status).toBe(204);
    expect((await me.get("/auth/me")).status).toBe(401);
  });
});

describe("사용자 화면 API", () => {
  it("공개 중인 운동만, 사용자에게 보여 줄 칸만 준다", async () => {
    const res = await anon().get<PublishedExercise[]>("/exercises");
    expect(res.status).toBe(200);
    expect(res.body.map((e) => e.id).sort()).toEqual(["c-march", "c-neck", "c-squat", "c-wall"]);
    for (const e of res.body) {
      expect(e).not.toHaveProperty("internalNote");
      expect(e).not.toHaveProperty("createdBy");
      expect(e.segments.length).toBeGreaterThan(0);
    }
  });

  it("분류와 낱말로 거른다", async () => {
    const byCategory = await anon().get<PublishedExercise[]>("/exercises?category=CARDIO");
    expect(byCategory.body.map((e) => e.id)).toEqual(["c-march"]);
    const byKeyword = await anon().get<PublishedExercise[]>(`/exercises?keyword=${encodeURIComponent("목 스트레칭")}`);
    expect(byKeyword.body.map((e) => e.id)).toContain("c-neck");
    expect((await anon().get("/exercises?category=NOPE")).status).toBe(400);
  });

  it("공개 중이 아닌 콘텐츠는 404", async () => {
    expect((await anon().get("/exercises/c-neck")).status).toBe(200);
    expect((await anon().get("/exercises/c2")).status).toBe(404);
  });
});

describe("관리자 API 권한", () => {
  it("로그인하지 않으면 401, 일반 회원은 403", async () => {
    expect((await anon().get("/admin/contents")).status).toBe(401);
    const member = await login(s.baseUrl, "member@example.com", "member1234");
    expect((await member.get("/admin/contents")).status).toBe(403);
  });

  it("조회자는 읽기만 할 수 있다", async () => {
    const viewer = await login(s.baseUrl, "viewer@example.com", "viewer1234");
    expect((await viewer.get("/admin/contents")).status).toBe(200);
    expect((await viewer.post("/admin/content-jobs", { videoId: "x", title: "t", category: "CARDIO", difficulty: "BEGINNER" })).status).toBe(403);
    expect((await viewer.get("/admin/audit-logs")).status).toBe(403);
  });

  it("감사 로그는 최고 관리자만 본다", async () => {
    const res = await (await superAdmin()).get("/admin/audit-logs");
    expect(res.status).toBe(200);
    expect(res.body.length).toBeGreaterThan(0);
  });
});

describe("콘텐츠 수정과 검수", () => {
  it("목록 검색과 상태 거르기", async () => {
    const ed = await editor();
    const drafts = await ed.get<ExerciseContent[]>("/admin/contents?status=DRAFT");
    expect(drafts.body.map((c) => c.id)).toEqual(["c3"]);
    const found = await ed.get<ExerciseContent[]>(`/admin/contents?query=${encodeURIComponent("종아리")}`);
    expect(found.body.map((c) => c.id)).toContain("c3");
  });

  it("수정하면 버전이 오르고, 옛 버전으로 고치면 409", async () => {
    const ed = await editor();
    const c = (await ed.get<ExerciseContent>("/admin/contents/c3")).body;
    const input = { ...c, title: "벽 짚고 종아리 늘리기", segments: [...c.segments, { ...c.segments[0]!, id: "tmp-1", title: "새 구간" }], expectedVersion: c.version };
    const ok = await ed.patch<ExerciseContent>("/admin/contents/c3", input);
    expect(ok.status).toBe(200);
    expect(ok.body.version).toBe(c.version + 1);
    expect(ok.body.title).toBe("벽 짚고 종아리 늘리기");
    // 새 구간은 서버가 ID를 새로 주고, 음성은 "미생성"으로 시작한다
    const added = ok.body.segments.at(-1)!;
    expect(added.id).not.toBe("tmp-1");
    expect(added.tts.status).toBe("NONE");
    expect(ok.body.segments.map((x) => x.order)).toEqual(ok.body.segments.map((_, i) => i + 1));

    const stale = await ed.patch("/admin/contents/c3", input);
    expect(stale.status).toBe(409);
    expect(stale.body.code).toBe("CONFLICT");
  });

  it("틀린 모양의 요청은 400", async () => {
    const ed = await editor();
    const res = await ed.patch("/admin/contents/c3", { title: 1 });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe("VALIDATION");
  });

  it("자기가 검수를 요청한 콘텐츠는 승인할 수 없다", async () => {
    const ap = await approver();
    const submitted = await ap.post<ExerciseContent>("/admin/contents/c3/actions", { action: "SUBMIT_FOR_REVIEW" });
    expect(submitted.status).toBe(200);
    expect(submitted.body.status).toBe("IN_REVIEW");
    expect(submitted.body.submittedBy).toBe("u-approver");

    const self = await ap.post("/admin/contents/c3/actions", { action: "APPROVE" });
    expect(self.status).toBe(403);

    const other = await (await superAdmin()).post<ExerciseContent>("/admin/contents/c3/actions", { action: "APPROVE" });
    expect(other.status).toBe(200);
    expect(other.body.status).toBe("APPROVED");
  });

  it("승인 → 공개하면 사용자 화면에 나온다", async () => {
    const ap = await approver();
    expect((await ap.post("/admin/contents/c2/actions", { action: "APPROVE" })).status).toBe(200);
    const pub = await ap.post<ExerciseContent>("/admin/contents/c2/actions", { action: "PUBLISH" });
    expect(pub.body.status).toBe("PUBLISHED");
    expect(pub.body.publishedAt).not.toBeNull();
    expect((await anon().get("/exercises/c2")).status).toBe(200);
  });

  it("수정 요청에는 의견이 있어야 한다", async () => {
    const ap = await approver();
    expect((await ap.post("/admin/contents/c2/actions", { action: "REQUEST_CHANGES" })).status).toBe(400);
    const res = await ap.post<ExerciseContent>("/admin/contents/c2/actions", { action: "REQUEST_CHANGES", comment: "2구간 안내를 더 짧게" });
    expect(res.body.status).toBe("CHANGES_REQUESTED");
    expect(res.body.reviewComment).toBe("2구간 안내를 더 짧게");
  });

  it("편집자는 승인할 수 없다", async () => {
    expect((await (await editor()).post("/admin/contents/c2/actions", { action: "APPROVE" })).status).toBe(403);
  });

  it("승인권자는 남이 만든 초안을 바로 공개할 수 있고, 편집자는 못 한다 (0023)", async () => {
    expect((await (await editor()).post("/admin/contents/c3/actions", { action: "PUBLISH_NOW" })).status).toBe(403);
    const ap = await approver();
    const pub = await ap.post<ExerciseContent>("/admin/contents/c3/actions", { action: "PUBLISH_NOW" });
    expect(pub.status).toBe(200);
    expect(pub.body.status).toBe("PUBLISHED");
    expect(pub.body.publishedAt).not.toBeNull();
    expect((await anon().get("/exercises/c3")).status).toBe(200);
    // 기록에 남는다
    const logs = await (await superAdmin()).get<{ summary: string }[]>("/admin/audit-logs?targetId=c3");
    expect(logs.body.some((l) => l.summary.includes("승인과 공개를 한 번에"))).toBe(true);
  });

  it("직접 검수를 요청한 사람은 바로 공개할 수 없다. 최고 관리자만 예외다 (0023)", async () => {
    const ap = await approver();
    await ap.post("/admin/contents/c3/actions", { action: "SUBMIT_FOR_REVIEW" });
    const self = await ap.post("/admin/contents/c3/actions", { action: "PUBLISH_NOW" });
    expect(self.status).toBe(403);
    expect((await ap.post("/admin/contents/c3/actions", { action: "REQUEST_CHANGES", comment: "다시" })).status).toBe(200);

    const su = await superAdmin();
    const mine = await su.post<ExerciseContent>("/admin/contents/c3/actions", { action: "SUBMIT_FOR_REVIEW" });
    expect(mine.body.submittedBy).toBe("u-super");
    // 최고 관리자는 자기가 요청한 것도 승인할 수 있고, 바로 공개할 수도 있다
    const pub = await su.post<ExerciseContent>("/admin/contents/c3/actions", { action: "PUBLISH_NOW" });
    expect(pub.status).toBe(200);
    expect(pub.body.status).toBe("PUBLISHED");
  });

  it("고쳐야 할 것이 있으면 바로 공개할 수 없다", async () => {
    const ed = await editor();
    const c = (await ed.get<ExerciseContent>("/admin/contents/c3")).body;
    const broken = { ...c, segments: c.segments.map((x, i) => (i === 0 ? { ...x, voiceGuide: "" } : x)), expectedVersion: c.version };
    expect((await ed.patch("/admin/contents/c3", broken)).status).toBe(200);
    const res = await (await approver()).post("/admin/contents/c3/actions", { action: "PUBLISH_NOW" });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe("VALIDATION");
    expect((await anon().get("/exercises/c3")).status).toBe(404);
  });

  it("공개 중인 것을 다시 고치려면 초안으로 돌린다. 사용자 화면에서 사라지고 다시 고칠 수 있다", async () => {
    const ap = await approver();
    expect((await ap.post("/admin/contents/c2/actions", { action: "PUBLISH_NOW" })).status).toBe(200);
    expect((await anon().get("/exercises/c2")).status).toBe(200);
    expect((await (await editor()).post("/admin/contents/c2/actions", { action: "REVISE" })).status).toBe(403);

    const back = await ap.post<ExerciseContent>("/admin/contents/c2/actions", { action: "REVISE" });
    expect(back.status).toBe(200);
    expect(back.body.status).toBe("DRAFT");
    expect(back.body.publishedAt).toBeNull();
    expect((await anon().get("/exercises/c2")).status).toBe(404);
    const edited = await ap.patch<ExerciseContent>("/admin/contents/c2", { ...back.body, summary: "고친 요약", expectedVersion: back.body.version });
    expect(edited.status).toBe(200);
  });
});

describe("음성(TTS) 생성", () => {
  it("요청하면 생성 중이 되고, 작업기가 돌면 준비됨이 된다", async () => {
    const ed = await editor();
    const req = await ed.post<ExerciseContent>("/admin/contents/c3/tts", { segmentIds: ["c3-s2"] });
    expect(req.status).toBe(200);
    expect(req.body.segments.find((x) => x.id === "c3-s2")!.tts.status).toBe("GENERATING");

    await s.runWorker(5_000);
    const after = (await ed.get<ExerciseContent>("/admin/contents/c3")).body.segments.find((x) => x.id === "c3-s2")!;
    expect(after.tts.status).toBe("READY");
    expect(after.tts.generatedForText).toBe(after.voiceGuide);
  });

  it("검수 중인 콘텐츠는 음성을 만들 수 없다", async () => {
    expect((await (await editor()).post("/admin/contents/c2/tts", { segmentIds: ["c2-s1"] })).status).toBe(403);
  });
});

describe("영상 업로드와 AI 제작 작업", () => {
  it("영상을 올리고 작업을 만들면 작업기가 초안을 만든다", async () => {
    const ed = await editor();
    const up = await ed.post<VideoAsset>("/admin/videos", videoForm("한글 이름 영상.mp4"));
    expect(up.status).toBe(201);
    expect(up.body.fileName).toBe("한글 이름 영상.mp4");
    expect(up.body.durationSec).toBe(95);
    expect(up.body.url).toMatch(/\/media\/videos\/v-.+\.mp4$/);
    // 올린 파일을 재생 주소로 받을 수 있다
    expect((await fetch(up.body.url!)).status).toBe(200);

    const job = await ed.post<ContentJob>("/admin/content-jobs", { videoId: up.body.id, title: "의자 스쿼트", category: "STRENGTH", difficulty: "BEGINNER", requestNote: "천천히" });
    expect(job.status).toBe(201);
    expect(job.body.status).toBe("QUEUED");

    await s.runWorker(2_500);
    const mid = (await ed.get<ContentJob[]>("/admin/content-jobs")).body.find((j) => j.id === job.body.id)!;
    expect(mid.status).toBe("EXTRACTING_STEPS");

    await s.runWorker(60_000);
    const done = (await ed.get<ContentJob[]>("/admin/content-jobs")).body.find((j) => j.id === job.body.id)!;
    expect(done.status).toBe("COMPLETED");
    expect(done.contentId).toBeTruthy();

    const draft = (await ed.get<ExerciseContent>(`/admin/contents/${done.contentId}`)).body;
    expect(draft.status).toBe("DRAFT");
    expect(draft.aiGenerated).toBe(true);
    expect(draft.summary).toBe("");
    expect(draft.internalNote).toContain("천천히");
    expect(draft.segments.length).toBeGreaterThan(0);
    expect(draft.video.id).toBe(up.body.id);

    // 연결된 영상은 지울 수 없다
    expect((await ed.del(`/admin/videos/${up.body.id}`)).status).toBe(409);
  });

  it("영상이 아닌 파일과 길이 없는 영상은 거절한다", async () => {
    const ed = await editor();
    const text = new FormData();
    text.append("file", new Blob(["hello"], { type: "text/plain" }), "a.txt");
    text.append("durationSec", "10");
    expect((await ed.post("/admin/videos", text)).status).toBe(400);
    expect((await ed.post("/admin/videos", videoForm("a.mp4", 0))).status).toBe(400);
  });

  it("연결되지 않은 영상은 지울 수 있다", async () => {
    const ed = await editor();
    const up = await ed.post<VideoAsset>("/admin/videos", videoForm("temp.mp4"));
    expect((await ed.del(`/admin/videos/${up.body.id}`)).status).toBe(204);
    expect((await fetch(up.body.url!)).status).toBe(404);
  });

  it("실패한 작업은 다시 시도할 수 있다", async () => {
    const ed = await editor();
    const up = await ed.post<VideoAsset>("/admin/videos", videoForm("fail-demo.mp4"));
    const job = await ed.post<ContentJob>("/admin/content-jobs", { videoId: up.body.id, title: "실패 시연", category: "CARDIO", difficulty: "BEGINNER", requestNote: "" });
    await s.runWorker(1_500);
    const failed = (await ed.get<ContentJob[]>("/admin/content-jobs")).body.find((j) => j.id === job.body.id)!;
    expect(failed.status).toBe("FAILED");
    const retry = await ed.post<ContentJob>(`/admin/content-jobs/${job.body.id}/retry`);
    expect(retry.body.status).toBe("QUEUED");
    await s.runWorker(60_000);
    const done = (await ed.get<ContentJob[]>("/admin/content-jobs")).body.find((j) => j.id === job.body.id)!;
    expect(done.status).toBe("COMPLETED");
  });

  it("다시 분석하면 구간이 새 결과로 바뀐다", async () => {
    const ed = await editor();
    const c = (await ed.get<ExerciseContent>("/admin/contents/c3")).body;
    const job = await ed.post<ContentJob>("/admin/contents/c3/reanalyze", { requestNote: "구간을 나눠 주세요", expectedVersion: c.version });
    expect(job.status).toBe(201);
    expect(job.body.kind).toBe("REANALYZE");
    // 분석 중에는 수정할 수 없다
    expect((await ed.patch("/admin/contents/c3", { ...c, expectedVersion: c.version })).status).toBe(409);
    await s.runWorker(60_000);
    const after = (await ed.get<ExerciseContent>("/admin/contents/c3")).body;
    expect(after.version).toBe(c.version + 1);
    expect(after.segments.map((x) => x.id)).not.toContain("c3-s1");
    expect(after.internalNote).toContain("구간을 나눠 주세요");
  });

  it("공개 중인 콘텐츠의 영상 재생 주소만 사용자에게 준다", async () => {
    const ed = await editor();
    const up = await ed.post<VideoAsset>("/admin/videos", videoForm("replace.mp4", 75));
    expect((await anon().get(`/videos/${up.body.id}/playback-url`)).status).toBe(404);
    const c = (await ed.get<ExerciseContent>("/admin/contents/c3")).body;
    const replaced = await ed.put<ExerciseContent>("/admin/contents/c3/video", { videoId: up.body.id, expectedVersion: c.version });
    expect(replaced.status).toBe(200);
    expect(replaced.body.video.id).toBe(up.body.id);
    expect(replaced.body.segments.length).toBe(c.segments.length);
  });
});

describe("회원 콘텐츠 올리기 (/me)", () => {
  const member = () => login(s.baseUrl, "member@example.com", "member1234");

  /** 회원이 영상을 올리고 작업이 끝나 초안이 생긴 상태로 만든다 */
  async function memberDraft() {
    const me = await member();
    const up = await me.post<VideoAsset>("/me/videos", videoForm("사이드 레그 레이즈.mp4", 60));
    expect(up.status).toBe(201);
    const job = await me.post<ContentJob>("/me/content-jobs", { videoId: up.body.id, title: "사이드 레그 레이즈", category: "STRENGTH", difficulty: "BEGINNER", requestNote: "" });
    expect(job.status).toBe(201);
    await s.runWorker(60_000);
    const done = await me.get<ContentJob>(`/me/content-jobs/${job.body.id}`);
    expect(done.body.status).toBe("COMPLETED");
    const content = await me.get<MyContent>(`/me/contents/${done.body.contentId}`);
    return { me, video: up.body, content: content.body };
  }

  it("로그인하지 않으면 401", async () => {
    expect((await anon().get("/me/contents")).status).toBe(401);
  });

  it("회원이 올린 영상으로 초안이 생기고, 화면에서만 전달되던 정보가 함께 온다", async () => {
    const { content } = await memberDraft();
    expect(content.status).toBe("DRAFT");
    expect(content.createdBy).toBe("u-member");
    expect("internalNote" in content).toBe(false);
    expect(content.analysis?.findings?.length).toBeGreaterThan(0);
    const mine = await (await member()).get<MyContent[]>("/me/contents");
    expect(mine.body.map((c) => c.id)).toEqual([content.id]);
  });

  it("남이 올린 콘텐츠·작업·영상은 보이지 않는다 (404)", async () => {
    const { content, video } = await memberDraft();
    const ed = await editor();
    expect((await ed.get(`/me/contents/${content.id}`)).status).toBe(404);
    expect((await ed.get<MyContent[]>("/me/contents")).body.some((c) => c.id === content.id)).toBe(false);
    // 남의 영상으로는 작업을 만들 수 없다
    expect((await ed.post("/me/content-jobs", { videoId: video.id, title: "x", category: "STRENGTH", difficulty: "BEGINNER", requestNote: "" })).status).toBe(404);
  });

  it("음성 안내를 고치면 버전이 오르고, 시각 의존 표현이 남으면 공개 요청을 막는다", async () => {
    const { me, content } = await memberDraft();
    const seg = content.segments[1]!;
    const edited = await me.patch<MyContent>(`/me/contents/${content.id}`, {
      expectedVersion: content.version,
      segments: [{ id: seg.id, voiceGuide: "다리를 이렇게 들어 올립니다." }],
    });
    expect(edited.status).toBe(200);
    expect(edited.body.version).toBe(content.version + 1);
    expect(edited.body.segments[1]!.voiceGuide).toBe("다리를 이렇게 들어 올립니다.");

    const blocked = await me.post(`/me/contents/${content.id}/submit`, { expectedVersion: edited.body.version, confirmed: true });
    expect(blocked.status).toBe(400);
    expect(blocked.body.message).toMatch(/2단계/);

    // 옛 버전으로 고치면 409
    expect((await me.patch(`/me/contents/${content.id}`, { expectedVersion: content.version, segments: [] })).status).toBe(409);
  });

  it("올린 사람이 운동 이름·소개·주의사항을 고친다. 보내지 않은 것은 그대로 둔다", async () => {
    const { me, content } = await memberDraft();
    const edited = await me.patch<MyContent>(`/me/contents/${content.id}`, {
      expectedVersion: content.version,
      title: " 서서 하는 레그 레이즈 ",
      summary: "의자를 잡고 서서 다리를 옆으로 들어 올립니다.",
      precautions: ["무릎이 아프면 멈추세요.", "  "],
      segments: [],
    });
    expect(edited.status).toBe(200);
    expect(edited.body.title).toBe("서서 하는 레그 레이즈");
    expect(edited.body.summary).toBe("의자를 잡고 서서 다리를 옆으로 들어 올립니다.");
    expect(edited.body.precautions).toEqual(["무릎이 아프면 멈추세요."]);
    expect(edited.body.segments.map((x) => x.voiceGuide)).toEqual(content.segments.map((x) => x.voiceGuide));

    // 소개만 보내면 이름과 주의사항은 그대로다
    const again = await me.patch<MyContent>(`/me/contents/${content.id}`, { expectedVersion: edited.body.version, summary: "", segments: [] });
    expect(again.body.title).toBe("서서 하는 레그 레이즈");
    expect(again.body.precautions).toEqual(["무릎이 아프면 멈추세요."]);
    expect(again.body.summary).toBe("");

    // 이름을 비울 수는 없다
    expect((await me.patch(`/me/contents/${content.id}`, { expectedVersion: again.body.version, title: "  ", segments: [] })).status).toBe(400);
    // 남의 콘텐츠는 고칠 수 없다
    expect((await (await editor()).patch(`/me/contents/${content.id}`, { expectedVersion: again.body.version, title: "x", segments: [] })).status).toBe(404);
    // 예전 화면이 쓰던 주소도 같은 일을 한다
    const old = await me.patch<MyContent>(`/me/contents/${content.id}/guides`, { expectedVersion: again.body.version, segments: [] });
    expect(old.status).toBe(200);

    // 소개가 비어 있으면 공개를 요청할 수 없다
    const blocked = await me.post(`/me/contents/${content.id}/submit`, { expectedVersion: old.body.version, confirmed: true });
    expect(blocked.status).toBe(400);
    expect(blocked.body.message).toMatch(/소개/);
  });

  it("소개를 쓰고 확인 표시를 한 뒤 공개를 요청하면 운영자가 승인·공개하고, 올린 사람은 승인할 수 없다", async () => {
    const { me, content: draft } = await memberDraft();
    const described = await me.patch<MyContent>(`/me/contents/${draft.id}`, { expectedVersion: draft.version, summary: "옆으로 누워 다리를 들어 올립니다.", segments: [] });
    const content = described.body;
    expect((await me.post(`/me/contents/${content.id}/submit`, { expectedVersion: content.version, confirmed: false })).status).toBe(400);
    const sent = await me.post<MyContent>(`/me/contents/${content.id}/submit`, { expectedVersion: content.version, confirmed: true });
    expect(sent.status).toBe(200);
    expect(sent.body.status).toBe("IN_REVIEW");
    expect(sent.body.submittedBy).toBe("u-member");

    // 공개를 요청한 뒤에는 더 고칠 수 없다
    expect((await me.patch(`/me/contents/${content.id}`, { expectedVersion: sent.body.version, segments: [] })).status).toBe(403);
    // 회원은 관리자 API를 쓸 수 없다
    expect((await me.post(`/admin/contents/${content.id}/actions`, { action: "APPROVE" })).status).toBe(403);

    const ap = await approver();
    expect((await ap.post(`/admin/contents/${content.id}/actions`, { action: "APPROVE" })).status).toBe(200);
    expect((await ap.post(`/admin/contents/${content.id}/actions`, { action: "PUBLISH" })).status).toBe(200);
    const published = await me.get<MyContent>(`/me/contents/${content.id}`);
    expect(published.body.status).toBe("PUBLISHED");

    // 감사 로그에 회원은 역할 없이 남는다
    const logs = await (await superAdmin()).get<{ actorId: string; actorRole: string | null }[]>(`/admin/audit-logs?targetId=${content.id}`);
    expect(logs.body.some((l) => l.actorId === "u-member" && l.actorRole === null)).toBe(true);
  });
});

describe("내 강의 (/me/courses)", () => {
  it("배운 강의를 저장하고 다시 읽는다. 모르는 강의는 400", async () => {
    const me = await login(s.baseUrl, "member@example.com", "member1234");
    expect((await me.get("/me/courses")).body).toEqual({ courseIds: [] });
    const saved = await me.put("/me/courses", { courseIds: ["lower", "stretch", "lower"] });
    expect(saved.status).toBe(200);
    expect([...saved.body.courseIds].sort()).toEqual(["lower", "stretch"]);
    expect((await me.put("/me/courses", { courseIds: ["요리"] })).status).toBe(400);
    expect((await anon().get("/me/courses")).status).toBe(401);
  });

  it("공개 운동의 단계에 짧은 안내가 함께 온다", async () => {
    const squat = (await anon().get<PublishedExercise>("/exercises/c-squat")).body;
    expect(squat.segments[1]!.conciseGuide).toMatch(/스쿼트/);
  });
});

describe("영상 나눠 올리기", () => {
  const CHUNK = 400;
  const bytes = (n: number) => Uint8Array.from({ length: n }, (_, i) => (i * 7) % 251);
  const meta = (sizeBytes: number, extra: Record<string, unknown> = {}) => ({ fileName: "긴 영상.mp4", mimeType: "video/mp4", sizeBytes, durationSec: 95, width: 1280, height: 720, ...extra });

  async function tokenOf(email: string, password: string): Promise<string> {
    return (await anon().post<LoginResponse>("/auth/login", { email, password })).body.token;
  }
  function putChunk(token: string, prefix: string, id: string, index: number, chunk: Uint8Array, type = "application/octet-stream") {
    return fetch(`${s.baseUrl}${prefix}/uploads/${id}/chunks/${index}`, { method: "PUT", headers: { Authorization: `Bearer ${token}`, "Content-Type": type }, body: chunk });
  }

  beforeEach(() => {
    s.config.uploadChunkBytes = CHUNK;
    s.config.uploadPublicUrl = null;
  });

  it("회원이 조각으로 나눠 올리면 서버가 합쳐서 영상으로 기록한다", async () => {
    const token = await tokenOf("member@example.com", "member1234");
    const me = client(s.baseUrl, token);
    const data = bytes(1000);
    const start = await me.post("/me/uploads", meta(data.length));
    expect(start.status).toBe(201);
    expect(start.body).toMatchObject({ chunkBytes: CHUNK, chunkCount: 3, uploadUrl: null });
    const id = start.body.id as string;

    expect(await (await putChunk(token, "/me", id, 0, data.subarray(0, 400))).json()).toEqual({ receivedBytes: 400 });
    // 응답을 못 받아 같은 조각을 다시 보내도 된다
    expect(await (await putChunk(token, "/me", id, 0, data.subarray(0, 400))).json()).toEqual({ receivedBytes: 400 });
    expect((await putChunk(token, "/me", id, 1, data.subarray(400, 800))).status).toBe(200);
    // 다 올리기 전에는 끝낼 수 없다
    const early = await me.post(`/me/uploads/${id}/complete`);
    expect(early.status).toBe(400);
    expect(early.body.message).toMatch(/3개 중 2개/);
    expect(await (await putChunk(token, "/me", id, 2, data.subarray(800))).json()).toEqual({ receivedBytes: 1000 });

    const done = await me.post<VideoAsset>(`/me/uploads/${id}/complete`);
    expect(done.status).toBe(201);
    expect(done.body).toMatchObject({ fileName: "긴 영상.mp4", sizeBytes: 1000, durationSec: 95, uploadedBy: "u-member" });
    const saved = new Uint8Array(await (await fetch(done.body.url!)).arrayBuffer());
    expect(Buffer.from(saved).equals(Buffer.from(data))).toBe(true);
    // 끝난 올리기는 사라진다
    expect((await me.post(`/me/uploads/${id}/complete`)).status).toBe(404);
    expect((await me.get(`/me/uploads/${id}`)).status).toBe(404);
    // 올린 영상으로 제작을 요청할 수 있다
    const job = await me.post("/me/content-jobs", { videoId: done.body.id, title: "나눠 올린 영상", category: "STRENGTH", difficulty: "BEGINNER", requestNote: "" });
    expect(job.status).toBe(201);
  });

  it("조각은 어떤 순서로, 동시에 보내도 번호 순서대로 합친다", async () => {
    const token = await tokenOf("member@example.com", "member1234");
    const me = client(s.baseUrl, token);
    const data = bytes(2350);
    const id = (await me.post("/me/uploads", meta(data.length))).body.id as string;
    // 6개 조각을 뒤섞어 한꺼번에 보낸다
    const order = [4, 1, 5, 0, 3, 2];
    const results = await Promise.all(order.map((i) => putChunk(token, "/me", id, i, data.subarray(i * CHUNK, Math.min((i + 1) * CHUNK, data.length)))));
    expect(results.map((r) => r.status)).toEqual([200, 200, 200, 200, 200, 200]);
    const done = await me.post<VideoAsset>(`/me/uploads/${id}/complete`);
    expect(done.status).toBe(201);
    const saved = new Uint8Array(await (await fetch(done.body.url!)).arrayBuffer());
    expect(Buffer.from(saved).equals(Buffer.from(data))).toBe(true);
  });

  it("어디까지 받았는지 알려 준다 (끊겼다가 이어 올릴 때 쓴다)", async () => {
    const token = await tokenOf("member@example.com", "member1234");
    const me = client(s.baseUrl, token);
    const data = bytes(1000);
    const id = (await me.post("/me/uploads", meta(data.length))).body.id as string;
    expect((await me.get(`/me/uploads/${id}`)).body).toEqual({ id, sizeBytes: 1000, chunkBytes: CHUNK, chunkCount: 3, received: [], uploadUrl: null });
    await putChunk(token, "/me", id, 2, data.subarray(800));
    await putChunk(token, "/me", id, 0, data.subarray(0, 400));
    expect((await me.get(`/me/uploads/${id}`)).body.received).toEqual([0, 2]);
    // 빠진 조각만 마저 보내고 끝낸다
    await putChunk(token, "/me", id, 1, data.subarray(400, 800));
    const done = await me.post<VideoAsset>(`/me/uploads/${id}/complete`);
    expect(done.status).toBe(201);
    expect(Buffer.from(new Uint8Array(await (await fetch(done.body.url!)).arrayBuffer())).equals(Buffer.from(data))).toBe(true);
  });

  it("서버를 직접 부르는 주소가 정해져 있으면 조각을 보낼 주소를 알려 준다", async () => {
    s.config.uploadPublicUrl = "https://server.example/api";
    const me = await login(s.baseUrl, "member@example.com", "member1234");
    const start = await me.post("/me/uploads", meta(10));
    expect(start.body.uploadUrl).toBe(`https://server.example/api/me/uploads/${start.body.id}`);
    expect((await me.get(`/me/uploads/${start.body.id}`)).body.uploadUrl).toBe(start.body.uploadUrl);
    const ed = await login(s.baseUrl, "editor@example.com", "editor1234");
    const adminStart = await ed.post("/admin/uploads", meta(10));
    expect(adminStart.body.uploadUrl).toBe(`https://server.example/api/admin/uploads/${adminStart.body.id}`);
  });

  it("크기가 틀린 조각, 없는 번호, 조각이 아닌 본문은 받지 않는다", async () => {
    const token = await tokenOf("member@example.com", "member1234");
    const me = client(s.baseUrl, token);
    const data = bytes(1000);
    const id = (await me.post("/me/uploads", meta(data.length))).body.id as string;
    // 크기가 다르다 (가운데 조각은 꼭 조각 크기여야 하고, 마지막 조각은 남은 만큼이어야 한다)
    expect((await putChunk(token, "/me", id, 0, data.subarray(0, 399))).status).toBe(400);
    expect((await putChunk(token, "/me", id, 2, data.subarray(0, 400))).status).toBe(400);
    // 없는 번호
    expect((await putChunk(token, "/me", id, 3, data.subarray(0, 400))).status).toBe(400);
    expect((await putChunk(token, "/me", id, -1, data.subarray(0, 400))).status).toBe(400);
    // 조각이 아닌 본문
    expect((await putChunk(token, "/me", id, 0, data.subarray(0, 400), "text/plain")).status).toBe(400);
    // 조각 크기보다 훨씬 큰 본문은 받지 않는다
    expect((await putChunk(token, "/me", id, 0, new Uint8Array(2 * 1024 * 1024))).status).toBe(413);
    expect((await me.get(`/me/uploads/${id}`)).body.received).toEqual([]);
  });

  it("영상이 아니거나 너무 크면 시작할 수 없고, 남의 올리기는 보이지 않는다", async () => {
    const token = await tokenOf("member@example.com", "member1234");
    const me = client(s.baseUrl, token);
    expect((await me.post("/me/uploads", meta(10, { mimeType: "text/plain" }))).status).toBe(400);
    expect((await me.post("/me/uploads", meta(3 * 1024 * 1024 * 1024))).status).toBe(400);
    expect((await me.post("/me/uploads", meta(0))).status).toBe(400);
    expect((await anon().post("/me/uploads", meta(10))).status).toBe(401);

    const id = (await me.post("/me/uploads", meta(10))).body.id as string;
    const other = await tokenOf("editor@example.com", "editor1234");
    expect((await putChunk(other, "/me", id, 0, bytes(10))).status).toBe(404);
    expect((await client(s.baseUrl, other).get(`/me/uploads/${id}`)).status).toBe(404);
    expect((await client(s.baseUrl, other).post(`/me/uploads/${id}/complete`)).status).toBe(404);
    expect((await me.post("/me/uploads/..%2F..%2Fvideos/complete")).status).toBe(404);

    // 그만두면 지워진다
    expect((await me.del(`/me/uploads/${id}`)).status).toBe(204);
    expect((await putChunk(token, "/me", id, 0, bytes(10))).status).toBe(404);
  });

  it("끝내지 않은 올리기는 한 사람에 3개까지", async () => {
    const me = await login(s.baseUrl, "member@example.com", "member1234");
    const ids: string[] = [];
    for (let i = 0; i < 3; i++) ids.push((await me.post("/me/uploads", meta(10))).body.id);
    expect((await me.post("/me/uploads", meta(10))).status).toBe(409);
    await me.del(`/me/uploads/${ids[0]}`);
    expect((await me.post("/me/uploads", meta(10))).status).toBe(201);
  });

  it("관리자 화면도 나눠 올린다. 제작 권한이 없으면 403", async () => {
    const viewer = await login(s.baseUrl, "viewer@example.com", "viewer1234");
    expect((await viewer.post("/admin/uploads", meta(10))).status).toBe(403);
    const member = await login(s.baseUrl, "member@example.com", "member1234");
    expect((await member.post("/admin/uploads", meta(10))).status).toBe(403);

    const token = await tokenOf("editor@example.com", "editor1234");
    const ed = client(s.baseUrl, token);
    const data = bytes(500);
    const id = (await ed.post("/admin/uploads", meta(data.length))).body.id as string;
    expect((await putChunk(token, "/admin", id, 1, data.subarray(400))).status).toBe(200);
    expect((await ed.get(`/admin/uploads/${id}`)).body.received).toEqual([1]);
    expect((await putChunk(token, "/admin", id, 0, data.subarray(0, 400))).status).toBe(200);
    const done = await ed.post<VideoAsset>(`/admin/uploads/${id}/complete`);
    expect(done.status).toBe(201);
    expect(done.body).toMatchObject({ sizeBytes: 500, uploadedBy: "u-editor" });
  });
});
