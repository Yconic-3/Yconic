/**
 * 어떤 기기·브라우저에서 열렸는지 (브라우저의 user agent 글자로 가늠한다).
 * 음성 인식은 브라우저마다 다르게 동작해서, 안내 문구와 몇몇 처리를 기기에 맞춘다 (docs/decisions/0025).
 * 가늠일 뿐이다. 틀려도 기능이 막히지 않게, 여기 결과로는 안내 문구와 보조 처리만 바꾼다.
 */

export type PhoneKind = "android" | "ios";

/** 안드로이드 폰·태블릿 또는 아이폰·아이패드인지. PC면 null */
export function phoneKind(ua: string, maxTouchPoints = 0): PhoneKind | null {
  if (/Android/i.test(ua)) return "android";
  if (/iPhone|iPad|iPod/i.test(ua)) return "ios";
  // 아이패드는 맥이라고 알려 주기도 한다. 손가락으로 누르는 맥은 아이패드다
  if (/Macintosh/i.test(ua) && maxTouchPoints > 1) return "ios";
  return null;
}

/**
 * 다른 앱 안에서 열린 브라우저(인앱 브라우저)의 이름. 아니면 null.
 * 카카오톡·네이버·인스타그램 같은 앱이 링크를 자기 안에서 열면, 마이크와 음성 인식이 막혀 있거나
 * 있는 것처럼 보여도 동작하지 않는 일이 많다. 그때는 크롬이나 사파리로 다시 열라고 안내한다.
 */
export function inAppBrowser(ua: string): string | null {
  const known: [RegExp, string][] = [
    [/KAKAOTALK/i, "카카오톡"],
    [/NAVER\(inapp|NAVER\//i, "네이버 앱"],
    [/DaumApps/i, "다음 앱"],
    [/Instagram/i, "인스타그램"],
    [/FBAN|FBAV|FB_IAB/i, "페이스북"],
    [/\bLine\//i, "라인"],
    [/everytimeApp/i, "에브리타임"],
    [/Twitter/i, "X(트위터)"],
  ];
  for (const [pattern, name] of known) if (pattern.test(ua)) return name;
  // 안드로이드 앱 안의 웹뷰는 버전 뒤에 "; wv"가 붙는다
  if (/Android/i.test(ua) && /; wv\)/.test(ua)) return "다른 앱";
  return null;
}

/** 인앱 브라우저에서 보여 줄 안내 */
export function inAppBrowserHelp(name: string, kind: PhoneKind | null): string {
  const browser = kind === "ios" ? "사파리로" : "크롬으로";
  return `${name} 안에서 열려 있어서 말로 하기가 안 될 수 있습니다. 화면의 메뉴(⋮ 또는 공유)에서 "다른 브라우저로 열기"를 눌러 ${browser} 열어 주세요. 그동안은 글로 입력할 수 있습니다.`;
}

export function currentPhoneKind(): PhoneKind | null {
  if (typeof navigator === "undefined") return null;
  return phoneKind(navigator.userAgent, navigator.maxTouchPoints);
}

export function currentInAppBrowser(): string | null {
  if (typeof navigator === "undefined") return null;
  return inAppBrowser(navigator.userAgent);
}
