import { describe, expect, it } from "vitest";
import { listenProblemText, micPermissionText } from "./mic-permission";
import { inAppBrowser, inAppBrowserHelp, phoneKind } from "./platform";

const ANDROID_CHROME = "Mozilla/5.0 (Linux; Android 14; SM-S918N) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36";
const IPHONE_SAFARI = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1";
const PC_CHROME = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const IPAD_AS_MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15";

describe("기기 가늠하기", () => {
  it("안드로이드, 아이폰, PC를 구별한다", () => {
    expect(phoneKind(ANDROID_CHROME)).toBe("android");
    expect(phoneKind(IPHONE_SAFARI)).toBe("ios");
    expect(phoneKind(PC_CHROME)).toBeNull();
  });

  it("맥이라고 알려 주는 아이패드는 손가락으로 누르는 것으로 알아본다", () => {
    expect(phoneKind(IPAD_AS_MAC, 5)).toBe("ios");
    expect(phoneKind(IPAD_AS_MAC, 0)).toBeNull();
  });
});

describe("인앱 브라우저", () => {
  it("카카오톡·네이버·인스타그램 안에서 열린 것을 알아본다", () => {
    expect(inAppBrowser(`${ANDROID_CHROME} KAKAOTALK 10.8.0`)).toBe("카카오톡");
    expect(inAppBrowser(`${IPHONE_SAFARI} NAVER(inapp; search; 2000; 12.9.1; 15PRO)`)).toBe("네이버 앱");
    expect(inAppBrowser(`${IPHONE_SAFARI} Instagram 330.0.0`)).toBe("인스타그램");
  });

  it("안드로이드 앱 안의 웹뷰를 알아본다", () => {
    expect(inAppBrowser("Mozilla/5.0 (Linux; Android 14; SM-S918N Build/UP1A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.0.0 Mobile Safari/537.36")).toBe("다른 앱");
  });

  it("크롬과 사파리는 인앱 브라우저가 아니다", () => {
    for (const ua of [ANDROID_CHROME, IPHONE_SAFARI, PC_CHROME]) expect(inAppBrowser(ua), ua).toBeNull();
  });

  it("어느 브라우저로 다시 열지 기기에 맞게 알려 준다", () => {
    expect(inAppBrowserHelp("카카오톡", "ios")).toMatch(/카카오톡 안에서.*사파리로 열어/);
    expect(inAppBrowserHelp("카카오톡", "android")).toMatch(/크롬으로 열어/);
    expect(inAppBrowserHelp("카카오톡", "android")).toMatch(/글로 입력/);
  });
});

describe("기기에 맞춘 안내", () => {
  it("차단된 마이크를 다시 허용하는 방법은 휴대폰과 PC가 다르다", () => {
    expect(micPermissionText("denied").help).toMatch(/자물쇠/);
    expect(micPermissionText("denied", "android").help).toMatch(/권한에서 마이크를 허용/);
    expect(micPermissionText("denied", "ios").help).toMatch(/사파리의 마이크/);
    for (const phone of [null, "android", "ios"] as const) expect(micPermissionText("denied", phone).help).toMatch(/글로 입력/);
  });

  it("지원하지 않는 브라우저에서는 그 기기에서 되는 브라우저를 알려 준다", () => {
    expect(micPermissionText("unsupported", "ios").help).toMatch(/사파리에서 열거나/);
    expect(micPermissionText("unsupported", "android").help).toMatch(/크롬에서 열거나/);
    expect(micPermissionText("unsupported").help).toMatch(/크롬이나 엣지/);
  });

  it("사이트 권한이 아닌 까닭은 '차단됨'이라고 하지 않고 무엇을 하면 되는지 말한다", () => {
    expect(listenProblemText("service", "ios")).toMatch(/받아쓰기 사용을 켠 뒤/);
    expect(listenProblemText("service", "android")).toMatch(/Google 앱의 마이크 권한/);
    expect(listenProblemText("no-mic")).toMatch(/다른 앱이 마이크를 쓰고/);
    expect(listenProblemText("network")).toMatch(/인터넷/);
    expect(listenProblemText("denied")).toMatch(/한 번 더 눌러/);
    for (const e of ["service", "no-mic", "network", "denied", "gave-up"] as const) expect(listenProblemText(e, "android")).toMatch(/글로 입력/);
  });
});
