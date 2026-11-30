import assert from "node:assert/strict";
import { test } from "node:test";
import { gzipSync } from "node:zlib";
import { isCompleteDump, missingFiles, parseListing, readEnvFile } from "./backup-pull.mjs";

test("접속 정보 파일을 읽는다: 주석과 빈 줄은 건너뛰고 따옴표는 뗀다", () => {
  const env = readEnvFile('# 서버\nYCONIC_SSH_HOST=example.test\r\nYCONIC_SSH_PORT = 22001\n\nYCONIC_SSH_KEY="C:\\keys\\a.pem"\n#YCONIC_SSH_USER=nobody\n');
  assert.deepEqual(env, { YCONIC_SSH_HOST: "example.test", YCONIC_SSH_PORT: "22001", YCONIC_SSH_KEY: "C:\\keys\\a.pem" });
});

test("끝까지 만들어진 백업만 온전하다고 본다", () => {
  const whole = gzipSync("CREATE TABLE a();\n--\n-- PostgreSQL database dump complete\n--\n");
  assert.equal(isCompleteDump(whole), true);
  assert.equal(isCompleteDump(gzipSync("CREATE TABLE a();\n")), false);
  // 내려받다 끊긴 파일
  assert.equal(isCompleteDump(whole.subarray(0, whole.length - 8)), false);
  assert.equal(isCompleteDump(Buffer.from("gzip이 아님")), false);
});

test("서버의 파일 목록을 읽는다 (이름에 빈칸이 있어도)", () => {
  assert.deepEqual(parseListing("18415 yconic-20261130-115644.sql.gz\n23318212 v-a b.mp4\n\n"), [
    { size: 18415, name: "yconic-20261130-115644.sql.gz" },
    { size: 23318212, name: "v-a b.mp4" },
  ]);
});

test("없는 파일과 크기가 다른 파일만 다시 받는다", () => {
  const remote = [
    { name: "a.mp4", size: 10 },
    { name: "b.mp4", size: 20 },
    { name: "c.mp4", size: 30 },
  ];
  const local = [
    { name: "a.mp4", size: 10 },
    { name: "b.mp4", size: 7 }, // 받다 끊긴 것
    { name: "old.mp4", size: 1 }, // 서버에서 지워진 것은 내 컴퓨터에 그대로 둔다
  ];
  assert.deepEqual(
    missingFiles(remote, local).map((f) => f.name),
    ["b.mp4", "c.mp4"],
  );
});
