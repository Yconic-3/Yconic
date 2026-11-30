#!/usr/bin/env node
/**
 * 서버의 백업을 내 컴퓨터로 내려받는다 (docs/backup.md).
 *   pnpm backup:pull
 * 1) 서버에서 DB를 지금 한 번 더 백업하고  2) DB 백업 파일들과  3) 올린 영상 파일들을 내려받는다.
 * 이미 내려받은 파일은 다시 받지 않는다. 서버가 없어져도 이 폴더만 있으면 되살릴 수 있다.
 *
 * 서버 접속 정보는 저장소에 올리지 않는다 (저장소가 공개다). 저장소 맨 위의 `.env.backup` 파일이나 환경 변수에 둔다:
 *   YCONIC_SSH_HOST=서버 주소          (필수)
 *   YCONIC_SSH_USER=서버 계정          (필수)
 *   YCONIC_SSH_PORT=22
 *   YCONIC_SSH_KEY=키 파일 경로        (없으면 ssh의 기본 키)
 *   YCONIC_REMOTE_DIR=yconic           (서버의 저장소 폴더, 홈 폴더 기준)
 *   YCONIC_BACKUP_LOCAL_DIR=           (내려받을 폴더, 기본: 사용자 폴더의 yconic-backups)
 * 백업에는 회원의 이메일과 비밀번호 해시가 들어 있다. 남과 공유되는 폴더(클라우드 동기화 폴더 등)에 두지 않는다.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

/** `.env.backup`의 KEY=값 줄을 읽는다. 이미 있는 환경 변수가 우선한다 */
export function readEnvFile(text) {
  const out = {};
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (m && !line.trim().startsWith("#")) out[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
  return out;
}

/** 백업 파일이 끝까지 만들어진 것인지 (pg_dump가 마지막에 남기는 완료 표시가 있는지) */
export function isCompleteDump(gzBuffer) {
  try {
    return gunzipSync(gzBuffer).subarray(-400).toString("utf8").includes("PostgreSQL database dump complete");
  } catch {
    return false;
  }
}

/** 서버에 있는 것 가운데 내 컴퓨터에 없거나 크기가 다른 파일 */
export function missingFiles(remote, local) {
  const have = new Map(local.map((f) => [f.name, f.size]));
  return remote.filter((f) => have.get(f.name) !== f.size);
}

/** `stat -c '%s %n'` 출력 → [{ name, size }] */
export function parseListing(text) {
  return text
    .split("\n")
    .map((l) => /^(\d+) (.+)$/.exec(l.trim()))
    .filter(Boolean)
    .map((m) => ({ size: Number(m[1]), name: m[2] }));
}

function localListing(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((n) => !n.startsWith("."))
    .map((name) => ({ name, size: statSync(join(dir, name)).size }));
}

function main() {
  const fileEnv = existsSync(join(root, ".env.backup")) ? readEnvFile(readFileSync(join(root, ".env.backup"), "utf8")) : {};
  const env = { ...fileEnv, ...process.env };
  const host = env.YCONIC_SSH_HOST;
  const user = env.YCONIC_SSH_USER;
  if (!host || !user) {
    console.error("서버 접속 정보가 없습니다. 저장소 맨 위에 .env.backup 파일을 만들고 YCONIC_SSH_HOST, YCONIC_SSH_USER를 적어 주세요 (docs/backup.md).");
    process.exit(2);
  }
  const port = env.YCONIC_SSH_PORT || "22";
  const key = env.YCONIC_SSH_KEY;
  const remoteDir = env.YCONIC_REMOTE_DIR || "yconic";
  const localDir = env.YCONIC_BACKUP_LOCAL_DIR || join(homedir(), "yconic-backups");
  const target = `${user}@${host}`;
  const common = ["-o", "BatchMode=yes", "-o", "ConnectTimeout=20", ...(key ? ["-i", key] : [])];

  const ssh = (command) => {
    const r = spawnSync("ssh", [...common, "-p", port, target, command], { encoding: "utf8" });
    if (r.status !== 0) throw new Error(`서버 명령 실패: ${(r.stderr || r.stdout || "").trim().split("\n").slice(-2).join(" ")}`);
    return r.stdout;
  };
  const download = (remotePaths, dest) => {
    if (remotePaths.length === 0) return;
    mkdirSync(dest, { recursive: true });
    const r = spawnSync("scp", [...common, "-P", port, "-q", "-p", ...remotePaths.map((p) => `${target}:${p}`), dest], { stdio: "inherit" });
    if (r.status !== 0) throw new Error("내려받기에 실패했습니다.");
  };

  console.log("1) 서버에서 DB를 백업합니다.");
  console.log("   " + ssh(`bash ${remoteDir}/scripts/server/backup-db.sh`).trim());

  console.log("2) DB 백업 파일을 내려받습니다.");
  const dbRemoteDir = "yconic-backups/db";
  const dbLocal = join(localDir, "db");
  const dbRemote = parseListing(ssh(`cd ${dbRemoteDir} && stat -c '%s %n' yconic-*.sql.gz`));
  const dbNeed = missingFiles(dbRemote, localListing(dbLocal));
  download(dbNeed.map((f) => `${dbRemoteDir}/${f.name}`), dbLocal);
  const broken = dbRemote.filter((f) => !isCompleteDump(readFileSync(join(dbLocal, f.name))));
  if (broken.length > 0) throw new Error(`내려받은 백업이 온전하지 않습니다: ${broken.map((f) => f.name).join(", ")}`);
  console.log(`   새로 받은 것 ${dbNeed.length}개, 서버에 있는 ${dbRemote.length}개 모두 온전합니다.`);

  console.log("3) 올린 영상을 내려받습니다.");
  const videoRemoteDir = `${remoteDir}/apps/api/storage/videos`;
  const videoLocal = join(localDir, "videos");
  const videoRemote = parseListing(ssh(`cd ${videoRemoteDir} && find . -maxdepth 1 -type f -printf '%s %f\\n'`));
  const videoNeed = missingFiles(videoRemote, localListing(videoLocal));
  if (videoNeed.length > 0) console.log(`   ${videoNeed.length}개, ${(videoNeed.reduce((a, f) => a + f.size, 0) / 1e6).toFixed(0)}MB를 받습니다.`);
  download(videoNeed.map((f) => `${videoRemoteDir}/${f.name}`), videoLocal);
  const stillMissing = missingFiles(videoRemote, localListing(videoLocal));
  if (stillMissing.length > 0) throw new Error(`영상 ${stillMissing.length}개를 다 받지 못했습니다: ${stillMissing.map((f) => f.name).join(", ")}`);
  console.log(`   새로 받은 것 ${videoNeed.length}개, 서버에 있는 영상 ${videoRemote.length}개가 모두 내 컴퓨터에 있습니다.`);

  const latest = dbRemote.map((f) => f.name).sort().at(-1);
  console.log(`끝났습니다. 내려받은 곳: ${localDir}\n가장 최근 DB 백업: ${latest}`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try {
    main();
  } catch (e) {
    console.error(e instanceof Error ? e.message : String(e));
    process.exit(1);
  }
}
