import { act, renderHook, waitFor } from '@testing-library/react'
import { http } from 'msw'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { chatScenarioHandler } from '../mocks/handlers'
import { server } from '../mocks/node'
import { useChat } from './useChat'

const REQUEST = { question: 'backend Pod 상태 알려줘', namespace: 'team-x' } // 합성 값

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }))
afterEach(() => {
  server.resetHandlers()
  server.events.removeAllListeners()
})
afterAll(() => server.close())

function countChatRequests() {
  const seen: Request[] = []
  server.events.on('request:start', ({ request }) => {
    if (new URL(request.url).pathname === '/api/chat') seen.push(request)
  })
  return seen
}

describe('useChat', () => {
  it('같은 순간에 submit을 여러 번 불러도 요청은 1번만 나간다 (ref 잠금)', async () => {
    server.use(chatScenarioHandler('pod_health_check'))
    const requests = countChatRequests()
    const { result } = renderHook(() => useChat())

    let accepted: boolean[] = []
    act(() => {
      accepted = [result.current.submit(REQUEST), result.current.submit(REQUEST), result.current.submit(REQUEST)]
    })

    expect(accepted).toEqual([true, false, false])
    await waitFor(() => expect(result.current.requestState).toBe('success'))
    expect(requests).toHaveLength(1)
    expect(result.current.turns).toHaveLength(1)
  })

  it('요청 body는 question·namespace뿐이다 (이전 문맥을 보내지 않음)', async () => {
    const bodies: unknown[] = []
    server.events.on('request:start', async ({ request }) => {
      bodies.push(await request.clone().json())
    })
    const { result } = renderHook(() => useChat())

    act(() => void result.current.submit(REQUEST))
    await waitFor(() => expect(result.current.isLoading).toBe(false))
    act(() => void result.current.submit({ ...REQUEST, question: '두 번째 질문' }))
    await waitFor(() => expect(result.current.turns.at(-1)?.status).not.toBe('loading'))

    expect(bodies).toEqual([REQUEST, { ...REQUEST, question: '두 번째 질문' }])
    expect(result.current.turns.map((t) => t.question)).toEqual([REQUEST.question, '두 번째 질문'])
  })

  it('결과가 끝나면 다음 요청을 받을 수 있다', async () => {
    const { result } = renderHook(() => useChat())
    act(() => void result.current.submit(REQUEST))
    await waitFor(() => expect(result.current.isLoading).toBe(false))
    let accepted = false
    act(() => {
      accepted = result.current.submit(REQUEST)
    })
    expect(accepted).toBe(true)
  })

  it('오류면 질문을 draft로 돌려준다 (입력창 다시 채움)', async () => {
    server.use(chatScenarioHandler('chat_error_502'))
    const { result } = renderHook(() => useChat())
    const before = result.current.draft.key

    act(() => void result.current.submit(REQUEST))
    await waitFor(() => expect(result.current.requestState).toBe('error'))
    expect(result.current.draft).toEqual({ key: before + 1, text: REQUEST.question })
  })

  it('성공하면 draft를 바꾸지 않는다 (입력창은 비운 채)', async () => {
    server.use(chatScenarioHandler('pod_health_check'))
    const { result } = renderHook(() => useChat())
    act(() => void result.current.submit(REQUEST))
    await waitFor(() => expect(result.current.requestState).toBe('success'))
    expect(result.current.draft).toEqual({ key: 0, text: '' })
  })

  it('화면이 사라지면 진행 중 요청을 취소한다', async () => {
    let captured: Request | undefined
    server.use(
      http.post('/api/chat', ({ request }) => {
        captured = request
        return new Promise<Response>(() => {}) // 응답하지 않음
      }),
    )
    const { result, unmount } = renderHook(() => useChat())
    act(() => void result.current.submit(REQUEST))
    await waitFor(() => expect(captured).toBeDefined())

    unmount()
    expect(captured!.signal.aborted).toBe(true)
  })
})
