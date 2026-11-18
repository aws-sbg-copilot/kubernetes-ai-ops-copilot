import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import App from './App'
import { chatScenarioHandler, MOCK_TARGET_NAMESPACE } from './mocks/handlers'
import { server } from './mocks/node'
import { agentFixtures, getChatFixture } from './test-utils/contractFixtures'

// FE-09 오류 화면. API는 개발 Mock과 같은 MSW 핸들러(fixture·합성 시나리오)로 응답한다.
beforeAll(() => server.listen({ onUnhandledRequest: 'error' }))
afterEach(() => {
  server.resetHandlers()
  server.events.removeAllListeners()
  vi.useRealTimers()
})
afterAll(() => server.close())

const QUESTION = 'backend Pod 상태 알려줘'
const NETWORK_TEXT = '서버에 연결할 수 없습니다. 잠시 후 다시 시도해 주세요.'
const TIMEOUT_TEXT = '응답 대기 시간이 초과되었습니다. 다시 시도해 주세요.'
const INVALID_TEXT = '서버 응답 형식이 올바르지 않습니다. 잠시 후 다시 시도해 주세요.'

const questionBox = () => screen.getByRole('textbox', { name: '질문 입력' })
const runButton = () => screen.getByRole('button', { name: /run/ })
const turns = () => screen.queryAllByTestId('turn')
const lastTurn = () => turns().at(-1)!
const retryButton = (scope: HTMLElement = lastTurn()) =>
  within(scope).queryByRole('button', { name: '같은 질문 다시 보내기' })

function recordChatBodies(): unknown[] {
  const bodies: unknown[] = []
  server.events.on('request:start', async ({ request }) => {
    if (request.method === 'POST') bodies.push(await request.clone().json())
  })
  return bodies
}

/** scenario가 null이면 미리 등록한 /api/chat 핸들러를 쓴다 */
async function ask(scenario: string | null, user = userEvent.setup()) {
  if (scenario) server.use(chatScenarioHandler(scenario))
  render(<App />)
  await waitFor(() => expect(screen.getByTestId('namespace-chip')).toHaveAttribute('data-status', 'ready'))
  await user.type(questionBox(), `${QUESTION}{Enter}`)
  await waitFor(() => expect(lastTurn()).not.toHaveAttribute('data-status', 'loading'))
  return user
}

/** 앱이 멈추지 않았다: 로딩이 끝나고 질문이 입력창에 남아 있으며 다시 보낼 수 있다 */
function expectRecovered() {
  expect(screen.queryByTestId('pending-view')).not.toBeInTheDocument()
  expect(questionBox()).toBeEnabled()
  expect(questionBox()).toHaveValue(QUESTION)
  expect(runButton()).toBeEnabled()
}

const errorFixtures = agentFixtures.filter((f) => f.http_status >= 400)
const NO_RETRY_CODES = ['VALIDATION_ERROR', 'FORBIDDEN_NAMESPACE']

describe('App 오류 화면: Agent 오류 JSON (fixture 전체)', () => {
  it.each(errorFixtures.map((f) => [f.name, f.http_status] as const))(
    '%s (HTTP %d): answer·error.code·trace_id 표시, 재시도 규칙, 질문 유지',
    async (name) => {
      const { response } = getChatFixture(name)
      if (response.status !== 'error') throw new Error('오류 fixture가 아님')
      await ask(name)

      const turn = within(lastTurn())
      expect(lastTurn()).toHaveAttribute('data-status', 'error')
      expect(turn.getByTestId('error-line')).toHaveTextContent(`✗ error · ${response.error.code}`)
      expect(turn.getByTestId('error-title')).toHaveTextContent(response.answer)
      expect(turn.getByTestId('trace-id')).toHaveTextContent(response.trace_id)
      if (response.error.message !== response.answer) {
        expect(lastTurn()).not.toHaveTextContent(response.error.message)
      }
      if (NO_RETRY_CODES.includes(response.error.code)) {
        expect(retryButton()).not.toBeInTheDocument()
      } else {
        expect(retryButton()).toBeInTheDocument()
      }
      expectRecovered()
    },
  )

  it('5xx의 evidence·tool_calls를 그대로 보여준다 (chat_error_502_with_progress)', async () => {
    const { response } = getChatFixture('chat_error_502_with_progress')
    await ask('chat_error_502_with_progress')
    const turn = within(lastTurn())
    expect(turn.getByText('실패 전까지 실제로 확인된 내용', { exact: false })).toBeInTheDocument()
    for (const call of response.tool_calls) expect(lastTurn()).toHaveTextContent(call.tool)
    for (const item of response.evidence) expect(turn.getAllByText(item.resource).length).toBeGreaterThan(0)
  })
})

describe('App 오류 화면: 429 TOO_MANY_REQUESTS', () => {
  it('다른 분석 진행 중 안내(경고 톤) + 재시도 버튼, 자동 재시도하지 않는다', async () => {
    const bodies = recordChatBodies()
    await ask('chat_error_429')

    const notice = within(lastTurn()).getByTestId('error-notice')
    expect(notice).toHaveAttribute('data-tone', 'warning')
    expect(notice).toHaveTextContent('다른 분석을 처리 중입니다. 잠시 후 다시 시도해주세요.')
    expect(notice).toHaveTextContent('자동으로 다시 보내지 않아요')
    expect(retryButton()).toBeInTheDocument()
    expect(screen.getByTestId('status-bar')).toHaveTextContent('error 429')
    expectRecovered()

    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(bodies).toHaveLength(1)
  })

  it('HTML 429(프록시)는 TOO_MANY_REQUESTS 안내로 보이지 않는다', async () => {
    await ask('proxy_html_429')
    const turn = lastTurn()
    expect(within(turn).getByTestId('error-title')).toHaveTextContent(NETWORK_TEXT)
    expect(turn).not.toHaveTextContent('TOO_MANY_REQUESTS')
    expect(turn).not.toHaveTextContent('다른 분석을 처리 중')
  })
})

describe('App 오류 화면: Agent 밖 오류 (프록시·연결·형식)', () => {
  it.each(['proxy_html_403', 'proxy_html_502', 'proxy_html_504', 'proxy_empty_502'])(
    '%s: 연결 오류 문구, HTML 원문·Namespace 오류로 보이지 않음, trace 상세 없음',
    async (scenario) => {
      await ask(scenario)
      const turn = lastTurn()
      expect(within(turn).getByTestId('error-title')).toHaveTextContent(NETWORK_TEXT)
      expect(turn).not.toHaveTextContent('FORBIDDEN_NAMESPACE')
      expect(turn).not.toHaveTextContent('Namespace')
      expect(turn).not.toHaveTextContent('nginx')
      expect(turn.innerHTML).not.toContain('<center>')
      expect(within(turn).queryByTestId('trace-id')).not.toBeInTheDocument()
      expect(retryButton()).toBeInTheDocument()
      expectRecovered()
    },
  )

  it.each(['invalid_json_200', 'invalid_schema_200', 'html_200'])(
    '%s: 응답 형식 오류 문구, 깨진 응답을 결과처럼 보여주지 않음',
    async (scenario) => {
      await ask(scenario)
      const turn = within(lastTurn())
      expect(turn.getByTestId('error-title')).toHaveTextContent(INVALID_TEXT)
      expect(turn.queryByTestId('answer-text')).not.toBeInTheDocument()
      expect(turn.queryByTestId('status-badge')).not.toBeInTheDocument()
      expect(lastTurn()).not.toHaveTextContent('문자열이 아님')
      expect(retryButton()).toBeInTheDocument()
      expectRecovered()
    },
  )

  it('프레임워크 기본 422 본문({"detail": [...]})은 표시하지 않는다', async () => {
    server.use(
      http.post('/api/chat', () =>
        HttpResponse.json({ detail: [{ loc: ['body', 'question'], msg: 'field required' }] }, { status: 422 }),
      ),
    )
    await ask(null)
    const turn = lastTurn()
    expect(turn).not.toHaveTextContent('field required')
    expect(turn).not.toHaveTextContent('detail')
    expect(within(turn).getByTestId('error-line')).toHaveTextContent('✗ HTTP 오류')
    expectRecovered()
  })

  it('네트워크 오류 문구', async () => {
    await ask('network_error')
    expect(within(lastTurn()).getByTestId('error-title')).toHaveTextContent(NETWORK_TEXT)
    expect(retryButton()).toBeInTheDocument()
    expectRecovered()
  })

  it('70초 timeout 문구', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    server.use(chatScenarioHandler('no_response'))
    render(<App />)
    await waitFor(() => expect(screen.getByTestId('namespace-chip')).toHaveAttribute('data-status', 'ready'))
    await user.type(questionBox(), `${QUESTION}{Enter}`)
    await waitFor(() => expect(lastTurn()).toHaveAttribute('data-status', 'loading'))

    await act(() => vi.advanceTimersByTimeAsync(70_000))
    await waitFor(() => expect(lastTurn()).toHaveAttribute('data-status', 'error'))
    expect(within(lastTurn()).getByTestId('error-title')).toHaveTextContent(TIMEOUT_TEXT)
    expect(screen.getByTestId('status-bar')).toHaveTextContent('client timeout 70s')
    expectRecovered()
  })
})

describe('App 오류 화면: 공개 listener 403', () => {
  it('공개 안내로 전환하고 입력을 끈다 (FORBIDDEN_NAMESPACE·재시도 없음)', async () => {
    await ask('public_mode_403')
    const turn = lastTurn()
    expect(within(turn).getByTestId('error-notice')).toHaveAttribute('data-status', 'public')
    expect(turn).toHaveTextContent('공개 데모 화면이에요')
    expect(turn).not.toHaveTextContent('FORBIDDEN_NAMESPACE')
    expect(retryButton()).not.toBeInTheDocument()
    await waitFor(() => expect(screen.getByTestId('status-bar')).toHaveTextContent('public demo'))
    expect(questionBox()).toBeDisabled()
  })
})

describe('App 오류 화면: 다시 시도', () => {
  it('같은 질문·Namespace로 한 번 다시 보내고, 성공하면 결과가 아래에 붙고 입력창은 빈다', async () => {
    const bodies = recordChatBodies()
    const user = await ask('chat_error_503')
    server.use(chatScenarioHandler('pod_health_check'))

    await user.click(retryButton()!)
    await waitFor(() => expect(turns()).toHaveLength(2))
    await waitFor(() => expect(lastTurn()).toHaveAttribute('data-status', 'success'))

    const expected = { question: QUESTION, namespace: MOCK_TARGET_NAMESPACE }
    expect(bodies).toEqual([expected, expected])
    expect(screen.getAllByTestId('turn-question').map((el) => el.textContent)).toEqual([QUESTION, QUESTION])
    expect(questionBox()).toHaveValue('')
  })

  it('다시 시도도 실패하면 질문을 다시 채우고, 버튼은 마지막 결과에만 있다', async () => {
    const user = await ask('network_error')
    await user.click(retryButton()!)
    await waitFor(() => expect(turns()).toHaveLength(2))
    await waitFor(() => expect(lastTurn()).toHaveAttribute('data-status', 'error'))

    expect(retryButton(turns()[0])).not.toBeInTheDocument()
    expect(retryButton()).toBeInTheDocument()
    expectRecovered()
  })

  it('요청 중에는 다시 시도 버튼이 없다', async () => {
    const user = await ask('chat_error_500')
    let release!: () => void
    const gate = new Promise<void>((resolve) => (release = resolve))
    server.use(
      http.post('/api/chat', async () => {
        await gate
        return undefined
      }),
    )
    await user.click(retryButton()!)
    await waitFor(() => expect(lastTurn()).toHaveAttribute('data-status', 'loading'))
    expect(screen.queryByRole('button', { name: '같은 질문 다시 보내기' })).not.toBeInTheDocument()
    await act(async () => release())
  })
})
