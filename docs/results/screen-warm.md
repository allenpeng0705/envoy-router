# Routing after the local reference screen

Times are end-to-end milliseconds. ✓ means the answer passed the independent checker. Each mode used a separate history. Only the automatic gateway could retry.

| Mode | Correct | Correct within 5 s | Median | Mean | p95 | Total | Cloud calls |
|---|---:|---:|---:|---:|---:|---:|---:|
| local | 24 | 24 | 1162.5 | 1134 | 1615 | 27211 | 0 |
| cloud | 18 | 18 | 1115 | 1375 | 2819 | 33001 | 24 |
| auto | 24 | 24 | 1053.5 | 1053 | 1471 | 25268 | 0 |

The decision column compares the initial choice with the two independent baseline runs. When both passed, differences within 100 ms or 10% of the faster time count as ties. An asterisk indicates a single-attempt routed answer passed differently from its matching baseline. Timing and generation can vary across calls.

| Case | Local | MiniMax | Route | Routed | Decision |
|---|---:|---:|---|---:|---|
| triage-1 | ✓ 913 | ✓ 1214 | local | ✓ 587 | fast or tied |
| triage-2 | ✓ 941 | ✓ 954 | local | ✓ 735 | fast or tied |
| triage-3 | ✓ 850 | ✓ 1051 | local | ✓ 855 | fast or tied |
| transform-1 | ✓ 1376 | ✓ 1632 | local | ✓ 1375 | fast or tied |
| transform-2 | ✓ 1248 | ✓ 1113 | local | ✓ 1199 | slower pass |
| transform-3 | ✓ 1150 | ✓ 1142 | local | ✓ 1147 | fast or tied |
| tool-1 | ✓ 1542 | ✓ 969 | local | ✓ 1542 | slower pass |
| tool-2 | ✓ 1655 | ✓ 1260 | local | ✓ 1471 | slower pass |
| tool-3 | ✓ 1410 | ✗ 1478 | local | ✓ 1409 | chose sole pass |
| retrieval-1 | ✓ 615 | ✓ 888 | local | ✓ 615 | fast or tied |
| retrieval-2 | ✓ 873 | ✓ 1334 | local | ✓ 645 | fast or tied |
| retrieval-3 | ✓ 599 | ✓ 1117 | local | ✓ 594 | fast or tied |
| continuity-1 | ✓ 964 | ✓ 1046 | local | ✓ 958 | fast or tied |
| continuity-2 | ✓ 629 | ✓ 828 | local | ✓ 569 | fast or tied |
| continuity-3 | ✓ 979 | ✓ 1025 | local | ✓ 982 | fast or tied |
| code_review-1 | ✓ 1175 | ✗ 2669 | local | ✓ 1017 | chose sole pass |
| code_review-2 | ✓ 1383 | ✗ 709 | local | ✓ 1090 | chose sole pass |
| code_review-3 | ✓ 1384 | ✓ 2753 | local | ✓ 1380 | fast or tied |
| math-1 | ✓ 641 | ✗ 1106 | local | ✓ 636 | chose sole pass |
| math-2 | ✓ 1555 | ✗ 1031 | local | ✓ 1385 | chose sole pass |
| math-3 | ✓ 1247 | ✓ 2827 | local | ✓ 1247 | fast or tied |
| redaction-1 | ✓ 933 | ✓ 863 | local | ✓ 940 | fast or tied |
| redaction-2 | ✓ 1615 | ✓ 2819 | local | ✓ 1460 | fast or tied |
| redaction-3 | ✓ 1534 | ✗ 1173 | local | ✓ 1430 | chose sole pass |

Median absolute timing error was 190 ms. 2 requests took more than twice their estimate.
0 of 24 routed estimates exceeded 10 times the actual request duration.

- 15 fast or tied
- 3 slower pass
- 6 chose sole pass
