import { describe, expect, it } from "vitest";
import { createUtteranceBuffer, listenErrorOf, mergeFinal, STALE_INTERIM_MS } from "./recognition";

describe("겹쳐 오는 말 합치기 (안드로이드 크롬은 같은 말을 점점 길게 여러 번 '끝난 말'로 준다)", () => {
  it("방금 조각이 길어져서 다시 오면 덧붙이지 않고 바꿔 끼운다", () => {
    let parts: string[] = [];
    for (const t of ["스쿼트", "스쿼트 시작", "스쿼트 시작해 줘"]) parts = mergeFinal(parts, t);
    expect(parts).toEqual(["스쿼트 시작해 줘"]);
  });

  it("띄어쓰기만 다른 것도 같은 말로 본다", () => {
    expect(mergeFinal(["하체운동"], "하체 운동 찾아 줘")).toEqual(["하체 운동 찾아 줘"]);
  });

  it("앞부분이 뒤늦게 또 오면 버린다", () => {
    expect(mergeFinal(["스쿼트 시작"], "스쿼트")).toEqual(["스쿼트 시작"]);
  });

  it("여러 조각으로 모은 말 전체가 길어져서 다시 오면 하나로 바꾼다", () => {
    expect(mergeFinal(["다음", "운동"], "다음 운동 뭐야")).toEqual(["다음 운동 뭐야"]);
  });

  it("다른 말은 뒤에 붙인다 (PC 크롬처럼 문장마다 한 번씩 오는 경우)", () => {
    expect(mergeFinal(["오늘은 하체 운동을"], "찾아 줘")).toEqual(["오늘은 하체 운동을", "찾아 줘"]);
    expect(mergeFinal([], "네")).toEqual(["네"]);
    expect(mergeFinal(["네"], "  ")).toEqual(["네"]);
  });
});

describe("말 모으기", () => {
  it("같은 말이 길어지며 세 번 와도 한 번만, 마지막 것으로 넘긴다", () => {
    const b = createUtteranceBuffer(1000);
    b.push("스쿼트", 0);
    b.push("스쿼트 시작", 300);
    b.push("스쿼트 시작해 줘", 600);
    expect(b.take(1500)).toBeNull();
    expect(b.take(1600)).toBe("스쿼트 시작해 줘");
    expect(b.take(5000)).toBeNull();
  });

  it("끝난 말이 오지 않아도, 말하는 중인 것이 한동안 그대로면 끝난 말로 친다 (아이폰 사파리)", () => {
    const b = createUtteranceBuffer(1000);
    b.interim("스쿼트", 0);
    b.interim("스쿼트 시작", 400);
    expect(b.take(400 + STALE_INTERIM_MS - 1)).toBeNull();
    expect(b.take(400 + STALE_INTERIM_MS)).toBe("스쿼트 시작");
    expect(b.take(9000)).toBeNull();
  });

  it("브라우저가 듣기를 끝냈는데 끝난 말이 없었으면, 마지막으로 들은 말을 넘긴다", () => {
    const b = createUtteranceBuffer(1000);
    b.interim("다음", 0);
    b.ended();
    expect(b.take(500)).toBeNull();
    expect(b.take(1000)).toBe("다음");
  });

  it("끝난 말이 제대로 오면 말하는 중인 것은 쓰지 않는다 (PC 크롬)", () => {
    const b = createUtteranceBuffer(1000);
    b.interim("스쿼", 0);
    b.interim("스쿼트 시", 200);
    b.push("스쿼트 시작", 500);
    b.ended();
    expect(b.take(1500)).toBe("스쿼트 시작");
    expect(b.take(9000)).toBeNull();
  });

  it("끝난 말로 쳐서 넘긴 뒤에 같은 말이 진짜 끝난 말로 또 오면 버린다 (같은 명령을 두 번 하지 않는다)", () => {
    const b = createUtteranceBuffer(1000);
    b.interim("다음", 0);
    expect(b.take(STALE_INTERIM_MS)).toBe("다음");
    b.push("다음", STALE_INTERIM_MS + 500);
    expect(b.take(STALE_INTERIM_MS + 3000)).toBeNull();
  });

  it("넘긴 말에 이어서 더 말했으면 뒤에 붙은 말만 넘긴다", () => {
    const b = createUtteranceBuffer(1000);
    b.interim("스쿼트", 0);
    expect(b.take(STALE_INTERIM_MS)).toBe("스쿼트");
    b.push("스쿼트 시작해 줘", STALE_INTERIM_MS + 800);
    expect(b.take(STALE_INTERIM_MS + 2000)).toBe("시작해 줘");
  });

  it("제대로 온 끝난 말은 같은 말을 연달아 해도 버리지 않는다 ('다음', 또 '다음')", () => {
    const b = createUtteranceBuffer(1000);
    b.push("다음", 0);
    expect(b.take(1000)).toBe("다음");
    b.push("다음", 2000);
    expect(b.take(3000)).toBe("다음");
  });

  it("말하는 중이면 기다린다 (말을 끊지 않는다)", () => {
    const b = createUtteranceBuffer(1000);
    b.push("오늘은", 0);
    b.interim("오늘은 하체", 800);
    expect(b.take(1200)).toBeNull();
    b.push("오늘은 하체 운동", 1500);
    expect(b.take(2400)).toBeNull();
    expect(b.take(2500)).toBe("오늘은 하체 운동");
  });
});

describe("듣지 못하는 까닭", () => {
  it("말이 없었거나 우리가 멈춘 것은 알리지 않는다", () => {
    expect(listenErrorOf("no-speech")).toBeNull();
    expect(listenErrorOf("aborted")).toBeNull();
  });

  it("사이트 권한, 기기의 음성 인식 서비스, 마이크, 인터넷을 구별한다", () => {
    expect(listenErrorOf("not-allowed")).toBe("denied");
    expect(listenErrorOf("service-not-allowed")).toBe("service");
    expect(listenErrorOf("audio-capture")).toBe("no-mic");
    expect(listenErrorOf("network")).toBe("network");
  });

  it("모르는 오류는 잠깐 끊긴 것으로 본다", () => {
    expect(listenErrorOf("language-not-supported")).toBe("failed");
    expect(listenErrorOf(undefined)).toBe("failed");
  });
});
