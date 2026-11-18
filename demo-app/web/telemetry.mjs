const SOURCES = new Set(["cgroup_v2", "cgroup_v1", "process_rss", "unavailable"]);
const count = (value) => Number.isSafeInteger(value) && value >= 0;
export const mib = (value) => count(value)
  ? `${(value / 1048576).toLocaleString("ko-KR", { maximumFractionDigits: 1 })} MiB` : "—";

export class MemoryDisplay {
  constructor() { this.reset(); this.connected = false; }

  reset() {
    this.sample = null;
    this.receivedAt = null;
    this.connected = true;
  }

  disconnect() { this.connected = false; }

  accept(sample, now) {
    if (!sample || !count(sample.sample_id) || !SOURCES.has(sample.source)
      || typeof sample.observed_at !== "string" || !Number.isFinite(Date.parse(sample.observed_at))) return false;
    // The same cached sample is sent in several game frames. It must not keep
    // an old measurement looking live.
    if (this.sample && sample.sample_id <= this.sample.sample_id) return false;
    const usage = count(sample.usage_bytes) ? sample.usage_bytes : null;
    const grouped = sample.source === "cgroup_v1" || sample.source === "cgroup_v2";
    const limit = grouped && sample.limit_status === "limited" && count(sample.limit_bytes)
      ? sample.limit_bytes : null;
    this.sample = { ...sample, usage_bytes: usage, limit_bytes: limit,
      limit_status: grouped ? sample.limit_status : "unavailable" };
    this.receivedAt = now;
    return true;
  }

  view(now) {
    const sample = this.sample;
    const age = sample ? Math.max(0, Math.floor((now - this.receivedAt) / 1000)) : null;
    const stale = !this.connected || (sample !== null && now - this.receivedAt > 3500);
    const percent = sample?.usage_bytes !== null && sample?.limit_bytes > 0
      ? sample.usage_bytes / sample.limit_bytes * 100 : null;
    const available = sample && sample.source !== "unavailable" && sample.usage_bytes !== null;
    const tone = stale ? "stale" : !available ? "unknown"
      : percent >= 90 ? "high" : percent >= 75 ? "elevated" : "live";
    const badge = !this.connected ? "이전 값" : !sample ? "수신 대기"
      : stale ? "업데이트 지연" : !available ? "측정 불가"
      : tone === "high" ? "거의 가득 참" : tone === "elevated" ? "많이 사용 중"
      : percent !== null ? "여유 있음" : "사용량 확인 중";
    const source = sample?.source === "cgroup_v2" || sample?.source === "cgroup_v1"
      ? "서버에 적용된 메모리 사용량과 제한을 읽은 값이에요."
      : sample?.source === "process_rss" ? "게임 서버 프로그램의 사용량만 측정한 값이에요." : "아직 측정값을 받지 못했어요.";
    const limit = sample?.limit_bytes !== null && sample?.limit_bytes !== undefined ? mib(sample.limit_bytes)
      : sample?.limit_status === "unlimited" ? "제한 없음" : "확인 불가";
    const experiment = count(sample?.experiment_bytes) ? `시연용 추가 메모리 합계: ${mib(sample.experiment_bytes)}` : "시연 설정을 기다리고 있어요.";
    const perPlayer = count(sample?.per_player_bytes)
      ? `Player당 ${mib(sample.per_player_bytes)} 사용` : "Player당 사용량 확인 중";
    return { tone, badge, source, limit, experiment, perPlayer, stale, age, percent,
      usage: mib(sample?.usage_bytes),
      players: count(sample?.players) ? `${sample.players}명 접속` : "접속 인원 확인 중",
      freshness: !sample ? "메모리 정보를 기다리고 있어요."
        : stale ? `마지막 수신 ${age}초 전 · 현재 값 아님` : "약 1초마다 갱신",
      summary: sample ? `${mib(sample.usage_bytes)} / ${limit} · 마지막 수신 ${age}초 전` : "마지막 관측값이 없어요.",
      hasSample: sample !== null,
    };
  }
}
