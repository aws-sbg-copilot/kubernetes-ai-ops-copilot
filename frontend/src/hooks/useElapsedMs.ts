import { useEffect, useState } from 'react'

// 진행 중 경과 시간(ms). startedAt이 null이면 0이고 타이머를 돌리지 않는다.
// 요청이 끝나거나 화면이 사라지면 interval을 정리한다(타이머 누수 방지).

export const ELAPSED_TICK_MS = 250

export function useElapsedMs(startedAt: number | null): number {
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    if (startedAt === null) return
    const timer = setInterval(() => setNow(Date.now()), ELAPSED_TICK_MS)
    return () => clearInterval(timer)
  }, [startedAt])

  return startedAt === null ? 0 : Math.max(0, now - startedAt)
}
