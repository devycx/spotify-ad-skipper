# Spotify 广告跳过器

一个油猴脚本，检测并切断 Spotify 网页版的音频广告，在有限次重试后自动恢复播放，并修复卡死的播放器。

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
