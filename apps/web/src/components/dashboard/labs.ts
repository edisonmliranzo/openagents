'use client'

import { useCallback, useEffect, useState } from 'react'

export const LABS_STORAGE_KEY = 'openagents.labs'
const LABS_EVENT = 'openagents:labs-changed'

export interface LabsLink {
  label: string
  href: string
}

/**
 * Experimental modules, hidden unless "Labs (experimental)" is enabled.
 * Only list modules whose backend is live; unported ones stay out of the nav.
 */
export const LABS_LINKS: LabsLink[] = [
  { label: 'Memory & Mind', href: '/memory' },
  { label: 'MCP Servers', href: '/mcp' },
  { label: 'Usage & Costs', href: '/costs' },
  { label: 'Docs', href: '/docs' },
]

export function useLabsEnabled(): [boolean, (next: boolean) => void] {
  const [enabled, setEnabled] = useState(false)
  useEffect(() => {
    const read = () => {
      try {
        setEnabled(window.localStorage.getItem(LABS_STORAGE_KEY) === '1')
      } catch {
        /* ignore */
      }
    }
    read()
    window.addEventListener(LABS_EVENT, read)
    window.addEventListener('storage', read)
    return () => {
      window.removeEventListener(LABS_EVENT, read)
      window.removeEventListener('storage', read)
    }
  }, [])
  const update = useCallback((next: boolean) => {
    setEnabled(next)
    try {
      window.localStorage.setItem(LABS_STORAGE_KEY, next ? '1' : '0')
      window.dispatchEvent(new Event(LABS_EVENT))
    } catch {
      /* ignore */
    }
  }, [])
  return [enabled, update]
}
