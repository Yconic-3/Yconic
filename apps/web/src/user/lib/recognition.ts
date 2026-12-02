/**
 * 브라우저 음성 인식 (Web Speech API).
 * 지원하지 않는 브라우저나 마이크 권한이 거부된 경우에는 글 입력으로 같은 기능을 쓸 수 있어야 한다.
 * 화면이 꺼지거나 앱이 뒤로 가면 인식이 멈출 수 있다 (설계 문서 10장).
 *
 * 말을 중간에 끊지 않는다 (docs/decisions/0012):
 * 브라우저는 숨을 고르는 짧은 쉼에도 '끝난 말'을 돌려준다. 그래서 끝난 말을 모아 두었다가
 * 새 말이 endOfSpeechMs 동안 들어오지 않을 때 한 번에 넘긴다.
 * 말하는 중인 것(중간 결과)은 onSpeaking으로 바로 알려, 앱이 읽던 말을 멈추고 들을 수 있게 한다.
 *
 * 휴대폰 브라우저는 PC와 다르게 돌려준다 (docs/decisions/0025):
 * - 안드로이드 크롬은 말하는 중인 것도 '끝난 말'이라고 표시해, 같은 말이 점점 길어지며 여러 번 온다.
 * - 아이폰 사파리는 '끝난 말'을 끝내 주지 않을 때가 있다 (말하는 중인 것만 온다).
 * 그래서 겹치는 말은 하나로 합치고, 끝난 말이 오지 않으면 마지막으로 들은 말을 끝난 말로 친다.
 */

interface RecognitionAlternative {
  transcript: string;
  confidence?: number;
}

interface RecognitionResult extends ArrayLike<RecognitionAlternative> {
  isFinal: boolean;
}

interface RecognitionResultEvent {
  resultIndex: number;
  results: ArrayLike<RecognitionResult>;
}

interface RecognitionInstance {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: RecognitionResultEvent) => void) | null;
  onerror: ((event: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
}

type RecognitionConstructor = new () => RecognitionInstance;

function getConstructor(): RecognitionConstructor | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { SpeechRecognition?: RecognitionConstructor; webkitSpeechRecognition?: RecognitionConstructor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export function recognitionSupported(): boolean {
  return getConstructor() !== null;
}

export interface Listener {
  stop(): void;
}

/**
 * 듣지 못하는 까닭.
 * - unsupported: 이 브라우저에 음성 인식이 없다
 * - denied: 사이트의 마이크가 차단됐거나, 누르지 않고 시작해서 브라우저가 막았다
 * - service: 기기의 음성 인식 서비스를 쓸 수 없다 (받아쓰기가 꺼져 있거나, 음성 인식 앱에 마이크 권한이 없다)
 * - no-mic: 마이크를 잡지 못했다 (없거나 다른 앱이 쓰는 중)
 * - network: 음성 인식 서버에 닿지 못했다
 * - failed: 그 밖에 잠깐 끊긴 것 (알아서 다시 듣는다)
 * - gave-up: 시작하자마자 끝나기를 되풀이해서 그만뒀다 (다시 누르면 다시 시도한다)
 */
export type ListenError = "unsupported" | "denied" | "service" | "no-mic" | "network" | "failed" | "gave-up";

/** 브라우저가 알려 준 오류 이름을 우리가 다루는 까닭으로 바꾼다. 알릴 필요가 없는 것(말이 없었음, 우리가 멈춤)은 null */
export function listenErrorOf(code: string | undefined): ListenError | null {
  switch (code) {
    case "no-speech":
    case "aborted":
      return null;
    case "not-allowed":
      return "denied";
    case "service-not-allowed":
      return "service";
    case "audio-capture":
      return "no-mic";
    case "network":
      return "network";
    default:
      return "failed";
  }
}

/** 다시 들어도 소용없는 까닭 (사람이 무언가 해야 풀린다). 이때는 다시 시작하지 않는다 */
function needsUser(error: ListenError): boolean {
  return error === "denied" || error === "service" || error === "no-mic";
}

/** 말이 끝났다고 보는 쉼 (밀리초). 숨 고르기·생각하는 짧은 쉼에서는 끊지 않는다 */
export const END_OF_SPEECH_MS = 1300;

/** 말하는 중인 것만 오고 끝난 말이 오지 않을 때, 이만큼 그대로면 끝난 말로 친다 */
export const STALE_INTERIM_MS = 2500;

/** 끝난 말로 쳐서 넘긴 뒤 이 시간 안에 같은 말이 '끝난 말'로 또 오면 버린다 (같은 명령을 두 번 하지 않게) */
const PROMOTED_ECHO_MS = 4000;

/**
 * 말이 끝났다고 보는 쉼. 숫자로 정하거나, 지금까지 들은 말을 보고 정한다
 * (더 이을 말이 없는 짧은 말은 덜, 덜 끝난 것 같은 말은 더 기다린다: turn-taking.ts, docs/decisions/0019).
 */
export type EndOfSpeech = number | ((heardSoFar: string) => number);

const squash = (text: string) => text.replace(/\s+/g, "");

/**
 * 끝난 말 조각을 모은다. 같은 말이 점점 길어지며 다시 오면 덧붙이지 않고 바꿔 끼운다.
 * 예: ["스쿼트"] + "스쿼트 시작" → ["스쿼트 시작"],  ["스쿼트", "시작"] + "스쿼트 시작해 줘" → ["스쿼트 시작해 줘"]
 */
export function mergeFinal(parts: string[], next: string): string[] {
  const text = next.trim();
  if (!text) return parts;
  const n = squash(text);
  const last = parts.at(-1);
  if (last !== undefined) {
    const l = squash(last);
    // 방금 조각이 길어져서 다시 왔다
    if (n.startsWith(l)) return [...parts.slice(0, -1), text];
    // 방금 조각의 앞부분이 뒤늦게 또 왔다
    if (l.startsWith(n)) return parts;
    // 지금까지 모은 말 전체가 길어져서 다시 왔다
    if (parts.length > 1 && n.startsWith(squash(parts.join("")))) return [text];
  }
  return [...parts, text];
}

/**
 * 모아 둔 말을 언제 넘길지 정한다 (브라우저와 떼어 테스트할 수 있게).
 * push: 끝난 말 조각, interim: 아직 말하는 중(중간 결과), ended: 브라우저가 듣기를 끝냄.
 * take 시각이 되면 모은 말을 돌려준다.
 */
export function createUtteranceBuffer(endOfSpeechMs: EndOfSpeech = END_OF_SPEECH_MS, staleInterimMs = STALE_INTERIM_MS) {
  let parts: string[] = [];
  let lastAt = 0;
  // 말하는 중인 것 가운데 가장 최근 것. 끝난 말이 끝내 오지 않으면 이것을 끝난 말로 친다
  let interimText = "";
  let interimAt = 0;
  // 방금 넘긴 말이 '끝난 말로 친 것'이면, 뒤늦게 진짜 끝난 말이 같은 내용으로 올 수 있다
  let promoted: { text: string; at: number } | null = null;
  let willBePromoted = false;

  const promote = () => {
    if (!interimText) return;
    parts = mergeFinal(parts, interimText);
    lastAt = Math.max(lastAt, interimAt);
    interimText = "";
    willBePromoted = true;
  };

  return {
    push(text: string, now: number) {
      const t = text.trim();
      interimText = "";
      if (promoted && now - promoted.at < PROMOTED_ECHO_MS && t) {
        const before = squash(promoted.text);
        const after = squash(t);
        if (before.startsWith(after)) return; // 이미 넘긴 말이 뒤늦게 또 왔다
        if (after.startsWith(before)) {
          // 넘긴 말에 이어서 더 말했다: 뒤에 붙은 말만 남긴다
          const rest = t.startsWith(promoted.text) ? t.slice(promoted.text.length).trim() : "";
          promoted = null;
          if (!rest) return;
          parts = mergeFinal(parts, rest);
          lastAt = now;
          return;
        }
      }
      if (t) {
        parts = mergeFinal(parts, t);
        willBePromoted = false;
      }
      lastAt = now;
    },
    /** 말하는 중 (글자 없이 '아직 말하는 중'이라고만 알릴 때) */
    touch(now: number) {
      lastAt = now;
    },
    /** 말하는 중인 것. 끝난 말이 오지 않는 브라우저에 대비해 가장 최근 것을 기억해 둔다 */
    interim(text: string, now: number) {
      lastAt = now;
      const t = text.trim();
      if (t && t !== interimText) {
        interimText = t;
        interimAt = now;
      }
    },
    /** 브라우저가 듣기를 끝냈다. 끝난 말 없이 끝났으면 마지막으로 들은 말을 끝난 말로 친다 */
    ended() {
      promote();
    },
    /** 말이 끝났으면 모은 말을 돌려주고 비운다. 아직이면 null */
    take(now: number): string | null {
      if (interimText && now - interimAt >= staleInterimMs) promote();
      if (parts.length === 0) return null;
      const text = parts.join(" ").replace(/\s+/g, " ").trim();
      const wait = typeof endOfSpeechMs === "function" ? endOfSpeechMs(text) : endOfSpeechMs;
      if (now - lastAt < wait) return null;
      parts = [];
      promoted = willBePromoted && text ? { text, at: now } : null;
      willBePromoted = false;
      return text || null;
    },
    pending(): boolean {
      return parts.length > 0;
    },
  };
}

/** 점검 화면(/voice-check)이 보는 날것의 기록 */
export interface ListenTrace {
  kind: "start" | "result" | "error" | "end" | "restart" | "give-up";
  detail?: string;
}

/**
 * 시작하자마자(이 시간 안에) 아무것도 못 듣고 끝나는 일이 이만큼 이어지면 그만둔다.
 * 조용해서 한참 뒤에 끝나는 것은 세지 않는다 (부르면 듣기는 조용한 방에서도 계속 들어야 한다).
 */
const QUICK_END_MS = 1500;
const MAX_QUICK_ENDS = 6;

/**
 * 듣기를 시작한다. 한 사람이 말을 마칠 때마다(쉼이 endOfSpeechMs 넘게) onText를 부른다. 멈출 때까지 계속 듣는다.
 * onSpeaking: 사람이 말하기 시작했거나 말하는 중 (중간 결과 글자와 함께)
 * android: 안드로이드 크롬처럼 말하는 중인 것을 '끝난 말'로 표시하는 브라우저 (확신도 0으로 구별한다)
 */
export function startListening(handlers: {
  onText(text: string): void;
  onError(error: ListenError): void;
  onSpeaking?(partial: string): void;
  endOfSpeechMs?: EndOfSpeech;
  android?: boolean;
  onTrace?(trace: ListenTrace): void;
}): Listener | null {
  const Ctor = getConstructor();
  if (!Ctor) {
    handlers.onError("unsupported");
    return null;
  }
  let active = true;
  let stopTimer = () => {};
  const trace = (kind: ListenTrace["kind"], detail?: string) => handlers.onTrace?.({ kind, detail });
  const buffer = createUtteranceBuffer(handlers.endOfSpeechMs);
  // 쉼이 끝났는지 짧게 자주 본다
  const flushTimer = setInterval(() => {
    const text = buffer.take(Date.now());
    if (text) handlers.onText(text);
  }, 150);
  let recognition: RecognitionInstance;
  try {
    recognition = new Ctor();
    recognition.lang = "ko-KR";
    recognition.continuous = true;
    recognition.interimResults = true;
    // 이번 듣기에서 무언가 들었는지, 언제 시작했는지 (시작하자마자 끝나기만 되풀이하면 그만둔다)
    let heardSomething = false;
    let startedAt = Date.now();
    let quickEnds = 0;
    recognition.onresult = (event) => {
      const now = Date.now();
      heardSomething = true;
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i];
        const text = result?.[0]?.transcript ?? "";
        if (!result) continue;
        // 안드로이드 크롬은 말하는 중인 것도 isFinal로 준다. 그런 것은 확신도가 0이다
        const reallyFinal = result.isFinal && !(handlers.android && result[0]?.confidence === 0);
        trace("result", `${result.isFinal ? "final" : "interim"} conf=${result[0]?.confidence ?? "-"} "${text}"`);
        if (reallyFinal) buffer.push(text, now);
        else {
          buffer.interim(text, now);
          if (text.trim()) handlers.onSpeaking?.(text.trim());
        }
      }
    };
    recognition.onerror = (event) => {
      trace("error", event.error);
      const error = listenErrorOf(event.error);
      if (!error) return;
      if (needsUser(error)) active = false;
      handlers.onError(error);
    };
    // 브라우저가 조용할 때나 잠깐 끊겼을 때 인식을 끝내면 다시 시작해 계속 듣는다.
    // 바로 다시 시작하면 브라우저가 거절할 때가 있어, 조금 기다렸다가 될 때까지 다시 시도한다 (멈추라고 할 때까지).
    let retry = 0;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const restart = () => {
      timer = null;
      if (!active) return;
      try {
        recognition.start();
        startedAt = Date.now();
        trace("restart");
        retry = 0;
      } catch {
        retry++;
        timer = setTimeout(restart, Math.min(5000, 250 * 2 ** retry));
      }
    };
    recognition.onend = () => {
      trace("end");
      // 끝난 말 없이 끝났으면 마지막으로 들은 말을 끝난 말로 친다
      buffer.ended();
      if (!active || timer) return;
      const quick = !heardSomething && Date.now() - startedAt < QUICK_END_MS;
      quickEnds = quick ? quickEnds + 1 : 0;
      heardSomething = false;
      if (quickEnds >= MAX_QUICK_ENDS && !buffer.pending()) {
        // 조용해서 끝난 것이 아니라 시작이 안 되는 것이다. 되풀이하지 않고 알린다
        active = false;
        trace("give-up");
        handlers.onError("gave-up");
        return;
      }
      // 시작하자마자 끝났으면 조금씩 더 기다렸다가 다시 듣는다
      timer = setTimeout(restart, quickEnds > 1 ? Math.min(2000, 150 * 2 ** quickEnds) : 150);
    };
    recognition.start();
    startedAt = Date.now();
    trace("start");
    stopTimer = () => {
      if (timer) clearTimeout(timer);
      timer = null;
    };
  } catch (e) {
    clearInterval(flushTimer);
    trace("error", e instanceof Error ? e.name : "start failed");
    handlers.onError("failed");
    return null;
  }
  return {
    stop() {
      active = false;
      stopTimer();
      clearInterval(flushTimer);
      try {
        recognition.stop();
      } catch {
        // 이미 멈춘 경우
      }
    },
  };
}
