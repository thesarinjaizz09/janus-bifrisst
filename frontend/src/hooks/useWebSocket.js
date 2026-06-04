// janus/frontend/src/hooks/useWebSocket.js
import { useEffect, useRef } from 'react'
import { useGridStore } from '../store/gridStore'

export function useWebSocket() {
  const wsRef = useRef(null)
  const { setSnapshot, setConnected, addAlert } = useGridStore()

  useEffect(() => {
    function connect() {
      const ws = new WebSocket('ws://localhost:8000/ws/stream')
      wsRef.current = ws

      ws.onopen = () => {
        setConnected(true)
        console.log('JANUS WebSocket connected')
      }

      ws.onmessage = (e) => {
        try {
          const data = JSON.parse(e.data)
          setSnapshot(data)
          if (data.fault) addAlert({ ...data.fault, ts: data.ts, sim_time: data.sim_time })
        } catch (err) {
          console.error('WS parse error', err)
        }
      }

      ws.onclose = () => {
        setConnected(false)
        setTimeout(connect, 2000)  // auto-reconnect
      }

      ws.onerror = () => ws.close()
    }

    connect()
    return () => wsRef.current?.close()
  }, [])

  return wsRef
}
