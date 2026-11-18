import { useCallback, useEffect, useRef, useState } from 'react'
import { sendChat } from '../api/chat'
import type { ChatRequest } from '../api/types'
import { requestStateOf, type FinishedResult, type FinishedState, type RequestState } from '../lib/chatOutcome'

// 질문 전송 흐름 (FE-02, FE-03). API 호출은 sendChat, 결과 해석은 lib/chatOutcome, 렌더링은 컴포넌트가 맡는다.
// - 질문-결과 쌍(turn)을 React state에만 쌓는다. 이전 문맥은 API로 보내지 않는다(요청 body는 question·namespace뿐).
// - 동시에 1요청만: ref로 즉시 잠근다. state만 보면 같은 순간의 연타가 둘 다 idle로 보일 수 있다.
// - 경과 시간은 프론트에서 측정한다 (Date.now 기준, 결과 도착 시 고정).
// - 오류로 끝나면 그 질문을 입력창에 다시 채운다(draft). 오류별 안내·재시도 버튼은 ErrorNotice(FE-09).
// - 자동 재시도는 하지 않는다. 재시도는 사용자가 버튼으로 같은 질문을 submit하는 것이다.
// - 화면이 사라지면(unmount) 진행 중 요청을 취소한다.

// namespace는 그 질문을 보낼 때 쓴 값 (프롬프트 표시용)
interface TurnBase {
  id: number
  question: string
  namespace: string
}

export type Turn =
  | (TurnBase & { status: 'loading'; startedAt: number })
  | (TurnBase & { status: FinishedState; result: FinishedResult; elapsedMs: number })

/** 입력창 초기값. key가 바뀌면 입력창을 이 text로 다시 채운다. */
export interface Draft {
  key: number
  text: string
}

export interface UseChat {
  turns: Turn[]
  requestState: RequestState
  isLoading: boolean
  draft: Draft
  /** 요청을 시작했으면 true. 이미 요청 중이면 아무것도 하지 않고 false */
  submit: (request: ChatRequest) => boolean
  /** 입력창을 비운다 (다시 시도로 같은 질문을 보냈을 때) */
  clearDraft: () => void
}

export interface UseChatOptions {
  /** 공개 listener 403(public_disabled)을 받았을 때. 공개 안내 화면으로 전환하는 데 쓴다. */
  onPublicDisabled?: () => void
}

export function useChat({ onPublicDisabled }: UseChatOptions = {}): UseChat {
  const [turns, setTurns] = useState<Turn[]>([])
  const [draft, setDraft] = useState<Draft>({ key: 0, text: '' })
  const inFlight = useRef(false)
  const controllerRef = useRef<AbortController | null>(null)
  const nextId = useRef(1)
  const onPublicDisabledRef = useRef(onPublicDisabled)
  useEffect(() => {
    onPublicDisabledRef.current = onPublicDisabled
  }, [onPublicDisabled])

  useEffect(() => () => controllerRef.current?.abort(), [])

  const submit = useCallback((request: ChatRequest): boolean => {
    if (inFlight.current) return false
    inFlight.current = true

    const id = nextId.current++
    const startedAt = Date.now()
    const controller = new AbortController()
    controllerRef.current = controller
    const base = { id, question: request.question, namespace: request.namespace }
    setTurns((prev) => [...prev, { ...base, status: 'loading', startedAt }])

    void sendChat(request, { signal: controller.signal }).then((result) => {
      inFlight.current = false
      if (controllerRef.current === controller) controllerRef.current = null

      if (result.kind === 'aborted') {
        // 화면이 사라질 때만 취소한다. 남은 turn은 버린다.
        setTurns((prev) => prev.filter((t) => t.id !== id))
        return
      }
      const elapsedMs = Date.now() - startedAt
      const status = requestStateOf(result)
      setTurns((prev) =>
        prev.map((t) => (t.id === id ? { ...base, status, result, elapsedMs } : t)),
      )
      if (status === 'error') setDraft((d) => ({ key: d.key + 1, text: request.question }))
      if (result.kind === 'public_disabled') onPublicDisabledRef.current?.()
    })
    return true
  }, [])

  const clearDraft = useCallback(() => setDraft((d) => ({ key: d.key + 1, text: '' })), [])

  const last = turns.at(-1)
  const requestState: RequestState = last ? last.status : 'idle'
  return { turns, requestState, isLoading: requestState === 'loading', draft, submit, clearDraft }
}
