import { describe, expect, it } from "vitest";
import { frameArgs, frameInterval } from "./media";

describe("장면 뽑기", () => {
  it("장면 간격은 최대 장 수를 넘지 않게, 2초보다 촘촘하지 않게 잡는다", () => {
    expect(frameInterval(60, 90)).toBe(2);
    expect(frameInterval(258, 90)).toBe(3);
    expect(frameInterval(900, 90)).toBe(10);
  });

  it("ffmpeg에 빠르게 푸는 옵션을 주되, 뽑는 간격과 크기는 그대로 둔다", () => {
    const args = frameArgs("in.mp4", 3, 512, "out/f_%04d.jpg");
    // 입력(-i) 앞: 푸는 방법. 터미널 입력을 읽지 않게 하고, 참조되지 않는 장면은 건너뛴다
    const beforeInput = args.slice(0, args.indexOf("-i"));
    expect(beforeInput).toContain("-nostdin");
    expect(beforeInput.join(" ")).toContain("-skip_frame noref");
    expect(beforeInput.join(" ")).toContain("-skip_loop_filter all");
    // 입력 뒤: 3초에 한 장, 가로 512
    expect(args[args.indexOf("-i") + 1]).toBe("in.mp4");
    expect(args[args.indexOf("-vf") + 1]).toBe("fps=1/3,scale=512:-2:flags=fast_bilinear");
    expect(args.at(-1)).toBe("out/f_%04d.jpg");
    // 소리와 자막은 풀지 않는다
    expect(args).toContain("-an");
    expect(args).toContain("-sn");
  });
});
