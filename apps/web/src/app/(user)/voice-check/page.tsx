"use client";

import { useEffect, useRef, useState } from "react";
import { currentInAppBrowser, currentPhoneKind } from "@/user/lib/platform";
import { startListening, type Listener } from "@/user/lib/recognition";

/**
 * 음성 인식 점검 화면 (/voice-check, docs/decisions/0025).
 * 휴대폰마다 브라우저의 음성 인식이 다르게 동작한다. 이 화면은 그 기기에서 실제로 무슨 일이 일어나는지 그대로 적어 보여 준다.
 * "말이 안 들린다"는 문제를 추측으로 고치지 않고, 이 기록을 보고 고치기 위한 화면이다. 메뉴에는 없고 주소로만 연다.
 * 사용자 화면의 틀(AssistantApp) 밖에 둔다. 틀이 따로 듣고 있으면 마이크를 두고 다투기 때문이다.
 */

interface RawRecognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  start(): void;
  stop(): void;
  [handler: `on${string}`]: ((event: unknown) => void) | null;
}

type Ctor = new () => RawRecognition;

function recognitionCtor(): { ctor: Ctor | null; name: string } {
  const w = window as unknown as { SpeechRecognition?: Ctor; webkitSpeechRecognition?: Ctor };
  if (w.SpeechRecognition) return { ctor: w.SpeechRecognition, name: "SpeechRecognition" };
  if (w.webkitSpeechRecognition) return { ctor: w.webkitSpeechRecognition, name: "webkitSpeechRecognition" };
  return { ctor: null, name: "없음" };
}

const RAW_EVENTS = ["start", "audiostart", "soundstart", "speechstart", "speechend", "soundend", "audioend", "nomatch", "end"] as const;

export default function VoiceCheckPage() {
  const [env, setEnv] = useState<string[]>([]);
  const [permission, setPermission] = useState("마이크 권한: 확인하는 중");
  const [log, setLog] = useState<string[]>([]);
  const [running, setRunning] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const startedAt = useRef(0);
  const rawRef = useRef<RawRecognition | null>(null);
  const appRef = useRef<Listener | null>(null);

  const add = (line: string) => {
    const sec = ((performance.now() - startedAt.current) / 1000).toFixed(1).padStart(5, " ");
    setLog((l) => [...l, `${sec}s  ${line}`]);
  };

  useEffect(() => {
    startedAt.current = performance.now();
    const lines: string[] = [];
    lines.push(`시각: ${new Date().toISOString()}`);
    lines.push(`브라우저: ${navigator.userAgent}`);
    lines.push(`기기 종류: ${currentPhoneKind() ?? "PC"} · 인앱 브라우저: ${currentInAppBrowser() ?? "아님"}`);
    lines.push(`주소: ${location.origin} · 보안 연결: ${window.isSecureContext ? "예" : "아니요"} · 인터넷: ${navigator.onLine ? "연결됨" : "끊김"}`);
    lines.push(`음성 인식: ${recognitionCtor().name} · 마이크 열기(getUserMedia): ${typeof navigator.mediaDevices?.getUserMedia === "function" ? "있음" : "없음"}`);
    const voices = () => window.speechSynthesis?.getVoices() ?? [];
    lines.push(`읽어 주기: ${"speechSynthesis" in window ? "있음" : "없음"} · 목소리 ${voices().length}개 (한국어 ${voices().filter((v) => v.lang.startsWith("ko")).length}개)`);
    setEnv(lines);
    if (navigator.permissions?.query) {
      navigator.permissions
        .query({ name: "microphone" as PermissionName })
        .then((s) => setPermission(`마이크 권한(브라우저가 알려 준 것): ${s.state}`))
        .catch((e: unknown) => setPermission(`마이크 권한: 물어볼 수 없음 (${e instanceof Error ? e.name : "오류"})`));
    } else {
      setPermission("마이크 권한: 이 브라우저는 권한 상태를 알려 주지 않음");
    }
    return () => {
      try {
        rawRef.current?.stop();
      } catch {
        // 이미 멈춤
      }
      appRef.current?.stop();
    };
  }, []);

  function stopAll() {
    try {
      rawRef.current?.stop();
    } catch {
      // 이미 멈춤
    }
    rawRef.current = null;
    appRef.current?.stop();
    appRef.current = null;
    if (running) add(`■ 멈춤 (${running})`);
    setRunning(null);
  }

  async function checkMic() {
    add("▶ 마이크 열어 보기");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const track = stream.getAudioTracks()[0];
      add(`  열림: ${track?.label || "(이름 없음)"}`);
      stream.getTracks().forEach((t) => t.stop());
      add("  닫음");
    } catch (e) {
      add(`  실패: ${e instanceof DOMException ? `${e.name} ${e.message}` : String(e)}`);
    }
  }

  /** 브라우저의 음성 인식을 그대로 쓴다. 누른 그 자리에서 바로 시작한다 (아이폰은 누르지 않고 시작하면 막는다) */
  function startRaw(continuous: boolean) {
    stopAll();
    const { ctor } = recognitionCtor();
    const label = continuous ? "계속 듣기" : "한 마디 듣기";
    add(`▶ ${label} (continuous=${continuous}, interimResults=true, ko-KR)`);
    if (!ctor) {
      add("  이 브라우저에는 음성 인식이 없습니다.");
      return;
    }
    try {
      const r = new ctor();
      r.lang = "ko-KR";
      r.continuous = continuous;
      r.interimResults = true;
      for (const name of RAW_EVENTS) {
        r[`on${name}`] = () => {
          add(`  ${name}`);
          if (name === "end") {
            rawRef.current = null;
            setRunning(null);
          }
        };
      }
      r.onerror = (event) => {
        const e = event as { error?: string; message?: string };
        add(`  error: ${e.error ?? "?"}${e.message ? ` (${e.message})` : ""}`);
      };
      r.onresult = (event) => {
        const e = event as { resultIndex: number; results: ArrayLike<ArrayLike<{ transcript: string; confidence?: number }> & { isFinal: boolean }> };
        for (let i = e.resultIndex; i < e.results.length; i++) {
          const result = e.results[i];
          if (!result) continue;
          const conf = result[0]?.confidence;
          add(`  result[${i}/${e.results.length}] ${result.isFinal ? "끝난 말" : "말하는 중"} 확신도=${typeof conf === "number" ? conf.toFixed(2) : "-"} "${result[0]?.transcript ?? ""}"`);
        }
      };
      r.start();
      rawRef.current = r;
      setRunning(label);
    } catch (e) {
      add(`  시작 실패: ${e instanceof Error ? `${e.name} ${e.message}` : String(e)}`);
    }
  }

  /** 앱이 쓰는 듣기 그대로. 앱이 실제로 받게 되는 말을 본다 */
  function startApp() {
    stopAll();
    add("▶ 앱의 듣기 (말을 마치면 '앱이 받은 말'이 나옵니다)");
    const listener = startListening({
      android: currentPhoneKind() === "android",
      onText: (text) => add(`  ★ 앱이 받은 말: "${text}"`),
      onSpeaking: () => undefined,
      onError: (error) => {
        add(`  ✖ 앱이 받은 오류: ${error}`);
        if (error !== "failed") {
          appRef.current = null;
          setRunning(null);
        }
      },
      onTrace: (t) => add(`  ${t.kind}${t.detail ? ` ${t.detail}` : ""}`),
    });
    if (listener) {
      appRef.current = listener;
      setRunning("앱의 듣기");
    }
  }

  function speakTest() {
    add("▶ 읽어 주기 시험");
    try {
      const u = new SpeechSynthesisUtterance("소리가 들리면 읽어 주기는 정상입니다.");
      u.lang = "ko-KR";
      u.onstart = () => add("  읽기 시작");
      u.onend = () => add("  읽기 끝");
      u.onerror = (e) => add(`  읽기 오류: ${e.error}`);
      window.speechSynthesis.speak(u);
    } catch (e) {
      add(`  실패: ${e instanceof Error ? e.name : String(e)}`);
    }
  }

  const report = [...env, permission, "", ...log].join("\n");

  async function copy() {
    try {
      await navigator.clipboard.writeText(report);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      setCopied(false);
      add("복사하지 못했습니다. 아래 칸을 길게 눌러 직접 복사해 주세요.");
    }
  }

  const button = "min-h-[56px] rounded-2xl border-2 border-control bg-panel px-4 text-[18px] font-bold text-ink hover:border-accent disabled:opacity-50";

  return (
    <main className="mx-auto box-border flex w-full max-w-[760px] flex-col gap-5 px-4 py-6">
      <title>음성 인식 점검 — 소리벗</title>
      <div>
        <h1 className="m-0 text-[30px] font-extrabold">음성 인식 점검</h1>
        <p className="m-0 mt-2 text-[17px] leading-[1.55] text-ink-2">
          이 기기에서 말로 하기가 어떻게 동작하는지 그대로 적어 보여 줍니다. 아래 단추를 위에서부터 하나씩 눌러 보고, 맨 아래의 <b className="text-ink">기록 복사</b>를 눌러 보내 주세요.
        </p>
      </div>

      <section aria-labelledby="env-title" className="rounded-2xl border-2 border-control bg-panel p-4">
        <h2 id="env-title" className="m-0 mb-2 text-[18px] font-extrabold">
          이 기기
        </h2>
        <ul className="m-0 flex list-none flex-col gap-1 p-0 text-[15px] leading-[1.5] text-ink-2">
          {[...env, permission].map((line, i) => (
            <li key={i} className="break-all">
              {line}
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="test-title" className="flex flex-col gap-3">
        <h2 id="test-title" className="m-0 text-[18px] font-extrabold">
          눌러 보기
        </h2>
        <button type="button" className={button} onClick={() => void checkMic()} disabled={running !== null}>
          1. 마이크 열어 보기
        </button>
        <button type="button" className={button} onClick={() => startRaw(false)} disabled={running !== null}>
          2. 한 마디 듣기 — 누르고 “스쿼트 시작”이라고 말하기
        </button>
        <button type="button" className={button} onClick={() => startRaw(true)} disabled={running !== null}>
          3. 계속 듣기 — 누르고 두세 마디 말한 뒤 멈춤 누르기
        </button>
        <button type="button" className={button} onClick={startApp} disabled={running !== null}>
          4. 앱의 듣기 — 누르고 “스쿼트 시작”이라고 말한 뒤 10초 기다리기
        </button>
        <button type="button" className={button} onClick={speakTest}>
          5. 읽어 주기 시험
        </button>
        <button
          type="button"
          onClick={stopAll}
          disabled={running === null}
          className="min-h-[56px] rounded-2xl bg-accent-grad px-4 text-[20px] font-extrabold text-bg disabled:opacity-40"
        >
          {running ? `■ 멈춤 (${running} 중)` : "■ 멈춤"}
        </button>
      </section>

      <section aria-labelledby="log-title" className="flex flex-col gap-3">
        <h2 id="log-title" className="m-0 text-[18px] font-extrabold">
          기록
        </h2>
        <textarea
          readOnly
          aria-label="점검 기록"
          value={report}
          className="min-h-[320px] w-full rounded-2xl border-2 border-control bg-bg p-3 font-mono text-[13px] leading-[1.5] text-ink"
        />
        <div className="flex gap-3">
          <button type="button" className={`${button} flex-1`} onClick={() => void copy()}>
            {copied ? "복사했습니다" : "기록 복사"}
          </button>
          <button type="button" className={button} onClick={() => setLog([])}>
            기록 지우기
          </button>
        </div>
        <p role="status" className="m-0 text-[15px] text-ink-3">
          {copied ? "복사했습니다. 메신저나 메일에 붙여 넣어 보내 주세요." : "기록에는 이 기기의 브라우저 정보와 방금 말한 내용이 들어갑니다."}
        </p>
      </section>
    </main>
  );
}
