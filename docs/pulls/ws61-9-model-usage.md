# WS61-9 · Codex models, account limits and usage

Branch `ws61/model-usage` targets `ws61/integration`.

## Summary

App Server discovery updates the existing picker after connection. The adapter omits unverified effort on both thread and turn requests. Account snapshots use the existing provider service and respect the Codex login setting. WS61-10 owns the default routing switch.

## Verification

Inspected the generated codex-cli 0.179.0 schema. Replayed numeric counters from local Codex token_count records in the adapter tests. The resume boundary was simulated.

| Sample | Thread input | Thread output | Latest context |
| --- | ---: | ---: | ---: |
| First turn | 3,180,267 | 23,188 | 112,946 |
| Second turn | 4,160,599 | 27,673 | 127,622 |
| Later sample after compaction | 9,718,485 | 53,316 | 28,046 |

The second turn added 980,332 input and 4,485 output tokens. Cached input and reasoning were already included. Repeated snapshots left the totals unchanged. The first resumed sample establishes a baseline with unknown turn usage. Cost remains unknown.

75 tests passed across seven files covering the Codex adapters, provider service, picker and usage store. Cases include sign-out during an outstanding limits read and poll, reroute, duplicate compaction events and unsupported effort on the wire. Changed-file ESLint and targeted TypeScript diagnostics passed. Full Kleron checks and live Electron verification remain outstanding.
