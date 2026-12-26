'use client'

import { useState } from 'react'
import { Check, Copy } from 'lucide-react'

const MCP_PRESETS = [
  {
    id: 'filesystem',
    name: 'Filesystem',
    pkg: '@modelcontextprotocol/server-filesystem',
    args: ['/path/to/workspace'],
  },
  {
    id: 'github',
    name: 'GitHub',
    pkg: '@modelcontextprotocol/server-github',
    args: [],
  },
  {
    id: 'fetch',
    name: 'Web Fetch',
    pkg: '@modelcontextprotocol/server-fetch',
    args: [],
  },
  {
    id: 'memory',
    name: 'Memory Graph',
    pkg: '@modelcontextprotocol/server-memory',
    args: [],
  },
  {
    id: 'sqlite',
    name: 'SQLite',
    pkg: '@modelcontextprotocol/server-sqlite',
    args: ['--db-path', './data.db'],
  },
]

export function McpPresetPopover() {
  const [copiedId, setCopiedId] = useState<string | null>(null)

  const copyPreset = async (preset: (typeof MCP_PRESETS)[number]) => {
    const snippet = JSON.stringify(
      {
        mcpServers: {
          [preset.id]: {
            command: 'npx',
            args: ['-y', preset.pkg, ...preset.args],
          },
        },
      },
      null,
      2,
    )
    try {
      await navigator.clipboard.writeText(snippet)
      setCopiedId(preset.id)
      setTimeout(() => setCopiedId((cur) => (cur === preset.id ? null : cur)), 1800)
    } catch {
      // clipboard blocked
    }
  }

  return (
    <div className="absolute left-0 bottom-full z-50 mb-2 w-[min(17rem,calc(100vw-2rem))] overflow-hidden rounded-[14px] border border-[#e4e7ec] bg-white p-3 shadow-lg dark:border-[#2d3347] dark:bg-[#1a1f2e]">
      <p className="text-[11px] font-semibold text-[#10b981] mb-1">MCP Server Presets</p>
      <p className="text-[10.5px] text-[#667085] dark:text-[#a1a1aa] mb-2">
        Click any official preset to copy its JSON config.
      </p>
      <div className="space-y-1">
        {MCP_PRESETS.map((p) => (
          <button
            key={p.id}
            type="button"
            onClick={() => void copyPreset(p)}
            className="flex w-full items-center justify-between rounded-lg px-2 py-1.5 text-left text-[11px] font-medium text-[#344054] transition hover:bg-[#f2f4f7] dark:text-[#e4e7ec] dark:hover:bg-[#262c3d]"
          >
            <span>{p.name}</span>
            {copiedId === p.id ? (
              <span className="inline-flex items-center gap-1 text-[10px] text-[#10b981]">
                <Check size={11} /> Copied
              </span>
            ) : (
              <Copy size={11} className="text-[#98a2b3]" />
            )}
          </button>
        ))}
      </div>
    </div>
  )
}
