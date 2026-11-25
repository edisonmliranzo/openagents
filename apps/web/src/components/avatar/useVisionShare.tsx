'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { useAuthStore } from '@/stores/auth'

export type VisionSource = 'screen' | 'camera' | null

/** Manages a screen-share / camera stream, a PiP preview, and JPEG frame capture. */
export function useVisionShare() {
  const [source, setSource] = useState<VisionSource>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const videoRef = useRef<HTMLVideoElement | null>(null)

  const stop = useCallback(() => {
    streamRef.current?.getTracks().forEach((t) => t.stop())
    streamRef.current = null
    if (videoRef.current) videoRef.current.srcObject = null
    setSource(null)
  }, [])

  const start = useCallback(
    async (kind: 'screen' | 'camera') => {
      if (typeof navigator === 'undefined' || !navigator.mediaDevices) throw new Error('Media devices unavailable in this browser.')
      const stream =
        kind === 'screen'
          ? await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false })
          : await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 1280 } }, audio: false })
      streamRef.current?.getTracks().forEach((t) => t.stop())
      streamRef.current = stream
      stream.getVideoTracks()[0]?.addEventListener('ended', () => {
        if (streamRef.current === stream) {
          streamRef.current = null
          setSource(null)
        }
      })
      setSource(kind)
    },
    [],
  )

  const toggle = useCallback(
    async (kind: 'screen' | 'camera') => {
      if (source === kind) return stop()
      await start(kind)
    },
    [source, start, stop],
  )

  // Attach stream to the preview element whenever it (re)mounts.
  useEffect(() => {
    const v = videoRef.current
    if (v && streamRef.current && v.srcObject !== streamRef.current) {
      v.srcObject = streamRef.current
      void v.play().catch(() => {})
    }
  }, [source])

  useEffect(() => () => streamRef.current?.getTracks().forEach((t) => t.stop()), [])

  /** Captures the current frame as a JPEG data URL (max 1024px wide, q≈0.7). */
  const captureFrame = useCallback((): string | null => {
    const v = videoRef.current
    if (!streamRef.current || !v || !v.videoWidth) return null
    const scale = Math.min(1, 1024 / v.videoWidth)
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(v.videoWidth * scale)
    canvas.height = Math.round(v.videoHeight * scale)
    const ctx = canvas.getContext('2d')
    if (!ctx) return null
    ctx.drawImage(v, 0, 0, canvas.width, canvas.height)
    let q = 0.7
    let url = canvas.toDataURL('image/jpeg', q)
    while (url.length > 1_900_000 && q > 0.3) {
      q -= 0.15
      url = canvas.toDataURL('image/jpeg', q)
    }
    return url
  }, [])

  return { source, active: source !== null, videoRef, start, stop, toggle, captureFrame }
}

/** POST /api/v1/vision/turn → reply text. Throws Error(message) on failure. */
export async function sendVisionTurn(input: {
  transcript: string
  imageBase64: string
  history?: { role: string; text: string }[]
  model?: string
}): Promise<string> {
  const token = useAuthStore.getState().accessToken
  const res = await fetch('/api/v1/vision/turn', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    credentials: 'include',
    body: JSON.stringify(input),
  })
  const j = (await res.json().catch(() => ({}))) as { reply?: string; message?: string }
  if (!res.ok || !j.reply) throw new Error(j.message || `Vision request failed (${res.status})`)
  return j.reply
}
