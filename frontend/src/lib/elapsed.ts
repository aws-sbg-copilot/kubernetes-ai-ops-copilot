// 경과 시간 표시 (프론트에서 측정). 시안 p.6 로딩 "00:08"·"running 8s", p.7 결과 "12.4s".

/** 결과 줄·상태줄: 소수점 1자리 초. 예: 12400 → "12.4s" */
export function formatSeconds(ms: number): string {
  return `${(Math.max(0, ms) / 1000).toFixed(1)}s`
}

/** 로딩 타이머: mm:ss. 예: 8300 → "00:08", 75000 → "01:15" */
export function formatClock(ms: number): string {
  const total = Math.floor(Math.max(0, ms) / 1000)
  const mm = String(Math.floor(total / 60)).padStart(2, '0')
  const ss = String(total % 60).padStart(2, '0')
  return `${mm}:${ss}`
}

/** 상태줄 running: 정수 초. 예: 8300 → "8s" */
export function formatWholeSeconds(ms: number): string {
  return `${Math.floor(Math.max(0, ms) / 1000)}s`
}

// 로딩 진행 바의 기준 시간. Agent 전체 처리 제한(60초)에 맞춘 "경과 비율"이며 실제 진행률이 아니다.
export const PROGRESS_FULL_MS = 60_000

/** 0~1. 60초를 넘으면 1로 유지한다(클라이언트 timeout은 70초). */
export function progressRatio(ms: number): number {
  return Math.min(1, Math.max(0, ms) / PROGRESS_FULL_MS)
}
