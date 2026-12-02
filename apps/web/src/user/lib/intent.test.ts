import { describe, expect, it } from "vitest";
import { parseIntent, type IntentExercise } from "./intent";

const exercises: IntentExercise[] = [
  { id: "c-neck", title: "앉아서 하는 목 스트레칭", tags: ["목", "앉아서"] },
  { id: "c-squat", title: "의자 잡고 스쿼트", tags: ["하체", "의자"] },
  { id: "c-wall", title: "벽 밀기 상체 운동", tags: ["상체", "벽"] },
  { id: "c-march", title: "제자리 걷기", tags: ["걷기", "전신"] },
];

const parse = (text: string) => parseIntent(text, exercises);

describe("parseIntent", () => {
  it("위험 신호는 다른 말이 섞여 있어도 가장 먼저 잡는다", () => {
    expect(parse("무릎이 아파 다음")).toEqual({ type: "SAFETY" });
    expect(parse("좀 어지러워")).toEqual({ type: "SAFETY" });
    expect(parse("숨이 차요")).toEqual({ type: "SAFETY" });
  });

  it("화면 이동", () => {
    expect(parse("홈")).toEqual({ type: "HOME" });
    expect(parse("처음으로 가줘")).toEqual({ type: "HOME" });
    expect(parse("이전 화면")).toEqual({ type: "BACK" });
    expect(parse("뒤로 가기")).toEqual({ type: "BACK" });
  });

  it("'이전'과 '뒤로'만 말하면 화면이 아니라 이전 단계다", () => {
    expect(parse("이전")).toEqual({ type: "PREVIOUS" });
    expect(parse("뒤로")).toEqual({ type: "PREVIOUS" });
  });

  it("분류로 찾기", () => {
    expect(parse("스트레칭 찾아줘")).toEqual({ type: "LIST", category: "STRETCHING", keyword: null });
    expect(parse("근력 운동 추천해줘")).toEqual({ type: "LIST", category: "STRENGTH", keyword: null });
  });

  it("태그로 찾기", () => {
    expect(parse("하체 운동 찾아줘")).toEqual({ type: "LIST", category: null, keyword: "하체" });
  });

  it("'목록'을 태그 '목'으로 잘못 읽지 않는다", () => {
    // 운동 전체 목록은 '모든 운동 영상' 화면으로 간다 (태그 '목'으로 찾지 않는다)
    expect(parse("운동 목록 보여줘")).toEqual({ type: "VIDEOS" });
    expect(parse("목록 보여줘")).toEqual({ type: "LIST", category: null, keyword: null });
  });

  it("분류만 말해도 목록으로 본다", () => {
    expect(parse("유산소")).toEqual({ type: "LIST", category: "CARDIO", keyword: null });
  });

  it("운동 이름으로 열기", () => {
    expect(parse("스쿼트")).toEqual({ type: "OPEN", exerciseId: "c-squat", autoplay: false });
    expect(parse("스쿼트 시작")).toEqual({ type: "OPEN", exerciseId: "c-squat", autoplay: true });
    expect(parse("제자리 걷기 해줘")).toEqual({ type: "OPEN", exerciseId: "c-march", autoplay: true });
    expect(parse("앉아서 하는 목 스트레칭")).toEqual({ type: "OPEN", exerciseId: "c-neck", autoplay: false });
  });

  it("재생 명령", () => {
    expect(parse("시작")).toEqual({ type: "START" });
    expect(parse("계속")).toEqual({ type: "START" });
    expect(parse("멈춰")).toEqual({ type: "PAUSE" });
    expect(parse("잠깐만")).toEqual({ type: "PAUSE" });
    expect(parse("다음")).toEqual({ type: "NEXT" });
    expect(parse("다시")).toEqual({ type: "REPEAT" });
    expect(parse("한 번 더")).toEqual({ type: "REPEAT" });
  });

  it("말하기 속도", () => {
    expect(parse("느리게")).toEqual({ type: "SLOWER" });
    expect(parse("다시 천천히")).toEqual({ type: "SLOWER" });
    expect(parse("빠르게")).toEqual({ type: "FASTER" });
  });

  it("도움말과 알 수 없는 말", () => {
    expect(parse("도움말")).toEqual({ type: "HELP" });
    // 사용법 안내를 다시 여는 말 (docs/decisions/0013)
    expect(parse("사용법 알려줘")).toEqual({ type: "HELP" });
    expect(parse("어떻게 쓰는 법이야")).toEqual({ type: "HELP" });
    expect(parse("오늘 날씨 어때")).toEqual({ type: "UNKNOWN" });
    expect(parse("   ")).toEqual({ type: "UNKNOWN" });
  });
});

describe("parseIntent — 앱 전체 명령 (시안 D)", () => {
  it("계정", () => {
    expect(parse("로그인")).toEqual({ type: "ACCOUNT" });
    expect(parse("내 계정 보여줘")).toEqual({ type: "ACCOUNT" });
    expect(parse("로그아웃 해줘")).toEqual({ type: "LOGOUT" });
  });

  it("음성 안내 켜기·끄기·잠시 멈춤·이어 읽기", () => {
    expect(parse("음성 안내 꺼줘")).toEqual({ type: "TTS_OFF" });
    expect(parse("소리 켜")).toEqual({ type: "TTS_ON" });
    expect(parse("음성 멈춰")).toEqual({ type: "TTS_PAUSE" });
    expect(parse("이어 읽어줘")).toEqual({ type: "TTS_RESUME" });
  });

  it("마이크 허용", () => {
    expect(parse("마이크 허용해줘")).toEqual({ type: "MIC" });
    expect(parse("마이크 권한 설정")).toEqual({ type: "MIC" });
  });

  it("음성 멈춤은 운동 멈춤과 다르다", () => {
    expect(parse("멈춰")).toEqual({ type: "PAUSE" });
  });

  it("운동하기·콘텐츠 올리기·새 콘텐츠·내 동작", () => {
    expect(parse("콘텐츠 올리기")).toEqual({ type: "SUPPLY" });
    expect(parse("내 콘텐츠 보여줘")).toEqual({ type: "SUPPLY" });
    expect(parse("새 콘텐츠 만들래")).toEqual({ type: "NEW_CONTENT" });
    expect(parse("운동하기로 바꿔줘")).toEqual({ type: "CONSUME" });
    expect(parse("내 동작")).toEqual({ type: "MY_MOVEMENTS" });
    expect(parse("배운 동작 보여 줘")).toEqual({ type: "MY_MOVEMENTS" });
    // 예전 이름으로 불러도 같은 화면이다
    expect(parse("내 강의")).toEqual({ type: "MY_MOVEMENTS" });
    // "내 동작 설정"은 설정 창이 아니라 내 동작 화면이다
    expect(parse("내 동작 설정")).toEqual({ type: "MY_MOVEMENTS" });
  });

  it("강의는 이제 고르지 않는다 (0028): 강의를 말해도 강의를 등록하지 않는다", () => {
    // 부위를 말했으면 그 부위의 운동을 찾는다
    expect(parse("하체 강의 들었어")).toEqual({ type: "LIST", category: null, keyword: "하체" });
    expect(parse("하체 운동 찾아줘")).toEqual({ type: "LIST", category: null, keyword: "하체" });
  });

  it("설정을 열고, '네'라고 답하면 시작한다", () => {
    expect(parse("설정")).toEqual({ type: "SETTINGS" });
    expect(parse("설정 열어줘")).toEqual({ type: "SETTINGS" });
    expect(parse("네")).toEqual({ type: "START" });
    expect(parse("네.")).toEqual({ type: "START" });
  });

  it("어렵다고 하면 쉽게 다시 설명해 달라는 뜻", () => {
    expect(parse("너무 어려워요")).toEqual({ type: "EXPLAIN" });
    expect(parse("무슨 말인지 모르겠어")).toEqual({ type: "EXPLAIN" });
    expect(parse("좀 쉽게 설명해 줘")).toEqual({ type: "EXPLAIN" });
  });

  it("모든 운동 영상 화면으로 간다", () => {
    expect(parse("모든 영상 보여줘")).toEqual({ type: "VIDEOS" });
    expect(parse("전체 운동 목록")).toEqual({ type: "VIDEOS" });
  });

  it("부르면 듣기를 켜고 끈다", () => {
    expect(parse("부르면 듣기 꺼줘")).toEqual({ type: "WAKE_OFF" });
    expect(parse("호출어 켜")).toEqual({ type: "WAKE_ON" });
  });

  it("동작 하나를 배웠다고 하면 내 동작에 기록하고, 모른다고 하면 뺀다", () => {
    expect(parse("스쿼트 배웠어")).toEqual({ type: "MOVEMENT", movementId: "squat", known: true });
    expect(parse("팔굽혀펴기 할 줄 알아")).toEqual({ type: "MOVEMENT", movementId: "pushup", known: true });
    expect(parse("플랭크는 아직 몰라")).toEqual({ type: "MOVEMENT", movementId: "plank", known: false });
    expect(parse("런지 안 배웠어")).toEqual({ type: "MOVEMENT", movementId: "lunge", known: false });
    // 동작 이름이 없으면 내 동작 화면으로 간다 (거기서 하나씩 고른다)
    expect(parse("하체 강의 배웠어")).toEqual({ type: "MY_MOVEMENTS" });
  });
});
