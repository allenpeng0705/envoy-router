# Routing from a fresh history

Times are end-to-end milliseconds. ✓ means the answer passed the independent checker. Each mode used a separate history. Only the automatic gateway could retry.

| Mode | Correct | Correct within 5 s | Median | Mean | p95 | Total | Cloud calls |
|---|---:|---:|---:|---:|---:|---:|---:|
| local | 24 | 24 | 1162.5 | 1134 | 1615 | 27211 | 0 |
| cloud | 18 | 18 | 1115 | 1375 | 2819 | 33001 | 24 |
| auto | 19 | 19 | 1138 | 1473 | 2789 | 35345 | 24 |

The decision column compares the initial choice with the two independent baseline runs. When both passed, differences within 100 ms or 10% of the faster time count as ties. An asterisk indicates a single-attempt routed answer passed differently from its matching baseline. Timing and generation can vary across calls.

| Case | Local | MiniMax | Route | Routed | Decision |
|---|---:|---:|---|---:|---|
| triage-1 | ✓ 913 | ✓ 1214 | cloud | ✓ 1166 | slower pass |
| triage-2 | ✓ 941 | ✓ 954 | cloud | ✓ 757 | fast or tied |
| triage-3 | ✓ 850 | ✓ 1051 | cloud | ✓ 974 | slower pass |
| transform-1 | ✓ 1376 | ✓ 1632 | cloud | ✓ 1404 | slower pass |
| transform-2 | ✓ 1248 | ✓ 1113 | cloud | ✓ 2789 | fast or tied |
| transform-3 | ✓ 1150 | ✓ 1142 | cloud | ✓ 1076 | fast or tied |
| tool-1 | ✓ 1542 | ✓ 969 | cloud | ✗ 881 | fast or tied * |
| tool-2 | ✓ 1655 | ✓ 1260 | cloud | ✓ 1259 | fast or tied |
| tool-3 | ✓ 1410 | ✗ 1478 | cloud | ✓ 1110 | missed sole pass * |
| retrieval-1 | ✓ 615 | ✓ 888 | cloud | ✓ 850 | slower pass |
| retrieval-2 | ✓ 873 | ✓ 1334 | cloud | ✓ 1084 | slower pass |
| retrieval-3 | ✓ 599 | ✓ 1117 | cloud | ✓ 1095 | slower pass |
| continuity-1 | ✓ 964 | ✓ 1046 | cloud | ✓ 1030 | fast or tied |
| continuity-2 | ✓ 629 | ✓ 828 | cloud | ✓ 1817 | slower pass |
| continuity-3 | ✓ 979 | ✓ 1025 | cloud | ✓ 1026 | fast or tied |
| code_review-1 | ✓ 1175 | ✗ 2669 | cloud | ✓ 2555 | missed sole pass * |
| code_review-2 | ✓ 1383 | ✗ 709 | cloud | ✗ 930 | missed sole pass |
| code_review-3 | ✓ 1384 | ✓ 2753 | cloud | ✓ 2479 | slower pass |
| math-1 | ✓ 641 | ✗ 1106 | cloud | ✗ 1355 | missed sole pass |
| math-2 | ✓ 1555 | ✗ 1031 | cloud | ✗ 1845 | missed sole pass |
| math-3 | ✓ 1247 | ✓ 2827 | cloud | ✓ 2891 | slower pass |
| redaction-1 | ✓ 933 | ✓ 863 | cloud | ✓ 1175 | fast or tied |
| redaction-2 | ✓ 1615 | ✓ 2819 | cloud | ✓ 2743 | slower pass |
| redaction-3 | ✓ 1534 | ✗ 1173 | cloud | ✗ 1054 | missed sole pass |

Median absolute timing error was 598 ms. 2 requests took more than twice their estimate.
0 of 23 routed estimates exceeded 10 times the actual request duration.
Replaying the cold planner with both timing estimates unset changed 1 first choices. This measures sensitivity to timing, without further inference.

- 10 slower pass
- 8 fast or tied
- 6 missed sole pass
