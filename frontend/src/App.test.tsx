import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { StrictMode } from 'react'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import App from './App'
import { gameUrl } from './lib/url'
import { chatScenarioHandler, configScenarioHandler, MOCK_TARGET_NAMESPACE } from './mocks/handlers'
import { server } from './mocks/node'

// API는 개발 Mock과 같은 MSW 핸들러로 응답한다. 기본 config 시나리오는 ok(합성 MOCK_TARGET_NAMESPACE).
beforeAll(() => server.listen({ onUnhandledRequest: 'error' }))
afterEach(() => {
  server.resetHandlers()
  server.events.removeAllListeners()
})
afterAll(() => server.close())

function recordRequests(): string[] {
  const seen: string[] = []
  server.events.on('request:start', ({ request }) => {
    seen.push(`${request.method} ${new URL(request.url).pathname}`)
  })
  return seen
}

/** 응답을 직접 풀어줄 수 있는 config 핸들러 (조회 중 화면 확인용) */
function holdConfig() {
  let release!: (response: Response) => void
  const pending = new Promise<Response>((resolve) => (release = resolve))
  server.use(http.get('/api/config', () => pending))
  return {
    release: (namespace: string) => act(async () => release(HttpResponse.json({ target_namespace: namespace }))),
  }
}

const runButton = () => screen.getByRole('button', { name: /run/ })
const questionBox = () => screen.getByRole('textbox', { name: '질문 입력' })
const chip = () => screen.getByTestId('namespace-chip')
const waitForReady = () => waitFor(() => expect(chip()).toHaveAttribute('data-status', 'ready'))

describe('App: Namespace 조회 (GET /api/config)', () => {
  it('config 조회가 앱의 첫 API 요청이다', async () => {
    const requests = recordRequests()
    render(<App />)
    await waitForReady()
    expect(requests[0]).toBe('GET /api/config')
  })

  it('조회 중: "확인 중..." 표시, 전송 비활성 (입력은 가능)', async () => {
    const config = holdConfig()
    const user = userEvent.setup()
    render(<App />)

    expect(chip()).toHaveTextContent('namespace: 확인 중...')
    expect(screen.getByRole('status')).toHaveTextContent('Namespace 확인 중...')
    expect(screen.getByTestId('status-bar')).toHaveTextContent('ns:— │ read-only │ loading config')
    expect(screen.getByTestId('input-hint')).toHaveTextContent('Namespace 확인이 끝나야 보낼 수 있어요')

    await user.type(questionBox(), 'backend Pod 상태 알려줘{Enter}')
    expect(runButton()).toBeDisabled()
    expect(screen.queryByText('backend Pod 상태 알려줘', { selector: 'li span' })).not.toBeInTheDocument()

    await config.release('team-x')
    expect(chip()).toHaveTextContent('namespace: team-x')
  })

  it('성공: 받은 값을 그대로 표시하고 전송이 활성화된다', async () => {
    server.use(http.get('/api/config', () => HttpResponse.json({ target_namespace: 'team-x' })))
    const user = userEvent.setup()
    render(<App />)
    await waitForReady()

    expect(chip()).toHaveTextContent('namespace: team-x')
    expect(chip()).toHaveAttribute('title', 'Current Namespace: team-x')
    expect(within(chip()).getByText('Current Namespace:', { exact: false })).toHaveClass('sr-only')
    expect(screen.getByTestId('scope-namespace')).toHaveTextContent('team-x')
    expect(screen.getByTestId('status-bar')).toHaveTextContent('ns:team-x │ read-only │ idle')
    expect(screen.getByText('team-x@kubot:~$')).toBeInTheDocument()
    expect(screen.queryByTestId('config-notice')).not.toBeInTheDocument()

    await user.type(questionBox(), 'backend Pod 상태 알려줘')
    expect(runButton()).toBeEnabled()
  })

  it('Namespace 칩은 버튼·입력이 아니다 (선택·변경 UI 없음)', async () => {
    render(<App />)
    await waitForReady()
    expect(chip().tagName).toBe('SPAN')
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument()
    expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual(['⏎ run'])
  })

  it('실패: 문구·재조회 버튼 표시, 전송 비활성, 기본값으로 대체하지 않음', async () => {
    server.use(configScenarioHandler('error'))
    const user = userEvent.setup()
    render(<App />)

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('Namespace 정보를 불러올 수 없습니다.')
    expect(within(alert).getByRole('button', { name: /다시 시도/ })).toBeInTheDocument()
    expect(chip()).toHaveTextContent('namespace: 불러올 수 없음')
    expect(screen.getByTestId('status-bar')).toHaveTextContent('ns:— │ read-only │ config error')
    expect(screen.getByTestId('input-hint')).toHaveTextContent('Namespace 정보를 불러와야 보낼 수 있어요')
    expect(screen.getByText('kubot:~$')).toBeInTheDocument()
    expect(screen.getByTestId('namespace-value')).not.toHaveTextContent(MOCK_TARGET_NAMESPACE)
    expect(screen.queryByText(`${MOCK_TARGET_NAMESPACE}@kubot:~$`)).not.toBeInTheDocument()

    await user.type(questionBox(), 'backend Pod 상태 알려줘')
    expect(runButton()).toBeDisabled()
  })

  it('다시 시도: 조회 중으로 바뀌고, 성공하면 값이 표시된다', async () => {
    server.use(configScenarioHandler('error'))
    const requests = recordRequests()
    const user = userEvent.setup()
    render(<App />)
    await screen.findByRole('alert')

    server.resetHandlers()
    const config = holdConfig()
    await user.click(screen.getByRole('button', { name: /다시 시도/ }))

    expect(chip()).toHaveTextContent('namespace: 확인 중...')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(runButton()).toBeDisabled()

    await config.release('team-x')
    await waitForReady()
    expect(chip()).toHaveTextContent('namespace: team-x')
    expect(requests).toEqual(['GET /api/config', 'GET /api/config'])
  })

  it('다시 시도가 또 실패하면 실패 화면으로 돌아온다', async () => {
    server.use(configScenarioHandler('network'))
    const user = userEvent.setup()
    render(<App />)
    await user.click(await screen.findByRole('button', { name: /다시 시도/ }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Namespace 정보를 불러올 수 없습니다.')
  })

  it('잘못된 응답(공백 값)도 실패로 처리한다', async () => {
    server.use(configScenarioHandler('invalid'))
    render(<App />)
    expect(await screen.findByRole('alert')).toBeInTheDocument()
    expect(runButton()).toBeDisabled()
  })

  it.each(['forbidden_plain', 'forbidden_json'])(
    '%s: 표식 없는 403은 공개 모드가 아니라 일반 실패 (다시 시도 가능)',
    async (scenario) => {
      server.use(configScenarioHandler(scenario))
      render(<App />)
      const alert = await screen.findByRole('alert')
      expect(within(alert).getByRole('button', { name: /다시 시도/ })).toBeInTheDocument()
      expect(screen.queryByTestId('mode-chip')).not.toBeInTheDocument()
      expect(screen.queryByText('공개 데모 화면이에요')).not.toBeInTheDocument()
    },
  )

  it('StrictMode(개발)에서도 정상적으로 준비된다', async () => {
    render(
      <StrictMode>
        <App />
      </StrictMode>,
    )
    await waitForReady()
    expect(chip()).toHaveTextContent(`namespace: ${MOCK_TARGET_NAMESPACE}`)
  })
})

describe('App: 질문 입력', () => {
  it('처음에는 소개 화면이 보인다', async () => {
    render(<App />)
    expect(screen.getByText('Kubot · Kubernetes AI Ops Copilot')).toBeInTheDocument()
    await waitForReady()
  })

  it('준비된 뒤 질문을 보내면 질문 줄이 생기고 소개가 사라진다', async () => {
    const user = userEvent.setup()
    render(<App />)
    await waitForReady()
    await user.type(questionBox(), 'backend Pod 상태 알려줘{Enter}')
    expect(screen.getByText('backend Pod 상태 알려줘')).toBeInTheDocument()
    expect(screen.queryByText('Kubot · Kubernetes AI Ops Copilot')).not.toBeInTheDocument()
  })
})

describe('App: 공개 데모 모드 (config 403 + X-Kubot-Public-Mode: 1)', () => {
  async function renderPublic() {
    server.use(configScenarioHandler('public'))
    const requests = recordRequests()
    render(<App />)
    await screen.findByText('공개 데모 화면이에요')
    return requests
  }

  it('오류가 아닌 안내로 보여준다', async () => {
    await renderPublic()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.getByRole('region', { name: /공개 데모 화면이에요/ })).toHaveTextContent(
      '이 주소에서는 AI 진단을 사용할 수 없어요.',
    )
    expect(screen.getByTestId('mode-chip')).toHaveTextContent('mode: public demo')
    expect(screen.queryByTestId('namespace-chip')).not.toBeInTheDocument()
    expect(screen.getByTestId('scope-public')).toHaveTextContent('public demo · AI 진단 비활성')
    expect(screen.getByText('비공개 시연(port-forward)에서만 사용 가능')).toBeInTheDocument()
    expect(screen.getByTestId('status-bar')).toHaveTextContent('ns:— │ read-only │ public demo')
    expect(screen.getByTestId('status-detail')).toHaveTextContent('GET /api/config → 403')
  })

  it('입력·전송이 꺼지고 재조회 버튼이 없다', async () => {
    await renderPublic()
    expect(questionBox()).toBeDisabled()
    expect(questionBox()).toHaveAttribute('placeholder', '공개 데모에서는 질문을 보낼 수 없어요')
    expect(runButton()).toBeDisabled()
    expect(screen.getByTestId('input-hint')).toHaveTextContent('공개 데모 화면이라 질문 전송이 꺼져 있어요')
    expect(screen.queryByRole('button', { name: /다시 시도/ })).not.toBeInTheDocument()
  })

  it('/api/config 외에 API 요청을 보내지 않는다 (/api/chat 없음)', async () => {
    const requests = await renderPublic()
    expect(requests).toEqual(['GET /api/config'])
  })

  it('데모 게임 링크(헤더·안내)는 gameUrl()을 새 탭으로 연다', async () => {
    await renderPublic()
    for (const id of ['game-link-chip', 'game-link-button']) {
      const link = screen.getByTestId(id)
      expect(link).toHaveAttribute('href', gameUrl())
      expect(link).toHaveAttribute('target', '_blank')
      expect(link).toHaveAttribute('rel', 'noopener noreferrer')
    }
    expect(screen.getByRole('link', { name: /데모 게임 열기/ })).toBeInTheDocument()
  })

  it('비밀번호·토큰 입력 UI가 없다', async () => {
    await renderPublic()
    expect(document.querySelector('input[type="password"]')).toBeNull()
    expect(screen.getAllByRole('textbox')).toEqual([questionBox()])
  })
})

describe('App: 데모 게임 링크 (비공개 모드)', () => {
  it('config 성공 화면에도 헤더 게임 링크가 있다', async () => {
    render(<App />)
    await waitForReady()
    expect(screen.getByTestId('game-link-chip')).toHaveAttribute('href', gameUrl())
    expect(screen.queryByTestId('game-link-button')).not.toBeInTheDocument()
  })
})

/** 응답을 직접 풀어줄 수 있는 chat 핸들러 (로딩 화면·연타 확인용) */
function holdChat(scenario: string) {
  const bodies: unknown[] = []
  let release!: () => void
  const gate = new Promise<void>((resolve) => (release = resolve))
  server.use(
    http.post('/api/chat', async ({ request }) => {
      bodies.push(await request.json())
      await gate
      return undefined // 다음 핸들러(시나리오)로 넘긴다
    }),
    chatScenarioHandler(scenario),
  )
  return { bodies, release: () => act(async () => release()) }
}

async function readyApp() {
  const user = userEvent.setup()
  render(<App />)
  await waitForReady()
  return user
}

const turns = () => screen.queryAllByTestId('turn')
const lastTurn = () => turns().at(-1)!

describe('App: 질문 전송 흐름 (POST /api/chat)', () => {
  it('answered: 질문 → 로딩 → AnswerView·근거·Tool 이력, 경과 시간 표시', async () => {
    const chat = holdChat('pod_health_check')
    const user = await readyApp()
    await user.type(questionBox(), '  backend Pod 상태 알려줘  {Enter}')

    // 로딩 (시안 p.6)
    await waitFor(() => expect(chat.bodies).toHaveLength(1))
    expect(lastTurn()).toHaveAttribute('data-status', 'loading')
    expect(screen.getByTestId('pending-view')).toHaveTextContent('waiting for response')
    expect(screen.getByTestId('pending-clock').textContent).toMatch(/^\d\d:\d\d$/)
    expect(screen.getByTestId('status-bar').textContent).toMatch(/running \d+s/)
    expect(screen.getByTestId('status-detail')).toHaveTextContent('POST /api/chat')
    expect(runButton()).toHaveTextContent('running')
    expect(runButton()).toBeDisabled()
    expect(questionBox()).toBeDisabled()
    expect(screen.getByTestId('input-hint')).toHaveTextContent('요청 중에는 다시 보낼 수 없어요')

    await chat.release()
    await waitFor(() => expect(lastTurn()).toHaveAttribute('data-status', 'success'))
    expect(screen.queryByTestId('pending-view')).not.toBeInTheDocument()
    const turn = within(lastTurn())
    expect(turn.getByTestId('status-badge')).toHaveTextContent('✓ answered')
    expect(turn.getByText(/^HTTP 200 · \d+\.\ds · \d+ tool calls · \d+ evidence$/)).toBeInTheDocument()
    expect(turn.getByTestId('answer-text')).not.toBeEmptyDOMElement()
    expect(screen.getByTestId('status-bar').textContent).toMatch(/answered \d+\.\ds/)
    expect(screen.getByTestId('result-announcer')).toHaveTextContent('answered')
    // 요청 body는 trim된 질문과 화면에 표시된 namespace
    expect(chat.bodies).toEqual([{ question: 'backend Pod 상태 알려줘', namespace: MOCK_TARGET_NAMESPACE }])
    expect(screen.getByTestId('namespace-value')).toHaveTextContent(MOCK_TARGET_NAMESPACE)
    // 성공: 입력창은 비어 있고 다시 보낼 수 있다
    expect(questionBox()).toHaveValue('')
    expect(questionBox()).toBeEnabled()
  })

  it('insufficient_evidence: 노란 배지와 상태줄', async () => {
    server.use(chatScenarioHandler('insufficient_evidence'))
    const user = await readyApp()
    await user.type(questionBox(), 'demo-app 상태 확인해줘{Enter}')
    await waitFor(() => expect(lastTurn()).toHaveAttribute('data-status', 'insufficient'))
    expect(within(lastTurn()).getByTestId('status-badge')).toHaveTextContent('insufficient_evidence')
    expect(screen.getByTestId('status-bar').textContent).toMatch(/insufficient_evidence \d+\.\ds/)
  })

  it('버튼·Enter를 연타해도 요청은 1번만 나간다', async () => {
    const chat = holdChat('pod_health_check')
    const user = await readyApp()
    await user.type(questionBox(), 'backend Pod 상태 알려줘')
    await user.click(runButton())
    await user.click(runButton())
    await user.keyboard('{Enter}{Enter}')
    await chat.release()
    await waitFor(() => expect(lastTurn()).toHaveAttribute('data-status', 'success'))
    expect(chat.bodies).toHaveLength(1)
    expect(turns()).toHaveLength(1)
  })

  it('이전 질문·결과가 위에 남고 새 결과가 아래에 붙는다 (이전 문맥은 보내지 않음)', async () => {
    const bodies: unknown[] = []
    server.events.on('request:start', async ({ request }) => {
      if (request.method === 'POST') bodies.push(await request.clone().json())
    })
    server.use(chatScenarioHandler('pod_health_check'))
    const user = await readyApp()
    await user.type(questionBox(), '첫 질문{Enter}')
    await waitFor(() => expect(lastTurn()).toHaveAttribute('data-status', 'success'))
    await user.type(questionBox(), '두 번째 질문{Enter}')
    await waitFor(() => expect(turns()).toHaveLength(2))
    await waitFor(() => expect(lastTurn()).toHaveAttribute('data-status', 'success'))

    expect(screen.getAllByTestId('turn-question').map((el) => el.textContent)).toEqual(['첫 질문', '두 번째 질문'])
    expect(bodies).toEqual([
      { question: '첫 질문', namespace: MOCK_TARGET_NAMESPACE },
      { question: '두 번째 질문', namespace: MOCK_TARGET_NAMESPACE },
    ])
    expect(screen.getByTestId('input-hint')).toHaveTextContent('새로고침하면 대화 기록이 지워져요')
  })

  it.each([
    ['chat_error_502', /^✗ error · /, /^HTTP 502 · \d+\.\ds/, 'error 502'],
    ['proxy_html_502', /^✗ HTTP 오류$/, /^HTTP 502 · /, 'error 502'],
    ['invalid_json_200', /^✗ 응답 형식 오류$/, /^HTTP 200 · /, 'invalid response'],
    ['network_error', /^✗ 연결 오류$/, /^응답 없음 · /, 'network error'],
  ])('오류 %s: error 상태 + 결과 한 줄, 질문은 입력창에 다시 채운다', async (scenario, badge, meta, status) => {
    server.use(chatScenarioHandler(scenario))
    const user = await readyApp()
    await user.type(questionBox(), 'backend Pod 상태 알려줘{Enter}')
    await waitFor(() => expect(lastTurn()).toHaveAttribute('data-status', 'error'))

    const line = within(lastTurn()).getByTestId('error-line')
    expect(line.children[0].textContent).toMatch(badge)
    expect(line.children[1].textContent).toMatch(meta)
    expect(screen.getByTestId('status-bar')).toHaveTextContent(status)
    expect(questionBox()).toHaveValue('backend Pod 상태 알려줘')
    expect(questionBox()).toBeEnabled()
    expect(screen.getByTestId('input-hint')).toHaveTextContent('보낸 질문은 입력창에 남아 있어요')
    expect(screen.getByTestId('result-announcer')).toHaveTextContent('요청이 실패했어요')
  })

  it('스크롤은 결과 영역에서만: 새 결과로 결과 영역만 스크롤하고 페이지는 움직이지 않는다', async () => {
    const scrolled: Element[] = []
    const original = Element.prototype.scrollTo
    Element.prototype.scrollTo = function (this: Element) {
      scrolled.push(this)
    } as typeof Element.prototype.scrollTo
    const windowScroll = vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
    try {
      server.use(chatScenarioHandler('pod_health_check'))
      const user = await readyApp()
      await user.type(questionBox(), 'backend Pod 상태 알려줘{Enter}')
      await waitFor(() => expect(lastTurn()).toHaveAttribute('data-status', 'success'))

      const root = screen.getByRole('region', { name: '결과' })
      expect(root).toHaveAttribute('data-scroll-root')
      expect(scrolled.length).toBeGreaterThan(0)
      expect(scrolled.every((el) => el === root)).toBe(true)
      expect(windowScroll).not.toHaveBeenCalled()
      // sr-only(absolute) 알림 문구가 결과 영역 안에 갇혀 바깥 스크롤을 만들지 않는다
      expect(root).toHaveClass('relative', 'overflow-y-auto', 'min-h-0')
      expect(root).toContainElement(screen.getByTestId('result-announcer'))
    } finally {
      Element.prototype.scrollTo = original
      windowScroll.mockRestore()
    }
  })

  it('config 실패 상태에서는 /api/chat 요청이 나가지 않는다', async () => {
    server.use(configScenarioHandler('error'))
    const requests = recordRequests()
    const user = userEvent.setup()
    render(<App />)
    await screen.findByRole('alert')
    await user.type(questionBox(), 'backend Pod 상태 알려줘{Enter}')
    await user.click(runButton())
    expect(requests.filter((r) => r === 'POST /api/chat')).toEqual([])
    expect(turns()).toHaveLength(0)
  })

  it('공개 모드에서는 입력이 꺼지고 /api/chat 요청이 나가지 않는다', async () => {
    server.use(configScenarioHandler('public'))
    const requests = recordRequests()
    render(<App />)
    await waitFor(() => expect(screen.getByTestId('status-bar')).toHaveTextContent('public demo'))
    expect(questionBox()).toBeDisabled()
    expect(runButton()).toBeDisabled()
    expect(requests.filter((r) => r === 'POST /api/chat')).toEqual([])
  })

  it('config 조회 중에는 /api/chat 요청이 나가지 않는다', async () => {
    holdConfig()
    const requests = recordRequests()
    const user = userEvent.setup()
    render(<App />)
    await user.type(questionBox(), 'backend Pod 상태 알려줘{Enter}')
    expect(requests.filter((r) => r === 'POST /api/chat')).toEqual([])
  })
})
