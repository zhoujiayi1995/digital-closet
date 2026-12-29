export type ThinkingDepth = 'off' | 'low' | 'high' | 'max'

export const DEFAULT_ASSISTANT_THINKING_DEPTH: ThinkingDepth = 'high'

export const THINKING_DEPTH_OPTIONS = [
  { key: 'off', label: '关闭', hint: '不开启深度思考，响应最快' },
  { key: 'low', label: '低', hint: '轻量推理，速度与质量均衡' },
  { key: 'high', label: '高', hint: '充分推理，适合复杂穿搭分析' },
  { key: 'max', label: '最高', hint: '最深思考，耗时最长、细节最全' },
] as const

export type ThinkingDepthOption = (typeof THINKING_DEPTH_OPTIONS)[number]

export function resolveThinkingDepth(
  raw: unknown,
  fallback: ThinkingDepth = DEFAULT_ASSISTANT_THINKING_DEPTH,
): ThinkingDepth {
  const value = typeof raw === 'string' ? raw.trim().toLowerCase() : ''
  if (value === 'none') return 'off'
  if (value === 'off' || value === 'low' || value === 'high' || value === 'max') return value
  return fallback
}

export function thinkingDepthOption(depth: ThinkingDepth): ThinkingDepthOption {
  return THINKING_DEPTH_OPTIONS.find((opt) => opt.key === depth) ?? THINKING_DEPTH_OPTIONS[2]
}
