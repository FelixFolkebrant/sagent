import { useQuery } from '@tanstack/react-query'

export class ApiError extends Error {
  constructor(public readonly status: number, message: string) { super(message) }
}

export async function api<T>(path: string, method = 'GET', body?: unknown, signal?: AbortSignal): Promise<T> {
  const file = body instanceof File ? body : null
  const headers = file ? { 'Content-Type': file.type || 'application/octet-stream' } : body !== undefined ? { 'Content-Type': 'application/json' } : undefined
  const response = await fetch('/api' + path, {
    method, headers, body: file ?? (body !== undefined ? JSON.stringify(body) : undefined), signal,
  })
  if (!response.ok) {
    const data = await response.json().catch(() => null) as { error?: string } | null
    throw new ApiError(response.status, data?.error ?? 'The server could not complete this action.')
  }
  return response.json() as Promise<T>
}
export function useApi<T>(key: readonly unknown[], url: string, enabled = true) {
  return useQuery({ queryKey: key, queryFn: ({ signal }) => api<T>(url, 'GET', undefined, signal), enabled })
}
