import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { StrictMode } from 'react'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import App from './App'
import { gameUrl } from './lib/url'
import { configScenarioHandler, MOCK_TARGET_NAMESPACE } from './mocks/handlers'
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
