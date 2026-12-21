import React, { useEffect, useRef, useState } from 'react'

import { useZenMode } from '../state'

interface NewReaderLayoutProps {
  header: React.ReactNode
  footer: React.ReactNode
  children: React.ReactNode
}

export const NewReaderLayout: React.FC<NewReaderLayoutProps> = ({
  header,
  footer,
  children,
}) => {
  const [zen] = useZenMode()
  const [revealed, setRevealed] = useState(false)
  const timer = useRef<number>()
  const reveal = () => {
    window.clearTimeout(timer.current)
    setRevealed(true)
    timer.current = window.setTimeout(() => setRevealed(false), 3000)
  }
  useEffect(() => {
    setRevealed(false)
    return () => window.clearTimeout(timer.current)
  }, [zen])

  return (
    <div className="bg-background-light dark:bg-background-dark flex h-screen flex-1 flex-col">
      <div className="flex h-full flex-1 overflow-hidden">
        <div
          className="bg-background-light dark:bg-background-dark relative flex min-w-0 flex-1 flex-col"
          data-immersive={zen || undefined}
          data-revealed={revealed || undefined}
        >
          <div className="reader-controls top-0 shrink-0">{header}</div>
          <div className="relative flex-1 overflow-hidden">{children}</div>
          <div className="reader-controls bottom-0 shrink-0">{footer}</div>
          {zen &&
            ['top-0', 'bottom-0'].map((edge) => (
              <div
                key={edge}
                aria-hidden="true"
                className={`absolute inset-x-0 z-30 h-3 ${edge}`}
                onPointerEnter={reveal}
                onPointerMove={reveal}
                onPointerDown={reveal}
              />
            ))}
        </div>
      </div>
    </div>
  )
}
