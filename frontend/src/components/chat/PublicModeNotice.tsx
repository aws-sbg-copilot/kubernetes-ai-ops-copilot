import { useId } from 'react'
import GameLink from '../layout/GameLink'

// 공개 데모 안내 박스 (공개 데모 시안). 오류처럼 보이지 않게 빨간색을 쓰지 않는다.
// config 조회(ConfigNotice)와 /api/chat 결과(공개 listener 403) 양쪽에서 같은 안내를 쓴다.

interface PublicModeNoticeProps {
  testId: string
}

export default function PublicModeNotice({ testId }: PublicModeNoticeProps) {
  const titleId = useId()
  return (
    <section
      aria-labelledby={titleId}
      data-testid={testId}
      data-status="public"
      className="flex flex-wrap items-center justify-between gap-4 rounded border border-k-line-strong bg-k-surface px-5 py-4"
    >
      <div className="flex flex-col gap-1 font-kr">
        <h2 id={titleId} className="font-semibold text-k-blue">
          <span aria-hidden="true">ⓘ </span>공개 데모 화면이에요
        </h2>
        <p className="text-k-text">
          이 주소에서는 AI 진단을 사용할 수 없어요. AI 진단은 팀이 진행하는 비공개 시연에서만 제공돼요.
        </p>
        <p className="text-k-text">데모 게임은 지금 바로 플레이할 수 있어요.</p>
      </div>
      <GameLink variant="button" />
    </section>
  )
}
