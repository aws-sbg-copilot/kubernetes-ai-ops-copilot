import IdleIntro from './components/chat/IdleIntro'
import AppShell from './components/layout/AppShell'
import Header from './components/layout/Header'
import StatusBar from './components/layout/StatusBar'

export default function App() {
  // 이슈 7에서 GET /api/config 값으로 교체한다
  const namespace: string | null = null

  return (
    <AppShell header={<Header namespace={namespace} />} footer={<StatusBar namespace={namespace} />}>
      <IdleIntro namespace={namespace} />
    </AppShell>
  )
}
