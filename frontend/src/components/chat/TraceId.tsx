import { useEffect, useRef, useState } from 'react'

// 응답의 trace_id를 결과 하단에 작게 표시하고 복사 버튼을 제공한다.
// - 정상(200)·오류(4xx/5xx) 응답 모두 사용한다. trace_id는 비밀값이 아니다(contracts.md 2.2).
// - 응답을 받지 못한 경우(네트워크 오류 등)는 ChatResponse가 없으므로 이 컴포넌트 범위 밖이다.
// - navigator.clipboard는 HTTPS·localhost에서만 동작하므로 실패하면 "복사 실패"를 표시한다.

type CopyState = 'idle' | 'copied' | 'failed'

export const COPY_FEEDBACK_MS = 2000

interface TraceIdProps {
  traceId: string
}

export default function TraceId({ traceId }: TraceIdProps) {
  const [state, setState] = useState<CopyState>('idle')
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  useEffect(() => () => clearTimeout(timer.current), [])

  async function handleCopy() {
    let next: CopyState = 'failed'
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(traceId)
        next = 'copied'
      }
    } catch {
      next = 'failed'
    }
    setState(next)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => setState('idle'), COPY_FEEDBACK_MS)
  }

  return (
    <div className="flex flex-wrap items-center gap-2 text-[13px]">
      <span className="text-k-muted">trace_id</span>
      <span data-testid="trace-id" className="break-all text-k-text">
        {traceId}
      </span>
      <button
        type="button"
        onClick={handleCopy}
        aria-label="trace_id 복사"
        className="rounded border border-k-line-strong px-2.5 py-1 text-[12px] text-k-text hover:border-k-muted"
      >
        copy
      </button>
      <span role="status" className="text-[12px]">
        {state === 'copied' && <span className="text-k-green">복사됨</span>}
        {state === 'failed' && <span className="text-k-red">복사 실패 · 직접 선택해 복사해 주세요</span>}
      </span>
    </div>
  )
}
