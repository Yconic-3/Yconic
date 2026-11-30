# 백업

서버의 데이터는 두 곳에 있다. 둘 다 저장소(GitHub)에는 없으므로 따로 백업한다.

| 무엇 | 서버의 어디 | 어떻게 백업하나 |
|---|---|---|
| DB (회원, 콘텐츠, 구간 안내, 기록) | `~/.yconic/pgdata-5433` | 서버가 **매일 한 번** 파일 하나로 뽑아 둔다. 내 컴퓨터로도 내려받는다 |
| 올린 영상 | `~/yconic/apps/api/storage/videos` | 내 컴퓨터로 내려받는다 |

코드는 GitHub에 있고, 서버 음성 파일(`storage/tts`)은 다시 만들 수 있어서 백업하지 않는다.
**서버의 `.env`(AI 키 등)와 관리자 비밀번호 파일은 백업에 들어 있지 않다.** 서버를 새로 만들 때는 `docs/deploy-cloud.md`대로 다시 넣는다.

## 서버에서 매일 하는 백업

- systemd 타이머 `yconic-backup.timer`가 매일 한국 시간 새벽 4시(19:00 UTC)에 `scripts/server/backup-db.sh`를 실행한다.
- 결과는 `~/yconic-backups/db/yconic-<날짜>-<시각>.sql.gz`에 쌓인다. 본인만 읽을 수 있다.
- 7일보다 오래된 것은 지운다. 가장 최근 3개는 날짜와 상관없이 남긴다.
- 끝까지 뽑히지 않은 파일은 남기지 않는다.

```bash
# 지금 한 번 백업하기
bash ~/yconic/scripts/server/backup-db.sh

# 백업이 실제로 되살아나는지 확인하기 (운영 DB는 건드리지 않는다. 임시 DB에 되살려 줄 수를 견준다)
bash ~/yconic/scripts/server/verify-backup.sh

# 타이머가 도는지, 마지막 백업이 어땠는지 보기
systemctl list-timers yconic-backup.timer
journalctl -u yconic-backup -n 20
```

이 백업은 **같은 서버 안에** 있다. 실수로 지웠거나 잘못 고쳤을 때는 되돌릴 수 있지만, 서버가 없어지면 함께 없어진다. 그래서 내 컴퓨터로도 내려받는다.

## 내 컴퓨터로 내려받기

```bash
pnpm backup:pull
```

1. 서버에서 DB를 지금 한 번 더 백업하고
2. DB 백업 파일들과
3. 올린 영상 파일들을 내려받는다.

- 내려받는 곳: 사용자 폴더의 `yconic-backups` (`db`, `videos`). `YCONIC_BACKUP_LOCAL_DIR`로 바꾼다.
- 이미 받은 파일은 다시 받지 않는다. 받다가 끊긴 파일(크기가 다른 파일)은 다시 받는다.
- 내려받은 DB 백업이 온전한지(끝까지 만들어졌는지) 확인한다.
- 서버에서 지워진 파일도 내 컴퓨터에서는 지우지 않는다.

**얼마나 자주**: 영상을 올렸거나 콘텐츠를 많이 고친 날, 그리고 적어도 일주일에 한 번 실행한다. 아래처럼 예약해 두면 매주 저절로 돈다.

### 처음 한 번: 접속 정보 적기

서버 접속 정보는 저장소에 올리지 않는다 (저장소가 공개다). 저장소 맨 위에 `.env.backup` 파일을 만들어 적는다. 이 파일은 커밋되지 않는다 (`.gitignore`의 `.env.*`).

```
YCONIC_SSH_HOST=서버 주소
YCONIC_SSH_USER=서버 계정
YCONIC_SSH_PORT=SSH 포트
YCONIC_SSH_KEY=키 파일의 전체 경로
```

값은 업체가 보낸 이용 안내서에 있다.

### 매주 저절로 내려받기 (Windows, 선택)

작업 스케줄러에 등록한다. PowerShell에서, 저장소 폴더 안에서 실행한다. 끝나는 날(`EndBoundary`)은 필요한 만큼으로 바꾼다.

```powershell
$log = Join-Path $env:USERPROFILE 'yconic-backups\pull.log'
$node = (Get-Command node).Source
$arg = '/c "echo [%date% %time%] >> "' + $log + '" & "' + $node + '" scripts\backup-pull.mjs >> "' + $log + '" 2>&1"'
$action = New-ScheduledTaskAction -Execute 'cmd.exe' -Argument $arg -WorkingDirectory (Get-Location).Path
$trigger = New-ScheduledTaskTrigger -Weekly -DaysOfWeek Monday -At '13:00'
$trigger.EndBoundary = '2026-12-31T23:59:00'
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -RunOnlyIfNetworkAvailable -ExecutionTimeLimit (New-TimeSpan -Hours 1) -DeleteExpiredTaskAfter (New-TimeSpan -Days 1)
Register-ScheduledTask -TaskName 'Yconic 백업 내려받기' -Action $action -Trigger $trigger -Settings $settings
```

- 매주 월요일 낮 1시에 돈다. 그때 컴퓨터가 꺼져 있었으면 다음에 켜서 로그인했을 때 돈다.
- 끝나는 날이 지나면 예약 작업이 저절로 지워진다. 더 쓰려면 다시 등록한다.
- 결과는 사용자 폴더의 `yconic-backups\pull.log`에 쌓인다. 실패해도 따로 알려 주지 않으므로 가끔 이 파일을 본다.
- 돌 때 검은 창이 잠깐 떴다 사라진다.
- 저장소 폴더를 옮기거나, 이 스크립트가 없는 브랜치로 바꿔 둔 채면 실패한다.
- 지금 한 번 돌려 보기: `Start-ScheduledTask -TaskName 'Yconic 백업 내려받기'` / 없애기: `Unregister-ScheduledTask -TaskName 'Yconic 백업 내려받기'`

### 주의

- 백업에는 회원의 이메일과 비밀번호 해시가 들어 있다. 남과 공유되는 폴더나 클라우드 동기화 폴더(OneDrive, Google Drive 등)에 두지 않는다. 기본 위치(사용자 폴더의 `yconic-backups`)는 동기화되지 않는 곳이다.
- 백업 파일을 저장소에 넣지 않는다.

## 되살리기

### 실수로 지웠거나 잘못 고쳤을 때 (서버는 살아 있음)

```bash
# 1) 어떤 백업이 있는지 본다
ls -lt ~/yconic-backups/db/

# 2) DB를 쓰는 서비스를 멈춘다 (DB는 켜 둔다)
sudo systemctl stop yconic-api yconic-agent yconic-web

# 3) 되살린다. 되살리기 직전의 DB도 자동으로 한 번 더 백업해 둔다
bash ~/yconic/scripts/server/restore-db.sh ~/yconic-backups/db/<백업 파일> --yes

# 4) 다시 켠다
sudo systemctl start yconic-api yconic-agent yconic-web
```

- DB 전체가 백업 시점으로 돌아간다. 그 뒤에 가입한 회원과 고친 내용은 사라진다.
- 중간에 실패하면 아무것도 바뀌지 않는다.

### 서버가 없어졌을 때 (새 서버에 다시 만들기)

1. `docs/deploy-cloud.md`의 "처음 설치한 순서"대로 새 서버를 만든다. DB가 처음 켜지면 예시 데이터가 들어간다.
2. 내 컴퓨터의 `yconic-backups/db`에서 가장 최근 파일을 새 서버로 올린다 (`scp`).
3. 위 "되살리기"의 2~4번을 한다. 예시 데이터가 백업의 내용으로 바뀐다.
4. 내 컴퓨터의 `yconic-backups/videos` 안의 파일들을 새 서버의 `~/yconic/apps/api/storage/videos`로 올린다.
5. 관리자 화면에서 콘텐츠와 영상이 보이는지 확인한다.

## 서버에 타이머 등록하기 (서버를 새로 만들 때)

```bash
sudo apt-get install -y postgresql-client-18    # pg_dump, psql. DB와 같은 주 버전이어야 한다
```

`/etc/systemd/system/yconic-backup.service` (`<계정>`은 서버 계정)

```ini
[Unit]
Description=Yconic DB backup
After=yconic-db.service

[Service]
Type=oneshot
User=<계정>
ExecStart=/usr/bin/bash /home/<계정>/yconic/scripts/server/backup-db.sh
```

`/etc/systemd/system/yconic-backup.timer`

```ini
[Unit]
Description=Yconic DB backup, daily

[Timer]
OnCalendar=*-*-* 19:00:00 UTC
Persistent=true

[Install]
WantedBy=timers.target
```

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now yconic-backup.timer
sudo systemctl start yconic-backup.service     # 한 번 돌려 본다
```

## 확인한 것 (2026-11-30)

- 서버에서 백업 → 임시 DB에 되살리기 → 테이블 10개의 줄 수가 운영 DB와 같음.
- 되살리기 명령을 임시 DB를 대상으로 돌려 봄: 빈 DB에 되살리기, 내용을 일부러 망가뜨린 뒤 그 위에 다시 되살리기 모두 됨.
- 끝이 잘린 백업 파일은 확인과 되살리기에서 거절됨.

## 아직 없는 것

- 내 컴퓨터로 내려받는 일은 사람이 실행하거나, 위처럼 그 컴퓨터에 예약해 두어야 한다. 그 컴퓨터가 켜져 있을 때만 돈다.
- 영상은 서버 안에 두 벌이 없다 (내려받은 것이 유일한 사본이다).
- 서버가 없어진 뒤 새 서버에 처음부터 되살리는 것은 해 보지 않았다 (각 단계만 따로 확인했다).
