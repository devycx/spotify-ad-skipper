# Spotify Ad Skipper

A userscript that detects and cuts audio ads in the Spotify Web Player with capped retries, then resumes playback and recovers a stalled player.

```mermaid
flowchart LR
  SP[open.spotify.com] -->|document-start 注入| S[油猴脚本]
  S --> H[Hook createElement / play / WebSocket]
  H --> D[从 now-playing bar 识别广告]
  D -->|命中| C[pause + removeAttribute src + load]
  C --> R[800ms 后三阶段恢复播放]
  W[1s watchdog + MutationObserver] --> D
  W --> G[连接守卫 · 卡住检测]
  G -->|仍卡住| RE[派发 online / play → 自动重载]
  L[三重上限<br/>ticks / clears / gave-up] --> C
```
